import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import VehicleService from '@/vehicle/service/VehicleService';

/**
 * POST /api/vehicles/[id]/inspect
 * Nghiệm thu phương tiện sau thu hồi hoặc bảo trì.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const vehicleId = parsePositiveIntId(id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const passed = body?.passed === true || body?.result === 'PASS';
    const updated = await VehicleService.inspectVehicle(vehicleId, user.organizationId, passed);

    return ApiResponse.success(
      updated,
      passed ? 'Xe đạt kiểm tra và đã sẵn sàng.' : 'Xe đã chuyển sang trạng thái bảo trì.'
    );
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi nghiệm thu phương tiện.');
  }
}
