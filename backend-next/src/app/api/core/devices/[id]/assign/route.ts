import { NextRequest } from 'next/server';
import CorePlatformController from '@/core/controller/CorePlatformController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const deviceId = parsePositiveIntId(params.id);
  if (!deviceId) return invalidIdResponse('ID thiết bị');
  return CorePlatformController.assignDevice(request, deviceId);
}

