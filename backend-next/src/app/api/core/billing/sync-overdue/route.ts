import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/core/billing/sync-overdue
 * Quét & cập nhật tự động trạng thái quá hạn ở tầng DB:
 * - Hóa đơn PENDING / PARTIAL quá hạn dueDate -> OVERDUE
 * - Doanh nghiệp ACTIVE / TRIAL quá hạn planExpiresAt -> SUSPENDED
 *
 * Cho phép gọi từ:
 * 1) Render Cron Job / GitHub Actions với header `x-cron-secret: <CRON_SECRET>`
 * 2) Core Admin (SUPER_ADMIN / BILLING_ADMIN) qua Bearer JWT Token
 */
export async function POST(request: NextRequest) {
  try {
    const configuredSecret = (process.env.CRON_SECRET || '').trim();
    const providedSecret = (request.headers.get('x-cron-secret') || '').trim();
    const isCronAuthorized = Boolean(configuredSecret && providedSecret === configuredSecret);

    if (!isCronAuthorized) {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
    }

    const result = await CorePlatformService.syncOverdueSubscriptionsAndInvoices();
    return ApiResponse.success(
      result,
      'Đã đồng bộ trạng thái quá hạn gói dịch vụ và hóa đơn.'
    );
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi đồng bộ trạng thái quá hạn.');
  }
}
