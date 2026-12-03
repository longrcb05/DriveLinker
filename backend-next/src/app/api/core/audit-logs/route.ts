import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * GET /api/core/audit-logs
 * Lấy nhật ký kiểm toán toàn hệ thống (System Audit Logs).
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);

    const { searchParams } = new URL(request.url);
    const orgParam = searchParams.get('organizationId');
    const action = searchParams.get('action') || undefined;
    const limitParam = searchParams.get('limit');

    const data = await CorePlatformService.getSystemAuditLogs({
      organizationId: orgParam ? parseInt(orgParam, 10) : undefined,
      action,
      limit: limitParam ? parseInt(limitParam, 10) : 50,
    });
    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải System Audit Logs.');
  }
}
