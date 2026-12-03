import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * PATCH /api/core/accounts/[id]/status
 * Cập nhật trạng thái, vai trò hoặc đổi mật khẩu tài khoản Core Admin.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const targetId = parsePositiveIntId(id);
  if (!targetId) return invalidIdResponse('ID tài khoản Core Admin');

  try {
    const admin = await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);

    const body = await request.json();
    const isSelfPasswordOnly =
      admin.userId === targetId &&
      Boolean(body?.newPassword) &&
      body?.status === undefined &&
      body?.role === undefined;

    if (!isSelfPasswordOnly && admin.role !== CORE_ADMIN_ROLES.SUPER_ADMIN) {
      return ApiResponse.error(
        'Chỉ Super Admin mới có quyền cập nhật trạng thái hoặc vai trò tài khoản khác.',
        403
      );
    }

    const updated = await CorePlatformService.updateCoreAccountStatus(targetId, admin.userId, body);
    return ApiResponse.success(updated, 'Cập nhật tài khoản Core Admin thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật Core Admin.');
  }
}
