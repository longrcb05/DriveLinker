import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { execSync } from 'child_process';
import os from 'os';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * GET /api/ai/status
 * Kiểm tra trạng thái hoạt động thực tế của tiến trình DriverLinkerAI (Online / Offline)
 * kết hợp với bộ nhớ đệm trạng thái thời gian thực (Telemetry, Alert, Evidence)
 * để hiển thị trực tiếp và liên tục trên giao diện LiveTracking.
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
    let isRunning = false;
    let pid: number | null = null;

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    // Trên môi trường Cloud bắt buộc xác thực JWT; ở local cho phép probe kiểm thử nếu không gửi Bearer
    if (isCloudEnv || request.headers.get('authorization')) {
      await RoleGuard.requireAuth(request);
    }
    if (AiLiveStateManager.isTelemetryFresh()) {
      isRunning = true;
    } else if (!isCloudEnv) {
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
          } catch (err) {
            // Bỏ qua lỗi nếu kiểm tra tiến trình gặp trục trặc
          }
        } else {
          try {
            const output = execSync(`pgrep -f "DriverLinkerAI.*main.py"`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: 3000 }).trim();
            if (output) {
              isRunning = true;
              pid = parseInt(output.split('\n')[0], 10);
            }
          } catch (err) {
            // Không tìm thấy tiến trình
          }
        }
        globalForAiProc.__aiOsProcessCache = { isRunning, pid, checkedAt: now };
      }
    }

    // Truy xuất trạng thái kết hợp từ AiLiveStateManager
    const liveState = await AiLiveStateManager.getLiveState(isRunning, pid);

    return ApiResponse.success(liveState);
  } catch (error: any) {
    const authErr = RoleGuard.toErrorResponse(error);
    if (authErr) return authErr;
    return ApiResponse.success({
      online: false,
      pid: null,
      serviceName: 'DriverLinkerAI - Edge Vision DMS',
      deviceCode: '',
      vehiclePlate: AiLiveStateManager.getVehiclePlate() || '',
      latestTelemetry: null,
      latestAlert: null,
      latestEvidenceUrl: null,
      error: error?.message || 'Không thể kiểm tra tiến trình AI',
      lastSyncTime: new Date().toISOString()
    });
  }
}
