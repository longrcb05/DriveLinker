import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import RentalContractService from '@/rental/service/RentalContractService';

/**
 * Controller xử lý các API quản lý Hợp đồng thuê xe và bàn giao xe.
 * Toàn bộ các API đều yêu cầu xác thực JWT.
 * Tương ứng 1:1 với com.drivelinker.rental.controller.RentalContractController trong Java.
 */
export class RentalContractController {
  /**
   * POST /api/contracts
   */
  static async createContract(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const response = await RentalContractService.createContract(
        body,
        userPayload.userId,
        userPayload.organizationId
      );
      return ApiResponse.success(response);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lập hợp đồng thuê xe.');
    }
  }

  /**
   * GET /api/contracts
   */
  static async getAllContracts(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);

      const { searchParams } = new URL(request.url);
      const status = searchParams.get('status') || undefined;

      const list = await RentalContractService.getAllContracts(userPayload.organizationId, status);
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách hợp đồng.');
    }
  }

  /**
   * GET /api/contracts/[id]
   */
  static async getContractById(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);

      const contract = await RentalContractService.getContractById(id, userPayload.organizationId);
      return ApiResponse.success(contract);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy chi tiết hợp đồng.');
    }
  }

  /**
   * PUT /api/contracts/[id]
   */
  static async updateContract(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(userPayload);

      const body = await request.json();
      const updated = await RentalContractService.updateContract(id, userPayload.organizationId, body);
      return ApiResponse.success(updated, 'Cập nhật hợp đồng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật hợp đồng.');
    }
  }

  /**
   * POST /api/contracts/[id]/confirm
   */
  static async confirmContract(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(userPayload);

      await RentalContractService.confirmContract(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Xác nhận hợp đồng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xác nhận hợp đồng.');
    }
  }

  /**
   * POST /api/contracts/[id]/handover
   */
  static async handoverVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      await RentalContractService.handoverVehicle(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Bàn giao xe thành công. Đã kích hoạt phiên giám sát.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi bàn giao xe.');
    }
  }

  /**
   * POST /api/contracts/[id]/return
   */
  static async returnVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      await RentalContractService.returnVehicle(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Nhận lại xe thành công. Đã đóng phiên giám sát.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi trả xe.');
    }
  }

  /**
   * POST /api/contracts/[id]/cancel
   */
  static async cancelContract(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(userPayload);

      await RentalContractService.cancelContract(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Đã hủy hợp đồng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi hủy hợp đồng.');
    }
  }

  /**
   * POST /api/contracts/[id]/recall
   */
  static async recallContract(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      let note: string | undefined;
      try {
        const body = await request.json();
        note = body?.note;
      } catch {
        // Optional body
      }

      await RentalContractService.recallContract(id, userPayload.organizationId, note);
      return ApiResponse.success(null, 'Đã khởi tạo yêu cầu thu hồi xe (PENDING_RECALL).');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi yêu cầu thu hồi xe.');
    }
  }

  /**
   * POST /api/contracts/[id]/recall-receive
   */
  static async receiveRecalledVehicle(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      await RentalContractService.receiveRecalledVehicle(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Đã nhận xe thu hồi về bãi (Chờ kiểm tra).');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xác nhận nhận xe thu hồi.');
    }
  }

  /**
   * POST /api/contracts/[id]/recall-complete
   */
  static async completeRecall(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      await RentalContractService.completeRecall(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Đã hoàn tất thu hồi và đóng hợp đồng.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi hoàn tất thu hồi.');
    }
  }
}

export default RentalContractController;
