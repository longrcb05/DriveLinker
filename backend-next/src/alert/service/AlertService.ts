import prisma from '@/lib/prisma';
import { AlertRequest } from '@/alert/dto/AlertRequest';
import { RealtimeAlertEvent } from '@/alert/dto/RealtimeAlertEvent';
import { AlertDetailResponse } from '@/alert/dto/AlertDetailResponse';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { ResolutionStatus } from '@/alert/enums/ResolutionStatus';
import { AppError, ConflictError } from '@/common/errors/ApiErrorHandler';
import { alertPayloadSchema } from '@/common/validation/ZodSchemas';
import { AuthenticatedDeviceContext } from '@/common/security/DeviceAuthenticationFilter';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * Chỉ coi 2 bản ghi khác eventId là trùng lặp gần khi một bên đến từ cầu nối HF IoT (ALT-)
 * và bên còn lại đến từ cầu nối trình duyệt dự phòng (CAM-) trong cùng 1 khoảnh khắc.
 * Các sự kiện độc lập từ cùng 1 thiết bị Edge AI (ALT-1, ALT-2, ALT-3) hoặc bộ đệm ngoại tuyến
 * (OFFLINE-1, OFFLINE-2, OFFLINE-3) khi đồng bộ lại sau khi mất mạng sẽ KHÔNG bị bỏ sót.
 */
function isCrossBridgeNearDuplicate(incomingEventId: string, existingEventId: string): boolean {
  const inc = incomingEventId.trim().toUpperCase();
  const ext = existingEventId.trim().toUpperCase();
  const incIsAlt = inc.startsWith('ALT-');
  const extIsAlt = ext.startsWith('ALT-');
  const incIsCam = inc.startsWith('CAM-');
  const extIsCam = ext.startsWith('CAM-');
  return (incIsAlt && extIsCam) || (incIsCam && extIsAlt);
}

/**
 * Service lưu trữ, truy vấn và xử lý Cảnh báo (Alerts).
 * Tương ứng 1:1 với com.drivelinker.alert.service.AlertService trong Java.
 */
export class AlertService {
  /**
   * Lưu Cảnh báo từ Thiết bị IoT gửi lên
   */
  public static async saveAlert(
    request: AlertRequest,
    deviceOrId: number | AuthenticatedDeviceContext
  ): Promise<void> {
    const parsed = alertPayloadSchema.parse(request);
    const occurredAtDate = new Date(parsed.occurredAt);
    if (Number.isNaN(occurredAtDate.getTime())) {
      throw new AppError('Thời gian occurredAt không hợp lệ.', 400);
    }

    const deviceId = typeof deviceOrId === 'number' ? deviceOrId : deviceOrId.deviceId;
    const device = await prisma.device.findUnique({
      where: { id: deviceId },
      include: {
        vehicle: true,
        organization: true,
      },
    });

    if (!device || !device.vehicle || !device.organizationId) {
      throw new AppError(`Thiết bị ${deviceId} chưa được gán xe hoặc doanh nghiệp.`, 400);
    }

    // Nếu Camera AI gửi kèm vehiclePlate thuộc cùng doanh nghiệp, gắn cảnh báo vào đúng xe đó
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
    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);

    // Cập nhật bộ nhớ đệm trạng thái thời gian thực theo đúng thiết bị & doanh nghiệp
    AiLiveStateManager.updateAlert(
      {
        eventId: parsed.eventId,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        drowsinessScore: parsed.drowsinessScore ?? undefined,
        reason: parsed.reason ?? undefined,
        folder: parsed.folder ?? undefined,
        ear: parsed.ear ?? undefined,
        mar: parsed.mar ?? undefined,
        occurredAt: occurredAtDate.toISOString(),
      },
      {
        organizationId: device.organizationId,
        deviceCode: device.deviceCode,
        vehiclePlate: vehicle.licensePlate,
        skipAutoPersist: isCloudEnv,
      }
    );
    if (isCloudEnv) {
      await AiLiveStateManager.persistToDb(device.deviceCode);
    }

    // Idempotency check: Tránh trùng lặp tuyệt đối theo eventId và chống trùng chéo giữa HF IoT <-> FE Bridge
    const existingAlert = await prisma.alert.findUnique({
      where: { eventId: parsed.eventId },
    });
    if (existingAlert) {
      return;
    }

    const windowStart = new Date(occurredAtDate.getTime() - 1500);
    const windowEnd = new Date(occurredAtDate.getTime() + 1500);
    const nearDuplicates = await prisma.alert.findMany({
      where: {
        organizationId: device.organizationId,
        vehicleId: vehicle.id,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        occurredAt: { gte: windowStart, lte: windowEnd },
      },
      select: { id: true, eventId: true },
      take: 5,
    });
    if (nearDuplicates.some((d) => isCrossBridgeNearDuplicate(parsed.eventId, d.eventId))) {
      return;
    }

    const normalizedAlertType = String(parsed.alertType || '').trim().toUpperCase();
    const isNoFaceDistraction =
      normalizedAlertType === 'NO_FACE' ||
      normalizedAlertType === 'UNKNOWN' ||
      normalizedAlertType === 'DISTRACTION';

    // Quy tắc nghiệp vụ: Mất tập trung (dựa trên không có khuôn mặt) CHỈ tính khi đang lái xe; khi dừng xe không ghi nhận
    const explicitStopped =
      parsed.isDriving === false ||
      parsed.movementStatus === 'STOPPED' ||
      parsed.movementStatus === 'PARKED';
    const explicitMoving =
      parsed.isDriving === true || parsed.movementStatus === 'MOVING';
    const vehicleIsStopped =
      explicitStopped ||
      (!explicitMoving &&
        (vehicle.movementStatus === 'STOPPED' || vehicle.movementStatus === 'PARKED'));

    if (isNoFaceDistraction && vehicleIsStopped) {
      console.log(
        `[Alert] Bỏ qua cảnh báo Mất tập trung (${normalizedAlertType}) vì xe ${vehicle.licensePlate} đang dừng (${parsed.movementStatus || vehicle.movementStatus}).`
      );
      return;
    }

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'Cảnh báo'
    );

    const hasValidAlertCoords =
      typeof parsed.latitude === 'number' &&
      typeof parsed.longitude === 'number' &&
      !(parsed.latitude === 0 && parsed.longitude === 0);

    const savedAlert = await prisma.alert.create({
      data: {
        eventId: parsed.eventId,
        organizationId: device.organizationId,
        vehicleId: vehicle.id,
        monitoringSessionId: activeSession.id,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        drowsinessScore: parsed.drowsinessScore ?? null,
        latitude: hasValidAlertCoords ? parsed.latitude! : (vehicle.lastLatitude ?? null),
        longitude: hasValidAlertCoords ? parsed.longitude! : (vehicle.lastLongitude ?? null),
        resolutionStatus: 'NEW',
        occurredAt: occurredAtDate,
      },
    });

    const isNewerThanLastSeen =
      !vehicle.lastSeenAt || occurredAtDate.getTime() >= vehicle.lastSeenAt.getTime();
    if ((hasValidAlertCoords || explicitMoving) && isNewerThanLastSeen) {
      try {
        await prisma.vehicle.update({
          where: { id: vehicle.id },
          data: {
            ...(hasValidAlertCoords
              ? { lastLatitude: parsed.latitude!, lastLongitude: parsed.longitude! }
              : {}),
            ...(explicitMoving ? { movementStatus: 'MOVING' } : {}),
            lastSeenAt: occurredAtDate,
          },
        });
      } catch {
        // Không chặn luồng lưu cảnh báo nếu cập nhật vị trí xe gặp lỗi thoáng qua
      }
    }

    const realtimeEvent = new RealtimeAlertEvent(
      savedAlert.id.toString(),
      savedAlert.alertType,
      savedAlert.severityLevel,
      vehicle.id,
      savedAlert.latitude,
      savedAlert.longitude,
      occurredAtDate
    );

    console.log(
      `[Alert] Triggered ${savedAlert.severityLevel} Alert: ${savedAlert.alertType} for vehicle ${vehicle.licensePlate} (${vehicle.id}) [${realtimeEvent.occurredAt.toISOString()}]`
    );
  }

  /**
   * Lấy danh sách Cảnh báo cho Web Frontend (có thể lọc theo status)
   */
  public static async getAlerts(
    organizationId: number,
    statusFilter?: string
  ): Promise<AlertDetailResponse[]> {
    const whereCondition: any = {
      organizationId,
      alertType: { notIn: ['SPEEDING', 'OVERSPEED'] },
    };

    if (statusFilter && statusFilter.trim() !== '') {
      const normalizedStatus = statusFilter.trim().toUpperCase();
      if (normalizedStatus === 'OPEN' || normalizedStatus === 'ACTIVE') {
        whereCondition.resolutionStatus = { in: ['NEW', 'IN_PROGRESS'] };
      } else if (normalizedStatus !== 'ALL') {
        whereCondition.resolutionStatus = normalizedStatus;
      }
    }

    const list = await prisma.alert.findMany({
      where: whereCondition,
      include: {
        vehicle: true,
        resolver: true,
      },
      orderBy: { occurredAt: 'desc' },
      take: 100,
    });

    return list.map((item: any) => new AlertDetailResponse(item));
  }

  /**
   * Nhân viên trực điều hành xác nhận đã xử lý cảnh báo
   */
  public static async resolveAlert(
    alertId: string | number,
    userId: number,
    organizationId: number,
    note?: string,
    actionName?: string
  ): Promise<AlertDetailResponse> {
    const idStr = String(alertId).trim();
    if (!/^\d+$/.test(idStr)) {
      throw new Error('ID cảnh báo không hợp lệ.');
    }
    const numericId = BigInt(idStr);

    const existingAlert = await prisma.alert.findFirst({
      where: {
        id: numericId,
        organizationId,
      },
    });

    if (!existingAlert) {
      throw new Error('Không tìm thấy cảnh báo hoặc bạn không có quyền truy cập.');
    }

    if (existingAlert.resolutionStatus === 'RESOLVED') {
      throw new ConflictError('Cảnh báo này đã được giải quyết trước đó.');
    }

    const now = new Date();

    const updatedAlert = await prisma.$transaction(async (tx: { alert: { updateMany: (arg0: { where: { id: bigint; organizationId: number; resolutionStatus: { not: string; }; }; data: { resolutionStatus: string; resolvedBy: number; resolvedAt: Date; resolutionNote: string | null; }; }) => any; findUniqueOrThrow: (arg0: { where: { id: bigint; }; include: { vehicle: boolean; resolver: boolean; }; }) => any; }; alertAction: { create: (arg0: { data: { alertId: bigint; action: string; performedBy: number; note: string; }; }) => any; }; }) => {
      const claim = await tx.alert.updateMany({
        where: {
          id: numericId,
          organizationId,
          resolutionStatus: { not: 'RESOLVED' },
        },
        data: {
          resolutionStatus: 'RESOLVED',
          resolvedBy: userId,
          resolvedAt: now,
          resolutionNote: note?.slice(0, 500) || null,
        },
      });
      if (claim.count === 0) {
        throw new ConflictError('Cảnh báo này vừa được xử lý bởi một nhân viên khác.');
      }

      const alert = await tx.alert.findUniqueOrThrow({
        where: { id: numericId },
        include: {
          vehicle: true,
          resolver: true,
        },
      });

      // 2. Ghi nhận lịch sử hành động giải quyết
      await tx.alertAction.create({
        data: {
          alertId: numericId,
          action: actionName || 'RESOLVE_ALERT',
          performedBy: userId,
          note: note || 'Nhân viên đã gọi điện nhắc nhở tài xế an toàn',
        },
      });

      return alert;
    });

    return new AlertDetailResponse(updatedAlert);
  }

  /**
   * Ghi nhận thao tác can thiệp (VD: phát còi cabin khẩn cấp CABIN_ALARM)
   * mà KHÔNG đóng/resolve nhầm cảnh báo đang hoạt động (FE-M1).
   */
  public static async recordAlertAction(
    alertId: string | number,
    userId: number,
    organizationId: number,
    actionName: string,
    note?: string
  ): Promise<{ id: string; alertId: string; action: string; resolutionStatus: string }> {
    const idStr = String(alertId).trim();
    if (!/^\d+$/.test(idStr)) {
      throw new Error('ID cảnh báo không hợp lệ.');
    }
    const numericId = BigInt(idStr);

    const existingAlert = await prisma.alert.findFirst({
      where: {
        id: numericId,
        organizationId,
      },
    });
    if (!existingAlert) {
      throw new Error('Không tìm thấy cảnh báo hoặc bạn không có quyền truy cập.');
    }

    const cleanAction = (actionName || 'CABIN_ALARM').trim().toUpperCase().slice(0, 50);
    const createdAction = await prisma.alertAction.create({
      data: {
        alertId: numericId,
        action: cleanAction,
        performedBy: userId,
        note: (note || 'Kích hoạt còi cảnh báo cabin từ trung tâm điều hành').slice(0, 500),
      },
    });

    // Chuyển trạng thái cảnh báo từ NEW -> IN_PROGRESS khi điều hành viên đã tác động can thiệp
    let nextStatus = existingAlert.resolutionStatus;
    if (existingAlert.resolutionStatus === 'NEW') {
      await prisma.alert.update({
        where: { id: numericId },
        data: { resolutionStatus: 'IN_PROGRESS' },
      });
      nextStatus = 'IN_PROGRESS';
    }

    return {
      id: createdAction.id.toString(),
      alertId: existingAlert.id.toString(),
      action: createdAction.action,
      resolutionStatus: nextStatus,
    };
  }

  /**
   * Ghi nhận trực tiếp cảnh báo từ tab Camera giả lập (/camera) đã đăng nhập JWT:
   * - Hoạt động cho MỌI xe thuộc doanh nghiệp đang đăng nhập (kể cả xe chưa gắn thiết bị phần cứng PI-001
   *   hoặc doanh nghiệp mới không dùng chung thiết bị với org #1).
   * - Idempotent tuyệt đối theo eventId và chống trùng lặp gần (3s cùng xe + cùng loại) khi HF Spaces
   *   cũng đồng thời đẩy qua /api/iot/alerts.
   */
  public static async saveCameraAlertForOrg(
    organizationId: number,
    request: AlertRequest
  ): Promise<{ saved: boolean; skipped?: boolean; alertId?: string; vehiclePlate?: string }> {
    const parsed = alertPayloadSchema.parse(request);
    const occurredAtDate = new Date(parsed.occurredAt);
    if (Number.isNaN(occurredAtDate.getTime())) {
      throw new AppError('Thời gian occurredAt không hợp lệ.', 400);
    }

    const requestedPlate = String(parsed.vehiclePlate || '').trim();
    const normalizedReq = requestedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const orgVehicles = await prisma.vehicle.findMany({
      where: { organizationId },
      orderBy: { id: 'asc' },
    });

    const vehicle =
      (normalizedReq
        ? orgVehicles.find(
            (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedReq
          )
        : undefined) || orgVehicles[0];

    if (!vehicle) {
      throw new AppError('Không tìm thấy phương tiện thuộc doanh nghiệp để ghi nhận cảnh báo.', 404);
    }

    const normalizedAlertType = String(parsed.alertType || '').trim().toUpperCase();
    const isNoFaceDistraction =
      normalizedAlertType === 'NO_FACE' ||
      normalizedAlertType === 'UNKNOWN' ||
      normalizedAlertType === 'DISTRACTION';

    const explicitStopped =
      parsed.isDriving === false ||
      parsed.movementStatus === 'STOPPED' ||
      parsed.movementStatus === 'PARKED';
    const explicitMoving =
      parsed.isDriving === true || parsed.movementStatus === 'MOVING';
    const vehicleIsStopped =
      explicitStopped ||
      (!explicitMoving &&
        (vehicle.movementStatus === 'STOPPED' || vehicle.movementStatus === 'PARKED'));

    if (isNoFaceDistraction && vehicleIsStopped) {
      return { saved: false, skipped: true, vehiclePlate: vehicle.licensePlate };
    }

    // 1. Idempotency chuẩn theo eventId
    const existingById = await prisma.alert.findUnique({
      where: { eventId: parsed.eventId },
    });
    if (existingById) {
      return {
        saved: false,
        skipped: true,
        alertId: existingById.id.toString(),
        vehiclePlate: vehicle.licensePlate,
      };
    }

    // 2. Chống ghi đúp chéo giữa HF IoT (ALT-) & FE Bridge (CAM-) trong cùng 1.5s & cùng mức độ nghiêm trọng,
    // nhưng KHÔNG bỏ sót các sự kiện độc lập được đồng bộ nối tiếp từ bộ đệm ngoại tuyến (AI_07)
    const windowStart = new Date(occurredAtDate.getTime() - 1500);
    const windowEnd = new Date(occurredAtDate.getTime() + 1500);
    const nearDuplicates = await prisma.alert.findMany({
      where: {
        organizationId,
        vehicleId: vehicle.id,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        occurredAt: { gte: windowStart, lte: windowEnd },
      },
      select: { id: true, eventId: true },
      take: 5,
    });
    const matchedNearDup = nearDuplicates.find((d) =>
      isCrossBridgeNearDuplicate(parsed.eventId, d.eventId)
    );
    if (matchedNearDup) {
      return {
        saved: false,
        skipped: true,
        alertId: matchedNearDup.id.toString(),
        vehiclePlate: vehicle.licensePlate,
      };
    }

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      organizationId,
      'Cảnh báo'
    );

    const hasValidCoords =
      typeof parsed.latitude === 'number' &&
      typeof parsed.longitude === 'number' &&
      !(parsed.latitude === 0 && parsed.longitude === 0);

    const savedAlert = await prisma.alert.create({
      data: {
        eventId: parsed.eventId,
        organizationId,
        vehicleId: vehicle.id,
        monitoringSessionId: activeSession.id,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        drowsinessScore: parsed.drowsinessScore ?? null,
        latitude: hasValidCoords ? parsed.latitude! : (vehicle.lastLatitude ?? null),
        longitude: hasValidCoords ? parsed.longitude! : (vehicle.lastLongitude ?? null),
        resolutionStatus: 'NEW',
        occurredAt: occurredAtDate,
      },
    });

    const isNewerThanLastSeen =
      !vehicle.lastSeenAt || occurredAtDate.getTime() >= vehicle.lastSeenAt.getTime();
    if ((hasValidCoords || explicitMoving) && isNewerThanLastSeen) {
      try {
        await prisma.vehicle.update({
          where: { id: vehicle.id },
          data: {
            ...(hasValidCoords
              ? { lastLatitude: parsed.latitude!, lastLongitude: parsed.longitude! }
              : {}),
            ...(explicitMoving ? { movementStatus: 'MOVING' } : {}),
            lastSeenAt: occurredAtDate,
          },
        });
      } catch {
        // Không làm gián đoạn luồng ghi nhận cảnh báo
      }
    }

    return {
      saved: true,
      alertId: savedAlert.id.toString(),
      vehiclePlate: vehicle.licensePlate,
    };
  }
}

export default AlertService;
