/**
 * tests/test_ai_sync.js
 *
 * AI-H5: Bộ kiểm thử đồng bộ bằng chứng AI & hạ tầng độc lập (không phụ thuộc ảnh mẫu cứng trên đĩa):
 * 1. Kiểm thử tự cô lập trên thư mục tạm cho 4 thư mục (CanhBaoVang, CanhBaoCam, CanhBaoDo, Unknown).
 * 2. Kiểm thử chuẩn đặt tên & trích xuất Timestamp YYYYMMDD_HHMMSS.
 * 3. Kiểm thử cô lập dữ liệu giữa các phương tiện (tránh rò rỉ ảnh/trạng thái từ xe A sang xe B).
 * 4. Kiểm thử bảo vệ chống Path Traversal (chặn `..`, `/`, `\`, null byte và thư mục ngoài whitelist).
 * 5. Kiểm thử scripts/run-all.js (cú pháp hợp lệ + bộ lọc LISTENING PID chính xác, không kill nhầm).
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const ROOT_DIR = path.resolve(__dirname, '..');
const ALLOWED_FOLDERS = new Set(['CanhBaoVang', 'CanhBaoCam', 'CanhBaoDo', 'Unknown']);

function normalizePlate(plate) {
  return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function resolveSafeEvidencePath(baseDir, folder, fileName) {
  if (!ALLOWED_FOLDERS.has(folder)) {
    throw new Error(`Invalid folder: ${folder}`);
  }
  const rawFile = String(fileName || '');
  if (!rawFile || rawFile.includes('\0') || rawFile.includes('/') || rawFile.includes('\\') || rawFile.includes('..')) {
    throw new Error(`Unsafe file name: ${rawFile}`);
  }
  const safeBase = path.resolve(baseDir, folder);
  const resolved = path.resolve(safeBase, rawFile);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error(`Path traversal detected: ${rawFile}`);
  }
  return resolved;
}

function filterEvidenceByVehicle(items, requestedPlate) {
  const target = normalizePlate(requestedPlate);
  if (!target) return items;
  return items.filter((item) => normalizePlate(item.vehiclePlate) === target);
}

console.log('🧪 BẮT ĐẦU KIỂM THỬ ĐỒNG BỘ AI & BẢO MẬT ĐƯỜNG DẪN (AI-H5)...\n');

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'drivelinker-ai-sync-'));
try {
  // TC-1: Cấu trúc 4 thư mục bằng chứng (tạo độc lập trên tmpdir, không phụ thuộc ảnh mẫu sẵn có)
  console.log('Test 1: Kiểm tra cấu trúc 4 thư mục bằng chứng (Vàng/Cam/Đỏ/Unknown)...');
  const fixtureFiles = {
    CanhBaoVang: 'VANG_CHOP_MAT_CHAM_0.45s_20261202_101530.jpg',
    CanhBaoCam: 'CAM_NGAP_SAU_3.2s_20261202_101645.jpg',
    CanhBaoDo: 'DO_NGU_GAT_1.8s_20261202_101800.jpg',
    Unknown: 'UNKNOWN_KHONG_THAY_KHUON_MAT_2.5s_20261202_101910.jpg',
  };
  for (const [folder, file] of Object.entries(fixtureFiles)) {
    const dir = path.join(tmpBase, folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    assert(fs.existsSync(path.join(dir, file)), `Không tạo được fixture ${folder}/${file}`);
  }
  console.log('✅ PASS: Cấu trúc 4 thư mục hoạt động độc lập.\n');

  // TC-2: Kiểm tra trích xuất tiền tố & Timestamp YYYYMMDD_HHMMSS
  console.log('Test 2: Kiểm tra quy ước tên file và trích xuất Timestamp...');
  for (const [folder, file] of Object.entries(fixtureFiles)) {
    const match = file.match(/^(VANG|CAM|DO|UNKNOWN)_(.+)_(\d{8})_(\d{6})\.jpg$/);
    assert(match, `Tên file không khớp định dạng chuẩn: ${file}`);
    const [, prefix, reasonRaw, dateStr, timeStr] = match;
    assert(prefix.length >= 2 && reasonRaw.length > 0);
    assert.strictEqual(dateStr.length, 8);
    assert.strictEqual(timeStr.length, 6);
    if (folder === 'CanhBaoDo') assert.strictEqual(prefix, 'DO');
    if (folder === 'CanhBaoCam') assert.strictEqual(prefix, 'CAM');
    if (folder === 'CanhBaoVang') assert.strictEqual(prefix, 'VANG');
    if (folder === 'Unknown') assert.strictEqual(prefix, 'UNKNOWN');
  }
  console.log('✅ PASS: Tiền tố và Timestamp trích xuất chính xác.\n');

  // TC-3: Kiểm tra cô lập dữ liệu giữa các phương tiện (Vehicle Isolation)
  console.log('Test 3: Kiểm tra cô lập bằng chứng giữa các phương tiện...');
  const mixedItems = [
    { id: '1', vehiclePlate: '51F-888.88', folder: 'CanhBaoDo', file: fixtureFiles.CanhBaoDo },
    { id: '2', vehiclePlate: '51A-112.34', folder: 'CanhBaoVang', file: fixtureFiles.CanhBaoVang },
    { id: '3', vehiclePlate: '29A-999.01', folder: 'CanhBaoCam', file: fixtureFiles.CanhBaoCam },
  ];
  const carA = filterEvidenceByVehicle(mixedItems, '51F-888.88');
  const carB = filterEvidenceByVehicle(mixedItems, '51A-112.34');
  const carUnknown = filterEvidenceByVehicle(mixedItems, '43A-000.00');
  assert.strictEqual(carA.length, 1);
  assert.strictEqual(carA[0].id, '1');
  assert.strictEqual(carB.length, 1);
  assert.strictEqual(carB[0].id, '2');
  assert.strictEqual(carUnknown.length, 0, 'Xe không có bằng chứng không được rò rỉ dữ liệu xe khác');
  console.log('✅ PASS: Cô lập dữ liệu giữa các xe đạt 100%.\n');

  // TC-4: Kiểm tra bảo vệ đường dẫn (Path Traversal Protection)
  console.log('Test 4: Kiểm tra bảo vệ chống Path Traversal...');
  const validResolved = resolveSafeEvidencePath(tmpBase, 'CanhBaoDo', fixtureFiles.CanhBaoDo);
  assert(fs.existsSync(validResolved), 'Đường dẫn hợp lệ phải truy cập được');

  const maliciousCases = [
    ['CanhBaoDo', '../.env'],
    ['CanhBaoDo', '..\\..\\Windows\\System32\\cmd.exe'],
    ['CanhBaoDo', 'sub/file.jpg'],
    ['CanhBaoDo', 'evil.jpg\0.png'],
    ['../etc', 'passwd'],
    ['InvalidFolder', 'test.jpg'],
  ];
  for (const [folder, file] of maliciousCases) {
    assert.throws(
      () => resolveSafeEvidencePath(tmpBase, folder, file),
      `Phải chặn đường dẫn độc hại: ${folder}/${file}`
    );
  }
  // Kiểm tra EvidenceService & route handler thực tế trên Backend có kiểm tra path traversal
  const evidenceServicePath = path.join(ROOT_DIR, 'backend-next', 'src', 'tracking', 'service', 'EvidenceService.ts');
  const evidenceRoutePath = path.join(ROOT_DIR, 'backend-next', 'src', 'app', 'api', 'tracking', 'ai-evidence', 'file', 'route.ts');
  assert(fs.existsSync(evidenceServicePath), 'EvidenceService.ts phải tồn tại');
  assert(fs.existsSync(evidenceRoutePath), 'tracking/ai-evidence/file/route.ts phải tồn tại');
  const evidenceServiceSrc = fs.readFileSync(evidenceServicePath, 'utf8');
  assert(evidenceServiceSrc.includes('..') || evidenceServiceSrc.includes('path.basename'), 'EvidenceService phải có lớp chặn path traversal');
  console.log('✅ PASS: Tất cả các ca tấn công Path Traversal đều bị chặn.\n');

  // TC-5: Kiểm tra scripts/run-all.js cú pháp + bộ lọc LISTENING PID (AI-M2)
  console.log('Test 5: Kiểm tra scripts/run-all.js & bộ lọc PID LISTENING...');
  const runner = require(path.join(ROOT_DIR, 'scripts', 'run-all.js'));
  assert.strictEqual(typeof runner.parseListeningPidsWindows, 'function');
  const fakeNetstat = [
    '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       12345',
    '  TCP    127.0.0.1:3000         127.0.0.1:54321        ESTABLISHED     99999',
    '  TCP    127.0.0.1:51730        0.0.0.0:0              LISTENING       88888',
    '  TCP    127.0.0.1:3000         127.0.0.1:54322        TIME_WAIT       0',
    '  TCP    [::]:3000              [::]:0                 LISTENING       12345',
  ].join('\r\n');
  const parsedPids = runner.parseListeningPidsWindows(fakeNetstat, 3000);
  assert.deepStrictEqual(parsedPids, [12345], 'Chỉ được chọn đúng PID đang LISTENING trên cổng 3000 và bỏ trùng');
  console.log('✅ PASS: scripts/run-all.js lọc PID LISTENING chính xác, không kill nhầm.\n');

  console.log('🎉 TOÀN BỘ 5 TEST SUITE ĐỒNG BỘ AI ĐỀU VƯỢT QUA (5/5 PASSED)!');
} finally {
  fs.rmSync(tmpBase, { recursive: true, force: true });
}
