import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import TenantService from '@/tenant/service/TenantService';

/**
 * PATCH /api/tenant/users/[id]/status
 * Cập nhật trạng thái hoặc thông tin tài khoản nhân sự.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const targetUserId = parsePositiveIntId(id);
  if (!targetUserId) return invalidIdResponse('ID nhân sự');

  try {
    const user = await RoleGuard.requireAuth(request);
    if (!(user.role === 'SUPER_ADMIN_VIEW' && user.isImpersonating)) {
      RoleGuard.requireTenantAdmin(user);
    }

    const body = await request.json();
    const updated = await TenantService.updateUserStatus(
      user.organizationId,
      user.userId,
      targetUserId,
      body,
      user.role,
      Boolean(user.isImpersonating),
      user.coreAdminId
    );
    return ApiResponse.success(updated, 'Cập nhật tài khoản nhân sự thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật tài khoản nhân sự.');
  }
}
