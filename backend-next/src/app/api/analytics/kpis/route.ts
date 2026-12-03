import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AnalyticsService from '@/analytics/service/AnalyticsService';

/**
 * GET /api/analytics/kpis
 * Tính toán các chỉ số KPI an toàn theo ngày.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || undefined;

    const kpis = await AnalyticsService.getKpis(user.organizationId, date);
    return ApiResponse.success(kpis);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tính toán chỉ số an toàn.');
  }
}
