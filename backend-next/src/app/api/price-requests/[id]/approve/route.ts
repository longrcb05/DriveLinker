import { NextRequest } from 'next/server';
import PriceChangeController from '@/price/controller/PriceChangeController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const requestId = parsePositiveIntId(params.id);
  if (!requestId) return invalidIdResponse('ID yêu cầu đổi giá');
  return PriceChangeController.approveRequest(request, requestId);
}

