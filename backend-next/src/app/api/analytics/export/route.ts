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

    const csvData = await AnalyticsService.exportEventsCsv(user.organizationId, date);
    const filename = `drivelinker_analytics_${date || 'all'}.csv`;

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
