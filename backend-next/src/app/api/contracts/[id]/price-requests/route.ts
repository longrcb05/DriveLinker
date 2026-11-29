import { NextRequest } from 'next/server';
import PriceChangeController from '@/price/controller/PriceChangeController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const contractId = parsePositiveIntId(params.id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');
  return PriceChangeController.createRequest(request, contractId);
}

