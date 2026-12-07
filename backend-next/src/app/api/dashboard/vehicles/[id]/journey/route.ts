import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import DashboardService from '@/dashboard/service/DashboardService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/dashboard/vehicles/[id]/journey
 * Hỗ trợ 5 mốc thời gian:
 * - ?range=1h | 4h | 8h | 24h
 * - ?range=custom&from=...&to=... (hoặc ?from=...&to=...)
 * Tùy chọn:
 * - ?includeAddress=true (phân giải địa chỉ vị trí phía server)
 * - ?detailed=1 (trả kèm summary: quãng đường, tốc độ TB/max, thời lượng, địa chỉ đầu/cuối)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const vehicleId = parsePositiveIntId(id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');

  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const rangeParam = searchParams.get('range');
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const includeAddress = searchParams.get('includeAddress') === 'true' || searchParams.get('includeAddress') === '1';
    const detailed = searchParams.get('detailed') === 'true' || searchParams.get('detailed') === '1';

    const { range, from, to } = DashboardService.resolveJourneyTimeRange(
      rangeParam,
      fromParam,
      toParam
    );

    const payload = detailed
      ? await DashboardService.getVehicleJourneyDetailed(vehicleId, user.organizationId, from, to, {
          range,
          includeAddress,
        })
      : await DashboardService.getVehicleJourney(vehicleId, user.organizationId, from, to, {
          range,
          includeAddress,
        });

    const res = ApiResponse.success(payload);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy hành trình xe.');
  }
}
