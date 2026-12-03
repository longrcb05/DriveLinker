import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/recall
 * Khởi tạo yêu cầu thu hồi xe (PENDING_RECALL).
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

    const body = await request.json().catch(() => null);
    const note = typeof body?.note === 'string' ? body.note : undefined;

    await RentalContractService.recallContract(contractId, user.organizationId, note);
    return ApiResponse.success(null, 'Đã khởi tạo yêu cầu thu hồi xe (PENDING_RECALL).');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi yêu cầu thu hồi xe.');
  }
}
