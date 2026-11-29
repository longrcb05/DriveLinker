import { NextRequest } from 'next/server';
import TenantController from '@/tenant/controller/TenantController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const deviceId = parsePositiveIntId(params.id);
  if (!deviceId) return invalidIdResponse('ID thiết bị');
  return TenantController.updateDeviceStatus(request, String(deviceId));
}
