import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import VehicleService from '@/vehicle/service/VehicleService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/vehicles/[id]
 * Lấy chi tiết phương tiện.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const vehicleId = parsePositiveIntId(id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');

  try {
    const user = await RoleGuard.requireAuth(request);
    const vehicle = await VehicleService.getVehicleById(vehicleId, user.organizationId);
    const res = ApiResponse.success(vehicle);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải chi tiết phương tiện.');
  }
}

/**
 * PUT /api/vehicles/[id]
 * Cập nhật thông tin phương tiện.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const vehicleId = parsePositiveIntId(id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const updated = await VehicleService.updateVehicle(vehicleId, user.organizationId, body);
    return ApiResponse.success(updated, 'Cập nhật phương tiện thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật phương tiện.');
  }
}

/**
 * DELETE /api/vehicles/[id]
 * Xóa phương tiện (chỉ ADMIN/MANAGER).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const vehicleId = parsePositiveIntId(id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    await VehicleService.deleteVehicle(vehicleId, user.organizationId);
    return ApiResponse.success(null, 'Đã xóa phương tiện thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xóa phương tiện.');
  }
}
