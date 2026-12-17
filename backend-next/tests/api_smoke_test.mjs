/**
 * Bộ Smoke Test kiểm thử API tự động cho DriveLinker Backend (backend-next).
 * Bao phủ 4 nhóm luồng cốt lõi phục vụ báo cáo kiểm thử & bảo vệ đồ án:
 *   1. Đăng nhập, JWT, phân quyền & cô lập dữ liệu Multi-Tenant (CTA2026 vs CTB2026)
 *   2. Luồng Hợp đồng thuê xe (Tạo DRAFT -> Duyệt CONFIRMED -> Bàn giao ACTIVE -> Trả xe COMPLETED)
 *   3. Chặn quyền Camera AI theo gói dịch vụ (Cơ bản 403 vs Cao cấp) & Lưu cảnh báo AI + ảnh bằng chứng
 *   4. Core Admin (Đăng nhập ghi lastLoginAt, Tạo hóa đơn kèm ảnh minh chứng, Gạch nợ, Đồng bộ quá hạn)
 *
 * Cách chạy:
 *   node backend-next/tests/api_smoke_test.mjs
 *   BASE_URL=https://drivelinker-be.onrender.com node backend-next/tests/api_smoke_test.mjs
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

const results = [];

function record(name, passed, detail = '') {
  results.push({ name, passed, detail });
  const icon = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${icon} | ${name}${detail ? ` — ${detail}` : ''}`);
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, json };
}

// 1x1 transparent PNG Data URL cho test upload Cloudinary
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function main() {
  console.log(`\n🚀 Chạy bộ Smoke Test API DriveLinker tại: ${BASE_URL}\n`);

  // 0. Health Check
  const health = await api('/api/health');
  record('0. Health Check (/api/health)', health.ok, `HTTP ${health.status}`);
  if (!health.ok) {
    console.error('❌ Backend chưa chạy hoặc không phản hồi. Dừng kiểm thử.');
    process.exit(1);
  }

  // =========================================================================
  // NHÓM 1: ĐĂNG NHẬP & CÔ LẬP DỮ LIỆU MULTI-TENANT
  // =========================================================================
  const loginA = await api('/api/auth/login', {
    method: 'POST',
    body: { companyCode: 'CTA2026', username: 'owner.an', password: '123456' },
  });
  const tokenA = loginA.json?.data?.token;
  record('1.1 Đăng nhập Tenant A (CTA2026 - Cao cấp)', Boolean(loginA.ok && tokenA), `HTTP ${loginA.status}`);

  const loginB = await api('/api/auth/login', {
    method: 'POST',
    body: { companyCode: 'CTB2026', username: 'owner.binh', password: '123456' },
  });
  const tokenB = loginB.json?.data?.token;
  record('1.2 Đăng nhập Tenant B (CTB2026 - Cơ bản)', Boolean(loginB.ok && tokenB), `HTTP ${loginB.status}`);

  const vehiclesA = await api('/api/vehicles', { token: tokenA });
  const vehiclesB = await api('/api/vehicles', { token: tokenB });
  const listA = Array.isArray(vehiclesA.json?.data) ? vehiclesA.json.data : [];
  const listB = Array.isArray(vehiclesB.json?.data) ? vehiclesB.json.data : [];
  const idsA = new Set(listA.map((v) => v.id));
  const overlapAB = listB.filter((v) => idsA.has(v.id));
  record(
    '1.3 Cô lập dữ liệu Multi-Tenant (Xe CTA2026 không lẫn sang CTB2026)',
    vehiclesA.ok && vehiclesB.ok && overlapAB.length === 0,
    `CTA=${listA.length} xe, CTB=${listB.length} xe, trùng=${overlapAB.length}`
  );

  // Kiểm tra truy cập chéo tenant: CTB cố xem chi tiết xe của CTA -> phải bị chặn 400/403/404
  if (listA.length > 0 && tokenB) {
    const crossAccess = await api(`/api/vehicles/${listA[0].id}`, { token: tokenB });
    record(
      '1.4 Chặn truy cập chéo doanh nghiệp (CTB xem xe CTA)',
      !crossAccess.ok && [400, 403, 404].includes(crossAccess.status),
      `HTTP ${crossAccess.status}`
    );
  }

  // =========================================================================
  // NHÓM 2: LUỒNG HỢP ĐỒNG THUÊ XE (TẠO -> DUYỆT -> BÀN GIAO -> TRẢ XE)
  // =========================================================================
  const customersA = await api('/api/customers', { token: tokenA });
  const customerListA = Array.isArray(customersA.json?.data) ? customersA.json.data : [];
  const freeVehicleA = listA.find((v) => v.status === 'AVAILABLE' && !v.driverName);

  if (tokenA && customerListA.length > 0 && freeVehicleA) {
    const start = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const end = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const createdContract = await api('/api/contracts', {
      method: 'POST',
      token: tokenA,
      body: {
        customerId: customerListA[0].id,
        vehicleId: freeVehicleA.id,
        startTime: start,
        endTime: end,
        price: 1500000,
        depositAmount: 500000,
        notes: 'Smoke test contract',
      },
    });
    const contractId = createdContract.json?.data?.id;
    record('2.1 Tạo hợp đồng DRAFT', Boolean(createdContract.ok && contractId), `ID=${contractId || 'N/A'}`);

    if (contractId) {
      const confirmRes = await api(`/api/contracts/${contractId}/confirm`, { method: 'POST', token: tokenA });
      record('2.2 Duyệt hợp đồng (DRAFT -> CONFIRMED)', confirmRes.ok, `HTTP ${confirmRes.status}`);

      const handoverRes = await api(`/api/contracts/${contractId}/handover`, { method: 'POST', token: tokenA });
      record('2.3 Bàn giao xe (CONFIRMED -> ACTIVE + mở MonitoringSession)', handoverRes.ok, `HTTP ${handoverRes.status}`);

      const returnRes = await api(`/api/contracts/${contractId}/return`, { method: 'POST', token: tokenA });
      record('2.4 Trả xe (ACTIVE -> COMPLETED + đóng MonitoringSession)', returnRes.ok, `HTTP ${returnRes.status}`);
    }
  } else {
    record(
      '2. Luồng Hợp đồng (bỏ qua do thiếu xe AVAILABLE chưa xếp tài ở CTA2026)',
      true,
      'Skipped'
    );
  }

  // =========================================================================
  // NHÓM 3: PHÂN QUYỀN TÍNH NĂNG AI THEO HẠNG GÓI & LƯU CẢNH BÁO AI
  // =========================================================================
  if (tokenB) {
    const blockedAi = await api('/api/alerts/camera-event', {
      method: 'POST',
      token: tokenB,
      body: {
        eventId: `SMOKE-BLOCKED-${Date.now()}`,
        alertType: 'DROWSINESS',
        severityLevel: 'HIGH',
        drowsinessScore: 88,
        occurredAt: new Date().toISOString(),
      },
    });
    record(
      '3.1 Chặn Camera AI đối với gói Cơ bản (CTB2026 -> HTTP 403)',
      blockedAi.status === 403,
      `HTTP ${blockedAi.status} (${blockedAi.json?.message || ''})`
    );
  }

  if (tokenA && listA.length > 0) {
    const allowedAi = await api('/api/alerts/camera-event', {
      method: 'POST',
      token: tokenA,
      body: {
        eventId: `SMOKE-AI-${Date.now()}`,
        vehicleId: listA[0].id,
        vehiclePlate: listA[0].licensePlate,
        alertType: 'DROWSINESS',
        severityLevel: 'HIGH',
        drowsinessScore: 86,
        occurredAt: new Date().toISOString(),
      },
    });
    record(
      '3.2 Cho phép Camera AI đối với gói Cao cấp (CTA2026)',
      allowedAi.ok,
      `HTTP ${allowedAi.status}`
    );
  }

  // =========================================================================
  // NHÓM 4: CORE ADMIN (lastLoginAt, HÓA ĐƠN + CLOUDINARY, GẠCH NỢ, QUÁ HẠN)
  // =========================================================================
  let coreLogin = await api('/api/core/auth/login', {
    method: 'POST',
    body: { username: 'adminan', password: '123456' },
  });
  let coreUsername = 'adminan';
  if (!coreLogin.ok) {
    coreLogin = await api('/api/core/auth/login', {
      method: 'POST',
      body: { username: 'superadmin', password: 'Password@123' },
    });
    coreUsername = 'superadmin';
  }
  const coreToken = coreLogin.json?.data?.token;
  const lastLoginAt = coreLogin.json?.data?.admin?.lastLoginAt;
  record(
    `4.1 Đăng nhập Core Admin (${coreUsername}) & cập nhật lastLoginAt`,
    Boolean(coreLogin.ok && coreToken && lastLoginAt),
    `HTTP ${coreLogin.status}, lastLoginAt=${lastLoginAt || 'null'}${coreLogin.ok ? '' : ` (${coreLogin.json?.message || ''})`}`
  );

  if (coreToken) {
    const accountsRes = await api('/api/core/accounts', { token: coreToken });
    const loggedInAdminRow = (accountsRes.json?.data || []).find((a) => a.username === coreUsername);
    record(
      '4.2 Danh sách Core Accounts trả về lastLoginAt hợp lệ',
      Boolean(accountsRes.ok && loggedInAdminRow?.lastLoginAt),
      `${coreUsername}.lastLoginAt=${loggedInAdminRow?.lastLoginAt || 'null'}`
    );

    const invCode = `INV-SMOKE-${Date.now()}`;
    const createInv = await api('/api/core/billing/invoices', {
      method: 'POST',
      token: coreToken,
      body: {
        companyCode: 'CTA2026',
        invoiceCode: invCode,
        plan: 'ENTERPRISE',
        tier: 'ENTERPRISE',
        duration: 6,
        amount: 24000000,
        paidAmount: 10000000,
        billingPeriod: '2026-12-6M',
        dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        paymentMethod: 'VIETQR',
        proofImage: TINY_PNG_DATA_URL,
        note: 'Smoke test invoice with VietQR proof',
      },
    });
    const invId = createInv.json?.data?.id;
    const invProof = createInv.json?.data?.proofImage || '';
    record(
      '4.3 Tạo hóa đơn Core Admin & xử lý ảnh minh chứng VietQR',
      Boolean(createInv.ok && invId),
      `ID=${invId}, proof=${invProof.startsWith('https://') ? 'Cloudinary URL' : 'Fallback DataURL'}`
    );

    if (invId) {
      const settleInv = await api('/api/core/billing/settle', {
        method: 'POST',
        token: coreToken,
        body: {
          invoiceId: invId,
          amount: 14000000,
          paymentNote: 'Gạch nợ phần còn lại (smoke test)',
        },
      });
      record(
        '4.4 Gạch nợ hóa đơn (PARTIAL -> PAID)',
        Boolean(settleInv.ok && settleInv.json?.data?.status === 'PAID'),
        `status=${settleInv.json?.data?.status}`
      );

      // Dọn hóa đơn test sau khi chạy xong
      await api(`/api/core/billing/invoices/${invId}`, { method: 'DELETE', token: coreToken });
    }

    const syncOverdue = await api('/api/core/billing/sync-overdue', {
      method: 'POST',
      token: coreToken,
    });
    record(
      '4.5 Quét & đồng bộ trạng thái quá hạn (/api/core/billing/sync-overdue)',
      syncOverdue.ok,
      `overdueInvoices=${syncOverdue.json?.data?.overdueInvoicesUpdated ?? 0}, suspendedOrgs=${syncOverdue.json?.data?.suspendedOrganizationsUpdated ?? 0}`
    );
  }

  // Tổng kết
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(`\n📊 KẾT QUẢ SMOKE TEST: ${passedCount}/${results.length} PASS (${failedCount} FAIL)\n`);
  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ Smoke test crashed:', err);
  process.exit(1);
});
