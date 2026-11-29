import { NextRequest } from 'next/server';
import CoreAdminController from '@/core/controller/CoreAdminController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const tenantId = parsePositiveIntId(params.id);
  if (!tenantId) return invalidIdResponse('ID doanh nghiệp');
  return CoreAdminController.impersonate(request, String(tenantId));
}
