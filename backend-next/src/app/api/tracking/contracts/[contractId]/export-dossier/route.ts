import { NextRequest, NextResponse } from 'next/server';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import EvidenceService from '@/tracking/service/EvidenceService';

/**
 * GET /api/tracking/contracts/[contractId]/export-dossier
 * Xuất hồ sơ vi phạm hợp đồng dạng HTML.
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
    const html = await EvidenceService.exportContractDossierHtml(contractId, user.organizationId);

    return new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `inline; filename="dossier_contract_${contractId}.html"`,
      },
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xuất hồ sơ vi phạm hợp đồng.');
  }
}
