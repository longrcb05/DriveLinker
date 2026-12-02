import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { parsePositiveIntId } from '@/common/validation/InputValidator';
import { execSync } from 'child_process';
import os from 'os';
import prisma from '@/lib/prisma';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * GET /api/ai/status
 * Kiểm tra trạng thái hoạt động thực tế của tiến trình DriverLinkerAI (Online / Offline)
 * kết hợp với bộ nhớ đệm trạng thái thời gian thực (Telemetry, Alert, Evidence)
 * cô lập theo doanh nghiệp của tài khoản đang đăng nhập.
 */
const globalForAiProc = globalThis as unknown as {
  __aiOsProcessCache?: { isRunning: boolean; pid: number | null; checkedAt: number };
};

function getOsProcessCache() {
  if (!globalForAiProc.__aiOsProcessCache) {
    globalForAiProc.__aiOsProcessCache = { isRunning: false, pid: null, checkedAt: 0 };
  }
  return globalForAiProc.__aiOsProcessCache;
}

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

    const localAiDeviceCode = (process.env.LOCAL_AI_DEVICE_CODE || process.env.DEFAULT_DEVICE_CODE || 'PI-001').trim();
    const ownsLocalAiDevice = Boolean(device && device.deviceCode === localAiDeviceCode);
    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);

    let isRunning = false;
    let pid: number | null = null;

    if (device && AiLiveStateManager.isTelemetryFresh(device.deviceCode)) {
      isRunning = true;
    } else if (!isCloudEnv && ownsLocalAiDevice) {
      const now = Date.now();
      const cachedOsProcessCheck = getOsProcessCache();
      if (now - cachedOsProcessCheck.checkedAt < 4000) {
        isRunning = cachedOsProcessCheck.isRunning;
        pid = cachedOsProcessCheck.pid;
      } else {
        if (os.platform() === 'win32') {
          try {
            const output = execSync(
              'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'python.exe\' OR Name=\'pythonw.exe\'\\" | Where-Object { $_.CommandLine -match \'main\\.py\' } | Select-Object -First 1 -ExpandProperty ProcessId"',
              {
                encoding: 'utf8',
                stdio: ['pipe', 'pipe', 'ignore'],
                timeout: 1800,
              }
            ).trim();
            const parsedPid = parseInt(output, 10);
            if (!Number.isNaN(parsedPid) && parsedPid > 0) {
              isRunning = true;
              pid = parsedPid;
            }
          } catch {
            // Bỏ qua lỗi nếu kiểm tra tiến trình gặp trục trặc
          }
        } else {
          try {
            const output = execSync(`pgrep -f "DriverLinkerAI.*main.py"`, {
              encoding: 'utf8',
              stdio: ['pipe', 'pipe', 'ignore'],
              timeout: 3000,
            }).trim();
            if (output) {
              isRunning = true;
              pid = parseInt(output.split('\n')[0], 10);
            }
          } catch {
            // Không tìm thấy tiến trình
          }
        }
        globalForAiProc.__aiOsProcessCache = { isRunning, pid, checkedAt: now };
      }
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
