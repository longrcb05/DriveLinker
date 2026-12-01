import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import { execSync } from 'child_process';
import os from 'os';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * GET /api/ai/status
 * Kiểm tra trạng thái hoạt động thực tế của tiến trình DriverLinkerAI (Online / Offline)
 * kết hợp với bộ nhớ đệm trạng thái thời gian thực (Telemetry, Alert, Evidence)
 * để hiển thị trực tiếp và liên tục trên giao diện LiveTracking.
 */
export async function GET(request: NextRequest) {
  try {
    let isRunning = false;
    let pid: number | null = null;

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    if (AiLiveStateManager.isTelemetryFresh()) {
      isRunning = true;
    } else if (!isCloudEnv && os.platform() === 'win32') {
      try {
        const output = execSync('tasklist /FI "IMAGENAME eq python.exe" /NH /FO CSV', {
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'ignore'],
          timeout: 1200,
        }).trim();
        if (output && output.toLowerCase().includes('python.exe')) {
          isRunning = true;
          const firstLine = output.split(/\r?\n/)[0];
          const match = firstLine.match(/"python\.exe","(\d+)"/i);
          if (match) pid = parseInt(match[1], 10);
        }
      } catch (err) {
        // Bỏ qua lỗi nếu tasklist gặp trục trặc
      }
    } else if (!isCloudEnv) {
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

    // Truy xuất trạng thái kết hợp từ AiLiveStateManager
    const liveState = await AiLiveStateManager.getLiveState(isRunning, pid);

    return ApiResponse.success(liveState);
  } catch (error: any) {
    return ApiResponse.success({
      online: false,
      pid: null,
      serviceName: 'DriverLinkerAI - Edge Vision DMS',
      deviceCode: 'PI-001',
      vehiclePlate: '43A-112.22',
      latestTelemetry: null,
      latestAlert: null,
      latestEvidenceUrl: null,
      error: error?.message || 'Không thể kiểm tra tiến trình AI',
      lastSyncTime: new Date().toISOString()
    });
  }
}
