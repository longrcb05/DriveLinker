import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

/**
 * POST /api/core/billing/settle
 * Ghi nhận thanh toán hóa đơn cước phí.
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const body = await request.json();
    const settled = await CorePlatformService.settleBillingInvoice(body);
    return ApiResponse.success(settled, 'Ghi nhận thanh toán thành công');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi thanh toán hóa đơn.');
  }
}
