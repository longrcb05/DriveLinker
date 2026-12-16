import prisma from '@/lib/prisma';
import { RentalContractRequest } from '@/rental/dto/RentalContractRequest';
import { RentalContractResponse } from '@/rental/dto/RentalContractResponse';
import { ContractStatus } from '@/rental/enums/ContractStatus';
import { MonitoringStatus } from '@/monitoring/enums/MonitoringStatus';
import { ConflictError, AppError } from '@/common/errors/ApiErrorHandler';
import { uploadImageDataUrlToCloudinary } from '@/lib/cloudinaryStorage';

/**
 * Service chứa logic nghiệp vụ về hợp đồng (tạo, duyệt, bàn giao, trả xe, tra cứu).
 * Được lập trình thủ công 100%, bảo đảm cô lập dữ liệu theo Organization.
 * Tương ứng 1:1 với com.drivelinker.rental.service.RentalContractService trong Java.
 */
export class RentalContractService {
  private static getAssignedDriverName(raw?: string | null): string | null {
    const trimmed = String(raw || '').trim();
    if (
      !trimmed ||
      trimmed === 'Chưa xếp tài' ||
      trimmed === 'Chưa phân công' ||
      trimmed.toLowerCase() === 'unassigned'
    ) {
      return null;
    }
    return trimmed;
  }

  /**
   * Tạo hợp đồng mới ở trạng thái DRAFT
   */
  public static async createContract(
    request: RentalContractRequest,
    staffId: number,
    organizationId?: number
  ): Promise<RentalContractResponse> {
    const startDate = new Date(request.startTime);
    const endDate = new Date(request.endTime);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      throw new Error('Định dạng thời gian không hợp lệ.');
    }

    if (startDate >= endDate) {
      throw new Error('Thời gian bắt đầu phải trước thời gian kết thúc.');
    }

    const priceVal = Number(request.price ?? 0);
    const depositVal = Number(request.depositAmount ?? 0);
    if (!Number.isFinite(priceVal) || priceVal < 0 || priceVal > 10_000_000_000) {
      throw new Error('Giá thuê hợp đồng không hợp lệ (phải >= 0 và <= 10 tỷ).');
    }
    if (!Number.isFinite(depositVal) || depositVal < 0 || depositVal > 10_000_000_000) {
      throw new Error('Tiền đặt cọc không hợp lệ (phải >= 0 và <= 10 tỷ).');
    }

    const staff = await prisma.user.findUnique({
      where: { id: staffId },
      include: { organization: true },
    });
    if (!staff) {
      throw new AppError('Không tìm thấy thông tin nhân viên lập hợp đồng.', 404);
    }

    const effectiveOrgId = organizationId ?? staff.organizationId;
    if (staff.organizationId !== effectiveOrgId) {
      throw new AppError('Nhân viên không thuộc doanh nghiệp hiện tại.', 403);
    }

    const customer = await prisma.customer.findUnique({
      where: { id: request.customerId },
      include: { organization: true },
    });
    if (!customer) {
      throw new AppError('Không tìm thấy khách hàng.', 404);
    }

    const vehicle = await prisma.vehicle.findUnique({
      where: { id: request.vehicleId },
      include: { organization: true },
    });
    if (!vehicle) {
      throw new AppError('Không tìm thấy phương tiện.', 404);
    }

    // Kiểm tra cô lập dữ liệu (Multi-tenant Data Isolation)
    if (customer.organizationId !== effectiveOrgId) {
      throw new AppError('Khách hàng không thuộc quyền quản lý của doanh nghiệp bạn.', 403);
    }

    if (vehicle.organizationId !== effectiveOrgId) {
      throw new AppError('Phương tiện không thuộc quyền quản lý của doanh nghiệp bạn.', 403);
    }

    if (vehicle.status !== 'AVAILABLE' && vehicle.status !== 'RESERVED') {
      throw new ConflictError('Phương tiện không sẵn sàng cho thuê.');
    }

    const existingAssignedDriver = this.getAssignedDriverName(vehicle.driverName);
    if (existingAssignedDriver) {
      throw new ConflictError(
        `Phương tiện ${vehicle.licensePlate} hiện đã có tài xế phụ trách (${existingAssignedDriver}), không thể lập hợp đồng mới.`
      );
    }

    const overlappingContracts = await prisma.rentalContract.findMany({
      where: {
        vehicleId: vehicle.id,
        status: { in: [ContractStatus.ACTIVE, ContractStatus.CONFIRMED] },
        startTime: { lt: endDate },
        endTime: { gt: startDate },
      },
    });

    if (overlappingContracts.length > 0) {
      throw new ConflictError('Phương tiện này đang có hợp đồng ACTIVE/CONFIRMED trùng khoảng thời gian.');
    }

    const savedContract = await prisma.rentalContract.create({
      data: {
        customerId: customer.id,
        vehicleId: vehicle.id,
        createdByStaffId: staff.id,
        organizationId: effectiveOrgId,
        startTime: startDate,
        endTime: endDate,
        status: ContractStatus.DRAFT,
        price: request.price ?? 0,
        depositAmount: request.depositAmount ?? 0,
        notes: request.notes || null,
      },
      include: {
        customer: true,
        vehicle: true,
        createdByStaff: true,
      },
    });

    return new RentalContractResponse(savedContract);
  }

  /**
   * Lấy danh sách hợp đồng cho Doanh nghiệp, có thể lọc theo trạng thái
   */
  public static async getAllContracts(
    organizationId: number,
    statusFilter?: string
  ): Promise<RentalContractResponse[]> {
    const whereCondition: any = { organizationId };

    if (statusFilter && statusFilter.trim() !== '') {
      whereCondition.status = statusFilter.trim();
    }

    const list = await prisma.rentalContract.findMany({
      where: whereCondition,
      include: {
        customer: true,
        vehicle: true,
        createdByStaff: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    // Gắn chữ ký điện tử mới nhất (nếu đã ký lại trên hệ thống / Cloudinary)
    const sigMap = new Map<string, { signatureUrl: string; reSignedAt: string | null }>();
    if (list.length > 0) {
      const ids = list.map((c: any) => String(c.id));
      const sigLogs = await prisma.auditLog.findMany({
        where: {
          organizationId,
          entityType: 'RentalContract',
          action: 'CONTRACT_RESIGNED',
          entityId: { in: ids },
        },
        orderBy: { createdAt: 'desc' },
      });
      for (const log of sigLogs) {
        if (!log.entityId || sigMap.has(log.entityId) || !log.metadata) continue;
        try {
          const parsed = JSON.parse(log.metadata) as { signatureUrl?: string; signedAt?: string };
          if (parsed?.signatureUrl) {
            sigMap.set(log.entityId, {
              signatureUrl: parsed.signatureUrl,
              reSignedAt: parsed.signedAt || log.createdAt.toISOString(),
            });
          }
        } catch {
          // ignore malformed metadata
        }
      }
    }

    return list.map((item: any) => {
      const sig = sigMap.get(String(item.id));
      return new RentalContractResponse({
        ...item,
        ...(sig ? { signatureUrl: sig.signatureUrl, reSignedAt: sig.reSignedAt } : {}),
      });
    });
  }

  /**
   * Lấy chi tiết 1 hợp đồng theo ID
   */
  public static async getContractById(
    contractId: number,
    organizationId: number
  ): Promise<RentalContractResponse> {
    const contract = await prisma.rentalContract.findFirst({
      where: {
        id: contractId,
        organizationId: organizationId,
      },
      include: {
        customer: true,
        vehicle: true,
        createdByStaff: true,
      },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    let signatureUrl: string | null | undefined;
    let reSignedAt: string | null | undefined;
    const latestSig = await prisma.auditLog.findFirst({
      where: {
        organizationId,
        entityType: 'RentalContract',
        action: 'CONTRACT_RESIGNED',
        entityId: String(contract.id),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (latestSig?.metadata) {
      try {
        const parsed = JSON.parse(latestSig.metadata) as { signatureUrl?: string; signedAt?: string };
        if (parsed?.signatureUrl) {
          signatureUrl = parsed.signatureUrl;
          reSignedAt = parsed.signedAt || latestSig.createdAt.toISOString();
        }
      } catch {
        // ignore malformed metadata
      }
    }

    return new RentalContractResponse({
      ...contract,
      ...(signatureUrl ? { signatureUrl, reSignedAt: reSignedAt ?? null } : {}),
    });
  }

  /**
   * Chỉnh sửa thông tin hợp đồng (chỉ Admin/Manage thuộc đúng tổ chức).
   */
  public static async updateContract(
    contractId: number,
    organizationId: number,
    dto: {
      vehicleId?: number;
      startTime?: string;
      endTime?: string;
      price?: number;
      depositAmount?: number;
      notes?: string;
    }
  ): Promise<RentalContractResponse> {
    const existing = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
      include: { customer: true, vehicle: true, createdByStaff: true },
    });

    if (!existing) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (existing.status === ContractStatus.COMPLETED || existing.status === ContractStatus.CANCELLED) {
      throw new ConflictError('Không thể chỉnh sửa hợp đồng đã kết thúc hoặc đã hủy.');
    }

    const updateData: Record<string, unknown> = {};

    let nextStart = existing.startTime;
    let nextEnd = existing.endTime;
    if (dto.startTime !== undefined) {
      const parsedStart = new Date(dto.startTime);
      if (Number.isNaN(parsedStart.getTime())) {
        throw new Error('Thời gian bắt đầu thuê không hợp lệ.');
      }
      nextStart = parsedStart;
      updateData.startTime = parsedStart;
    }
    if (dto.endTime !== undefined) {
      const parsedEnd = new Date(dto.endTime);
      if (Number.isNaN(parsedEnd.getTime())) {
        throw new Error('Thời gian kết thúc thuê không hợp lệ.');
      }
      nextEnd = parsedEnd;
      updateData.endTime = parsedEnd;
    }
    if (nextEnd <= nextStart) {
      throw new Error('Thời gian trả xe phải sau thời gian nhận xe.');
    }

    if (dto.price !== undefined) {
      const numPrice = Number(dto.price);
      if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > 10_000_000_000) {
        throw new Error('Đơn giá thuê không hợp lệ.');
      }
      updateData.price = numPrice;
    }
    if (dto.depositAmount !== undefined) {
      const numDep = Number(dto.depositAmount);
      if (!Number.isFinite(numDep) || numDep < 0 || numDep > 10_000_000_000) {
        throw new Error('Tiền đặt cọc không hợp lệ.');
      }
      updateData.depositAmount = numDep;
    }
    if (dto.notes !== undefined) {
      updateData.notes = String(dto.notes).slice(0, 1000);
    }

    const requestedVehicleId =
      dto.vehicleId !== undefined && Number.isInteger(Number(dto.vehicleId)) && Number(dto.vehicleId) > 0
        ? Number(dto.vehicleId)
        : undefined;
    const isChangingVehicle = Boolean(requestedVehicleId && requestedVehicleId !== existing.vehicleId);

    if (isChangingVehicle && requestedVehicleId) {
      const nextVehicle = await prisma.vehicle.findFirst({
        where: { id: requestedVehicleId, organizationId },
      });
      if (!nextVehicle) {
        throw new Error('Phương tiện mới không tồn tại hoặc không thuộc doanh nghiệp của bạn.');
      }
      if (nextVehicle.status !== 'AVAILABLE') {
        throw new ConflictError(`Phương tiện ${nextVehicle.licensePlate} hiện không ở trạng thái Sẵn sàng cho thuê.`);
      }
      const nextAssignedDriver = this.getAssignedDriverName(nextVehicle.driverName);
      if (nextAssignedDriver) {
        throw new ConflictError(
          `Phương tiện ${nextVehicle.licensePlate} hiện đã có tài xế phụ trách (${nextAssignedDriver}), không thể chuyển hợp đồng sang xe này.`
        );
      }
      updateData.vehicleId = requestedVehicleId;
    }

    const targetVehicleId = isChangingVehicle && requestedVehicleId ? requestedVehicleId : existing.vehicleId;
    const isTimeOrVehicleChanged =
      isChangingVehicle ||
      dto.startTime !== undefined ||
      dto.endTime !== undefined;

    if (isTimeOrVehicleChanged) {
      const overlapping = await prisma.rentalContract.findFirst({
        where: {
          id: { not: contractId },
          vehicleId: targetVehicleId,
          status: { in: [ContractStatus.ACTIVE, ContractStatus.CONFIRMED] },
          startTime: { lt: nextEnd },
          endTime: { gt: nextStart },
        },
        select: { id: true },
      });
      if (overlapping) {
        throw new ConflictError('Phương tiện đã có hợp đồng ACTIVE/CONFIRMED trùng khoảng thời gian.');
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (isChangingVehicle && requestedVehicleId && existing.status === ContractStatus.ACTIVE) {
        // Tài xế phụ trách chính là khách hàng thuê xe: giải phóng xe cũ và đồng bộ khách thuê sang xe mới
        await tx.vehicle.update({
          where: { id: existing.vehicleId },
          data: { status: 'AVAILABLE', driverName: null, driverPhone: null },
        });
        await tx.vehicle.update({
          where: { id: requestedVehicleId },
          data: {
            status: 'RENTED',
            driverName: existing.customer?.fullName?.trim() || null,
            driverPhone: existing.customer?.phone?.trim() || null,
          },
        });
        // Đồng bộ MonitoringSession đang hoạt động sang xe mới để tránh GPS/AI gắn nhầm xe cũ
        await tx.monitoringSession.updateMany({
          where: { contractId, status: MonitoringStatus.ACTIVE },
          data: { vehicleId: requestedVehicleId },
        });
      } else if (isChangingVehicle && requestedVehicleId && existing.status === ContractStatus.CONFIRMED) {
        // Giải phóng xe cũ nếu không còn hợp đồng CONFIRMED nào khác và đánh dấu RESERVED cho xe mới
        const anotherConfirmed = await tx.rentalContract.findFirst({
          where: {
            id: { not: contractId },
            vehicleId: existing.vehicleId,
            status: ContractStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!anotherConfirmed) {
          await tx.vehicle.updateMany({
            where: { id: existing.vehicleId, status: 'RESERVED' },
            data: { status: 'AVAILABLE' },
          });
        }
        await tx.vehicle.updateMany({
          where: { id: requestedVehicleId, status: 'AVAILABLE' },
          data: { status: 'RESERVED' },
        });
      }

      return tx.rentalContract.update({
        where: { id: contractId },
        data: updateData,
        include: {
          customer: true,
          vehicle: true,
          createdByStaff: true,
        },
      });
    });

    return new RentalContractResponse(updated as any);
  }

  /**
   * Quản lý xác nhận hợp đồng (DRAFT -> CONFIRMED)
   */
  public static async confirmContract(contractId: number, organizationId: number): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const contract = await tx.rentalContract.findFirst({
        where: { id: contractId, organizationId },
        include: { vehicle: true },
      });

      if (!contract) {
        throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
      }

      if (contract.status !== ContractStatus.DRAFT) {
        throw new ConflictError('Chỉ có thể xác nhận hợp đồng ở trạng thái DRAFT.');
      }

      const overlapping = await tx.rentalContract.findFirst({
        where: {
          id: { not: contractId },
          vehicleId: contract.vehicleId,
          status: { in: [ContractStatus.ACTIVE, ContractStatus.CONFIRMED] },
          startTime: { lt: contract.endTime },
          endTime: { gt: contract.startTime },
        },
        select: { id: true },
      });
      if (overlapping) {
        throw new ConflictError('Phương tiện đã có hợp đồng ACTIVE/CONFIRMED trùng khoảng thời gian.');
      }

      const res = await tx.rentalContract.updateMany({
        where: { id: contractId, organizationId, status: ContractStatus.DRAFT },
        data: { status: ContractStatus.CONFIRMED },
      });
      if (res.count === 0) {
        throw new ConflictError('Hợp đồng vừa được xác nhận hoặc thay đổi bởi người khác.');
      }

      if (contract.vehicle.status === 'AVAILABLE') {
        await tx.vehicle.updateMany({
          where: { id: contract.vehicleId, status: 'AVAILABLE' },
          data: { status: 'RESERVED' },
        });
      }
    });
  }

  /**
   * Bàn giao xe (DRAFT | CONFIRMED -> ACTIVE, tạo MonitoringSession)
   */
  public static async handoverVehicle(contractId: number, organizationId: number): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
      include: { vehicle: true, customer: true },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (
      contract.status !== ContractStatus.CONFIRMED &&
      contract.status !== ContractStatus.DRAFT
    ) {
      throw new ConflictError('Chỉ có thể bàn giao xe đối với hợp đồng ở trạng thái DRAFT hoặc CONFIRMED.');
    }

    const vehicle = contract.vehicle;
    if (vehicle.status !== 'AVAILABLE' && vehicle.status !== 'RESERVED') {
      throw new ConflictError('Phương tiện không sẵn sàng.');
    }

    // Cập nhật nguyên tử trạng thái hợp đồng & xe chống race condition khi 2 người bàn giao cùng lúc
    // Đồng bộ tên & SĐT khách thuê (tài xế tự lái) lên phương tiện để Fleet Management & Live Tracking khớp 100%
    await prisma.$transaction(async (tx) => {
      const overlapping = await tx.rentalContract.findFirst({
        where: {
          id: { not: contractId },
          vehicleId: contract.vehicleId,
          status: { in: [ContractStatus.ACTIVE, ContractStatus.CONFIRMED] },
          startTime: { lt: contract.endTime },
          endTime: { gt: contract.startTime },
        },
        select: { id: true },
      });
      if (overlapping) {
        throw new ConflictError('Phương tiện đã có hợp đồng ACTIVE/CONFIRMED trùng khoảng thời gian.');
      }

      const claimContract = await tx.rentalContract.updateMany({
        where: {
          id: contractId,
          organizationId,
          status: { in: [ContractStatus.DRAFT, ContractStatus.CONFIRMED] },
        },
        data: { status: ContractStatus.ACTIVE },
      });
      if (claimContract.count === 0) {
        throw new ConflictError('Hợp đồng vừa được bàn giao hoặc thay đổi trạng thái.');
      }

      const vehicleHandoverData: { status: string; driverName?: string; driverPhone?: string | null } = {
        status: 'RENTED',
      };
      if (contract.customer?.fullName?.trim()) {
        vehicleHandoverData.driverName = contract.customer.fullName.trim();
        vehicleHandoverData.driverPhone = contract.customer.phone?.trim() || null;
      }

      const claimVehicle = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: { in: ['AVAILABLE', 'RESERVED'] } },
        data: vehicleHandoverData,
      });
      if (claimVehicle.count === 0) {
        throw new ConflictError('Phương tiện vừa được gán cho một hợp đồng khác.');
      }

      await tx.monitoringSession.create({
        data: {
          contractId: contract.id,
          vehicleId: vehicle.id,
          startedAt: new Date(),
          status: MonitoringStatus.ACTIVE,
        },
      });
    });
  }

  /**
   * Thu hồi / Trả xe (ACTIVE -> COMPLETED, đóng MonitoringSession)
   */
  public static async returnVehicle(contractId: number, organizationId: number): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
      include: { vehicle: true },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new ConflictError('Hợp đồng chưa bàn giao (không ACTIVE) hoặc đã kết thúc.');
    }

    const vehicle = contract.vehicle;
    const now = new Date();

    // Đóng hợp đồng & giải phóng xe & đóng mọi phiên giám sát ACTIVE theo Transaction
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.rentalContract.updateMany({
        where: { id: contract.id, organizationId, status: ContractStatus.ACTIVE },
        data: {
          status: ContractStatus.COMPLETED,
          actualReturnTime: now,
          ...(contract.recallStatus && contract.recallStatus !== 'NONE'
            ? { recallStatus: 'COMPLETED' }
            : {}),
          hasPendingPriceRequest: false,
        },
      });
      if (claimed.count === 0) {
        throw new ConflictError('Hợp đồng vừa được trả xe hoặc thay đổi bởi người khác.');
      }

      // Giải phóng trạng thái xe và xóa tên/SĐT người thuê cũ để xe sẵn sàng nhận hợp đồng mới
      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: {
          status: 'AVAILABLE',
          driverName: null,
          driverPhone: null,
        },
      });

      // Tự động hủy các yêu cầu đổi giá đang treo nếu hợp đồng đã trả xe kết thúc
      await tx.priceChangeRequest.updateMany({
        where: { contractId: contract.id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedAt: now },
      });

      await tx.monitoringSession.updateMany({
        where: {
          contractId: contract.id,
          status: MonitoringStatus.ACTIVE,
        },
        data: {
          status: MonitoringStatus.CLOSED,
          endedAt: now,
        },
      });
    });
  }

  /**
   * Hủy hợp đồng (DRAFT | CONFIRMED -> CANCELLED)
   */
  public static async cancelContract(contractId: number, organizationId: number): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const contract = await tx.rentalContract.findFirst({
        where: { id: contractId, organizationId },
        include: { vehicle: true },
      });

      if (!contract) {
        throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
      }

      if (contract.status !== ContractStatus.DRAFT && contract.status !== ContractStatus.CONFIRMED) {
        throw new ConflictError('Chỉ có thể hủy hợp đồng ở trạng thái DRAFT hoặc CONFIRMED.');
      }

      const now = new Date();
      const claimed = await tx.rentalContract.updateMany({
        where: {
          id: contractId,
          organizationId,
          status: { in: [ContractStatus.DRAFT, ContractStatus.CONFIRMED] },
        },
        data: { status: ContractStatus.CANCELLED, hasPendingPriceRequest: false },
      });
      if (claimed.count === 0) {
        throw new ConflictError('Hợp đồng vừa thay đổi trạng thái.');
      }

      // Tự động từ chối các yêu cầu đổi giá đang treo khi hợp đồng bị hủy
      await tx.priceChangeRequest.updateMany({
        where: { contractId: contract.id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedAt: now },
      });

      if (contract.vehicle.status === 'RESERVED') {
        const anotherConfirmed = await tx.rentalContract.findFirst({
          where: {
            vehicleId: contract.vehicleId,
            status: ContractStatus.CONFIRMED,
          },
          select: { id: true },
        });
        if (!anotherConfirmed) {
          await tx.vehicle.updateMany({
            where: { id: contract.vehicleId, status: 'RESERVED' },
            data: { status: 'AVAILABLE' },
          });
        }
      }
    });
  }

  /**
   * Thu hồi bước 1: Yêu cầu thu hồi xe (ACTIVE -> recallStatus: PENDING_RECALL)
   */
  public static async recallContract(
    contractId: number,
    organizationId: number,
    note?: string
  ): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new ConflictError('Chỉ có thể yêu cầu thu hồi đối với hợp đồng đang ACTIVE.');
    }

    if (contract.recallStatus !== 'NONE') {
      throw new ConflictError('Hợp đồng này đã được đưa vào quy trình thu hồi trước đó.');
    }

    const res = await prisma.rentalContract.updateMany({
      where: { id: contractId, organizationId, status: ContractStatus.ACTIVE, recallStatus: 'NONE' },
      data: {
        recallStatus: 'PENDING_RECALL',
        recallNote: note?.trim() || null,
        recalledAt: new Date(),
      },
    });
    if (res.count === 0) {
      throw new ConflictError('Hợp đồng vừa thay đổi trạng thái thu hồi.');
    }
  }

  /**
   * Thu hồi bước 2: Xác nhận đã nhận xe về bãi (PENDING_RECALL -> RECEIVED, xe -> PENDING_INSPECTION)
   * Hỗ trợ cập nhật idempotent khi đã ở bước RECEIVED (HR_05) và kiểm tra chặt ODO nhận >= ODO giao (HR_04).
   */
  public static async receiveRecalledVehicle(
    contractId: number,
    organizationId: number,
    payload?: {
      handoverOdo?: number | null;
      returnOdo?: number | null;
      fuelLevel?: string;
      exteriorNotes?: string;
      damageFee?: number;
      depositRefund?: number;
      outstandingDebt?: number;
      isSettled?: boolean;
      incidentPhotoCount?: number;
      incidentPhotos?: Array<{ id?: string; name?: string; dataUrl?: string; url?: string; uploadedAt?: string }>;
    }
  ): Promise<{ incidentPhotoUrls: Array<{ id: string; name: string; url: string; uploadedAt: string }> }> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new ConflictError('Chỉ có thể nhận xe thu hồi đối với hợp đồng đang ACTIVE.');
    }

    if (contract.recallStatus !== 'PENDING_RECALL' && contract.recallStatus !== 'RECEIVED') {
      throw new ConflictError('Hợp đồng phải ở bước PENDING_RECALL hoặc RECEIVED mới có thể cập nhật tiếp nhận xe.');
    }

    if (payload?.returnOdo !== undefined && payload.returnOdo !== null) {
      const returnOdoNum = Number(payload.returnOdo);
      if (!Number.isFinite(returnOdoNum) || returnOdoNum < 0) {
        throw new AppError('Số ODO lúc nhận xe không hợp lệ (phải >= 0).', 400);
      }
      if (payload?.handoverOdo !== undefined && payload.handoverOdo !== null) {
        const handoverOdoNum = Number(payload.handoverOdo);
        if (!Number.isFinite(handoverOdoNum) || handoverOdoNum < 0) {
          throw new AppError('Số ODO bàn giao không hợp lệ.', 400);
        }
        if (returnOdoNum < handoverOdoNum) {
          throw new AppError(
            `Số ODO lúc nhận xe (${returnOdoNum.toLocaleString('vi-VN')} km) không được nhỏ hơn ODO bàn giao (${handoverOdoNum.toLocaleString('vi-VN')} km).`,
            400
          );
        }
      }
    }

    // Upload ảnh hiện trường lên Cloudinary CDN (tối đa 6 ảnh), giữ nguyên các ảnh đã có URL https://
    const uploadedPhotos: Array<{ id: string; name: string; url: string; uploadedAt: string }> = [];
    if (Array.isArray(payload?.incidentPhotos)) {
      const capped = payload.incidentPhotos.slice(0, 6);
      for (let i = 0; i < capped.length; i++) {
        const item = capped[i];
        const photoId = String(item?.id || `IMG-${Date.now()}-${i}`).slice(0, 64);
        const photoName = String(item?.name || `recall_${contractId}_${i + 1}.jpg`).slice(0, 120);
        const uploadedAt = item?.uploadedAt || new Date().toISOString();
        const candidate = String(item?.url || item?.dataUrl || '').trim();
        if (!candidate) continue;

        if (/^https?:\/\//i.test(candidate)) {
          uploadedPhotos.push({ id: photoId, name: photoName, url: candidate, uploadedAt });
        } else if (candidate.startsWith('data:image/')) {
          const cloudRes = await uploadImageDataUrlToCloudinary({
            dataUrl: candidate,
            organizationId,
            subFolder: 'RecallIncident',
            fileName: `contract_${contractId}_${photoName}`,
          });
          if (cloudRes?.secureUrl) {
            uploadedPhotos.push({
              id: photoId,
              name: photoName,
              url: cloudRes.secureUrl,
              uploadedAt,
            });
          }
        }
      }
    }

    const structuredMeta = payload
      ? JSON.stringify({
          handoverOdo: payload.handoverOdo ?? null,
          returnOdo: payload.returnOdo ?? null,
          fuelLevel: payload.fuelLevel ?? null,
          exteriorNotes: payload.exteriorNotes ?? null,
          damageFee: Number(payload.damageFee ?? 0),
          depositRefund: Number(payload.depositRefund ?? 0),
          outstandingDebt: Number(payload.outstandingDebt ?? 0),
          isSettled: Boolean(payload.isSettled),
          incidentPhotoCount: uploadedPhotos.length > 0 ? uploadedPhotos.length : Number(payload.incidentPhotoCount ?? 0),
          incidentPhotoUrls: uploadedPhotos,
          updatedAt: new Date().toISOString(),
        })
      : undefined;

    await prisma.$transaction(async (tx) => {
      if (contract.recallStatus === 'PENDING_RECALL') {
        const res = await tx.rentalContract.updateMany({
          where: {
            id: contractId,
            organizationId,
            status: ContractStatus.ACTIVE,
            recallStatus: 'PENDING_RECALL',
          },
          data: {
            recallStatus: 'RECEIVED',
            receivedAt: new Date(),
            ...(structuredMeta ? { recallNote: structuredMeta } : {}),
          },
        });
        if (res.count === 0) {
          throw new ConflictError('Trạng thái thu hồi vừa thay đổi bởi người khác.');
        }

        await tx.vehicle.update({
          where: { id: contract.vehicleId },
          data: { status: 'PENDING_INSPECTION' },
        });
      } else if (structuredMeta) {
        await tx.rentalContract.updateMany({
          where: {
            id: contractId,
            organizationId,
            status: ContractStatus.ACTIVE,
            recallStatus: 'RECEIVED',
          },
          data: {
            recallNote: structuredMeta,
          },
        });
      }
    });

    return { incidentPhotoUrls: uploadedPhotos };
  }

  /**
   * Ký lại chữ ký điện tử cho hợp đồng và lưu lên Cloudinary + AuditLog để đồng bộ đa thiết bị.
   */
  public static async resignContract(
    contractId: number,
    organizationId: number,
    userId: number,
    signatureData: string
  ): Promise<{ signatureUrl: string; signedAt: string }> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (contract.status === ContractStatus.CANCELLED) {
      throw new ConflictError('Không thể ký lại hợp đồng đã hủy.');
    }

    const trimmedSig = String(signatureData || '').trim();
    if (!trimmedSig.startsWith('data:image/') && !/^https?:\/\//i.test(trimmedSig)) {
      throw new AppError('Dữ liệu chữ ký điện tử không hợp lệ.', 400);
    }

    let signatureUrl = trimmedSig;
    if (trimmedSig.startsWith('data:image/')) {
      const cloudRes = await uploadImageDataUrlToCloudinary({
        dataUrl: trimmedSig,
        organizationId,
        subFolder: 'Signatures',
        fileName: `contract_${contractId}_signature`,
      });
      if (cloudRes?.secureUrl) {
        signatureUrl = cloudRes.secureUrl;
      } else if (trimmedSig.length > 250_000) {
        throw new AppError('Chữ ký vượt quá dung lượng cho phép khi chưa kết nối lưu trữ đám mây.', 413);
      }
    }

    const signedAt = new Date().toISOString();
    await prisma.auditLog.create({
      data: {
        organizationId,
        userId,
        action: 'CONTRACT_RESIGNED',
        entityType: 'RentalContract',
        entityId: String(contractId),
        metadata: JSON.stringify({ signatureUrl, signedAt }),
      },
    });

    return { signatureUrl, signedAt };
  }

  /**
   * Thu hồi bước 3: Hoàn tất thu hồi (RECEIVED -> COMPLETED, đóng MonitoringSession, giải phóng hoặc bảo trì xe)
   */
  public static async completeRecall(
    contractId: number,
    organizationId: number,
    payload?: {
      inspectionResult?: 'PASS' | 'FAIL';
      isSettled?: boolean;
    }
  ): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new AppError('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.', 404);
    }

    if (contract.status !== ContractStatus.ACTIVE || contract.recallStatus !== 'RECEIVED') {
      throw new ConflictError('Hợp đồng phải đang ACTIVE và ở bước RECEIVED mới có thể hoàn tất thu hồi.');
    }

    const now = new Date();
    const targetVehicleStatus = payload?.inspectionResult === 'FAIL' ? 'MAINTENANCE' : 'AVAILABLE';

    await prisma.$transaction(async (tx) => {
      const res = await tx.rentalContract.updateMany({
        where: {
          id: contractId,
          organizationId,
          status: ContractStatus.ACTIVE,
          recallStatus: 'RECEIVED',
        },
        data: {
          recallStatus: 'COMPLETED',
          status: ContractStatus.COMPLETED,
          actualReturnTime: now,
          hasPendingPriceRequest: false,
        },
      });
      if (res.count === 0) {
        throw new ConflictError('Hợp đồng vừa được hoàn tất hoặc thay đổi bởi người khác.');
      }

      // Tự động từ chối các yêu cầu đổi giá đang treo khi hợp đồng đã hoàn tất thu hồi
      await tx.priceChangeRequest.updateMany({
        where: { contractId: contract.id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedAt: now },
      });

      if (payload?.inspectionResult) {
        await tx.vehicle.update({
          where: { id: contract.vehicleId },
          data: {
            status: targetVehicleStatus,
            driverName: null,
            driverPhone: null,
          },
        });
      }

      await tx.monitoringSession.updateMany({
        where: {
          contractId: contract.id,
          status: MonitoringStatus.ACTIVE,
        },
        data: {
          status: MonitoringStatus.CLOSED,
          endedAt: now,
        },
      });
    });
  }
}

export default RentalContractService;
