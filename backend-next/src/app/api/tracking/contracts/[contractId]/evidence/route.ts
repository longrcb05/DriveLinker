import { NextRequest } from 'next/server';
import EvidenceController from '@/tracking/controller/EvidenceController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function GET(
  request: NextRequest,
  { params }: { params: { contractId: string } }
) {
  const contractId = parsePositiveIntId(params.contractId);
  if (!contractId) return invalidIdResponse('ID hợp đồng');
  return EvidenceController.getContractEvidence(request, contractId);
}

