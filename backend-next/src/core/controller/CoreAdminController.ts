import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { CORE_ADMIN_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { parsePositiveIntId } from '@/common/validation/InputValidator';
import CoreAdminService from '@/core/service/CoreAdminService';
import CorePlatformService from '@/core/service/CorePlatformService';

export class CoreAdminController {
  /**
   * POST /api/core/auth/login
   */
  static async login(request: NextRequest) {
    try {
      const body = await request.json();
      const { username, password } = body;
      const result = await CoreAdminService.login(username, password);
      return ApiResponse.success(result);
    } catch (error: any) {
      return ApiResponse.error(error?.message || 'Đăng nhập Core Admin thất bại.', 401);
    }
  }

  /**
   * GET /api/core/tenants
   */
  static async getTenants(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
      const tenants = await CoreAdminService.getTenants();
      return ApiResponse.success(tenants);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách doanh nghiệp.');
    }
  }

  /**
   * POST /api/core/tenants
   */
  static async createTenant(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const body = await request.json();
      const tenant = await CoreAdminService.createTenant(body);
      return ApiResponse.success(tenant, 'Tạo doanh nghiệp thành công', 201);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi khởi tạo doanh nghiệp mới.');
    }
  }

  /**
   * POST /api/core/tenants/[id]/impersonate
   */
  static async impersonate(request: NextRequest, tenantIdStr: string) {
    try {
      const admin = await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      ]);
      const tenantId = parsePositiveIntId(tenantIdStr);
      if (!tenantId) {
        return ApiResponse.error('Mã doanh nghiệp không hợp lệ.', 400);
      }

      const result = await CoreAdminService.impersonate(tenantId, admin.userId);
      return ApiResponse.success(result);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tạo phiên nhập vai doanh nghiệp.');
    }
  }

  /**
   * GET /api/core/patches
   */
  static async getPatches(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const patches = await CoreAdminService.getPatches();
      return ApiResponse.success(patches);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách System Patches.');
    }
  }

  /**
   * POST /api/core/sync-production
   */
  static async syncProduction(request: NextRequest) {
    try {
      const admin = await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const body = await request.json();
      const result = await CoreAdminService.syncProduction(admin.userId, body);
      return ApiResponse.success(result);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi đồng bộ cấu hình Production.');
    }
  }

  // ================= ACCOUNTS (Ủy quyền về CorePlatformService - PostgreSQL thật) =================
  static async getAccounts(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const list = await CorePlatformService.getCoreAccounts();
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách tài khoản Core Admin.');
    }
  }

  static async createAccount(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const body = await request.json();
      const account = await CorePlatformService.createCoreAccount(body);
      return ApiResponse.success(account, 'Tạo tài khoản quản trị thành công', 201);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tạo tài khoản quản trị.');
    }
  }

  static async toggleAccountLock(request: NextRequest, idStr: string) {
    try {
      const admin = await RoleGuard.requireCoreAdmin(request, [CORE_ADMIN_ROLES.SUPER_ADMIN]);
      const targetId = parsePositiveIntId(idStr);
      if (!targetId) {
        return ApiResponse.error('ID tài khoản không hợp lệ.', 400);
      }
      const body = await request.json();
      const updated = await CorePlatformService.updateCoreAccountStatus(targetId, admin.userId, {
        status: body?.status,
      });
      return ApiResponse.success(updated, 'Cập nhật trạng thái tài khoản thành công');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật trạng thái tài khoản.');
    }
  }

  // ================= DEVICES (Ủy quyền về CorePlatformService - PostgreSQL thật) =================
  static async getDevices(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      ]);
      const list = await CorePlatformService.getDevices();
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách thiết bị phần cứng.');
    }
  }

  static async createDevice(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      ]);
      const body = await request.json();
      const device = await CorePlatformService.createDevice(body);
      return ApiResponse.success(device, 'Thêm thiết bị thành công', 201);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi thêm thiết bị mới.');
    }
  }

  static async updateDevice(request: NextRequest, idStr: string) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.SUPPORT_ADMIN,
      ]);
      const deviceId = parsePositiveIntId(idStr);
      if (!deviceId) {
        return ApiResponse.error('ID thiết bị không hợp lệ.', 400);
      }
      const body = await request.json();
      const updated = await CorePlatformService.updateDevice(deviceId, body);
      return ApiResponse.success(updated, 'Cập nhật thiết bị thành công');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật thiết bị.');
    }
  }

  // ================= BILLING (Ủy quyền về CorePlatformService - PostgreSQL thật) =================
  static async getBillingInvoices(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
      const list = await CorePlatformService.getBillingInvoices();
      return ApiResponse.success(list);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách hóa đơn.');
    }
  }

  static async settleInvoice(request: NextRequest) {
    try {
      await RoleGuard.requireCoreAdmin(request, [
        CORE_ADMIN_ROLES.SUPER_ADMIN,
        CORE_ADMIN_ROLES.BILLING_ADMIN,
      ]);
      const body = await request.json();
      const settled = await CorePlatformService.settleBillingInvoice(body);
      return ApiResponse.success(settled, 'Ghi nhận thanh toán thành công');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi thanh toán hóa đơn.');
    }
  }
}

export default CoreAdminController;
