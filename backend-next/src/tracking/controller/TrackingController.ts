import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import TrackingService from '@/tracking/service/TrackingService';

export class TrackingController {
  /**
   * GET /api/tracking/kpi
   */
  static async getKpi(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const kpi = await TrackingService.getKpi(user.organizationId);
      return ApiResponse.success(kpi);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi lấy thông tin KPI giám sát.', 400);
    }
  }

  /**
   * GET /api/tracking/positions
   */
  static async getPositions(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const positions = await TrackingService.getPositions(user.organizationId);
      return ApiResponse.success(positions);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi lấy vị trí phương tiện thời gian thực.', 400);
    }
  }
}

export default TrackingController;

