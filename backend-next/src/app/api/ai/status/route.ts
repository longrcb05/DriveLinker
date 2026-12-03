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

    const device = await prisma.device.findFirst({
      where: {
        organizationId: user.organizationId,
        ...(requestedDeviceCode ? { deviceCode: requestedDeviceCode } : {}),
        ...(requestedVehicleId ? { vehicleId: requestedVehicleId } : {}),
      },
      include: {
        vehicle: { select: { licensePlate: true } },
      },
      orderBy: { id: 'asc' },
    });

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
      vehiclePlate: device?.vehicle?.licensePlate,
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
