import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/handover
 * Bàn giao xe cho khách và kích hoạt phiên giám sát.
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

    await RentalContractService.handoverVehicle(contractId, user.organizationId);
    return ApiResponse.success(null, 'Bàn giao xe thành công. Đã kích hoạt phiên giám sát.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi bàn giao xe.');
  }
}
