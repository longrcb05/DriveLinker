import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import PriceChangeService from '@/price/service/PriceChangeService';

/**
 * GET /api/price-requests
 * Lấy danh sách yêu cầu thay đổi giá của doanh nghiệp.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;

    const list = await PriceChangeService.getRequests(user.organizationId, status);
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách yêu cầu đổi giá.');
  }
}
