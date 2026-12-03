import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CoreAdminService from '@/core/service/CoreAdminService';

/**
 * GET /api/core/tenants
 * Lấy danh sách doanh nghiệp trên nền tảng.
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const tenants = await CoreAdminService.getTenants();
    return ApiResponse.success(tenants);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách doanh nghiệp.');
  }
}

/**
 * POST /api/core/tenants
 * Khởi tạo doanh nghiệp mới (chỉ SUPER_ADMIN).
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const body = await request.json();
    const tenant = await CoreAdminService.createTenant(body);
    return ApiResponse.success(tenant, 'Tạo doanh nghiệp thành công', 201);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi khởi tạo doanh nghiệp mới.');
  }
}
