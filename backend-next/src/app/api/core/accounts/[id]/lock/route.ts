import { NextRequest } from 'next/server';
import CoreAdminController from '@/core/controller/CoreAdminController';

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  return CoreAdminController.toggleAccountLock(request, params.id);
}
