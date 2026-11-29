import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CustomerService from '@/customer/service/CustomerService';

/**
 * Controller xử lý các API quản lý thông tin Khách hàng.
 * Tương ứng 1:1 với com.drivelinker.customer.controller.CustomerController trong Java.
 */
export class CustomerController {
  /**
   * POST /api/customers
   */
  static async createCustomer(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const response = await CustomerService.createCustomer(body, userPayload.organizationId);
      return ApiResponse.success(response);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tạo khách hàng.');
    }
  }

  /**
   * GET /api/customers
   */
  static async getAllCustomer(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const list = await CustomerService.getAllCustomer(userPayload.organizationId);
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải danh sách khách hàng.');
    }
  }

  /**
   * GET /api/customers/[id]
   */
  static async getCustomerById(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      const customer = await CustomerService.getCustomerById(id, userPayload.organizationId);
      return ApiResponse.success(customer);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải chi tiết khách hàng.');
    }
  }

  /**
   * PUT /api/customers/[id]
   */
  static async updateCustomer(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      const body = await request.json();
      const updated = await CustomerService.updateCustomer(id, userPayload.organizationId, body);
      return ApiResponse.success(updated, 'Cập nhật khách hàng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật khách hàng.');
    }
  }

  /**
   * DELETE /api/customers/[id]
   */
  static async deleteCustomer(request: NextRequest, id: number) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(userPayload);

      await CustomerService.deleteCustomer(id, userPayload.organizationId);
      return ApiResponse.success(null, 'Đã xóa khách hàng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xóa khách hàng.');
    }
  }
}

export default CustomerController;
