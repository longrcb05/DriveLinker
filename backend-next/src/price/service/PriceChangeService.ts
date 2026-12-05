import prisma from '@/lib/prisma';
import { PriceChangeRequestDto } from '@/price/dto/PriceChangeRequestDto';
import { PriceChangeResponse } from '@/price/dto/PriceChangeResponse';
import { ConflictError } from '@/common/errors/ApiErrorHandler';
import { priceRequestPayloadSchema } from '@/common/validation/ZodSchemas';

/**
 * Service xử lý quy trình phê duyệt thay đổi giá hợp đồng (Price Approvals).
 * Lập trình thủ công 100%, bảo đảm tính toàn vẹn dữ liệu thông qua Database Transaction.
 */
export class PriceChangeService {
  /**
   * Nhân viên tạo yêu cầu thay đổi giá hợp đồng
   */
  public static async createRequest(
    contractId: number,
    staffId: number,
    dto: PriceChangeRequestDto
  ): Promise<PriceChangeResponse> {
    const parsed = priceRequestPayloadSchema.parse({
      proposedPrice: Number(dto?.proposedPrice),
      reason: dto?.reason ?? '',
    });

    const staff = await prisma.user.findUnique({
      where: { id: staffId },
    });
    if (!staff) {
      throw new Error('Không tìm thấy thông tin nhân viên.');
    }

    const contract = await prisma.rentalContract.findUnique({
      where: { id: contractId },
    });
    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng.');
    }

    if (contract.organizationId !== staff.organizationId) {
      throw new Error('Hợp đồng không thuộc quyền quản lý của doanh nghiệp bạn.');
    }

    if (
      contract.status === 'COMPLETED' ||
      contract.status === 'CANCELLED' ||
      contract.recallStatus === 'COMPLETED'
    ) {
      throw new Error('Hợp đồng đã thanh lý/kết thúc hoặc bị hủy, không thể yêu cầu đổi giá.');
    }

    if (Number(contract.price ?? 0) === parsed.proposedPrice) {
      throw new Error('Giá đề xuất phải khác giá hiện tại của hợp đồng.');
    }

    if (contract.hasPendingPriceRequest) {
      throw new ConflictError('Hợp đồng này đang có một yêu cầu đổi giá chờ duyệt.');
    }

    // Thực hiện trong Transaction để đảm bảo tính toàn vẹn & chống double-submit
    const savedRequest = await prisma.$transaction(async (tx: { rentalContract: { updateMany: (arg0: { where: { id: number; hasPendingPriceRequest: boolean; }; data: { hasPendingPriceRequest: boolean; }; }) => any; }; priceChangeRequest: { create: (arg0: { data: { contractId: any; requestedByStaffId: any; currentPrice: any; proposedPrice: number; reason: string; status: string; }; include: { contract: boolean; requestedByStaff: boolean; }; }) => any; }; }) => {
      const lockResult = await tx.rentalContract.updateMany({
        where: { id: contractId, hasPendingPriceRequest: false },
        data: { hasPendingPriceRequest: true },
      });
      if (lockResult.count === 0) {
        throw new ConflictError('Hợp đồng này vừa có yêu cầu đổi giá khác được tạo.');
      }

      const req = await tx.priceChangeRequest.create({
        data: {
          contractId: contract.id,
          requestedByStaffId: staff.id,
          currentPrice: contract.price ?? 0,
          proposedPrice: parsed.proposedPrice,
          reason: parsed.reason,
          status: 'PENDING',
        },
        include: {
          contract: true,
          requestedByStaff: true,
        },
      });

      return req;
    });

    return new PriceChangeResponse(savedRequest);
  }

  /**
   * Lấy danh sách các yêu cầu thay đổi giá theo Organization (Mặc định PENDING)
   */
  public static async getRequests(
    organizationId: number,
    statusFilter?: string
  ): Promise<PriceChangeResponse[]> {
    const status = statusFilter && statusFilter.trim() !== '' ? statusFilter.trim() : 'PENDING';

    const list = await prisma.priceChangeRequest.findMany({
      where: {
        status: status,
        contract: {
          organizationId: organizationId,
        },
      },
      include: {
        contract: true,
        requestedByStaff: true,
        reviewedByManager: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return list.map((item: any) => new PriceChangeResponse(item));
  }

  /**
   * Quản lý phê duyệt yêu cầu thay đổi giá (Cập nhật giá mới vào Hợp đồng)
   */
  public static async approveRequest(
    requestId: number,
    managerId: number,
    organizationId: number,
    managerNote?: string,
    approvedPrice?: number
  ): Promise<PriceChangeResponse> {
    if (approvedPrice !== undefined && approvedPrice !== null) {
      if (!Number.isFinite(approvedPrice) || approvedPrice <= 0 || approvedPrice > 10_000_000_000) {
        throw new Error('Giá phê duyệt phải lớn hơn 0 và không vượt quá 10 tỷ VNĐ.');
      }
    }
    const existingReq = await prisma.priceChangeRequest.findUnique({
      where: { id: requestId },
      include: { contract: true },
    });

    if (!existingReq || existingReq.contract.organizationId !== organizationId) {
      throw new Error('Không tìm thấy yêu cầu thay đổi giá hoặc bạn không có quyền truy cập.');
    }

    if (existingReq.status !== 'PENDING') {
      throw new ConflictError('Yêu cầu này đã được xử lý trước đó.');
    }

    if (existingReq.contract.status === 'COMPLETED' || existingReq.contract.status === 'CANCELLED') {
      throw new ConflictError('Hợp đồng đã kết thúc hoặc bị hủy, không thể áp dụng yêu cầu đổi giá.');
    }

    const now = new Date();

    const updated = await prisma.$transaction(async (tx: { priceChangeRequest: { updateMany: (arg0: { where: { id: number; status: string; }; data: { status: string; reviewedByManagerId: number; reviewedAt: Date; managerNote: string | null; }; }) => any; findUniqueOrThrow: (arg0: { where: { id: number; }; include: { contract: boolean; requestedByStaff: boolean; reviewedByManager: boolean; }; }) => any; }; rentalContract: { updateMany: (arg0: { where: { id: any; organizationId: number; status: { notIn: string[]; }; }; data: { price: any; hasPendingPriceRequest: boolean; }; }) => any; }; }) => {
      const claim = await tx.priceChangeRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: {
          status: 'APPROVED',
          reviewedByManagerId: managerId,
          reviewedAt: now,
          managerNote: managerNote?.slice(0, 500) || null,
        },
      });
      if (claim.count === 0) {
        throw new ConflictError('Yêu cầu này vừa được xử lý bởi một Quản lý khác.');
      }

      const contractClaim = await tx.rentalContract.updateMany({
        where: {
          id: existingReq.contractId,
          organizationId,
          status: { notIn: ['COMPLETED', 'CANCELLED'] },
        },
        data: {
          price: approvedPrice ?? existingReq.proposedPrice ?? existingReq.currentPrice,
          hasPendingPriceRequest: false,
        },
      });
      if (contractClaim.count === 0) {
        throw new ConflictError('Hợp đồng vừa kết thúc hoặc bị hủy, không thể cập nhật giá.');
      }

      const req = await tx.priceChangeRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: {
          contract: true,
          requestedByStaff: true,
          reviewedByManager: true,
        },
      });

      return req;
    });

    return new PriceChangeResponse(updated);
  }

  /**
   * Quản lý từ chối yêu cầu thay đổi giá (Giữ nguyên giá cũ của Hợp đồng)
   */
  public static async rejectRequest(
    requestId: number,
    managerId: number,
    organizationId: number,
    managerNote?: string
  ): Promise<PriceChangeResponse> {
    const existingReq = await prisma.priceChangeRequest.findUnique({
      where: { id: requestId },
      include: { contract: true },
    });

    if (!existingReq || existingReq.contract.organizationId !== organizationId) {
      throw new Error('Không tìm thấy yêu cầu thay đổi giá hoặc bạn không có quyền truy cập.');
    }

    if (existingReq.status !== 'PENDING') {
      throw new ConflictError('Yêu cầu này đã được xử lý trước đó.');
    }

    const now = new Date();

    const updated = await prisma.$transaction(async (tx: { priceChangeRequest: { updateMany: (arg0: { where: { id: number; status: string; }; data: { status: string; reviewedByManagerId: number; reviewedAt: Date; managerNote: string | null; }; }) => any; findUniqueOrThrow: (arg0: { where: { id: number; }; include: { contract: boolean; requestedByStaff: boolean; reviewedByManager: boolean; }; }) => any; }; rentalContract: { update: (arg0: { where: { id: any; }; data: { hasPendingPriceRequest: boolean; }; }) => any; }; }) => {
      const claim = await tx.priceChangeRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          reviewedByManagerId: managerId,
          reviewedAt: now,
          managerNote: managerNote?.slice(0, 500) || null,
        },
      });
      if (claim.count === 0) {
        throw new ConflictError('Yêu cầu này vừa được xử lý bởi một Quản lý khác.');
      }

      await tx.rentalContract.update({
        where: { id: existingReq.contractId },
        data: {
          hasPendingPriceRequest: false,
        },
      });

      const req = await tx.priceChangeRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: {
          contract: true,
          requestedByStaff: true,
          reviewedByManager: true,
        },
      });

      return req;
    });

    return new PriceChangeResponse(updated);
  }
}

export default PriceChangeService;

