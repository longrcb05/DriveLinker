import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CorePlatformService from '@/core/service/CorePlatformService';

export class CorePlatformController {
  // --- ACCOUNTS ---
  static async getAccounts(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const data = await CorePlatformService.getCoreAccounts();
      return ApiResponse.success(data);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xử lý yêu cầu Core Admin.');
    }
  }

  static async createAccount(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const body = await request.json();
      const created = await CorePlatformService.createCoreAccount(body);
      return ApiResponse.success(created, 'Tạo tài khoản Core Admin thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xử lý tài khoản Core Admin.');
    }
  }

  static async updateAccountStatus(request: NextRequest, targetId: number) {
    try {
      const admin = await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
      const body = await request.json();
      const isSelfPasswordOnly =
        admin.userId === targetId &&
        Boolean(body?.newPassword) &&
        body?.status === undefined &&
        body?.role === undefined;

      if (!isSelfPasswordOnly && admin.role !== CORE_ADMIN_ROLES.SUPER_ADMIN) {
        return ApiResponse.error('Chỉ Super Admin mới có quyền cập nhật trạng thái hoặc vai trò tài khoản khác.', 403);
      }

      const updated = await CorePlatformService.updateCoreAccountStatus(targetId, admin.userId, body);
      return ApiResponse.success(updated, 'Cập nhật tài khoản Core Admin thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật Core Admin.');
    }
  }

  // --- DEVICES ---
  static async getDevices(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.SUPPORT_ADMIN]);
      const data = await CorePlatformService.getDevices();
      return ApiResponse.success(data);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải kho thiết bị.');
    }
  }

  static async createDevice(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.SUPPORT_ADMIN]);
      const body = await request.json();
      const created = await CorePlatformService.createDevice(body);
      return ApiResponse.success(created, 'Thêm thiết bị vào kho thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi thêm thiết bị.');
    }
  }

  static async updateDevice(request: NextRequest, deviceId: number) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.SUPPORT_ADMIN]);
      const body = await request.json();
      const updated = await CorePlatformService.updateDevice(deviceId, body);
      return ApiResponse.success(updated, 'Cập nhật thiết bị thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật thiết bị.');
    }
  }

  static async assignDevice(request: NextRequest, deviceId: number) {
    try {
      const admin = await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.SUPPORT_ADMIN]);
      const body = await request.json();
      const updated = await CorePlatformService.assignDevice(deviceId, admin.userId, body);
      return ApiResponse.success(updated, 'Cập nhật gắn/tháo thiết bị thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi gắn/tháo thiết bị.');
    }
  }

  // --- TENANTS & BILLING ---
  static async updateTenant(request: NextRequest, tenantId: number) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.BILLING_ADMIN]);
      const body = await request.json();
      const updated = await CorePlatformService.updateTenant(tenantId, body);
      return ApiResponse.success(updated, 'Cập nhật thông tin doanh nghiệp thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật doanh nghiệp.');
    }
  }

  static async deleteTenant(request: NextRequest, tenantId: number) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const deleted = await CorePlatformService.deleteTenant(tenantId);
      return ApiResponse.success(deleted, 'Đã xóa doanh nghiệp thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xóa doanh nghiệp.');
    }
  }

  static async getBillingInvoices(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.BILLING_ADMIN]);
      const data = await CorePlatformService.getBillingInvoices();
      return ApiResponse.success(data);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải hóa đơn.');
    }
  }

  static async createBillingInvoice(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.BILLING_ADMIN]);
      const body = await request.json();
      const created = await CorePlatformService.createBillingInvoice(body);
      return ApiResponse.success(created, 'Tạo hóa đơn thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tạo hóa đơn.');
    }
  }

  static async deleteBillingInvoice(request: NextRequest, invoiceId: number) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.BILLING_ADMIN]);
      const deleted = await CorePlatformService.deleteBillingInvoice(invoiceId);
      return ApiResponse.success(deleted, 'Xóa hóa đơn thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xóa hóa đơn.');
    }
  }

  static async settleBillingInvoice(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN, CORE_ADMIN_ROLES.BILLING_ADMIN]);
      const body = await request.json();
      const settled = await CorePlatformService.settleBillingInvoice(body);
      return ApiResponse.success(settled, 'Thanh toán hóa đơn thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi thanh toán hóa đơn.');
    }
  }

  // --- SYSTEM AUDIT LOGS ---
  static async getAuditLogs(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
      const { searchParams } = new URL(request.url);
      const orgParam = searchParams.get('organizationId');
      const action = searchParams.get('action') || undefined;
      const limitParam = searchParams.get('limit');
      const data = await CorePlatformService.getSystemAuditLogs({
        organizationId: orgParam ? parseInt(orgParam, 10) : undefined,
        action,
        limit: limitParam ? parseInt(limitParam, 10) : 50,
      });
      return ApiResponse.success(data);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải System Audit Logs.');
    }
  }
}

export default CorePlatformController;

