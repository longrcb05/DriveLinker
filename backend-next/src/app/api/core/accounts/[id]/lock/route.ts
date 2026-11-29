import { NextRequest } from 'next/server';
import CoreAdminController from '@/core/controller/CoreAdminController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const accountId = parsePositiveIntId(params.id);
  if (!accountId) return invalidIdResponse('ID tài khoản Core Admin');
  return CoreAdminController.toggleAccountLock(request, String(accountId));
}
