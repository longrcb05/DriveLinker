import prisma from '@/lib/prisma';
import { MonitoringStatus } from '@/monitoring/enums/MonitoringStatus';

/**
 * Tìm phiên giám sát ACTIVE cho xe, hoặc tự động khởi tạo từ hợp đồng
 * thuộc đúng vehicleId & organizationId của thiết bị (tuyệt đối không fallback sang xe/công ty khác).
 */
export async function resolveOrCreateMonitoringSession(
  vehicleId: number,
  organizationId: number,
  contextLabel: string
) {
  const activeSession = await prisma.monitoringSession.findFirst({
    where: {
      vehicleId,
      status: MonitoringStatus.ACTIVE,
      contract: {
        organizationId,
      },
    },
  });

  if (activeSession) {
    return activeSession;
  }

  const contract =
    (await prisma.rentalContract.findFirst({
      where: {
        vehicleId,
        organizationId,
        status: 'ACTIVE',
      },
      orderBy: { id: 'desc' },
    })) ||
    (await prisma.rentalContract.findFirst({
      where: {
        vehicleId,
        organizationId,
      },
      orderBy: { id: 'desc' },
    }));

  if (!contract) {
    throw new Error(`Xe chưa có hợp đồng thuộc doanh nghiệp để khởi tạo phiên giám sát ${contextLabel}.`);
  }

  return await prisma.monitoringSession.create({
    data: {
      contractId: contract.id,
      vehicleId,
      startedAt: new Date(),
      status: MonitoringStatus.ACTIVE,
    },
  });
}

