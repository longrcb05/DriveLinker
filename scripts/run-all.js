/**
 * scripts/run-all.js
 * 
 * Bộ điều phối khởi chạy song song 3 chương trình độc lập:
 *   1. DriveLinker Backend (Next.js - Port 3000)
 *   2. DriveLinker Frontend (React Vite - Port 5173)
 *   3. DriverLinkerAI (Edge AI Python - Nhận diện camera & xử lý buồn ngủ)
 * 
 * NGUYÊN TẮC THIẾT KẾ:
 * - AI chạy dưới dạng tiến trình độc lập, không tích hợp nội bộ vào backend/frontend.
 * - Kiểm tra trùng lặp tiến trình: Nếu DriverLinkerAI đã đang chạy thì không spawn thêm để tránh tranh chấp camera.
 * - Cô lập lỗi: Nếu AI dừng hoặc không bật được camera, Backend và Frontend vẫn hoạt động bình thường.
 * - Đóng an toàn: Bắt tín hiệu SIGINT (Ctrl + C) để giải phóng camera và tắt các tiến trình con sạch sẽ.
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
      const psCommand = `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"name = 'python.exe'\\" | Select-Object ProcessId, CommandLine | ConvertTo-Json"`;
      const output = execSync(psCommand, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
      if (!output) return null;

      const processes = JSON.parse(output);
      const list = Array.isArray(processes) ? processes : [processes];
      for (const proc of list) {
        const cmd = (proc.CommandLine || '').toLowerCase();
        if (cmd.includes('driverlinkerai') || (cmd.includes('main.py') && cmd.includes('driverlinker'))) {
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
    // Nếu có lỗi khi kiểm tra (ví dụ quyền hạn hoặc không có process), mặc định trả về null để khởi chạy bình thường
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
  console.log('\n\x1b[33m[System] Đang đóng tất cả các tiến trình DriveLinker và DriverLinkerAI\x1b[0m');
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

  // 3. Kiểm tra tiến trình DriverLinkerAI trước khi spawn
  const existingAiPid = checkExistingAiProcess();
  if (existingAiPid) {
    console.log(`\x1b[33m[AI] Phát hiện DriverLinkerAI đã đang chạy với PID: ${existingAiPid}.\x1b[0m`);
    console.log(`\x1b[33m[AI] Giữ nguyên tiến trình hiện tại, không spawn trùng lặp để tránh xung đột camera.\x1b[0m`);
  } else {
    console.log(`\x1b[35m[AI] Chưa có tiến trình AI nào đang chạy. Tiến hành khởi chạy DriverLinkerAI\x1b[0m`);
    startService('AI', 'python', ['main.py'], AI_DIR, '\x1b[35m');
  }

  console.log('\x1b[36m[System] Cả 3 hệ thống đang hoạt động song song. Bấm Ctrl + C để dừng tất cả an toàn.\x1b[0m\n');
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
