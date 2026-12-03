import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import DashboardService from '@/dashboard/service/DashboardService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/dashboard/summary
 * Lấy số liệu tổng hợp Dashboard của doanh nghiệp hiện tại.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const summary = await DashboardService.getSummary(user.organizationId);
    const res = ApiResponse.success(summary);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải thống kê Dashboard.');
  }
}
