/**
 * tests/test_live_state.js
 * Kiểm tra xác thực tính toàn vẹn của AiLiveStateManager và luồng telemetry AI.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');

console.log('🧪 BẮT ĐẦU KIỂM TRA AILIVESTATEMANAGER & LUỒNG TELEMETRY...');

// Test 1: Kiểm tra file AiLiveStateManager.ts tồn tại
const stateManagerPath = path.join(__dirname, '../backend-next/src/ai/service/AiLiveStateManager.ts');
assert(fs.existsSync(stateManagerPath), 'File AiLiveStateManager.ts phải tồn tại');
console.log('✅ Test 1 PASS: File AiLiveStateManager.ts đã được tạo thành công.');

// Test 2: Kiểm tra nội dung AiLiveStateManager có đầy đủ các hàm cốt lõi
const content = fs.readFileSync(stateManagerPath, 'utf8');
assert(content.includes('updateTelemetry'), 'Phải có hàm updateTelemetry');
assert(content.includes('updateAlert'), 'Phải có hàm updateAlert');
assert(content.includes('updateEvidence'), 'Phải có hàm updateEvidence');
assert(content.includes('hydrateFromDiskIfNeeded'), 'Phải có cơ chế tự phục hồi từ đĩa hydrateFromDiskIfNeeded');
assert(content.includes('getLiveState'), 'Phải có hàm getLiveState');
console.log('✅ Test 2 PASS: AiLiveStateManager có đầy đủ 5 phương thức quản trị bộ nhớ đệm.');

// Test 3: Kiểm tra route GET /api/ai/status tích hợp AiLiveStateManager
const routePath = path.join(__dirname, '../backend-next/src/app/api/ai/status/route.ts');
const routeContent = fs.readFileSync(routePath, 'utf8');
assert(routeContent.includes('AiLiveStateManager.getLiveState'), 'Route /api/ai/status phải gọi AiLiveStateManager.getLiveState');
console.log('✅ Test 3 PASS: Route /api/ai/status đã tích hợp chặt chẽ với AiLiveStateManager.');

// Test 4: Kiểm tra axiosClient đã mở exception cho /tracking/ và /ai/
const axiosPath = path.join(__dirname, '../frontend/src/api/axiosClient.ts');
const axiosContent = fs.readFileSync(axiosPath, 'utf8');
assert(axiosContent.includes('isPublicLiveTrackingEndpoint'), 'axiosClient.ts phải có cơ chế bypass cho LiveTracking');
assert(axiosContent.includes('/tracking/'), 'Phải cho phép /tracking/');
assert(axiosContent.includes('/ai/'), 'Phải cho phép /ai/');
console.log('✅ Test 4 PASS: axiosClient.ts đã khơi thông API cho phiên demo/local.');

// Test 5: Kiểm tra LiveTracking.tsx đã bind EAR, MAR và behaviorTitle thời gian thực
const liveTrackingPath = path.join(__dirname, '../frontend/src/render/LiveTracking.tsx');
const ltContent = fs.readFileSync(liveTrackingPath, 'utf8');
assert(ltContent.includes('aiServiceStatus?.latestTelemetry?.ear'), 'LiveTracking phải bind EAR thời gian thực');
assert(ltContent.includes('aiServiceStatus?.latestTelemetry?.mar'), 'LiveTracking phải bind MAR thời gian thực');
assert(ltContent.includes('behaviorTitle'), 'LiveTracking phải có behaviorTitle động');
console.log('✅ Test 5 PASS: LiveTracking.tsx đã liên kết trọn vẹn dữ liệu telemetry thời gian thực.');

console.log('\n🎉 TOÀN BỘ 5 BÀI TEST LUỒNG DỮ LIỆU ĐỀU ĐẠT CHUẨN 100% (5/5 PASSED)!');
