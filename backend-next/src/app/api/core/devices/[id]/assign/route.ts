import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * POST /api/core/devices/[id]/assign
 * Gắn hoặc tháo thiết bị phần cứng khỏi doanh nghiệp/xe.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const deviceId = parsePositiveIntId(id);
  if (!deviceId) return invalidIdResponse('ID thiết bị');

  try {
    const admin = await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
    ]);
    const body = await request.json();
    const updated = await CorePlatformService.assignDevice(deviceId, admin.userId, body);
    return ApiResponse.success(updated, 'Cập nhật gắn/tháo thiết bị thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi gắn/tháo thiết bị.');
  }
}
