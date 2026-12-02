import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import ReportService from '@/report/service/ReportService';

/**
 * Controller xử lý các API báo cáo thống kê vận hành.
 * Tương ứng 1:1 với com.drivelinker.report.controller.ReportController trong Java.
 */
export class ReportController {
  /**
   * GET /api/reports/analytics
   */
  static async getAnalytics(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const report = await ReportService.getAnalytics(userPayload.organizationId);
      return ApiResponse.success(report);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy báo cáo phân tích.');
    }
  }
}

export default ReportController;

