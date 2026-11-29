import { NextRequest } from 'next/server';
import DashboardController from '@/dashboard/controller/DashboardController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const vehicleId = parsePositiveIntId(params.id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');
  return DashboardController.getJourney(request, vehicleId);
}

