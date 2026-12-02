import prisma from '@/lib/prisma';
import { RentalContractRequest } from '@/rental/dto/RentalContractRequest';
import { RentalContractResponse } from '@/rental/dto/RentalContractResponse';
import { ContractStatus } from '@/rental/enums/ContractStatus';
import { MonitoringStatus } from '@/monitoring/enums/MonitoringStatus';
import { ConflictError } from '@/common/errors/ApiErrorHandler';

/**
 * Service chứa logic nghiệp vụ về hợp đồng (tạo, duyệt, bàn giao, trả xe, tra cứu).
 * Được lập trình thủ công 100%, bảo đảm cô lập dữ liệu theo Organization.
 * Tương ứng 1:1 với com.drivelinker.rental.service.RentalContractService trong Java.
 */
export class RentalContractService {
  /**
   * Tạo hợp đồng mới ở trạng thái DRAFT
   */
  public static async createContract(
    request: RentalContractRequest,
    staffId: number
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
      throw new Error('Không tìm thấy thông tin nhân viên lập hợp đồng.');
    }

    const customer = await prisma.customer.findUnique({
      where: { id: request.customerId },
      include: { organization: true },
    });
    if (!customer) {
      throw new Error('Không tìm thấy khách hàng.');
    }

    const vehicle = await prisma.vehicle.findUnique({
      where: { id: request.vehicleId },
      include: { organization: true },
    });
    if (!vehicle) {
      throw new Error('Không tìm thấy phương tiện.');
    }

    // Kiểm tra cô lập dữ liệu (Multi-tenant Data Isolation)
    if (customer.organizationId !== staff.organizationId) {
      throw new Error('Khách hàng không thuộc quyền quản lý của doanh nghiệp bạn.');
    }

    if (vehicle.organizationId !== staff.organizationId) {
      throw new Error('Phương tiện không thuộc quyền quản lý của doanh nghiệp bạn.');
    }

    if (vehicle.status !== 'AVAILABLE') {
      throw new Error('Phương tiện không sẵn sàng cho thuê.');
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
      throw new Error('Phương tiện này đang có hợp đồng ACTIVE/CONFIRMED trùng khoảng thời gian.');
    }

    const savedContract = await prisma.rentalContract.create({
      data: {
        customerId: customer.id,
        vehicleId: vehicle.id,
        createdByStaffId: staff.id,
        organizationId: staff.organizationId,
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

    return list.map((item: any) => new RentalContractResponse(item));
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

    return new RentalContractResponse(contract);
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
      updateData.vehicleId = requestedVehicleId;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (isChangingVehicle && requestedVehicleId && existing.status === ContractStatus.ACTIVE) {
        await tx.vehicle.update({
          where: { id: existing.vehicleId },
          data: { status: 'AVAILABLE' },
        });
        await tx.vehicle.update({
          where: { id: requestedVehicleId },
          data: { status: 'RENTED' },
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
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.status !== ContractStatus.DRAFT) {
      throw new ConflictError('Chỉ có thể xác nhận hợp đồng ở trạng thái DRAFT.');
    }

    const res = await prisma.rentalContract.updateMany({
      where: { id: contractId, organizationId, status: ContractStatus.DRAFT },
      data: { status: ContractStatus.CONFIRMED },
    });
    if (res.count === 0) {
      throw new ConflictError('Hợp đồng vừa được xác nhận hoặc thay đổi bởi người khác.');
    }
  }

  /**
   * Bàn giao xe (CONFIRMED -> ACTIVE, tạo MonitoringSession)
   */
  public static async handoverVehicle(contractId: number, organizationId: number): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
      include: { vehicle: true },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.status !== ContractStatus.CONFIRMED) {
      throw new ConflictError('Hợp đồng phải được CONFIRMED (xác nhận) mới có thể bàn giao xe.');
    }

    const vehicle = contract.vehicle;
    if (vehicle.status !== 'AVAILABLE') {
      throw new ConflictError('Phương tiện không sẵn sàng.');
    }

    // Cập nhật nguyên tử trạng thái hợp đồng & xe chống race condition khi 2 người bàn giao cùng lúc
    await prisma.$transaction(async (tx: { rentalContract: { updateMany: (arg0: { where: { id: number; organizationId: number; status: ContractStatus; }; data: { status: ContractStatus; }; }) => any; }; vehicle: { updateMany: (arg0: { where: { id: any; status: string; }; data: { status: string; }; }) => any; }; monitoringSession: { create: (arg0: { data: { contractId: any; vehicleId: any; startedAt: Date; status: MonitoringStatus; }; }) => any; }; }) => {
      const claimContract = await tx.rentalContract.updateMany({
        where: { id: contractId, organizationId, status: ContractStatus.CONFIRMED },
        data: { status: ContractStatus.ACTIVE },
      });
      if (claimContract.count === 0) {
        throw new ConflictError('Hợp đồng vừa được bàn giao hoặc thay đổi trạng thái.');
      }

      const claimVehicle = await tx.vehicle.updateMany({
        where: { id: vehicle.id, status: 'AVAILABLE' },
        data: { status: 'RENTED' },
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
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new Error('Hợp đồng chưa bàn giao (không ACTIVE) hoặc đã kết thúc.');
    }

    const vehicle = contract.vehicle;

    const activeSession = await prisma.monitoringSession.findFirst({
      where: {
        contractId: contract.id,
        status: MonitoringStatus.ACTIVE,
      },
    });

    if (!activeSession) {
      throw new Error('Không tìm thấy phiên giám sát ACTIVE cho hợp đồng này.');
    }

    const now = new Date();

    // Đóng hợp đồng & giải phóng xe & đóng phiên giám sát theo Transaction
    await prisma.$transaction(async (tx: { rentalContract: { update: (arg0: { where: { id: any; }; data: { status: ContractStatus; actualReturnTime: Date; }; }) => any; }; vehicle: { update: (arg0: { where: { id: any; }; data: { status: string; }; }) => any; }; monitoringSession: { update: (arg0: { where: { id: any; }; data: { status: MonitoringStatus; endedAt: Date; }; }) => any; }; }) => {
      await tx.rentalContract.update({
        where: { id: contract.id },
        data: {
          status: ContractStatus.COMPLETED,
          actualReturnTime: now,
        },
      });

      await tx.vehicle.update({
        where: { id: vehicle.id },
        data: { status: 'AVAILABLE' },
      });

      await tx.monitoringSession.update({
        where: { id: activeSession.id },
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
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.status !== ContractStatus.DRAFT && contract.status !== ContractStatus.CONFIRMED) {
      throw new Error('Chỉ có thể hủy hợp đồng ở trạng thái DRAFT hoặc CONFIRMED.');
    }

    await prisma.rentalContract.update({
      where: { id: contractId },
      data: { status: ContractStatus.CANCELLED },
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
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.status !== ContractStatus.ACTIVE) {
      throw new Error('Chỉ có thể yêu cầu thu hồi đối với hợp đồng đang ACTIVE.');
    }

    if (contract.recallStatus !== 'NONE') {
      throw new Error('Hợp đồng này đã được đưa vào quy trình thu hồi trước đó.');
    }

    await prisma.rentalContract.update({
      where: { id: contractId },
      data: {
        recallStatus: 'PENDING_RECALL',
        recallNote: note?.trim() || null,
        recalledAt: new Date(),
      },
    });
  }

  /**
   * Thu hồi bước 2: Xác nhận đã nhận xe về bãi (PENDING_RECALL -> RECEIVED, xe -> PENDING_INSPECTION)
   */
  public static async receiveRecalledVehicle(
    contractId: number,
    organizationId: number
  ): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.recallStatus !== 'PENDING_RECALL') {
      throw new Error('Hợp đồng phải ở bước PENDING_RECALL mới có thể xác nhận nhận xe.');
    }

    await prisma.$transaction(async (tx: { rentalContract: { update: (arg0: { where: { id: number; }; data: { recallStatus: string; receivedAt: Date; }; }) => any; }; vehicle: { update: (arg0: { where: { id: any; }; data: { status: string; }; }) => any; }; }) => {
      await tx.rentalContract.update({
        where: { id: contractId },
        data: {
          recallStatus: 'RECEIVED',
          receivedAt: new Date(),
        },
      });

      await tx.vehicle.update({
        where: { id: contract.vehicleId },
        data: { status: 'PENDING_INSPECTION' },
      });
    });
  }

  /**
   * Thu hồi bước 3: Hoàn tất thu hồi (RECEIVED -> COMPLETED, đóng MonitoringSession)
   */
  public static async completeRecall(contractId: number, organizationId: number): Promise<void> {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    if (contract.recallStatus !== 'RECEIVED') {
      throw new Error('Hợp đồng phải ở bước RECEIVED mới có thể hoàn tất thu hồi.');
    }

    const now = new Date();
    await prisma.$transaction(async (tx: { rentalContract: { update: (arg0: { where: { id: number; }; data: { recallStatus: string; status: ContractStatus; actualReturnTime: Date; }; }) => any; }; monitoringSession: { updateMany: (arg0: { where: { contractId: any; status: MonitoringStatus; }; data: { status: MonitoringStatus; endedAt: Date; }; }) => any; }; }) => {
      await tx.rentalContract.update({
        where: { id: contractId },
        data: {
          recallStatus: 'COMPLETED',
          status: ContractStatus.COMPLETED,
          actualReturnTime: now,
        },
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
}

export default RentalContractService;
