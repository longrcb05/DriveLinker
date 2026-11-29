import { NextRequest } from 'next/server';
import VehicleController from '@/vehicle/controller/VehicleController';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const vehicleId = parsePositiveIntId(params.id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');
  return VehicleController.getVehicleById(request, vehicleId);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const vehicleId = parsePositiveIntId(params.id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');
  return VehicleController.updateVehicle(request, vehicleId);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const vehicleId = parsePositiveIntId(params.id);
  if (!vehicleId) return invalidIdResponse('ID phương tiện');
  return VehicleController.deleteVehicle(request, vehicleId);
}

