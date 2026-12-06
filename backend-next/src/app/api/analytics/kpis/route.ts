import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AnalyticsService from '@/analytics/service/AnalyticsService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/analytics/kpis
 * Tính toán các chỉ số KPI an toàn theo ngày.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;

    const kpis = await AnalyticsService.getKpis(user.organizationId, {
      date,
      startDate,
      endDate,
    });
    const res = ApiResponse.success(kpis);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tính toán chỉ số an toàn.');
  }
}
