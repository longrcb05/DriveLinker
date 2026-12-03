import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * GET /api/core/devices
 * Lấy danh sách kho thiết bị phần cứng toàn hệ thống.
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
    ]);
    const list = await CorePlatformService.getDevices();
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách thiết bị phần cứng.');
  }
}

/**
 * POST /api/core/devices
 * Thêm thiết bị phần cứng mới vào kho.
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
    ]);
    const body = await request.json();
    const device = await CorePlatformService.createDevice(body);
    return ApiResponse.success(device, 'Thêm thiết bị thành công', 201);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi thêm thiết bị mới.');
  }
}
