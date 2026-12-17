import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import PlanGuard from '@/common/security/PlanGuard';
import { AppError } from '@/common/errors/ApiErrorHandler';
import CoreAdminService from '@/core/service/CoreAdminService';
import CorePlatformService from '@/core/service/CorePlatformService';
import { POST as syncOverduePost } from '@/app/api/core/billing/sync-overdue/route';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

// ============================================================================
// NHÓM TC-1: PLAN GUARD — CHẶN QUYỀN CAMERA AI THEO HẠNG GÓI DỊCH VỤ
// ============================================================================
test('TC-1.1 PlanGuard.isAiEnabledPlan: cho phép các gói Cao cấp (PRO, ENTERPRISE, PREMIUM, ADVANCED)', () => {
  assert.equal(PlanGuard.isAiEnabledPlan('ENTERPRISE'), true);
  assert.equal(PlanGuard.isAiEnabledPlan('pro'), true);
  assert.equal(PlanGuard.isAiEnabledPlan('  Enterprise  '), true);
  assert.equal(PlanGuard.isAiEnabledPlan('PREMIUM'), true);
  assert.equal(PlanGuard.isAiEnabledPlan('ADVANCED'), true);
});

test('TC-1.2 PlanGuard.isAiEnabledPlan: chặn các gói Cơ bản (STARTER, BASIC, TRIAL_14D, rỗng)', () => {
  assert.equal(PlanGuard.isAiEnabledPlan('STARTER'), false);
  assert.equal(PlanGuard.isAiEnabledPlan('BASIC'), false);
  assert.equal(PlanGuard.isAiEnabledPlan('TRIAL_14D'), false);
  assert.equal(PlanGuard.isAiEnabledPlan(''), false);
  assert.equal(PlanGuard.isAiEnabledPlan(null), false);
  assert.equal(PlanGuard.isAiEnabledPlan(undefined), false);
});

test('TC-1.3 PlanGuard.requireAiFeature: doanh nghiệp gói ENTERPRISE (ACTIVE) được phép dùng AI', async () => {
  const origFindUnique = prisma.organization.findUnique;
  (prisma.organization as any).findUnique = async () => ({
    id: 2,
    companyCode: 'CTA2026',
    plan: 'ENTERPRISE',
    status: 'ACTIVE',
    planExpiresAt: new Date(Date.now() + 86400_000),
  });

  try {
    const access = await PlanGuard.requireAiFeature(2);
    assert.equal(access.organizationId, 2);
    assert.equal(access.hasAiFeature, true);
    assert.equal(access.plan, 'ENTERPRISE');
  } finally {
    (prisma.organization as any).findUnique = origFindUnique;
  }
});

test('TC-1.4 PlanGuard.requireAiFeature: doanh nghiệp gói Cơ bản (STARTER) bị chặn HTTP 403', async () => {
  const origFindUnique = prisma.organization.findUnique;
  (prisma.organization as any).findUnique = async () => ({
    id: 3,
    companyCode: 'CTB2026',
    plan: 'STARTER',
    status: 'ACTIVE',
    planExpiresAt: new Date(Date.now() + 86400_000),
  });

  try {
    await assert.rejects(
      () => PlanGuard.requireAiFeature(3),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.status, 403);
        assert.match(err.message, /Camera AI/i);
        return true;
      }
    );
  } finally {
    (prisma.organization as any).findUnique = origFindUnique;
  }
});

test('TC-1.5 PlanGuard.requireAiFeature: doanh nghiệp bị SUSPENDED/LOCKED dù gói ENTERPRISE vẫn bị chặn 403', async () => {
  const origFindUnique = prisma.organization.findUnique;
  (prisma.organization as any).findUnique = async () => ({
    id: 4,
    companyCode: 'CTC2026',
    plan: 'ENTERPRISE',
    status: 'SUSPENDED',
    planExpiresAt: new Date(Date.now() - 86400_000),
  });

  try {
    await assert.rejects(
      () => PlanGuard.requireAiFeature(4),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.status, 403);
        assert.match(err.message, /tạm ngưng|khóa/i);
        return true;
      }
    );
  } finally {
    (prisma.organization as any).findUnique = origFindUnique;
  }
});

test('TC-1.6 PlanGuard.requireAiFeature: không tìm thấy doanh nghiệp trả lỗi 404', async () => {
  const origFindUnique = prisma.organization.findUnique;
  (prisma.organization as any).findUnique = async () => null;

  try {
    await assert.rejects(
      () => PlanGuard.requireAiFeature(9999),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.status, 404);
        return true;
      }
    );
  } finally {
    (prisma.organization as any).findUnique = origFindUnique;
  }
});

// ============================================================================
// NHÓM TC-2: CORE ADMIN lastLoginAt TRACKING
// ============================================================================
test('TC-2.1 CoreAdminService.login: ghi nhận lastLoginAt vào DB và trả về ISO string', async () => {
  const origFindFirst = prisma.coreAdmin.findFirst;
  const origUpdate = prisma.coreAdmin.update;
  const passwordHash = bcrypt.hashSync('Password@123', 4);
  let capturedUpdateData: any = null;

  (prisma.coreAdmin as any).findFirst = async () => ({
    id: 10,
    username: 'superadmin_test',
    passwordHash,
    fullName: 'Nguyễn Phạm Thiện Ân (Root)',
    email: 'thienan@drivelinker.vn',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
    lastLoginAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  });
  (prisma.coreAdmin as any).update = async (args: any) => {
    capturedUpdateData = args;
    return args.data;
  };

  try {
    const res = await CoreAdminService.login('superadmin_test', 'Password@123');
    assert.ok(res.token);
    assert.equal(res.admin.fullName, 'Nguyễn Phạm Thiện Ân');
    assert.ok(res.admin.lastLoginAt);
    assert.equal(Number.isNaN(new Date(res.admin.lastLoginAt).getTime()), false);
    assert.equal(capturedUpdateData?.where?.id, 10);
    assert.ok(capturedUpdateData?.data?.lastLoginAt instanceof Date);
  } finally {
    (prisma.coreAdmin as any).findFirst = origFindFirst;
    (prisma.coreAdmin as any).update = origUpdate;
  }
});

test('TC-2.2 CorePlatformService.getCoreAccounts: trả đúng lastLoginAt (ISO / null) và dọn ngoặc đơn', async () => {
  const origFindMany = prisma.coreAdmin.findMany;
  const origUpdate = prisma.coreAdmin.update;
  const sampleLoginDate = new Date('2026-12-18T01:00:00.000Z');

  (prisma.coreAdmin as any).findMany = async () => [
    {
      id: 1,
      username: 'adminan',
      fullName: 'Nguyễn Phạm Thiện Ân (Super)',
      email: 'an@drivelinker.vn',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      lastLoginAt: sampleLoginDate,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: 2,
      username: 'billing.minh',
      fullName: 'Nguyễn Nhật Minh',
      email: 'minh@drivelinker.vn',
      role: 'BILLING_ADMIN',
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: new Date('2026-01-02T00:00:00Z'),
    },
  ];
  (prisma.coreAdmin as any).update = async () => ({});

  try {
    const accounts = await CorePlatformService.getCoreAccounts();
    assert.equal(accounts.length, 2);
    assert.equal(accounts[0].fullName, 'Nguyễn Phạm Thiện Ân');
    assert.equal(accounts[0].lastLoginAt, '2026-12-18T01:00:00.000Z');
    assert.equal(accounts[1].lastLoginAt, null);
  } finally {
    (prisma.coreAdmin as any).findMany = origFindMany;
    (prisma.coreAdmin as any).update = origUpdate;
  }
});

// ============================================================================
// NHÓM TC-3: ĐẨY ẢNH MINH CHỨNG VIETQR / HỢP ĐỒNG LÊN CLOUDINARY
// ============================================================================
test('TC-3.1 createBillingInvoice: upload Base64 proofImage lên Cloudinary và lưu secure_url', async () => {
  const origOrgFind = prisma.organization.findFirst;
  const origTx = prisma.$transaction;
  const origFetch = globalThis.fetch;
  const savedEnv = {
    name: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
  };

  process.env.CLOUDINARY_CLOUD_NAME = 'drivelinker-test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key-123';
  process.env.CLOUDINARY_API_SECRET = 'test-secret-456';

  let cloudinaryCalled = false;
  let storedMetaProof: string | undefined;

  (globalThis as any).fetch = async (url: string) => {
    if (String(url).includes('api.cloudinary.com')) {
      cloudinaryCalled = true;
      return new Response(
        JSON.stringify({
          secure_url: 'https://res.cloudinary.com/drivelinker-test-cloud/image/upload/v1/BillingProofs/inv_proof.png',
          public_id: 'drivelinker-evidence/org_2/BillingProofs/inv_proof',
          bytes: 68,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  (prisma.organization as any).findFirst = async () => ({
    id: 2,
    companyCode: 'CTA2026',
    plan: 'ENTERPRISE',
    _count: { vehicles: 5 },
  });

  (prisma as any).$transaction = async (cb: any) =>
    cb({
      billingInvoice: {
        create: async (args: any) => ({
          id: BigInt(101),
          ...args.data,
        }),
      },
      auditLog: {
        create: async (args: any) => {
          const parsed = JSON.parse(args.data.metadata);
          storedMetaProof = parsed.proofImage;
          return args.data;
        },
      },
      organization: { update: async () => ({}) },
    });

  try {
    const created = await CorePlatformService.createBillingInvoice({
      companyCode: 'CTA2026',
      invoiceCode: 'INV-TEST-CLD-01',
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 6,
      amount: 24_000_000,
      paidAmount: 24_000_000,
      billingPeriod: '2026-12-6M',
      dueDate: new Date().toISOString(),
      proofImage: TINY_PNG_DATA_URL,
    });

    assert.equal(cloudinaryCalled, true);
    assert.equal(
      created.proofImage,
      'https://res.cloudinary.com/drivelinker-test-cloud/image/upload/v1/BillingProofs/inv_proof.png'
    );
    assert.equal(storedMetaProof, created.proofImage);
  } finally {
    (prisma.organization as any).findFirst = origOrgFind;
    (prisma as any).$transaction = origTx;
    globalThis.fetch = origFetch;
    process.env.CLOUDINARY_CLOUD_NAME = savedEnv.name;
    process.env.CLOUDINARY_API_KEY = savedEnv.key;
    process.env.CLOUDINARY_API_SECRET = savedEnv.secret;
  }
});

test('TC-3.2 createBillingInvoice: khi proofImage đã là URL https thì giữ nguyên không gọi lại Cloudinary', async () => {
  const origOrgFind = prisma.organization.findFirst;
  const origTx = prisma.$transaction;
  const origFetch = globalThis.fetch;
  let fetchCalled = false;

  (globalThis as any).fetch = async () => {
    fetchCalled = true;
    throw new Error('Không được gọi fetch khi proofImage đã là URL');
  };

  (prisma.organization as any).findFirst = async () => ({
    id: 2,
    companyCode: 'CTA2026',
    plan: 'ENTERPRISE',
    _count: { vehicles: 5 },
  });

  (prisma as any).$transaction = async (cb: any) =>
    cb({
      billingInvoice: {
        create: async (args: any) => ({ id: BigInt(102), ...args.data }),
      },
      auditLog: { create: async () => ({}) },
      organization: { update: async () => ({}) },
    });

  try {
    const existingUrl = 'https://res.cloudinary.com/demo/image/upload/vietqr_receipt.jpg';
    const created = await CorePlatformService.createBillingInvoice({
      companyCode: 'CTA2026',
      invoiceCode: 'INV-TEST-URL-02',
      plan: 'ENTERPRISE',
      amount: 24_000_000,
      paidAmount: 10_000_000,
      billingPeriod: '2026-12-6M',
      dueDate: new Date().toISOString(),
      proofImage: existingUrl,
    });

    assert.equal(fetchCalled, false);
    assert.equal(created.proofImage, existingUrl);
  } finally {
    (prisma.organization as any).findFirst = origOrgFind;
    (prisma as any).$transaction = origTx;
    globalThis.fetch = origFetch;
  }
});

// ============================================================================
// NHÓM TC-4: TỰ ĐỘNG QUÉT QUÁ HẠN GÓI THUÊ & HÓA ĐƠN + ENDPOINT CRON
// ============================================================================
test('TC-4.1 syncOverdueSubscriptionsAndInvoices: chuyển hóa đơn quá hạn -> OVERDUE & org hết hạn -> SUSPENDED + AuditLog', async () => {
  const origInvUpdateMany = prisma.billingInvoice.updateMany;
  const origOrgFindMany = prisma.organization.findMany;
  const origTx = prisma.$transaction;

  const auditActions: string[] = [];
  let suspendedIds: number[] = [];

  (prisma.billingInvoice as any).updateMany = async () => ({ count: 3 });
  (prisma.organization as any).findMany = async () => [
    {
      id: 7,
      companyCode: 'CTEXPIRED1',
      name: 'Công ty Quá Hạn 1',
      plan: 'STARTER',
      planExpiresAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];
  (prisma as any).$transaction = async (cb: any) =>
    cb({
      organization: {
        updateMany: async (args: any) => {
          suspendedIds = args.where.id.in;
          assert.equal(args.data.status, 'SUSPENDED');
          return { count: suspendedIds.length };
        },
      },
      auditLog: {
        create: async (args: any) => {
          auditActions.push(args.data.action);
          return args.data;
        },
      },
    });

  try {
    const summary = await CorePlatformService.syncOverdueSubscriptionsAndInvoices();
    assert.equal(summary.overdueInvoicesUpdated, 3);
    assert.equal(summary.suspendedOrganizationsUpdated, 1);
    assert.deepEqual(summary.suspendedOrganizationCodes, ['CTEXPIRED1']);
    assert.deepEqual(suspendedIds, [7]);
    assert.deepEqual(auditActions, ['SUBSCRIPTION_EXPIRED_AUTO_SUSPEND']);
  } finally {
    (prisma.billingInvoice as any).updateMany = origInvUpdateMany;
    (prisma.organization as any).findMany = origOrgFindMany;
    (prisma as any).$transaction = origTx;
  }
});

test('TC-4.2 POST /api/core/billing/sync-overdue: cho phép Cron Job với x-cron-secret hợp lệ (HTTP 200)', async () => {
  const origSync = CorePlatformService.syncOverdueSubscriptionsAndInvoices;
  const origSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'super-cron-secret-2026';

  CorePlatformService.syncOverdueSubscriptionsAndInvoices = async () => ({
    checkedAt: '2026-12-18T00:00:00.000Z',
    overdueInvoicesUpdated: 2,
    suspendedOrganizationsUpdated: 1,
    suspendedOrganizationCodes: ['CT_OLD'],
  });

  try {
    const req = new NextRequest('http://localhost:3000/api/core/billing/sync-overdue', {
      method: 'POST',
      headers: { 'x-cron-secret': 'super-cron-secret-2026' },
    });
    const res = await syncOverduePost(req);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.overdueInvoicesUpdated, 2);
    assert.equal(body.data.suspendedOrganizationsUpdated, 1);
  } finally {
    CorePlatformService.syncOverdueSubscriptionsAndInvoices = origSync;
    process.env.CRON_SECRET = origSecret;
  }
});

test('TC-4.3 POST /api/core/billing/sync-overdue: từ chối HTTP 401 khi không có x-cron-secret lẫn JWT', async () => {
  const origSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'super-cron-secret-2026';

  try {
    const req = new NextRequest('http://localhost:3000/api/core/billing/sync-overdue', {
      method: 'POST',
    });
    const res = await syncOverduePost(req);
    const body = await res.json();
    assert.equal(res.status, 401);
    assert.equal(body.success, false);
  } finally {
    process.env.CRON_SECRET = origSecret;
  }
});
