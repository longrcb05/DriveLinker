import { NextRequest } from 'next/server';
import CoreAdminController from '@/core/controller/CoreAdminController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const deviceId = parsePositiveIntId(params.id);
  if (!deviceId) return invalidIdResponse('ID thiết bị');
  return CoreAdminController.updateDevice(request, String(deviceId));
}
