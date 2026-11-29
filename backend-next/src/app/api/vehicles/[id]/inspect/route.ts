import { NextRequest } from 'next/server';
import VehicleController from '@/vehicle/controller/VehicleController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const vehicleId = parsePositiveIntId(params.id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');
  return VehicleController.inspectVehicle(request, vehicleId);
}

