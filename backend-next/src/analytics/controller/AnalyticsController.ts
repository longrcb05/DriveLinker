import { NextRequest, NextResponse } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import AnalyticsService from '@/analytics/service/AnalyticsService';

export class AnalyticsController {
  /**
   * GET /api/analytics/events
   */
  static async getEvents(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const { searchParams } = new URL(request.url);

      const date = searchParams.get('date') || undefined;
      const status = searchParams.get('status') || undefined;
      const severity = searchParams.get('severity') || undefined;
      const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : 100;

      const events = await AnalyticsService.getEvents(user.organizationId, {
        date,
        status,
        severity,
        limit,
      });

      return ApiResponse.success(events);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi tải danh sách sự kiện vi phạm.', 400);
    }
  }

  /**
   * GET /api/analytics/kpis
   */
  static async getKpis(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const { searchParams } = new URL(request.url);
      const date = searchParams.get('date') || undefined;

      const kpis = await AnalyticsService.getKpis(user.organizationId, date);
      return ApiResponse.success(kpis);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi tính toán chỉ số an toàn.', 400);
    }
  }

  /**
   * GET /api/analytics/export
   */
  static async exportCsv(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const { searchParams } = new URL(request.url);
      const date = searchParams.get('date') || undefined;

      const csvData = await AnalyticsService.exportEventsCsv(user.organizationId, date);

      const filename = `drivelinker_analytics_${date || 'all'}.csv`;

      return new NextResponse(csvData, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi xuất báo cáo CSV.', 400);
    }
  }
}

export default AnalyticsController;

