import { execSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AppError } from '@/common/errors/ApiErrorHandler';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

const globalForAiProcess = globalThis as unknown as {
  __driverLinkerAiPid?: number | null;
  __aiOsProcessCache?: { isRunning: boolean; pid: number | null; checkedAt: number };
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getOsProcessCache() {
  if (!globalForAiProcess.__aiOsProcessCache) {
    globalForAiProcess.__aiOsProcessCache = { isRunning: false, pid: null, checkedAt: 0 };
  }
  return globalForAiProcess.__aiOsProcessCache;
}

function setOsProcessCache(isRunning: boolean, pid: number | null) {
  globalForAiProcess.__aiOsProcessCache = {
    isRunning,
    pid,
    checkedAt: Date.now(),
  };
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
 * Ưu tiên pythonw.exe trên Windows để khởi chạy ẩn terminal,
 * chỉ hiện cửa sổ Camera khi mô hình tải xong.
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
      // Fallback sang venv python.exe hoặc pythonw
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
        if (!Number.isNaN(parsed) && parsed > 0) pids.add(parsed);
      }
    } else {
      const output = execSync('pgrep -f "DriverLinkerAI.*main.py"', {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
        timeout: 2500,
      }).trim();
      for (const line of output.split(/\r?\n/)) {
        const parsed = parseInt(line.trim(), 10);
        if (!Number.isNaN(parsed) && parsed > 0) pids.add(parsed);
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
 * Service quản lý tiến trình DriverLinkerAI cục bộ (start/stop/status).
 */
export class AiProcessService {
  /**
   * Lấy trạng thái tiến trình Camera AI cục bộ (local Python) đang lưu trong bộ nhớ cache.
   */
  static getCachedLocalStatus(): { isRunning: boolean; pid: number | null } {
    const cached = getOsProcessCache();
    if (Date.now() - cached.checkedAt < 4000) {
      return { isRunning: cached.isRunning, pid: cached.pid };
    }

    const pids = findRunningMainPyPids();
    const isRunning = pids.length > 0;
    const pid = pids[0] ?? null;
    setOsProcessCache(isRunning, pid);
    return { isRunning, pid };
  }

  /**
   * Khởi chạy tiến trình Python DriverLinkerAI cục bộ (local) gắn với mã thiết bị deviceCode.
   */
  static async startLocalCamera(deviceCode: string) {
    const existingPids = findRunningMainPyPids();
    if (existingPids.length > 0) {
      const activePid = existingPids[0];
      globalForAiProcess.__driverLinkerAiPid = activePid;
      setOsProcessCache(true, activePid);
      return {
        online: true,
        mode: 'local',
        pid: activePid,
        message: 'Camera đang hoạt động.',
      };
    }

    const aiDir = resolveAiDirectory();
    if (!aiDir) {
      throw new AppError('Không tìm thấy thư mục DriverLinkerAI/main.py trên máy chủ.', 404);
    }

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
    globalForAiProcess.__driverLinkerAiPid = spawnedPid;
    setOsProcessCache(Boolean(spawnedPid), spawnedPid);

    const waitDeadline = Date.now() + 18_000;
    let ready = false;
    while (Date.now() < waitDeadline) {
      if (AiLiveStateManager.isTelemetryFresh(deviceCode)) {
        ready = true;
        break;
      }
      if (spawnedPid && !isPidAlive(spawnedPid)) {
        globalForAiProcess.__driverLinkerAiPid = null;
        setOsProcessCache(false, null);
        throw new AppError(
          'Camera thoát bất thường khi khởi động. Vui lòng kiểm tra file DriverLinkerAI/.camera_runtime.log.',
          500
        );
      }
      await sleep(250);
    }

    setOsProcessCache(true, spawnedPid);

    return {
      online: true,
      ready,
      mode: 'local',
      pid: spawnedPid,
      message: ready ? 'Camera đã sẵn sàng.' : 'Camera đang hoàn tất khởi động.',
    };
  }

  /**
   * Dừng tiến trình Python DriverLinkerAI cục bộ đang chạy theo deviceCode.
   */
  static stopLocalCamera(deviceCode: string) {
    const pidsToKill = new Set<number>(findRunningMainPyPids());
    if (globalForAiProcess.__driverLinkerAiPid) {
      pidsToKill.add(globalForAiProcess.__driverLinkerAiPid);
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

    globalForAiProcess.__driverLinkerAiPid = null;
    setOsProcessCache(false, null);
    AiLiveStateManager.markOffline(deviceCode);

    return {
      online: false,
      mode: 'local',
      stoppedCount,
      message: 'Đã tắt Camera thành công.',
    };
  }
}

export default AiProcessService;
