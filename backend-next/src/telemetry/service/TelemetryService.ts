import prisma from '@/lib/prisma';
import { GpsLogRequest } from '@/telemetry/dto/GpsLogRequest';
import { RealtimeTelemetryEvent } from '@/telemetry/dto/RealtimeTelemetryEvent';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { telemetryPayloadSchema } from '@/common/validation/ZodSchemas';

/**
 * Service lưu trữ dữ liệu GPS từ thiết bị IoT và cập nhật trạng thái thời gian thực.
 * Tương ứng 1:1 với com.drivelinker.telemetry.service.TelemetryService trong Java.
 */
export class TelemetryService {
  public static async saveGpsLog(request: GpsLogRequest, deviceId: number): Promise<void> {
    const parsed = telemetryPayloadSchema.parse(request);
    if (parsed.latitude === 0 && parsed.longitude === 0) {
      throw new Error('Tọa độ GPS (0, 0) không hợp lệ (thiết bị chưa fix GPS).');
    }

    if (parsed.eventId) {
      const existing = await prisma.gpsLog.findUnique({
        where: { eventId: parsed.eventId },
      });
      if (existing) {
        return;
      }
    }

    const device = await prisma.device.findUnique({
      where: { id: deviceId },
      include: {
        vehicle: true,
        organization: true,
      },
    });

    if (!device || !device.vehicle || !device.organizationId) {
      throw new Error('Thiết bị không tồn tại hoặc chưa được gán vào doanh nghiệp/xe');
    }

    const vehicle = device.vehicle;

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'GPS'
    );

    const recordedAtDate = new Date(request.recordedAt);

    // Lưu log GPS và cập nhật vị trí mới nhất của Xe trong 1 transaction
    await prisma.$transaction(async (tx: { gpsLog: { create: (arg0: { data: { eventId: string; vehicleId: any; monitoringSessionId: any; latitude: number; longitude: number; speed: number; recordedAt: Date; }; }) => any; }; vehicle: { update: (arg0: { where: { id: any; }; data: { lastLatitude: number; lastLongitude: number; lastSpeed: number; lastSeenAt: Date; movementStatus: string; }; }) => any; }; }) => {
      await tx.gpsLog.create({
        data: {
          eventId: request.eventId,
          vehicleId: vehicle.id,
          monitoringSessionId: activeSession!.id,
          latitude: request.latitude,
          longitude: request.longitude,
          speed: request.speed ?? 0,
          recordedAt: recordedAtDate,
        },
      });

      const movementStatus = request.speed && request.speed > 0 ? 'MOVING' : 'STOPPED';

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          lastLatitude: request.latitude,
          lastLongitude: request.longitude,
          lastSpeed: request.speed ?? 0,
          lastSeenAt: recordedAtDate,
          movementStatus: movementStatus,
        },
      });
    });

    // Sự kiện Telemetry thời gian thực (Realtime Event)
    const event = new RealtimeTelemetryEvent(
      vehicle.id,
      request.latitude,
      request.longitude,
      request.speed ?? 0,
      recordedAtDate
    );

    // Log tracking
    console.log(
      `[Telemetry] Recorded GPS for vehicle ${vehicle.licensePlate} (${vehicle.id}): ${request.latitude}, ${request.longitude}`
    );
  }
}

export default TelemetryService;
