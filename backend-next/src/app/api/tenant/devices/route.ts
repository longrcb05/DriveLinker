import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { TENANT_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TenantService from '@/tenant/service/TenantService';

/**
 * GET /api/tenant/devices
 * Lấy danh sách thiết bị truy cập của doanh nghiệp (chỉ ADMIN/MANAGER/SUPER_ADMIN_VIEW).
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
      return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem danh sách thiết bị truy cập.');
    }

    const devices = await TenantService.getAccessDevices(user.organizationId);
    return ApiResponse.success(devices);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách thiết bị.');
  }
}
