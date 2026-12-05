import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/cancel
 * Hủy hợp đồng (ADMIN/MANAGER/STAFF có quyền ghi).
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

    await RentalContractService.cancelContract(contractId, user.organizationId);
    return ApiResponse.success(null, 'Đã hủy hợp đồng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi hủy hợp đồng.');
  }
}
