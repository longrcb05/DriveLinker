import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/confirm
 * Xác nhận hợp đồng (ADMIN/MANAGER/STAFF có quyền ghi).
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

    await RentalContractService.confirmContract(contractId, user.organizationId);
    return ApiResponse.success(null, 'Xác nhận hợp đồng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xác nhận hợp đồng.');
  }
}
