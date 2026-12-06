import { NextRequest, NextResponse } from 'next/server';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AnalyticsService from '@/analytics/service/AnalyticsService';

/**
 * GET /api/analytics/export
 * Xuất báo cáo sự kiện vi phạm ra file CSV.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || undefined;
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;

    const csvData = await AnalyticsService.exportEventsCsv(user.organizationId, {
      date,
      startDate,
      endDate,
    });
    const rangeLabel = startDate || endDate ? `${startDate || 'start'}_to_${endDate || 'end'}` : (date || 'all');
    const filename = `drivelinker_analytics_${rangeLabel}.csv`;

    return new NextResponse(csvData, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xuất báo cáo CSV.');
  }
}
