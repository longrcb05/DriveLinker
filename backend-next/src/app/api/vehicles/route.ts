import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import VehicleService from '@/vehicle/service/VehicleService';

/**
 * POST /api/vehicles
 * Thêm phương tiện mới thuộc doanh nghiệp hiện tại.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const vehicle = await VehicleService.createVehicle(body, user.organizationId);
    return ApiResponse.success(vehicle);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi thêm phương tiện.');
  }
}

/**
 * GET /api/vehicles
 * Lấy danh sách phương tiện của doanh nghiệp hiện tại.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const list = await VehicleService.getAllVehicle(user.organizationId);
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách phương tiện.');
  }
}
