import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import PriceChangeService from '@/price/service/PriceChangeService';

/**
 * POST /api/contracts/[id]/price-requests
 * Gửi yêu cầu thay đổi giá hợp đồng.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const contractId = parsePositiveIntId(id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const data = await PriceChangeService.createRequest(contractId, user.userId, body);
    return ApiResponse.success(data, 'Đã gửi yêu cầu thay đổi giá thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi gửi yêu cầu đổi giá.');
  }
}
