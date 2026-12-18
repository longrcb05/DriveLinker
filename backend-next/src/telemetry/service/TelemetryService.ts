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
  /**
   * Tiếp nhận và lưu tọa độ GPS từ thiết bị IoT:
   * - Chặn tọa độ lỗi (0, 0) và kiểm tra Idempotency theo eventId.
   * - Dùng prisma.$transaction ghi đồng thời vào GpsLog (lịch sử) và Vehicle (vị trí hiện tại).
   */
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

    // Nếu Camera AI gửi kèm vehiclePlate thuộc cùng doanh nghiệp, cập nhật GPS đúng vào xe đó
    let vehicle = device.vehicle;
    const requestedPlate = String(parsed.vehiclePlate || '').trim();
    if (requestedPlate) {
      const normalizedReq = requestedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const normalizedDev = vehicle.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (normalizedReq && normalizedReq !== normalizedDev) {
        const orgVehicles = await prisma.vehicle.findMany({
          where: { organizationId: device.organizationId },
        });
        const matched = orgVehicles.find(
          (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedReq
        );
        if (matched) {
          vehicle = matched;
        }
      }
    }

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'GPS'
    );

    const speedValue = parsed.speed ?? 0;

    // Lưu log GPS và chỉ cập nhật vị trí mới nhất của Xe nếu điểm mới >= lastSeenAt (tránh dữ liệu offline cũ ghi đè vị trí hiện tại)
    await prisma.$transaction(async (tx) => {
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

      const currentVehicle = await tx.vehicle.findUnique({
        where: { id: vehicle.id },
        select: { lastSeenAt: true },
      });

      const isNewerOrEqual =
        !currentVehicle?.lastSeenAt ||
        recordedAtDate.getTime() >= currentVehicle.lastSeenAt.getTime();

      if (isNewerOrEqual) {
        const derivedStatus = speedValue >= 3 ? 'MOVING' : 'STOPPED';
        const movementStatus = parsed.movementStatus || derivedStatus;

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
      }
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
