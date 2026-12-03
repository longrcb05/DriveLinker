import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * PUT /api/core/accounts/[id]/lock
 * Khóa hoặc mở khóa tài khoản Core Admin (chỉ SUPER_ADMIN).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const accountId = parsePositiveIntId(id);
  if (!accountId) return invalidIdResponse('ID tài khoản Core Admin');

  try {
    const admin = await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const body = await request.json();

    const updated = await CorePlatformService.updateCoreAccountStatus(accountId, admin.userId, {
      status: body?.status,
    });
    return ApiResponse.success(updated, 'Cập nhật trạng thái tài khoản thành công');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật trạng thái tài khoản.');
  }
}
