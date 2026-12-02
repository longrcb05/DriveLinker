/**
 * scripts/run-all.js
 *
 * Bộ điều phối khởi chạy song song hệ thống web DriveLinker:
 *   1. DriveLinker Backend (Next.js - Port 3000)
 *   2. DriveLinker Frontend (React Vite - Port 5173)
 *
 * AI-M2:
 * - freePortIfBusy() chỉ giải phóng tiến trình đang ở trạng thái LISTENING trên đúng cổng, không kill nhầm PID,
 *   và chờ bất đồng bộ (không dùng busy-wait chặn event loop).
 * - startService() spawn không truyền shell: true cùng mảng args, loại bỏ hoàn toàn cảnh báo Node.js DEP0190.
 */

const { spawn, execSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend-next');
const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Tự động nạp biến môi trường từ backend-next/.env nếu có
const envPath = path.join(BACKEND_DIR, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const idx = trimmed.indexOf('=');
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  });
}

const activeChildren = [];

function checkExistingAiProcess() {
  try {
    if (os.platform() === 'win32') {
      const psCommand = `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name = 'python.exe' OR Name = 'pythonw.exe'\\" | Select-Object ProcessId, CommandLine | ConvertTo-Json"`;
      const output = execSync(psCommand, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
      if (!output) return null;

      const processes = JSON.parse(output);
      const list = Array.isArray(processes) ? processes : [processes];
      for (const proc of list) {
        const cmd = (proc.CommandLine || '').toLowerCase();
        if (cmd.includes('driverlinkerai') || cmd.includes('main.py')) {
          return proc.ProcessId;
        }
      }
    } else {
      const output = execSync('pgrep -f "DriverLinkerAI.*main.py"', {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      }).trim();
      if (output) {
        const pid = parseInt(output.split('\n')[0], 10);
        if (!Number.isNaN(pid)) return pid;
      }
    }
  } catch {
    // Bỏ qua khi không có tiến trình Python nào khớp
  }
  return null;
}

/**
 * Khởi chạy tiến trình con không gây cảnh báo DEP0190 (không dùng shell: true kèm mảng args).
 */
function startService(name, command, args, cwd, colorCode) {
  const isWindows = os.platform() === 'win32';
  console.log(`${colorCode}[${name}] Đang khởi động tại thư mục: ${cwd} \x1b[0m`);

  let spawnBin = command;
  let spawnArgs = args;
  if (isWindows && (command === 'npm' || command === 'npx')) {
    spawnBin = process.env.ComSpec || 'cmd.exe';
    spawnArgs = ['/d', '/s', '/c', `${command}.cmd`, ...args];
  }

  const child = spawn(spawnBin, spawnArgs, {
    cwd,
    shell: false,
    windowsHide: false,
    env: { ...process.env, FORCE_COLOR: '1' },
    stdio: ['inherit', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (data) => {
    data
      .toString()
      .split(/\r?\n/)
      .forEach((line) => {
        if (line.trim()) {
          console.log(`${colorCode}[${name}]\x1b[0m ${line}`);
        }
      });
  });

  child.stderr.on('data', (data) => {
    data
      .toString()
      .split(/\r?\n/)
      .forEach((line) => {
        if (line.trim()) {
          console.error(`${colorCode}[${name} ERR]\x1b[0m ${line}`);
        }
      });
  });

  child.on('close', (code) => {
    console.log(`${colorCode}[${name}] Tiến trình đã kết thúc với mã thoát: ${code}\x1b[0m`);
  });

  child.on('error', (err) => {
    console.error(`${colorCode}[${name} LỖI]\x1b[0m Không thể khởi động: ${err.message}`);
  });

  activeChildren.push({ name, process: child });
  return child;
}

function cleanupAllProcesses() {
  console.log('\n\x1b[33m[System] Đang đóng Backend, Frontend và Camera (nếu đang mở)...\x1b[0m');
  activeChildren.forEach(({ name, process: child }) => {
    try {
      if (child && !child.killed && child.pid) {
        if (os.platform() === 'win32') {
          execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
        } else {
          child.kill('SIGINT');
        }
        console.log(`\x1b[32m[System] Đã dừng tiến trình ${name} an toàn.\x1b[0m`);
      }
    } catch {
      // Bỏ qua nếu tiến trình đã tự kết thúc
    }
  });

  const runningCamPid = checkExistingAiProcess();
  if (runningCamPid) {
    try {
      if (os.platform() === 'win32') {
        execSync(`taskkill /pid ${runningCamPid} /T /F`, { stdio: 'ignore' });
      } else {
        process.kill(runningCamPid, 'SIGTERM');
      }
      console.log(`\x1b[32m[System] Đã đóng tiến trình Camera (PID: ${runningCamPid}) an toàn.\x1b[0m`);
    } catch {
      // Bỏ qua nếu đã thoát
    }
  }
  process.exit(0);
}

process.on('SIGINT', cleanupAllProcesses);
process.on('SIGTERM', cleanupAllProcesses);

/**
 * Lọc chính xác các PID đang ở trạng thái LISTENING trên đúng cổng (tránh kill nhầm TIME_WAIT/ESTABLISHED).
 */
function parseListeningPidsWindows(netstatOutput, port) {
  const pids = new Set();
  const portSuffix = `:${port}`;
  for (const rawLine of String(netstatOutput || '').split(/\r?\n/)) {
    const parts = rawLine.trim().split(/\s+/);
    // Định dạng TCP: Proto | LocalAddress | ForeignAddress | State | PID
    if (parts.length < 5) continue;
    const proto = parts[0].toUpperCase();
    const localAddr = parts[1];
    const state = parts[3].toUpperCase();
    const pid = parseInt(parts[4], 10);
    if (
      proto === 'TCP' &&
      localAddr.endsWith(portSuffix) &&
      state === 'LISTENING' &&
      !Number.isNaN(pid) &&
      pid !== process.pid &&
      pid > 4
    ) {
      pids.add(pid);
    }
  }
  return Array.from(pids);
}

async function freePortIfBusy(port) {
  try {
    if (os.platform() === 'win32') {
      const output = execSync('netstat -ano -p tcp', {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const pids = parseListeningPidsWindows(output, port);
      let killedAny = false;
      for (const pid of pids) {
        try {
          execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
          console.log(`\x1b[33m[System] Đã giải phóng cổng ${port} từ tiến trình LISTENING (PID: ${pid}).\x1b[0m`);
          killedAny = true;
        } catch {
          // Bỏ qua nếu tiến trình vừa tự dừng
        }
      }
      if (killedAny) {
        await sleep(600);
      }
    } else {
      const output = execSync(`lsof -tiTCP:${port} -sTCP:LISTEN`, {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      }).trim();
      if (output) {
        const pids = new Set(
          output
            .split(/\s+/)
            .map((s) => parseInt(s, 10))
            .filter((pid) => !Number.isNaN(pid) && pid !== process.pid && pid > 1)
        );
        let killedAny = false;
        for (const pid of pids) {
          try {
            process.kill(pid, 'SIGTERM');
            killedAny = true;
          } catch {
            // Bỏ qua
          }
        }
        if (killedAny) {
          await sleep(600);
        }
      }
    }
  } catch {
    // Cổng đang trống
  }
}

async function main() {
  console.log('\x1b[36m========================================================================\x1b[0m');
  console.log('\x1b[36m ĐANG KHỞI ĐỘNG HỆ THỐNG DRIVELINKER\x1b[0m');
  console.log('\x1b[36m========================================================================\x1b[0m');

  await freePortIfBusy(3000);
  await freePortIfBusy(5173);

  startService('Backend', 'npm', ['run', 'dev'], BACKEND_DIR, '\x1b[34m');
  startService('Frontend', 'npm', ['run', 'dev'], FRONTEND_DIR, '\x1b[32m');

  console.log('\x1b[33m[Camera] Chế độ bật/tắt theo yêu cầu: Camera chưa tự động khởi chạy.\x1b[0m');
  console.log('\x1b[33m[Camera] Nhấn nút "Bật Camera / Tắt Camera" trên trang Theo dõi (/tracking) khi cần demo.\x1b[0m');
  console.log('\x1b[36m[System] Backend (3000) + Frontend (5173) đang chạy song song. Bấm Ctrl + C để dừng toàn bộ an toàn.\x1b[0m\n');
}

module.exports = {
  checkExistingAiProcess,
  startService,
  cleanupAllProcesses,
  parseListeningPidsWindows,
  freePortIfBusy,
  main,
};

if (require.main === module) {
  main().catch((err) => {
    console.error('[System Fatal Error]:', err);
    cleanupAllProcesses();
  });
}
