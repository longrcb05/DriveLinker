import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import VehicleService from '@/vehicle/service/VehicleService';

/**
 * Controller xử lý API quản lý Phương tiện (Xe).
 * Tương ứng 1:1 với com.drivelinker.vehicle.controller.VehicleController trong Java.
 */
export class VehicleController {
  /**
   * POST /api/vehicles
   */
  static async createVehicle(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const response = await VehicleService.createVehicle(body, userPayload.organizationId);
      return ApiResponse.success(response);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi thêm phương tiện.');
    }
  }

  /**
   * GET /api/vehicles
   */
  static async getAllVehicles(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const list = await VehicleService.getAllVehicle(userPayload.organizationId);
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải danh sách phương tiện.');
    }
  }

  /**
   * GET /api/vehicles/[id]
   */
  static async getVehicleById(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const vehicle = await VehicleService.getVehicleById(id, userPayload.organizationId);
      return ApiResponse.success(vehicle);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải chi tiết phương tiện.');
    }
  }

  /**
   * PUT /api/vehicles/[id]
   */
  static async updateVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const updated = await VehicleService.updateVehicle(id, userPayload.organizationId, body);
      return ApiResponse.success(updated, 'Cập nhật phương tiện thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật phương tiện.');
    }
  }

  /**
   * DELETE /api/vehicles/[id]
   */
  static async deleteVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(userPayload);

      await VehicleService.deleteVehicle(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Đã xóa phương tiện thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xóa phương tiện.');
    }
  }

  /**
   * POST /api/vehicles/[id]/inspect
   */
  static async inspectVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const passed = body?.passed === true || body?.result === 'PASS';
      const updated = await VehicleService.inspectVehicle(id, userPayload.organizationId, passed);
      return ApiResponse.success(updated, passed ? 'Xe đạt kiểm tra và đã sẵn sàng.' : 'Xe đã chuyển sang trạng thái bảo trì.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi nghiệm thu phương tiện.');
    }
  }
}

export default VehicleController;
