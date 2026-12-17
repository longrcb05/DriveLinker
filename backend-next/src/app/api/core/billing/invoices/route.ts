import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/core/billing/invoices
 * Lấy danh sách hóa đơn cước phí của các doanh nghiệp.
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const list = await CorePlatformService.getBillingInvoices();
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách hóa đơn.');
  }
}

/**
 * POST /api/core/billing/invoices
 * Tạo hóa đơn cước phí mới cho doanh nghiệp.
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireCoreAdmin(request, [
      CORE_ADMIN_ROLES.SUPER_ADMIN,
      CORE_ADMIN_ROLES.BILLING_ADMIN,
    ]);
    const body = await request.json();
    const created = await CorePlatformService.createBillingInvoice(body);
    return ApiResponse.success(created, 'Tạo hóa đơn thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tạo hóa đơn.');
  }
}
