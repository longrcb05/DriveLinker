import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import EvidenceService from '@/tracking/service/EvidenceService';

/**
 * GET /api/tracking/contracts/[contractId]/evidence
 * Lấy danh sách bằng chứng vi phạm gắn với hợp đồng.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ contractId: string }> }
) {
  const { contractId: rawContractId } = await params;
  const contractId = parsePositiveIntId(rawContractId);
  if (!contractId) return invalidIdResponse('ID hợp đồng');

  try {
    const user = await RoleGuard.requireAuth(request);
    const data = await EvidenceService.getContractEvidence(contractId, user.organizationId);
    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải bằng chứng vi phạm hợp đồng.');
  }
}
