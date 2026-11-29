import prisma from '@/lib/prisma';
import { AiResultRequest } from '@/ai/dto/AiResultRequest';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { aiResultPayloadSchema } from '@/common/validation/ZodSchemas';

/**
 * Service lưu trữ kết quả phân tích AI hành vi tài xế.
 * Tương ứng 1:1 với com.drivelinker.ai.service.AiResultService trong Java.
 */
export class AiResultService {
  public static async saveAiResult(request: AiResultRequest, deviceId: number): Promise<void> {
    aiResultPayloadSchema.parse(request);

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
      throw new Error('Thiết bị không tồn tại hoặc chưa được gán vào doanh nghiệp/xe');
    }

    const vehicle = device.vehicle;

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
  }
}

export default AiResultService;
