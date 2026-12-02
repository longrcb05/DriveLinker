import { NextRequest } from 'next/server';
import { execSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

const globalForAiControl = globalThis as unknown as {
  __driverLinkerAiPid?: number | null;
  __aiOsProcessCache?: { isRunning: boolean; pid: number | null; checkedAt: number };
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveAiDirectory(): string | null {
  const candidates = [
    process.env.AI_DIR ? path.resolve(process.env.AI_DIR) : '',
    path.resolve(process.cwd(), '../DriverLinkerAI'),
    path.resolve(process.cwd(), 'DriverLinkerAI'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'main.py'))) {
      return dir;
    }
  }
  return null;
}

/**
 * Ưu tiên pythonw.exe trên Windows để khởi chạy hoàn toàn ẩn terminal,
 * chỉ hiện thẳng cửa sổ Camera khi mô hình tải xong.
 */
function resolvePythonExecutable(aiDir: string): string {
  if (process.env.AI_PYTHON_PATH && fs.existsSync(process.env.AI_PYTHON_PATH)) {
    return process.env.AI_PYTHON_PATH;
  }

  if (os.platform() === 'win32') {
    const venvWindowless = [
      path.join(aiDir, '.venv', 'Scripts', 'pythonw.exe'),
      path.join(aiDir, 'venv', 'Scripts', 'pythonw.exe'),
      path.resolve(aiDir, '..', '.venv', 'Scripts', 'pythonw.exe'),
    ];
    for (const candidate of venvWindowless) {
      if (fs.existsSync(candidate)) return candidate;
    }

    // Dò pythonw.exe hệ thống (cùng thư mục với python.exe)
    try {
      const found = execSync('where pythonw.exe', {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: 1500,
      })
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((p) => p && fs.existsSync(p));
      if (found) return found;
    } catch {
      // Fallback sang venv python.exe hoặc python
    }

    const venvConsole = [
      path.join(aiDir, '.venv', 'Scripts', 'python.exe'),
      path.join(aiDir, 'venv', 'Scripts', 'python.exe'),
      path.resolve(aiDir, '..', '.venv', 'Scripts', 'python.exe'),
    ];
    for (const candidate of venvConsole) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return 'pythonw';
  }

  const unixCandidates = [
    path.join(aiDir, '.venv', 'bin', 'python'),
    path.join(aiDir, 'venv', 'bin', 'python'),
    path.resolve(aiDir, '..', '.venv', 'bin', 'python'),
  ];
  for (const candidate of unixCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'python3';
}

function findRunningMainPyPids(): number[] {
  const pids = new Set<number>();
  try {
    if (os.platform() === 'win32') {
      const output = execSync(
        'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'python.exe\' OR Name=\'pythonw.exe\'\\" | Where-Object { $_.CommandLine -match \'main\\.py\' } | Select-Object -ExpandProperty ProcessId"',
        {
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'ignore'],
          timeout: 2500,
        }
      ).trim();
      for (const line of output.split(/\r?\n/)) {
        const parsed = parseInt(line.trim(), 10);
        if (!Number.isNaN(parsed) && parsed > 0) {
          pids.add(parsed);
        }
      }
    } else {
      const output = execSync('pgrep -f "DriverLinkerAI.*main.py"', {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: 2500,
      }).trim();
      for (const line of output.split(/\r?\n/)) {
        const parsed = parseInt(line.trim(), 10);
        if (!Number.isNaN(parsed) && parsed > 0) {
          pids.add(parsed);
        }
      }
    }
  } catch {
    // Không tìm thấy tiến trình đang chạy
  }
  return Array.from(pids);
}

function isPidAlive(pid: number | null): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * POST /api/ai/control
 * Body: { action: 'start' | 'stop' }
 * - start: Khởi chạy ẩn terminal (pythonw.exe + windowsHide: true), chờ mô hình nạp xong
 *   và bật thẳng cửa sổ Camera.
 * - stop: Đóng sạch tiến trình Camera (cả python.exe & pythonw.exe) và chuyển CAMERA OFFLINE ngay.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '').toLowerCase();
    const deviceCode =
      typeof body?.deviceCode === 'string' && body.deviceCode.trim()
        ? body.deviceCode.trim()
        : (process.env.LOCAL_AI_DEVICE_CODE || process.env.DEFAULT_DEVICE_CODE || 'PI-001');

    if (action !== 'start' && action !== 'stop') {
      return ApiResponse.error('Tham số action không hợp lệ (chỉ nhận "start" hoặc "stop").', 400);
    }

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    if (isCloudEnv) {
      return ApiResponse.success({
        online: action === 'start',
        mode: 'cloud',
        action,
        message:
          action === 'start'
            ? 'Đang ở môi trường Cloud — vui lòng mở trang Camera độc lập (/camera).'
            : 'Vui lòng tắt Camera trên tab/thiết bị đang mở (/camera).',
      });
    }

    if (action === 'start') {
      const existingPids = findRunningMainPyPids();
      if (existingPids.length > 0) {
        const activePid = existingPids[0];
        globalForAiControl.__driverLinkerAiPid = activePid;
        globalForAiControl.__aiOsProcessCache = { isRunning: true, pid: activePid, checkedAt: Date.now() };
        return ApiResponse.success({
          online: true,
          mode: 'local',
          pid: activePid,
          message: 'Camera đang hoạt động.',
        });
      }

      const aiDir = resolveAiDirectory();
      if (!aiDir) {
        return ApiResponse.error('Không tìm thấy thư mục DriverLinkerAI/main.py trên máy chủ.', 404);
      }

      // Reset mốc offline trước khi bật mới để nhận diện đúng thời điểm Camera gửi khung hình đầu tiên
      AiLiveStateManager.markOffline(deviceCode);

      const pythonBin = resolvePythonExecutable(aiDir);
      let logFd: number | null = null;
      try {
        logFd = fs.openSync(path.join(aiDir, '.camera_runtime.log'), 'a');
      } catch {
        logFd = null;
      }

      const child = spawn(pythonBin, ['main.py'], {
        cwd: aiDir,
        detached: true,
        stdio: logFd !== null ? ['ignore', logFd, logFd] : 'ignore',
        windowsHide: true,
      });
      child.unref();

      if (logFd !== null) {
        try {
          fs.closeSync(logFd);
        } catch {
          // Bỏ qua lỗi đóng fd
        }
      }

      const spawnedPid = child.pid ?? null;
      globalForAiControl.__driverLinkerAiPid = spawnedPid;
      globalForAiControl.__aiOsProcessCache = {
        isRunning: Boolean(spawnedPid),
        pid: spawnedPid,
        checkedAt: Date.now(),
      };

      // Chờ Camera nạp xong mô hình và sẵn sàng hiển thị (tối đa 18s), trả về ngay khi có nhịp đầu tiên
      const waitDeadline = Date.now() + 18_000;
      let ready = false;
      while (Date.now() < waitDeadline) {
        if (AiLiveStateManager.isTelemetryFresh(deviceCode)) {
          ready = true;
          break;
        }
        if (spawnedPid && !isPidAlive(spawnedPid)) {
          globalForAiControl.__driverLinkerAiPid = null;
          globalForAiControl.__aiOsProcessCache = { isRunning: false, pid: null, checkedAt: Date.now() };
          return ApiResponse.error(
            'Camera thoát bất thường khi khởi động. Vui lòng kiểm tra file DriverLinkerAI/.camera_runtime.log.',
            500
          );
        }
        await sleep(250);
      }

      globalForAiControl.__aiOsProcessCache = {
        isRunning: true,
        pid: spawnedPid,
        checkedAt: Date.now(),
      };

      return ApiResponse.success({
        online: true,
        ready,
        mode: 'local',
        pid: spawnedPid,
        message: ready ? 'Camera đã sẵn sàng.' : 'Camera đang hoàn tất khởi động.',
      });
    }

    // action === 'stop'
    const pidsToKill = new Set<number>(findRunningMainPyPids());
    if (globalForAiControl.__driverLinkerAiPid) {
      pidsToKill.add(globalForAiControl.__driverLinkerAiPid);
    }

    let stoppedCount = 0;
    for (const targetPid of Array.from(pidsToKill)) {
      try {
        if (os.platform() === 'win32') {
          execSync(`taskkill /PID ${targetPid} /T /F`, {
            stdio: ['ignore', 'ignore', 'ignore'],
            timeout: 3000,
          });
        } else {
          process.kill(targetPid, 'SIGTERM');
        }
        stoppedCount++;
      } catch {
        // Tiến trình có thể đã tự thoát trước đó
      }
    }

    globalForAiControl.__driverLinkerAiPid = null;
    globalForAiControl.__aiOsProcessCache = { isRunning: false, pid: null, checkedAt: Date.now() };
    AiLiveStateManager.markOffline(deviceCode);

    return ApiResponse.success({
      online: false,
      mode: 'local',
      stoppedCount,
      message: 'Đã tắt Camera thành công.',
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể điều khiển tiến trình Camera.');
  }
}
