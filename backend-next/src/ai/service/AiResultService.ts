import prisma from '@/lib/prisma';
import { AiResultRequest } from '@/ai/dto/AiResultRequest';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { aiResultPayloadSchema } from '@/common/validation/ZodSchemas';
import { AuthenticatedDeviceContext } from '@/common/security/DeviceAuthenticationFilter';
import { AppError } from '@/common/errors/ApiErrorHandler';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * Service lưu trữ kết quả phân tích AI hành vi tài xế.
 * Tương ứng 1:1 với com.drivelinker.ai.service.AiResultService trong Java.
 */
export class AiResultService {
  /**
   * Lưu kết quả phân tích hành vi AI (buồn ngủ, EAR, MAR, tư thế đầu) từ thiết bị IoT:
   * - Đồng bộ trạng thái live qua AiLiveStateManager (và persist DB trên Cloud Serverless).
   * - Chống ghi trùng gói tin bằng Idempotency check theo eventId.
   */
  public static async saveAiResult(
    request: AiResultRequest,
    deviceOrId: number | AuthenticatedDeviceContext
  ): Promise<void> {
    const parsed = aiResultPayloadSchema.parse(request);
    const occurredAtDate = new Date(parsed.occurredAt);
    if (Number.isNaN(occurredAtDate.getTime())) {
      throw new AppError('Thời gian occurredAt không hợp lệ.', 400);
    }

    const deviceId = typeof deviceOrId === 'number' ? deviceOrId : deviceOrId.deviceId;
    const device = await prisma.device.findUnique({
      where: { id: deviceId },
      include: {
        vehicle: true,
      },
    });

    if (!device || !device.vehicle || !device.organizationId) {
      throw new AppError(`Thiết bị ${deviceId} chưa được gán xe hoặc doanh nghiệp.`, 400);
    }

    let vehicle = device.vehicle;
    const requestedPlate = String(parsed.vehiclePlate || (request as any).vehiclePlate || '').trim();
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
    const resolvedPlate = requestedPlate || vehicle.licensePlate;
    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);

    // Cập nhật bộ nhớ đệm trạng thái thời gian thực theo đúng thiết bị & doanh nghiệp
    AiLiveStateManager.updateTelemetry(
      {
        drowsinessScore: parsed.drowsinessScore ?? undefined,
        eyeStatus: parsed.eyeStatus ?? undefined,
        headPoseStatus: parsed.headPoseStatus ?? undefined,
        ear: parsed.ear ?? undefined,
        mar: parsed.mar ?? undefined,
        fps: parsed.fps ?? undefined,
        alertLevel: parsed.alertLevel ?? undefined,
        vehiclePlate: resolvedPlate,
        occurredAt: occurredAtDate.toISOString(),
      },
      {
        organizationId: device.organizationId,
        deviceCode: device.deviceCode,
        vehiclePlate: resolvedPlate,
        skipAutoPersist: isCloudEnv,
      }
    );
    if (isCloudEnv) {
      await AiLiveStateManager.persistToDb(device.deviceCode);
    }

    // Idempotency check
    const existing = await prisma.aiResult.findUnique({
      where: { eventId: parsed.eventId },
    });
    if (existing) {
      return;
    }

    const activeSession = await resolveOrCreateMonitoringSession(
      vehicle.id,
      device.organizationId,
      'AI'
    );

    await prisma.aiResult.create({
      data: {
        eventId: parsed.eventId,
        vehicleId: vehicle.id,
        monitoringSessionId: activeSession.id,
        drowsinessScore: parsed.drowsinessScore ?? null,
        eyeStatus: parsed.eyeStatus ?? null,
        headPoseStatus: parsed.headPoseStatus ?? null,
        occurredAt: occurredAtDate,
      },
    });

    console.log(
      `[AI Result] Recorded AI behavior for vehicle ${vehicle.licensePlate} (${vehicle.id}): Score=${parsed.drowsinessScore}, Eye=${parsed.eyeStatus}`
    );
  }
}

export default AiResultService;
