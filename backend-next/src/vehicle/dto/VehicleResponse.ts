import { Vehicle } from '@prisma/client';

export interface VehicleDeviceSummary {
  id: number;
  deviceCode: string;
  deviceType: string;
  imei: string | null;
  serialNumber: string | null;
  inventoryStatus: string;
  status: string;
  lastSeenAt: Date | null;
  createdAt: Date;
}

export interface VehicleDeviceDto {
  id: number;
  deviceCode: string;
  deviceType: string;
  category: 'CAMERA' | 'GPS' | 'OTHER';
  imei: string | null;
  serialNumber: string | null;
  inventoryStatus: string;
  status: string;
  lastSeenAt: string | null;
  installedAt: string;
}

function classifyDeviceCategory(rawType: string | null | undefined): 'CAMERA' | 'GPS' | 'OTHER' {
  const upper = String(rawType || '').trim().toUpperCase();
  if (upper.includes('CAM') || upper.includes('DMS') || upper.includes('AI')) return 'CAMERA';
  if (upper.includes('GPS') || upper.includes('TRACK')) return 'GPS';
  return 'OTHER';
}

/**
 * DTO trả về thông tin Phương tiện kèm thiết bị GPS & Camera AI đang gắn trên xe (IO_04).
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
  devices: VehicleDeviceDto[];
  gpsSerial: string | null;
  gpsImei: string | null;
  gpsInstallDate: string | null;
  cameraSerial: string | null;
  cameraImei: string | null;
  cameraInstallDate: string | null;

  constructor(vehicle: Vehicle & { devices?: VehicleDeviceSummary[] }) {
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

    const mappedDevices: VehicleDeviceDto[] = Array.isArray(vehicle.devices)
      ? vehicle.devices.map((d) => ({
          id: d.id,
          deviceCode: d.deviceCode,
          deviceType: d.deviceType,
          category: classifyDeviceCategory(d.deviceType),
          imei: d.imei ?? null,
          serialNumber: d.serialNumber ?? d.deviceCode,
          inventoryStatus: d.inventoryStatus,
          status: d.status,
          lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
          installedAt: d.createdAt.toISOString().slice(0, 10),
        }))
      : [];

    this.devices = mappedDevices;
    const boundGps = mappedDevices.find((d) => d.category === 'GPS') || null;
    const boundCam = mappedDevices.find((d) => d.category === 'CAMERA') || null;

    this.gpsSerial = boundGps ? boundGps.serialNumber || boundGps.deviceCode : null;
    this.gpsImei = boundGps ? boundGps.imei : null;
    this.gpsInstallDate = boundGps ? boundGps.installedAt : null;

    this.cameraSerial = boundCam ? boundCam.serialNumber || boundCam.deviceCode : null;
    this.cameraImei = boundCam ? boundCam.imei : null;
    this.cameraInstallDate = boundCam ? boundCam.installedAt : null;
  }
}

export default VehicleResponse;

