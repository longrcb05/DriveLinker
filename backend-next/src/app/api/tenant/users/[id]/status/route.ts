import { NextRequest } from 'next/server';
import TenantController from '@/tenant/controller/TenantController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const userId = parsePositiveIntId(params.id);
  if (!userId) return invalidIdResponse('ID nhân sự');
  return TenantController.updateUserStatus(request, userId);
}

