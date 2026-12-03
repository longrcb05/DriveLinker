import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CoreAdminService from '@/core/service/CoreAdminService';

/**
 * GET /api/core/patches
 * Lấy danh sách bản vá hệ thống (System Patches).
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const patches = await CoreAdminService.getPatches();
    return ApiResponse.success(patches);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách System Patches.');
  }
}
