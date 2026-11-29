import { NextRequest } from 'next/server';
import CustomerController from '@/customer/controller/CustomerController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const customerId = parsePositiveIntId(params.id);
  if (!customerId) return invalidIdResponse('ID khách hàng');
  return CustomerController.getCustomerById(request, customerId);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const customerId = parsePositiveIntId(params.id);
  if (!customerId) return invalidIdResponse('ID khách hàng');
  return CustomerController.updateCustomer(request, customerId);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const customerId = parsePositiveIntId(params.id);
  if (!customerId) return invalidIdResponse('ID khách hàng');
  return CustomerController.deleteCustomer(request, customerId);
}

