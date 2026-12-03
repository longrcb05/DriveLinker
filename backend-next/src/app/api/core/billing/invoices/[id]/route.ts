import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * DELETE /api/core/billing/invoices/[id]
 * Xóa hóa đơn cước phí.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const invoiceId = parsePositiveIntId(id);
  if (!invoiceId) return invalidIdResponse('ID hóa đơn');

  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const deleted = await CorePlatformService.deleteBillingInvoice(invoiceId);
    return ApiResponse.success(deleted, 'Xóa hóa đơn thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xóa hóa đơn.');
  }
}
