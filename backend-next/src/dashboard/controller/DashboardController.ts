import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import DashboardService from '@/dashboard/service/DashboardService';

/**
 * Controller xử lý các API Dashboard và biểu đồ hành trình xe.
 * Tương ứng 1:1 với com.drivelinker.dashboard.controller.DashboardController trong Java.
 */
export class DashboardController {
  /**
   * GET /api/dashboard/summary
   */
  static async getSummary(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const summary = await DashboardService.getSummary(userPayload.organizationId);
      return ApiResponse.success(summary);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi tải thống kê Dashboard.', 400);
    }
  }

  /**
   * GET /api/dashboard/vehicles/[id]/journey?from=...&to=...
   */
  static async getJourney(request: NextRequest, vehicleId: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);

      if (!Number.isInteger(vehicleId) || vehicleId <= 0) {
        return ApiResponse.error('ID phương tiện không hợp lệ.', 400);
      }

      const { searchParams } = new URL(request.url);
      const fromParam = searchParams.get('from');
      const toParam = searchParams.get('to');

      if (!fromParam || !toParam) {
        return ApiResponse.error('Vui lòng cung cấp đầy đủ tham số from và to (ISO 8601).', 400);
      }

      const from = new Date(fromParam);
      const to = new Date(toParam);

      if (isNaN(from.getTime()) || isNaN(to.getTime())) {
        return ApiResponse.error('Định dạng thời gian from hoặc to không hợp lệ.', 400);
      }

      if (from > to) {
        return ApiResponse.error('Thời gian bắt đầu (from) phải nhỏ hơn hoặc bằng thời gian kết thúc (to).', 400);
      }

      const journey = await DashboardService.getVehicleJourney(
        vehicleId,
        userPayload.organizationId,
        from,
        to
      );
      return ApiResponse.success(journey);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi lấy hành trình xe.', 400);
    }
  }
}

export default DashboardController;

