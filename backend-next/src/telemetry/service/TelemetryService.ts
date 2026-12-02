import prisma from '@/lib/prisma';
import { GpsLogRequest } from '@/telemetry/dto/GpsLogRequest';
import { RealtimeTelemetryEvent } from '@/telemetry/dto/RealtimeTelemetryEvent';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { telemetryPayloadSchema } from '@/common/validation/ZodSchemas';
import { AppError } from '@/common/errors/ApiErrorHandler';

/**
 * Service lưu trữ dữ liệu GPS từ thiết bị IoT và cập nhật trạng thái thời gian thực.
 * Tương ứng 1:1 với com.drivelinker.telemetry.service.TelemetryService trong Java.
 */
export class TelemetryService {
  public static async saveGpsLog(request: GpsLogRequest, deviceId: number): Promise<void> {
    const parsed = telemetryPayloadSchema.parse(request);
    if (parsed.latitude === 0 && parsed.longitude === 0) {
      throw new AppError('Tọa độ GPS (0, 0) không hợp lệ (thiết bị chưa fix GPS).', 400);
    }

    const recordedAtDate = new Date(parsed.recordedAt);
    if (Number.isNaN(recordedAtDate.getTime())) {
      throw new AppError('Thời gian recordedAt không hợp lệ.', 400);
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
      throw new AppError('Thiết bị không tồn tại hoặc chưa được gán vào doanh nghiệp/xe', 400);
    }

    const vehicle = device.vehicle;

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'GPS'
    );

    const speedValue = parsed.speed ?? 0;

    // Lưu log GPS và cập nhật vị trí mới nhất của Xe trong 1 transaction
    await prisma.$transaction(async (tx: { gpsLog: { create: (arg0: { data: { eventId: string; vehicleId: any; monitoringSessionId: any; latitude: number; longitude: number; speed: number; recordedAt: Date; }; }) => any; }; vehicle: { update: (arg0: { where: { id: any; }; data: { lastLatitude: number; lastLongitude: number; lastSpeed: number; lastSeenAt: Date; movementStatus: string; }; }) => any; }; }) => {
      await tx.gpsLog.create({
        data: {
          eventId: parsed.eventId,
          vehicleId: vehicle.id,
          monitoringSessionId: activeSession.id,
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          speed: speedValue,
          recordedAt: recordedAtDate,
        },
      });

      const movementStatus = speedValue > 0 ? 'MOVING' : 'STOPPED';

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          lastLatitude: parsed.latitude,
          lastLongitude: parsed.longitude,
          lastSpeed: speedValue,
          lastSeenAt: recordedAtDate,
          movementStatus,
        },
      });
    });

    // Sự kiện Telemetry thời gian thực (Realtime Event)
    const event = new RealtimeTelemetryEvent(
      vehicle.id,
      parsed.latitude,
      parsed.longitude,
      speedValue,
      recordedAtDate
    );

    // Log tracking
    console.log(
      `[Telemetry] Recorded GPS for vehicle ${vehicle.licensePlate} (${vehicle.id}): ${event.latitude}, ${event.longitude}`
    );
  }
}

export default TelemetryService;
