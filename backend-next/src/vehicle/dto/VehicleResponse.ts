import { Vehicle } from '@prisma/client';

/**
 * DTO trả về thông tin Phương tiện.
 * Tương ứng 1:1 với com.drivelinker.vehicle.dto.VehicleResponse trong Java.
 */
export class VehicleResponse {
  id: number;
  licensePlate: string;
  vehicleType: string | null;
  brand: string | null;
  model: string | null;
  year: number | null;
  seats: number | null;
  driverName: string | null;
  driverPhone: string | null;
  status: string;
  movementStatus: string;
  lastLatitude: number | null;
  lastLongitude: number | null;
  lastSpeed: number | null;
  lastSeenAt: string | null;
  createdAt: string;

  constructor(vehicle: Vehicle) {
    this.id = vehicle.id;
    this.licensePlate = vehicle.licensePlate;
    this.vehicleType = vehicle.vehicleType;
    this.brand = vehicle.brand;
    this.model = vehicle.model;
    this.year = vehicle.year;
    this.seats = vehicle.seats;
    this.driverName = vehicle.driverName;
    this.driverPhone = vehicle.driverPhone;
    this.status = vehicle.status;
    this.movementStatus = vehicle.movementStatus;
    this.lastLatitude = vehicle.lastLatitude;
    this.lastLongitude = vehicle.lastLongitude;
    this.lastSpeed = vehicle.lastSpeed;
    this.lastSeenAt = vehicle.lastSeenAt ? vehicle.lastSeenAt.toISOString() : null;
    this.createdAt = vehicle.createdAt.toISOString();
  }
}

export default VehicleResponse;

