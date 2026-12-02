/**
 * scripts/run-all.js
 * 
 * Bộ điều phối khởi chạy song song hệ thống web DriveLinker:
 *   1. DriveLinker Backend (Next.js - Port 3000)
 *   2. DriveLinker Frontend (React Vite - Port 5173)
 * 
 * Camera (DriverLinkerAI) được giữ ở chế độ bật/tắt theo yêu cầu thông qua nút
 * "Bật Camera / Tắt Camera" trên giao diện Theo dõi (/tracking).
 * Khi nhấn Ctrl + C sẽ tự động dọn dẹp sạch cả Backend, Frontend và Camera nếu đang mở.
 */

const { spawn, execSync } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

// Đường dẫn gốc của toàn bộ dự án
const ROOT_DIR = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend-next');
const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');
const AI_DIR = path.join(ROOT_DIR, 'DriverLinkerAI');

// Tự động nạp biến môi trường từ backend-next/.env nếu có để đảm bảo Next.js và Prisma nhận diện đầy đủ DATABASE_URL
const envPath = path.join(BACKEND_DIR, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split(/\r?\n/).forEach(line => {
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

// Danh sách các tiến trình con được quản lý
const activeChildren = [];

/**
 * Kiểm tra xem tiến trình Python của DriverLinkerAI đã đang hoạt động trên hệ thống hay chưa.
 * 
 * Thuật toán:
 * 1. Trên Windows: Sử dụng PowerShell để truy vấn danh sách process có tên python.exe và kiểm tra CommandLine chứa 'DriverLinkerAI' hoặc 'main.py'.
 * 2. Trên Unix/Linux/macOS: Sử dụng lệnh pgrep -f để tìm kiếm tiến trình python đang chạy main.py.
 * 3. Nếu tìm thấy PID hợp lệ, trả về PID đó để bỏ qua việc khởi động lại, tránh lỗi "Camera device already in use".
 * 
 * @returns {number|null} PID của tiến trình nếu đang chạy, ngược lại trả về null.
 */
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
      const output = execSync(`pgrep -f "DriverLinkerAI.*main.py"`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
      if (output) {
        const pid = parseInt(output.split('\n')[0], 10);
        if (!isNaN(pid)) return pid;
      }
    }
  } catch (err) {
    // Nếu có lỗi khi kiểm tra, mặc định trả về null
  }
  return null;
}

/**
 * Khởi chạy một tiến trình con với tiền tố log trực quan và quản lý vòng đời.
 * 
 * @param {string} name - Tên đại diện cho tiến trình (ví dụ: 'Backend', 'Frontend', 'AI')
 * @param {string} command - Lệnh thực thi (ví dụ: 'npm', 'python')
 * @param {string[]} args - Danh sách tham số dòng lệnh
 * @param {string} cwd - Thư mục làm việc của tiến trình
 * @param {string} colorCode - Mã màu ANSI để làm nổi bật log trong console
 * @returns {import('child_process').ChildProcess} Đối tượng tiến trình con
 */
function startService(name, command, args, cwd, colorCode) {
  const isWindows = os.platform() === 'win32';
  // Trên Windows, các lệnh npm thường là npm.cmd
  const actualCmd = isWindows && command === 'npm' ? 'npm.cmd' : command;

  console.log(`${colorCode}[${name}] Đang khởi động tại thư mục: ${cwd} \x1b[0m`);

  const child = spawn(actualCmd, args, {
    cwd,
    shell: true,
    env: { ...process.env, FORCE_COLOR: '1' },
    stdio: ['inherit', 'pipe', 'pipe']
  });

  child.stdout.on('data', (data) => {
    const lines = data.toString().split(/\r?\n/);
    lines.forEach(line => {
      if (line.trim()) {
        console.log(`${colorCode}[${name}]\x1b[0m ${line}`);
      }
    });
  });

  child.stderr.on('data', (data) => {
    const lines = data.toString().split(/\r?\n/);
    lines.forEach(line => {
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

/**
 * Dọn dẹp và dừng an toàn tất cả các tiến trình con khi nhận tín hiệu kết thúc từ người dùng.
 */
function cleanupAllProcesses() {
  console.log('\n\x1b[33m[System] Đang đóng Backend, Frontend và Camera (nếu đang mở)...\x1b[0m');
  activeChildren.forEach(({ name, process: child }) => {
    try {
      if (child && !child.killed) {
        if (os.platform() === 'win32') {
          // Trên Windows, dùng taskkill với cờ /T để diệt toàn bộ cây tiến trình con
          execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
        } else {
          child.kill('SIGINT');
        }
        console.log(`\x1b[32m[System] Đã dừng tiến trình ${name} an toàn.\x1b[0m`);
      }
    } catch (e) {
      // Bỏ qua lỗi nếu tiến trình đã tự kết thúc trước đó
    }
  });

  // Đóng thêm tiến trình Camera nếu người dùng đã bấm nút Bật Camera trên web trong lúc chạy
  const runningCamPid = checkExistingAiProcess();
  if (runningCamPid) {
    try {
      if (os.platform() === 'win32') {
        execSync(`taskkill /pid ${runningCamPid} /T /F`, { stdio: 'ignore' });
      } else {
        process.kill(runningCamPid, 'SIGTERM');
      }
      console.log(`\x1b[32m[System] Đã đóng tiến trình Camera (PID: ${runningCamPid}) an toàn.\x1b[0m`);
    } catch (e) {
      // Bỏ qua nếu đã thoát
    }
  }
  process.exit(0);
}

// Lắng nghe các tín hiệu dừng từ hệ thống và bàn phím (Ctrl+C)
process.on('SIGINT', cleanupAllProcesses);
process.on('SIGTERM', cleanupAllProcesses);

/**
 * Giải phóng cổng mạng nếu còn tiến trình treo từ lần chạy trước (ví dụ cổng 3000 của Next.js hoặc 5173 của Vite).
 */
function freePortIfBusy(port) {
  try {
    if (os.platform() === 'win32') {
      const output = execSync(`netstat -ano | findstr /R /C:":${port} "`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
      if (output) {
        let killedAny = false;
        const lines = output.split(/\r?\n/);
        for (const line of lines) {
          const parts = line.trim().split(/\s+/);
          const pid = parseInt(parts[parts.length - 1], 10);
          if (!isNaN(pid) && pid !== process.pid && pid > 4) {
            try {
              execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
              console.log(`\x1b[33m[System] Đã giải phóng cổng ${port} từ tiến trình treo (PID: ${pid}).\x1b[0m`);
              killedAny = true;
            } catch (e) { }
          }
        }
        if (killedAny) {
          // Tạm dừng 600ms để hệ điều hành Windows giải phóng hoàn toàn socket mạng
          const end = Date.now() + 600;
          while (Date.now() < end) { }
        }
      }
    } else {
      try {
        const output = execSync(`lsof -ti :${port}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
        if (output) {
          const pids = output.split(/\s+/);
          for (const pidStr of pids) {
            const pid = parseInt(pidStr, 10);
            if (!isNaN(pid) && pid !== process.pid) {
              execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
            }
          }
        }
      } catch (e) { }
    }
  } catch (err) { }
}

/**
 * Hàm điều phối chính thực hiện khởi chạy theo thứ tự hợp lý:
 * Bước 1: Giải phóng cổng mạng 3000 & 5173 nếu có tiến trình chạy ngầm từ trước.
 * Bước 2: Khởi động Backend (cung cấp API cho Frontend và IoT).
 * Bước 3: Khởi động Frontend (giao diện người dùng Web).
 * Bước 4: Kiểm tra và khởi động DriverLinkerAI.
 */
async function main() {
  console.log('\x1b[36m========================================================================\x1b[0m');
  console.log('\x1b[36m ĐANG KHỞI ĐỘNG HỆ THỐNG\x1b[0m');
  console.log('\x1b[36m========================================================================\x1b[0m');

  // Giải phóng trước các cổng tránh lỗi EADDRINUSE
  freePortIfBusy(3000);
  freePortIfBusy(5173);

  // 1. Khởi động DriveLinker Backend
  startService('Backend', 'npm', ['run', 'dev'], BACKEND_DIR, '\x1b[34m');

  // 2. Khởi động DriveLinker Frontend
  startService('Frontend', 'npm', ['run', 'dev'], FRONTEND_DIR, '\x1b[32m');

  // 3. Không tự động bật Camera khi chạy song song — điều khiển trực tiếp qua nút Bật/Tắt Camera trên giao diện
  console.log('\x1b[33m[Camera] Chế độ bật/tắt theo yêu cầu: Camera chưa tự động khởi chạy.\x1b[0m');
  console.log('\x1b[33m[Camera] Nhấn nút "Bật Camera / Tắt Camera" trên trang Theo dõi (/tracking) khi cần demo.\x1b[0m');

  console.log('\x1b[36m[System] Backend (3000) + Frontend (5173) đang chạy song song. Bấm Ctrl + C để dừng toàn bộ an toàn.\x1b[0m\n');
}

module.exports = {
  checkExistingAiProcess,
  startService,
  cleanupAllProcesses,
  main
};

if (require.main === module) {
  main().catch(err => {
    console.error('[System Fatal Error]:', err);
    cleanupAllProcesses();
  });
}
