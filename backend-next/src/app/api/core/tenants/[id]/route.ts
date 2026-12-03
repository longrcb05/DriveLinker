import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * PATCH /api/core/tenants/[id]
 * Cập nhật thông tin hoặc gói cước doanh nghiệp.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const tenantId = parsePositiveIntId(id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');

  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const body = await request.json();
    const updated = await CorePlatformService.updateTenant(tenantId, body);
    return ApiResponse.success(updated, 'Cập nhật thông tin doanh nghiệp thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật doanh nghiệp.');
  }
}

/**
 * DELETE /api/core/tenants/[id]
 * Xóa doanh nghiệp khỏi nền tảng (chỉ SUPER_ADMIN).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const tenantId = parsePositiveIntId(id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');

  try {
    await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
    const deleted = await CorePlatformService.deleteTenant(tenantId);
    return ApiResponse.success(deleted, 'Đã xóa doanh nghiệp thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xóa doanh nghiệp.');
  }
}
