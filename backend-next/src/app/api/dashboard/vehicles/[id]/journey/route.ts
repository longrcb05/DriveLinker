import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import DashboardService from '@/dashboard/service/DashboardService';

/**
 * GET /api/dashboard/vehicles/[id]/journey?from=...&to=...
 * Lấy dữ liệu hành trình của xe trong khoảng thời gian.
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
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');

    if (!fromParam || !toParam) {
      return ApiResponse.error('Vui lòng cung cấp đầy đủ tham số from và to (ISO 8601).', 400);
    }

    const from = new Date(fromParam);
    const to = new Date(toParam);

    if (isNaN(from.getTime()) || isNaN(to.getTime())) {
      return ApiResponse.error('Định dạng thời gian from hoặc to không hợp lệ.', 400);
    }

    if (from > to) {
      return ApiResponse.error('Thời gian bắt đầu (from) phải nhỏ hơn hoặc bằng thời gian kết thúc (to).', 400);
    }

    const journey = await DashboardService.getVehicleJourney(
      vehicleId,
      user.organizationId,
      from,
      to
    );
    return ApiResponse.success(journey);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy hành trình xe.');
  }
}
