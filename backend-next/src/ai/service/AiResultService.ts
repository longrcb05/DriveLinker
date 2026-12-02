import prisma from '@/lib/prisma';
import { AiResultRequest } from '@/ai/dto/AiResultRequest';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { aiResultPayloadSchema } from '@/common/validation/ZodSchemas';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * Service lưu trữ kết quả phân tích AI hành vi tài xế.
 * Tương ứng 1:1 với com.drivelinker.ai.service.AiResultService trong Java.
 */
export class AiResultService {
  public static async saveAiResult(request: AiResultRequest, deviceId: number): Promise<void> {
    aiResultPayloadSchema.parse(request);

    // Luôn cập nhật bộ nhớ đệm trạng thái thời gian thực (Zero DB latency)
    AiLiveStateManager.updateTelemetry({
      drowsinessScore: request.drowsinessScore ?? undefined,
      eyeStatus: request.eyeStatus ?? undefined,
      headPoseStatus: request.headPoseStatus ?? undefined,
      ear: request.ear,
      mar: request.mar,
      fps: request.fps,
      alertLevel: request.alertLevel ?? undefined,
      vehiclePlate: (request as any).vehiclePlate ? String((request as any).vehiclePlate) : undefined,
      occurredAt: request.occurredAt ? new Date(request.occurredAt).toISOString() : undefined,
    });
    if (process.env.VERCEL || process.env.RENDER) {
      await AiLiveStateManager.persistToDb();
    }

    try {
      // Idempotency check
      const existing = await prisma.aiResult.findUnique({
        where: { eventId: request.eventId },
      });
      if (existing) {
        return;
      }

      const device = await prisma.device.findUnique({
        where: { id: deviceId },
        include: {
          vehicle: true,
        },
      });

      if (!device || !device.vehicle || !device.organizationId) {
        console.warn(`[AI Result] Thiết bị ${deviceId} chưa gắn xe, bỏ qua ghi DB`);
        return;
      }

      const vehicle = device.vehicle;
      if (!(request as any).vehiclePlate && vehicle.licensePlate) {
        AiLiveStateManager.setVehiclePlate(vehicle.licensePlate);
      }

      const activeSession = await resolveOrCreateMonitoringSession(
        vehicle.id,
        device.organizationId,
        'AI'
      );

      const occurredAtDate = new Date(request.occurredAt);

      await prisma.aiResult.create({
        data: {
          eventId: request.eventId,
          vehicleId: vehicle.id,
          monitoringSessionId: activeSession.id,
          drowsinessScore: request.drowsinessScore ?? null,
          eyeStatus: request.eyeStatus ?? null,
          headPoseStatus: request.headPoseStatus ?? null,
          occurredAt: occurredAtDate,
        },
      });

      console.log(
        `[AI Result] Recorded AI behavior for vehicle ${vehicle.licensePlate} (${vehicle.id}): Score=${request.drowsinessScore}, Eye=${request.eyeStatus}`
      );
    } catch (dbErr: any) {
      console.warn(`[AI Result] Ghi nhận AI (bộ nhớ tạm / DB offline): Score=${request.drowsinessScore}, Eye=${request.eyeStatus}`);
    }
  }
}

export default AiResultService;
