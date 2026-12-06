/**
 * tests/test_live_state.js
 *
 * AI-H5: Kiểm thử hành vi thực tế của trạng thái AI Live (state machine + API live nếu server đang chạy)
 * thay vì chỉ kiểm tra sự tồn tại của chuỗi tĩnh trong source code.
 */

const assert = require('assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const ts = require(path.join(__dirname, '../backend-next/node_modules/typescript'));

const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Nạp trực tiếp AiLiveStateManager.ts bằng TypeScript transpile + mock Prisma nhẹ
 * để chạy unit test thực tế các chuyển đổi trạng thái SAFE -> YELLOW -> ORANGE -> RED -> OFFLINE.
 */
function loadRealAiLiveStateManager() {
  const filePath = path.join(ROOT_DIR, 'backend-next', 'src', 'ai', 'service', 'AiLiveStateManager.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mockPrisma = {
    aiLiveState: {
      upsert: async () => null,
      findUnique: async () => null,
    },
  };

  const customRequire = (specifier) => {
    if (specifier === '@/lib/prisma') return { __esModule: true, default: mockPrisma };
    return require(specifier);
  };

  const moduleObj = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled);
  fn(customRequire, moduleObj, moduleObj.exports, filePath, path.dirname(filePath));
  return moduleObj.exports.default;
}

function probeLocalHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/ai/status', timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ reachable: true, statusCode: res.statusCode, json: JSON.parse(body) });
        } catch {
          resolve({ reachable: true, statusCode: res.statusCode, json: null });
        }
      });
    });
    req.on('error', () => resolve({ reachable: false }));
    req.on('timeout', () => { req.destroy(); resolve({ reachable: false }); });
  });
}

(async () => {
  console.log('🧪 BẮT ĐẦU KIỂM THỬ HÀNH VI THỰC TẾ AILIVESTATEMANAGER & API (AI-H5)...\n');

  const manager = loadRealAiLiveStateManager();
  assert(manager && typeof manager.updateTelemetry === 'function', 'Không nạp được AiLiveStateManager thực tế');

  const TEST_DEVICE_CODE = 'PI-001';
  const TEST_VEHICLE_PLATE = '51F-888.88';
  const DEVICE_OPTS = { deviceCode: TEST_DEVICE_CODE, vehiclePlate: TEST_VEHICLE_PLATE };

  // Test 0: Thiếu deviceCode phải trả về trạng thái offline an toàn (không rò rỉ dữ liệu liên thiết bị)
  console.log('Test 0: Kiểm thử cô lập thiết bị khi thiếu options.deviceCode...');
  const isolatedState = await manager.getLiveState(true, 1001);
  assert.strictEqual(isolatedState.online, false);
  assert.strictEqual(isolatedState.liveAlertLevel, 'SAFE');
  console.log('✅ Test 0 PASS: Thiếu options.deviceCode trả về trạng thái cô lập offline an toàn.\n');

  // Test 1: Cập nhật biển số động & telemetry SAFE theo đúng API đa thiết bị
  console.log('Test 1: Chuyển trạng thái SAFE + đồng bộ biển số xe động...');
  manager.updateTelemetry(
    {
      drowsinessScore: 10,
      eyeStatus: 'OPEN',
      headPoseStatus: 'NORMAL',
      ear: 0.31,
      mar: 0.14,
      fps: 29.4,
      alertLevel: 'SAFE',
      vehiclePlate: TEST_VEHICLE_PLATE,
      deviceCode: TEST_DEVICE_CODE,
    },
    DEVICE_OPTS
  );
  let state = await manager.getLiveState(true, 1001, DEVICE_OPTS);
  assert.strictEqual(state.online, true);
  assert.strictEqual(state.deviceCode, TEST_DEVICE_CODE);
  assert.strictEqual(state.vehiclePlate, TEST_VEHICLE_PLATE);
  assert.strictEqual(state.liveAlertLevel, 'SAFE');
  assert.strictEqual(state.latestTelemetry.ear, 0.31);
  assert.strictEqual(state.latestTelemetry.mar, 0.14);
  assert.strictEqual(state.latestTelemetry.fps, 29);
  console.log('✅ Test 1 PASS: Telemetry SAFE và biển số động cập nhật chính xác.\n');

  // Test 2: Nâng cấp cảnh báo YELLOW -> ORANGE -> RED
  console.log('Test 2: Kiểm thử thang mức độ YELLOW -> ORANGE -> RED...');
  manager.updateTelemetry(
    { drowsinessScore: 60, eyeStatus: 'OPEN', headPoseStatus: 'NORMAL', alertLevel: 'YELLOW', ear: 0.24, deviceCode: TEST_DEVICE_CODE },
    DEVICE_OPTS
  );
  assert.strictEqual((await manager.getLiveState(true, 1001, DEVICE_OPTS)).liveAlertLevel, 'YELLOW');

  manager.updateTelemetry(
    { drowsinessScore: 80, eyeStatus: 'OPEN', headPoseStatus: 'NORMAL', alertLevel: 'ORANGE', mar: 0.88, deviceCode: TEST_DEVICE_CODE },
    DEVICE_OPTS
  );
  assert.strictEqual((await manager.getLiveState(true, 1001, DEVICE_OPTS)).liveAlertLevel, 'ORANGE');

  manager.updateAlert(
    {
      eventId: 'ALT-TEST-RED-01',
      alertType: 'DROWSINESS',
      severityLevel: 'CRITICAL',
      drowsinessScore: 100,
      reason: 'NGU GAT (1.8s)',
      folder: 'CanhBaoDo',
      ear: 0.11,
      mar: 0.16,
      deviceCode: TEST_DEVICE_CODE,
      vehiclePlate: TEST_VEHICLE_PLATE,
    },
    DEVICE_OPTS
  );
  manager.updateTelemetry(
    { drowsinessScore: 100, eyeStatus: 'CLOSED', headPoseStatus: 'DROPPED', alertLevel: 'RED', ear: 0.11, deviceCode: TEST_DEVICE_CODE },
    DEVICE_OPTS
  );
  state = await manager.getLiveState(true, 1001, DEVICE_OPTS);
  assert.strictEqual(state.liveAlertLevel, 'RED');
  assert.strictEqual(state.latestAlert.severityLevel, 'CRITICAL');
  assert.strictEqual(state.latestAlert.folder, 'CanhBaoDo');
  console.log('✅ Test 2 PASS: Các mức YELLOW / ORANGE / RED đồng bộ chuẩn xác.\n');

  // Test 3: Cập nhật URL ảnh bằng chứng & giữ đúng URL
  console.log('Test 3: Kiểm thử updateEvidence...');
  const evUrl = '/api/tracking/ai-evidence/file?folder=CanhBaoDo&file=DO_NGU_GAT_1.8s_20261202_101800.jpg';
  manager.updateEvidence(evUrl, DEVICE_OPTS);
  state = await manager.getLiveState(true, 1001, DEVICE_OPTS);
  assert.strictEqual(state.latestEvidenceUrl, evUrl);
  console.log('✅ Test 3 PASS: latestEvidenceUrl đồng bộ đúng.\n');

  // Test 4: Kiểm thử markOffline đưa trạng thái về OFFLINE an toàn
  console.log('Test 4: Kiểm thử markOffline...');
  if (typeof manager.markOffline === 'function') {
    manager.markOffline(TEST_DEVICE_CODE);
    state = await manager.getLiveState(false, null, DEVICE_OPTS);
    assert.strictEqual(state.online, false);
    console.log('✅ Test 4 PASS: markOffline chuyển trạng thái về offline chính xác.\n');
  } else {
    throw new Error('AiLiveStateManager thiếu phương thức markOffline()');
  }

  // Test 5: Kiểm thử trực tiếp API GET /api/ai/status nếu Backend đang chạy trên port 3000
  console.log('Test 5: Kiểm thử API GET /api/ai/status (nếu Backend local đang chạy)...');
  const probe = await probeLocalHealth(3000);
  if (probe.reachable) {
    assert(
      probe.statusCode === 200 || probe.statusCode === 401,
      `Expected 200 or 401 (auth-protected) from /api/ai/status, got ${probe.statusCode}`
    );
    if (probe.statusCode === 200) {
      assert(probe.json && probe.json.success === true && probe.json.data, 'Phản hồi /api/ai/status phải đúng schema ApiResponse');
      console.log('✅ Test 5 PASS: API thật /api/ai/status phản hồi 200 OK đúng cấu trúc.\n');
    } else {
      console.log('✅ Test 5 PASS: API thật /api/ai/status đang hoạt động và bảo vệ xác thực đúng chuẩn (401).\n');
    }
  } else {
    console.log('ℹ️ Test 5 SKIP-LIVE (Backend local port 3000 chưa bật) — đã xác thực hành vi trực tiếp trên AiLiveStateManager.\n');
  }

  console.log('🎉 TOÀN BỘ BÀI KIỂM THỬ HÀNH VI AILIVESTATEMANAGER ĐẠT CHUẨN 100%!');
})().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
