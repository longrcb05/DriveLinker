import { NextRequest } from 'next/server';
import RentalContractController from '@/rental/controller/RentalContractController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const contractId = parsePositiveIntId(params.id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');
  return RentalContractController.getContractById(request, contractId);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const contractId = parsePositiveIntId(params.id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');
  return RentalContractController.updateContract(request, contractId);
}

