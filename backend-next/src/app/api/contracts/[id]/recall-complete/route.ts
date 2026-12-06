import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/recall-complete
 * Hoàn tất thu hồi xe và đóng hợp đồng.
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

    await RentalContractService.completeRecall(contractId, user.organizationId, body as any);
    return ApiResponse.success(null, 'Đã hoàn tất thu hồi và đóng hợp đồng.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi hoàn tất thu hồi.');
  }
}
