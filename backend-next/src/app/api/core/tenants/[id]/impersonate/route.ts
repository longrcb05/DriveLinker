import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CoreAdminService from '@/core/service/CoreAdminService';

/**
 * POST /api/core/tenants/[id]/impersonate
 * Tạo phiên nhập vai xem hộ doanh nghiệp (SUPER_ADMIN / SUPPORT_ADMIN).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const tenantId = parsePositiveIntId(id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');

  try {
    const admin = await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.SUPPORT_ADMIN,
    ]);
    const result = await CoreAdminService.impersonate(tenantId, admin.userId);
    return ApiResponse.success(result);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tạo phiên nhập vai doanh nghiệp.');
  }
}
