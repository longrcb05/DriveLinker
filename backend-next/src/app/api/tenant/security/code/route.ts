import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TenantService from '@/tenant/service/TenantService';

/**
 * PUT /api/tenant/security/code
 * Đổi mã doanh nghiệp (chỉ ADMIN/MANAGER).
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    const body = await request.json();
    const { newCode } = body;
    if (!newCode) {
      return ApiResponse.error('Vui lòng nhập mã doanh nghiệp mới.', 400);
    }

    const result = await TenantService.updateCompanyCode(user.organizationId, newCode, user.userId, {
      isImpersonating: user.isImpersonating,
      coreAdminId: user.coreAdminId,
    });
    return ApiResponse.success({
      message: 'Đổi mã doanh nghiệp thành công!',
      companyCode: result.companyCode,
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật mã công ty.');
  }
}
