import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { TENANT_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TenantService from '@/tenant/service/TenantService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tenant/users
 * Lấy danh sách nhân sự thuộc doanh nghiệp (chỉ ADMIN/MANAGER/SUPER_ADMIN_VIEW).
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const allowed = [
      TENANT_ROLES.ADMIN,
      'TENANT_ADMIN',
      TENANT_ROLES.MANAGER,
      'TENANT_MANAGER',
      TENANT_ROLES.SUPER_ADMIN_VIEW,
    ];
    if (!allowed.includes(user.role)) {
      return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem danh sách nhân sự.');
    }

    const users = await TenantService.getUsers(user.organizationId);
    const res = ApiResponse.success(users);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách nhân sự.');
  }
}

/**
 * POST /api/tenant/users
 * Tạo tài khoản nhân sự mới (Tenant Admin hoặc System Admin đang Impersonate).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    if (!(user.role === 'SUPER_ADMIN_VIEW' && user.isImpersonating)) {
      RoleGuard.requireTenantAdmin(user);
    }

    const body = await request.json();
    const created = await TenantService.createUser(
      user.organizationId,
      user.userId,
      body,
      user.role,
      Boolean(user.isImpersonating),
      user.coreAdminId
    );
    return ApiResponse.success(created, 'Tạo tài khoản nhân sự thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tạo tài khoản nhân sự.');
  }
}
