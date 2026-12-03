import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import ReportService from '@/report/service/ReportService';

/**
 * GET /api/reports/analytics
 * Lấy báo cáo phân tích vận hành của doanh nghiệp.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const report = await ReportService.getAnalytics(user.organizationId);
    return ApiResponse.success(report);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy báo cáo phân tích.');
  }
}
