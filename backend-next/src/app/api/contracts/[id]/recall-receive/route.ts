import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/recall-receive
 * Xác nhận đã nhận xe thu hồi về bãi (Chờ kiểm tra).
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

    let body: Record<string, unknown> | undefined;
    try {
      body = await request.json();
    } catch {
      body = undefined;
    }

    const result = await RentalContractService.receiveRecalledVehicle(contractId, user.organizationId, body as any);
    return ApiResponse.success(result, 'Đã ghi nhận tiếp nhận xe thu hồi và biên bản hiện trường.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xác nhận nhận xe thu hồi.');
  }
}
