import prisma from '@/lib/prisma';
import { MonitoringStatus } from '@/monitoring/enums/MonitoringStatus';
import { AppError } from '@/common/errors/ApiErrorHandler';

/**
 * Tìm phiên giám sát ACTIVE cho xe, hoặc tự động khởi tạo phiên giám sát cho BẤT KỲ xe nào
 * thuộc đúng organizationId:
 * 1. Ưu tiên phiên ACTIVE thuộc hợp đồng ACTIVE của chính xe đó.
 * 2. Nếu chưa có phiên, ưu tiên tạo từ hợp đồng ACTIVE của chính xe đó.
 * 3. Nếu xe đang ở trạng thái AVAILABLE / thử nghiệm camera giả lập (chưa có hợp đồng ACTIVE riêng),
 *    tái sử dụng hợp đồng gần nhất của xe hoặc hợp đồng đang có trong cùng doanh nghiệp để thỏa ràng buộc FK
 *    (mọi bản ghi Alert/GpsLog/AiResult vẫn gắn đúng vehicleId & organizationId của xe thực tế).
 */
export async function resolveOrCreateMonitoringSession(
  vehicleId: number,
  organizationId: number,
  contextLabel: string
) {
  return await prisma.$transaction(async (tx) => {
    // 1. Phiên ACTIVE thuộc hợp đồng ACTIVE của chính xe
    const activeContractSession = await tx.monitoringSession.findFirst({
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

    if (activeContractSession) {
      return activeContractSession;
    }

    // 2. Hợp đồng ACTIVE của chính xe
    const activeContract = await tx.rentalContract.findFirst({
      where: {
        vehicleId,
        organizationId,
        status: 'ACTIVE',
      },
      orderBy: { id: 'desc' },
    });

    if (activeContract) {
      return await tx.monitoringSession.create({
        data: {
          contractId: activeContract.id,
          vehicleId,
          startedAt: new Date(),
          status: MonitoringStatus.ACTIVE,
        },
      });
    }

    // 3. Xe chưa có hợp đồng ACTIVE: tái sử dụng phiên ACTIVE hiện có của xe (thuộc cùng doanh nghiệp)
    const anyActiveSession = await tx.monitoringSession.findFirst({
      where: {
        vehicleId,
        status: MonitoringStatus.ACTIVE,
        contract: {
          organizationId,
        },
      },
      orderBy: { id: 'desc' },
    });

    if (anyActiveSession) {
      return anyActiveSession;
    }

    // 4. Tìm hợp đồng gần nhất của xe hoặc bất kỳ hợp đồng nào thuộc cùng doanh nghiệp làm neo FK
    const fallbackContract =
      (await tx.rentalContract.findFirst({
        where: { vehicleId, organizationId },
        orderBy: { id: 'desc' },
      })) ||
      (await tx.rentalContract.findFirst({
        where: { organizationId },
        orderBy: { id: 'desc' },
      }));

    if (!fallbackContract) {
      throw new AppError(
        `Doanh nghiệp hiện chưa có hợp đồng nào để khởi tạo phiên giám sát ${contextLabel}.`,
        400
      );
    }

    return await tx.monitoringSession.create({
      data: {
        contractId: fallbackContract.id,
        vehicleId,
        startedAt: new Date(),
        status: MonitoringStatus.ACTIVE,
      },
    });
  });
}

