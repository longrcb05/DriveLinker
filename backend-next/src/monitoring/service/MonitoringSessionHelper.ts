import prisma from '@/lib/prisma';
import { MonitoringStatus } from '@/monitoring/enums/MonitoringStatus';
import { AppError } from '@/common/errors/ApiErrorHandler';

/**
 * Tìm phiên giám sát ACTIVE cho xe, hoặc tự động khởi tạo từ hợp đồng ĐANG HOẠT ĐỘNG (ACTIVE)
 * thuộc đúng vehicleId & organizationId của thiết bị (tuyệt đối không gắn vào hợp đồng DRAFT/COMPLETED/CANCELLED).
 */
export async function resolveOrCreateMonitoringSession(
  vehicleId: number,
  organizationId: number,
  contextLabel: string
) {
  return await prisma.$transaction(async (tx) => {
    const activeSession = await tx.monitoringSession.findFirst({
      where: {
        vehicleId,
        status: MonitoringStatus.ACTIVE,
        contract: {
          organizationId,
          status: 'ACTIVE',
        },
      },
      orderBy: { id: 'desc' },
    });

    if (activeSession) {
      return activeSession;
    }

    const contract = await tx.rentalContract.findFirst({
      where: {
        vehicleId,
        organizationId,
        status: 'ACTIVE',
      },
      orderBy: { id: 'desc' },
    });

    if (!contract) {
      throw new AppError(
        `Xe hiện chưa có hợp đồng đang hoạt động (ACTIVE) thuộc doanh nghiệp để khởi tạo phiên giám sát ${contextLabel}.`,
        400
      );
    }

    return await tx.monitoringSession.create({
      data: {
        contractId: contract.id,
        vehicleId,
        startedAt: new Date(),
        status: MonitoringStatus.ACTIVE,
      },
    });
  });
}

