import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import PriceChangeService from '@/price/service/PriceChangeService';

/**
 * POST /api/price-requests/[id]/approve
 * Phê duyệt yêu cầu thay đổi giá hợp đồng (chỉ ADMIN/MANAGER).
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
    const approvedPrice =
      body?.approvedPrice !== undefined && body?.approvedPrice !== null
        ? Number(body.approvedPrice)
        : undefined;

    const data = await PriceChangeService.approveRequest(
      requestId,
      user.userId,
      user.organizationId,
      managerNote,
      approvedPrice
    );
    return ApiResponse.success(data, 'Đã phê duyệt thay đổi giá thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi phê duyệt yêu cầu đổi giá.');
  }
}
