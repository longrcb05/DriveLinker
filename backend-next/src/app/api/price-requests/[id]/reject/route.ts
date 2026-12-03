import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import PriceChangeService from '@/price/service/PriceChangeService';

/**
 * POST /api/price-requests/[id]/reject
 * Từ chối yêu cầu thay đổi giá hợp đồng (chỉ ADMIN/MANAGER).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requestId = parsePositiveIntId(id);
  if (!requestId) return invalidIdResponse('ID yêu cầu đổi giá');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    const body = await request.json().catch(() => null);
    const managerNote = typeof body?.managerNote === 'string' ? body.managerNote : undefined;

    const data = await PriceChangeService.rejectRequest(
      requestId,
      user.userId,
      user.organizationId,
      managerNote
    );
    return ApiResponse.success(data, 'Đã từ chối yêu cầu thay đổi giá.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi từ chối yêu cầu đổi giá.');
  }
}
