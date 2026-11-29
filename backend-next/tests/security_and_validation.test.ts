import test from 'node:test';
import assert from 'node:assert/strict';
import { ZodError } from 'zod';
import RoleGuard, { AuthError, CORE_ADMIN_ROLES, TENANT_ROLES } from '../src/common/security/RoleGuard';
import { clampLimit, escapeCsvCell, parsePositiveIntId } from '../src/common/validation/InputValidator';
import {
  aiResultPayloadSchema,
  priceRequestPayloadSchema,
  telemetryPayloadSchema,
} from '../src/common/validation/ZodSchemas';
import { ConflictError, handleApiError } from '../src/common/errors/ApiErrorHandler';

test('RoleGuard: phân quyền ADMIN / STAFF / SUPER_ADMIN_VIEW', () => {
  const staffUser = {
    userId: 2,
    username: 'staff.a',
    role: TENANT_ROLES.STAFF,
    organizationId: 1,
    companyCode: 'CTA2026',
  };
  const adminUser = { ...staffUser, userId: 1, username: 'owner.an', role: TENANT_ROLES.ADMIN };
  const impersonateUser = { ...staffUser, userId: 1, role: TENANT_ROLES.SUPER_ADMIN_VIEW };

  assert.doesNotThrow(() => RoleGuard.requireTenantAdmin(adminUser));
  assert.throws(() => RoleGuard.requireTenantAdmin(staffUser), (err: any) => err instanceof AuthError && err.status === 403);
  assert.throws(() => RoleGuard.requireTenantAdmin(impersonateUser), (err: any) => err instanceof AuthError && err.status === 403);
  assert.throws(() => RoleGuard.requireWriteAccess(impersonateUser), (err: any) => err instanceof AuthError && err.status === 403);
  assert.doesNotThrow(() => RoleGuard.requireWriteAccess(staffUser));
  assert.equal(CORE_ADMIN_ROLES.SUPER_ADMIN, 'SUPER_ADMIN');
});

test('InputValidator: parsePositiveIntId chống NaN, số âm, tràn Int32 và chuỗi rác', () => {
  assert.equal(parsePositiveIntId('1'), 1);
  assert.equal(parsePositiveIntId('2147483647'), 2147483647);
  assert.equal(parsePositiveIntId('0'), null);
  assert.equal(parsePositiveIntId('-5'), null);
  assert.equal(parsePositiveIntId('12abc'), null);
  assert.equal(parsePositiveIntId('1.5'), null);
  assert.equal(parsePositiveIntId('2147483648'), null); // Tràn Int32
  assert.equal(parsePositiveIntId(''), null);
});

test('InputValidator: clampLimit chống OOM và escapeCsvCell chống Formula Injection', () => {
  assert.equal(clampLimit(999999, 50, 200), 200);
  assert.equal(clampLimit(-10, 50, 200), 50);
  assert.equal(clampLimit(undefined, 50, 200), 50);
  assert.equal(clampLimit(25, 50, 200), 25);

  assert.equal(escapeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(escapeCsvCell('+123'), `"'+123"`);
  assert.equal(escapeCsvCell('-SUM(A1)'), `"'-SUM(A1)"`);
  assert.equal(escapeCsvCell('@evil'), `"'@evil"`);
  assert.equal(escapeCsvCell('Bình thường "test"'), `"Bình thường ""test"""`);
});

test('ZodSchemas: chặn số âm, NaN, ngoài dải cho IoT & PriceRequest', () => {
  assert.throws(() =>
    telemetryPayloadSchema.parse({
      eventId: 'E1',
      latitude: -95,
      longitude: 108,
      speed: 50,
      recordedAt: new Date().toISOString(),
    })
  );

  assert.throws(() =>
    telemetryPayloadSchema.parse({
      eventId: 'E2',
      latitude: 16,
      longitude: 108,
      speed: -1,
      recordedAt: new Date().toISOString(),
    })
  );

  assert.throws(() =>
    telemetryPayloadSchema.parse({
      eventId: 'E3',
      latitude: 16,
      longitude: 108,
      speed: 350,
      recordedAt: new Date().toISOString(),
    })
  );

  assert.throws(() =>
    aiResultPayloadSchema.parse({
      eventId: 'AI1',
      drowsinessScore: 105,
      occurredAt: new Date().toISOString(),
    })
  );

  assert.throws(() =>
    priceRequestPayloadSchema.parse({
      proposedPrice: -50000,
      reason: 'Giảm giá',
    })
  );

  const okPrice = priceRequestPayloadSchema.parse({
    proposedPrice: 4500000,
    reason: 'Khách hàng thân thiết',
  });
  assert.equal(okPrice.proposedPrice, 4500000);
});

test('ApiErrorHandler: map đúng status code 400 / 403 / 404 / 409 và ẩn SQL', async () => {
  const conflictRes = handleApiError(new ConflictError('Đã xử lý trước đó'));
  assert.equal(conflictRes.status, 409);

  const p2002Res = handleApiError({ code: 'P2002', message: 'Unique failed' });
  assert.equal(p2002Res.status, 409);

  const p2025Res = handleApiError({ code: 'P2025', message: 'Record not found' });
  assert.equal(p2025Res.status, 404);

  const authRes = handleApiError(new AuthError('Forbidden', 403));
  assert.equal(authRes.status, 403);

  let zodErr: unknown;
  try {
    priceRequestPayloadSchema.parse({ proposedPrice: 0, reason: 'ok' });
  } catch (e) {
    zodErr = e;
  }
  assert.ok(zodErr instanceof ZodError);
  const zodRes = handleApiError(zodErr);
  assert.equal(zodRes.status, 400);

  const sqlLeakRes = handleApiError(new Error('SELECT * FROM users WHERE passwordhash = ...'));
  assert.equal(sqlLeakRes.status, 400);
  const body = await sqlLeakRes.json();
  assert.equal(body.message, 'Lỗi xử lý yêu cầu.');
});


import { NextRequest } from 'next/server';
import JwtService from '../src/common/security/JwtService';

test('RoleGuard.requireCoreAdmin: chấp nhận token CoreAdmin có organizationId = 0', async () => {
  const token = await JwtService.generateToken({
    userId: 1,
    username: 'superadmin',
    role: CORE_ADMIN_ROLES.SUPER_ADMIN,
    organizationId: 0,
    companyCode: 'ROOT',
  });

  const req = new NextRequest('http://localhost:3000/api/core/audit-logs', {
    headers: { authorization: `Bearer ${token}` },
  });

  const admin = await RoleGuard.requireCoreAdmin(req, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
  assert.equal(admin.organizationId, 0);
  assert.equal(admin.role, 'SUPER_ADMIN');

  // Chặn SUPPORT_ADMIN nếu endpoint chỉ cho SUPER_ADMIN
  const supportToken = await JwtService.generateToken({
    userId: 2,
    username: 'support',
    role: CORE_ADMIN_ROLES.SUPPORT_ADMIN,
    organizationId: 0,
    companyCode: 'ROOT',
  });
  const supportReq = new NextRequest('http://localhost:3000/api/core/accounts', {
    headers: { authorization: `Bearer ${supportToken}` },
  });
  await assert.rejects(
    () => RoleGuard.requireCoreAdmin(supportReq, [CORE_ADMIN_ROLES.SUPER_ADMIN]),
    (err: any) => err instanceof AuthError && err.status === 403
  );
});
