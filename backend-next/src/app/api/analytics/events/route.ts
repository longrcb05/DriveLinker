import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AnalyticsService from '@/analytics/service/AnalyticsService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/analytics/events
 * Lấy danh sách sự kiện vi phạm an toàn theo bộ lọc.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);

    const date = searchParams.get('date') || undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;
    const status = searchParams.get('status') || undefined;
    const severity = searchParams.get('severity') || undefined;
    const limitParam = searchParams.get('limit');
    const limit = limitParam ? parseInt(limitParam, 10) : 200;

    const events = await AnalyticsService.getEvents(user.organizationId, {
      date,
      startDate,
      endDate,
      status,
      severity,
      limit,
    });
    const res = ApiResponse.success(events);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách sự kiện vi phạm.');
  }
}
