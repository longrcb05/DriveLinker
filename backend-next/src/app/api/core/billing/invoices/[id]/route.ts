import { NextRequest } from 'next/server';
import CorePlatformController from '@/core/controller/CorePlatformController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const invoiceId = parsePositiveIntId(params.id);
  if (!invoiceId) return invalidIdResponse('ID hóa đơn');
  return CorePlatformController.deleteBillingInvoice(request, invoiceId);
}
