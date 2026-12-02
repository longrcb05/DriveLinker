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

    const vehicle = device.vehicle;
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

    // Idempotency check: Tránh trùng lặp sự kiện
    const existingAlert = await prisma.alert.findUnique({
      where: { eventId: parsed.eventId },
    });
    if (existingAlert) {
      return;
    }

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'Cảnh báo'
    );

    const savedAlert = await prisma.alert.create({
      data: {
        eventId: parsed.eventId,
        organizationId: device.organizationId,
        vehicleId: vehicle.id,
        monitoringSessionId: activeSession.id,
        alertType: parsed.alertType,
        severityLevel: parsed.severityLevel,
        drowsinessScore: parsed.drowsinessScore ?? null,
        latitude: parsed.latitude ?? vehicle.lastLatitude ?? null,
        longitude: parsed.longitude ?? vehicle.lastLongitude ?? null,
        resolutionStatus: 'NEW',
        occurredAt: occurredAtDate,
      },
    });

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
    const whereCondition: any = { organizationId };

    if (statusFilter && statusFilter.trim() !== '') {
      whereCondition.resolutionStatus = statusFilter.trim();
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

    return {
      id: createdAction.id.toString(),
      alertId: existingAlert.id.toString(),
      action: createdAction.action,
      resolutionStatus: existingAlert.resolutionStatus,
    };
  }
}

export default AlertService;
