import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * POST /api/contracts/[id]/resign
 * Lưu chữ ký điện tử ký lại cho hợp đồng lên Cloudinary + AuditLog để đồng bộ đa thiết bị.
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
    const signatureData = typeof body?.signatureData === 'string' ? body.signatureData : '';

    const result = await RentalContractService.resignContract(
      contractId,
      user.organizationId,
      user.userId,
      signatureData
    );

    return ApiResponse.success(result, 'Đã đồng bộ chữ ký điện tử hợp đồng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lưu chữ ký điện tử hợp đồng.');
  }
}
