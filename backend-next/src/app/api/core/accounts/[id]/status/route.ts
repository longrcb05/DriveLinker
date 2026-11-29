import { NextRequest } from 'next/server';
import CorePlatformController from '@/core/controller/CorePlatformController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const targetId = parsePositiveIntId(params.id);
  if (!targetId) return invalidIdResponse('ID tài khoản Core Admin');
  return CorePlatformController.updateAccountStatus(request, targetId);
}

