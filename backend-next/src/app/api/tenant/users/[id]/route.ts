import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import TenantService from '@/tenant/service/TenantService';

export const dynamic = 'force-dynamic';

function isStrictTenantAdmin(user: { role?: string; isImpersonating?: boolean }): boolean {
  if (user.role === 'SUPER_ADMIN_VIEW' && user.isImpersonating) {
    return true;
  }
  const r = String(user.role || '').toUpperCase();
  return r === 'ADMIN' || r === 'TENANT_ADMIN';
}

/**
 * PUT /api/tenant/users/[id]
 * Chỉnh sửa thông tin chi tiết tài khoản Staff / Manager (CHỈ tài khoản Admin doanh nghiệp).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const targetUserId = parsePositiveIntId(id);
  if (!targetUserId) return invalidIdResponse('ID nhân sự');

  try {
    const user = await RoleGuard.requireAuth(request);
    if (!isStrictTenantAdmin(user)) {
      return ApiResponse.forbidden(
        'Chỉ tài khoản Admin của doanh nghiệp mới có quyền xem chi tiết và chỉnh sửa thông tin Staff / Manager.'
      );
    }

    const body = await request.json();
    const updated = await TenantService.updateUserProfile(
      user.organizationId,
      user.userId,
      targetUserId,
      body,
      user.role,
      Boolean(user.isImpersonating),
      user.coreAdminId
    );
    return ApiResponse.success(updated, 'Cập nhật thông tin tài khoản thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật thông tin tài khoản nhân sự.');
  }
}
