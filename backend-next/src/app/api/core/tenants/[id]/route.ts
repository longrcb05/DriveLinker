import { NextRequest } from 'next/server';
import CorePlatformController from '@/core/controller/CorePlatformController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const tenantId = parsePositiveIntId(params.id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');
  return CorePlatformController.updateTenant(request, tenantId);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const tenantId = parsePositiveIntId(params.id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');
  return CorePlatformController.deleteTenant(request, tenantId);
}

