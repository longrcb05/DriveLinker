import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { parsePositiveIntId } from '@/common/validation/InputValidator';
import prisma from '@/lib/prisma';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';
import AiProcessService from '@/ai/service/AiProcessService';

/**
 * GET /api/ai/status
 * Kiểm tra trạng thái hoạt động thực tế của DriverLinkerAI và trả về trạng thái live theo doanh nghiệp.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);

    const { searchParams } = new URL(request.url);
    const requestedDeviceCode = searchParams.get('deviceCode')?.trim() || undefined;
    const vehicleIdParam = searchParams.get('vehicleId');
    const requestedVehicleId = vehicleIdParam ? parsePositiveIntId(vehicleIdParam) ?? undefined : undefined;
    const requestedPlateRaw = searchParams.get('plate')?.trim() || undefined;
    const normalizedRequestedPlate = requestedPlateRaw
      ? requestedPlateRaw.toUpperCase().replace(/[^A-Z0-9]/g, '')
      : '';

    let resolvedVehicleId = requestedVehicleId;
    let resolvedPlate = requestedPlateRaw || '';

    // Nếu FE truyền biển số xe cụ thể, tra cứu đúng xe trong doanh nghiệp (không lấy nhầm thiết bị đầu tiên của xe khác)
    if (!resolvedVehicleId && normalizedRequestedPlate) {
      const orgVehicles = await prisma.vehicle.findMany({
        where: { organizationId: user.organizationId },
        select: { id: true, licensePlate: true },
      });
      const matchedVehicle = orgVehicles.find(
        (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedRequestedPlate
      );
      if (matchedVehicle) {
        resolvedVehicleId = matchedVehicle.id;
        resolvedPlate = matchedVehicle.licensePlate;
      }
    }

    const hasExplicitTarget = Boolean(requestedDeviceCode || resolvedVehicleId || normalizedRequestedPlate);

    // Nếu FE truyền biển số cụ thể nhưng không khớp xe nào trong doanh nghiệp -> trả trạng thái rỗng, không lấy nhầm xe khác
    if (normalizedRequestedPlate && !resolvedVehicleId && !requestedDeviceCode) {
      const emptyState = await AiLiveStateManager.getLiveState(false, null, {
        deviceCode: undefined,
        vehiclePlate: resolvedPlate,
        organizationId: user.organizationId,
        allowDiskHydrate: false,
      });
      return ApiResponse.success(emptyState);
    }

    const device = hasExplicitTarget
      ? await prisma.device.findFirst({
          where: {
            organizationId: user.organizationId,
            ...(requestedDeviceCode ? { deviceCode: requestedDeviceCode } : {}),
            ...(resolvedVehicleId ? { vehicleId: resolvedVehicleId } : {}),
          },
          include: {
            vehicle: { select: { licensePlate: true } },
          },
          orderBy: { id: 'asc' },
        })
      : await prisma.device.findFirst({
          where: { organizationId: user.organizationId },
          include: {
            vehicle: { select: { licensePlate: true } },
          },
          orderBy: { id: 'asc' },
        });

    // Nếu yêu cầu theo biển số cụ thể mà xe chưa gắn thiết bị vật lý -> trả trạng thái rỗng gắn đúng biển số đó, tuyệt đối không lấy nhầm xe khác
    if (hasExplicitTarget && !device) {
      const emptyState = await AiLiveStateManager.getLiveState(false, null, {
        deviceCode: undefined,
        vehiclePlate: resolvedPlate,
        organizationId: user.organizationId,
        allowDiskHydrate: false,
      });
      return ApiResponse.success(emptyState);
    }

    const localAiDeviceCode = (
      process.env.LOCAL_AI_DEVICE_CODE ||
      process.env.DEFAULT_DEVICE_CODE ||
      'PI-001'
    ).trim();
    const ownsLocalAiDevice = Boolean(device && device.deviceCode === localAiDeviceCode);
    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);

    let isRunning = false;
    let pid: number | null = null;

    if (device && AiLiveStateManager.isTelemetryFresh(device.deviceCode)) {
      isRunning = true;
    } else if (!isCloudEnv && ownsLocalAiDevice) {
      const proc = AiProcessService.getCachedLocalStatus();
      isRunning = proc.isRunning;
      pid = proc.pid;
    }

    const liveState = await AiLiveStateManager.getLiveState(isRunning, pid, {
      deviceCode: device?.deviceCode,
      vehiclePlate: device?.vehicle?.licensePlate || resolvedPlate || undefined,
      organizationId: user.organizationId,
      allowDiskHydrate: ownsLocalAiDevice,
    });

    if (liveState.latestEvidenceUrl?.startsWith('/api/tracking/ai-evidence/file')) {
      const evidenceToken = await JwtService.signEvidenceToken(user.organizationId);
      const separator = liveState.latestEvidenceUrl.includes('?') ? '&' : '?';
      liveState.latestEvidenceUrl = `${liveState.latestEvidenceUrl}${separator}token=${encodeURIComponent(evidenceToken)}`;
    }

    return ApiResponse.success(liveState);
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể kiểm tra trạng thái tiến trình AI.');
  }
}
