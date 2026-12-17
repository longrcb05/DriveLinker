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

/**
 * POST /api/tenant/logs
 * Ghi nhận lịch sử truy cập các hạng mục trong ứng dụng của tài khoản đang đăng nhập.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const body = await request.json();

    const moduleKey = typeof body?.moduleKey === 'string' ? body.moduleKey : '';
    const moduleLabel = typeof body?.moduleLabel === 'string' ? body.moduleLabel : '';
    const path = typeof body?.path === 'string' ? body.path : '/';
    const action = typeof body?.action === 'string' ? body.action : 'ACCESS_MODULE';
    const detail = typeof body?.detail === 'string' ? body.detail : undefined;

    if (!moduleKey.trim() || !moduleLabel.trim()) {
      return ApiResponse.error('Thiếu thông tin hạng mục truy cập.', 400);
    }

    const saved = await TenantService.recordModuleAccess(user.organizationId, user.userId, {
      moduleKey,
      moduleLabel,
      path,
      action,
      detail,
      actorRole: user.role,
    });

    return ApiResponse.success(saved);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi ghi nhận nhật ký truy cập hạng mục.');
  }
}
