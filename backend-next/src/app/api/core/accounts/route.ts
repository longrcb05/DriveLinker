import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/core/accounts
 * Lấy danh sách tài khoản Core Admin (chỉ SUPER_ADMIN).
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const list = await CorePlatformService.getCoreAccounts();
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách tài khoản Core Admin.');
  }
}

/**
 * POST /api/core/accounts
 * Tạo tài khoản Core Admin mới (chỉ SUPER_ADMIN).
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const body = await request.json();
    const account = await CorePlatformService.createCoreAccount(body);
    return ApiResponse.success(account, 'Tạo tài khoản quản trị thành công', 201);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tạo tài khoản quản trị.');
  }
}
