import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { TENANT_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TenantService from '@/tenant/service/TenantService';

/**
 * GET /api/tenant/logs
 * Lấy nhật ký thao tác của doanh nghiệp (chỉ ADMIN/MANAGER/SUPER_ADMIN_VIEW).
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
      return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem nhật ký thao tác.');
    }

    const logs = await TenantService.getAuditLogs(user.organizationId);
    return ApiResponse.success(logs);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải nhật ký thao tác.');
  }
}
