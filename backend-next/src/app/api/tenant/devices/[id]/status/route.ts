import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import TenantService from '@/tenant/service/TenantService';

/**
 * PUT /api/tenant/devices/[id]/status
 * Cập nhật trạng thái thiết bị truy cập (chỉ ADMIN/MANAGER).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const deviceId = parsePositiveIntId(id);
  if (!deviceId) return invalidIdResponse('ID thiết bị');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    const body = await request.json();
    const { status } = body;
    if (!status) {
      return ApiResponse.error('Vui lòng chỉ định trạng thái mới.', 400);
    }

    const result = await TenantService.updateDeviceStatus(
      deviceId,
      status,
      user.organizationId,
      user.userId,
      {
        isImpersonating: user.isImpersonating,
        coreAdminId: user.coreAdminId,
      }
    );
    return ApiResponse.success(result);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật trạng thái thiết bị.');
  }
}
