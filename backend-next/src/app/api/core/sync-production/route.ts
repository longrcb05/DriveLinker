import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CoreAdminService from '@/core/service/CoreAdminService';

/**
 * POST /api/core/sync-production
 * Đồng bộ cấu hình Production (chỉ SUPER_ADMIN).
 */
export async function POST(request: NextRequest) {
  try {
    const admin = await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const body = await request.json();
    const result = await CoreAdminService.syncProduction(admin.userId, body);
    return ApiResponse.success(result);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi đồng bộ cấu hình Production.');
  }
}
