import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard, { TENANT_ROLES } from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TenantService from '@/tenant/service/TenantService';

export class TenantController {
  /**
   * PUT /api/tenant/security/code
   */
  static async updateCompanyCode(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(user);

      const body = await request.json();
      const { newCode } = body;
      if (!newCode) {
        return ApiResponse.error('Vui lòng nhập mã doanh nghiệp mới.', 400);
      }

      const result = await TenantService.updateCompanyCode(user.organizationId, newCode, user.userId, {
        isImpersonating: user.isImpersonating,
        coreAdminId: user.coreAdminId,
      });
      return ApiResponse.success({
        message: 'Đổi mã doanh nghiệp thành công!',
        companyCode: result.companyCode,
      });
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật mã công ty.');
    }
  }

  /**
   * GET /api/tenant/devices
   */
  static async getAccessDevices(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const allowed = [TENANT_ROLES.ADMIN, 'TENANT_ADMIN', TENANT_ROLES.MANAGER, 'TENANT_MANAGER', TENANT_ROLES.SUPER_ADMIN_VIEW];
      if (!allowed.includes(user.role as any)) {
        return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem danh sách thiết bị truy cập.');
      }
      const devices = await TenantService.getAccessDevices(user.organizationId);
      return ApiResponse.success(devices);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lấy danh sách thiết bị.');
    }
  }

  /**
   * PUT /api/tenant/devices/[id]/status
   */
  static async updateDeviceStatus(request: NextRequest, deviceId: string) {
    try {
      const user = await RoleGuard.requireAuth(request);
      RoleGuard.requireTenantAdmin(user);

      const numericId = Number(deviceId);
      if (!Number.isInteger(numericId) || numericId <= 0) {
        return ApiResponse.error('ID thiết bị không hợp lệ.', 400);
      }

      const body = await request.json();
      const { status } = body;
      if (!status) {
        return ApiResponse.error('Vui lòng chỉ định trạng thái mới.', 400);
      }

      const result = await TenantService.updateDeviceStatus(
        numericId,
        status,
        user.organizationId,
        user.userId,
        {
          isImpersonating: user.isImpersonating,
          coreAdminId: user.coreAdminId,
        }
      );
      return ApiResponse.success(result);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật trạng thái thiết bị.');
    }
  }

  /**
   * GET /api/tenant/logs
   */
  static async getAuditLogs(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const allowed = [TENANT_ROLES.ADMIN, 'TENANT_ADMIN', TENANT_ROLES.MANAGER, 'TENANT_MANAGER', TENANT_ROLES.SUPER_ADMIN_VIEW];
      if (!allowed.includes(user.role as any)) {
        return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem nhật ký thao tác.');
      }
      const logs = await TenantService.getAuditLogs(user.organizationId);
      return ApiResponse.success(logs);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải nhật ký thao tác.');
    }
  }

  /**
   * GET /api/tenant/users
   */
  static async getUsers(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const allowed = [TENANT_ROLES.ADMIN, 'TENANT_ADMIN', TENANT_ROLES.MANAGER, 'TENANT_MANAGER', TENANT_ROLES.SUPER_ADMIN_VIEW];
      if (!allowed.includes(user.role as any)) {
        return ApiResponse.forbidden('Chỉ Quản trị viên (Admin / Manage) mới có quyền xem danh sách nhân sự.');
      }
      const users = await TenantService.getUsers(user.organizationId);
      return ApiResponse.success(users);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tải danh sách nhân sự.');
    }
  }

  /**
   * Cho phép Tenant Admin (ADMIN) hoặc System Admin đang Impersonate khởi tạo/quản lý nhân sự chi nhánh.
   */
  private static requireTenantUserManager(user: {
    role: string;
    isImpersonating?: boolean;
  }) {
    if (user.role === 'SUPER_ADMIN_VIEW' && user.isImpersonating) {
      return;
    }
    RoleGuard.requireTenantAdmin(user as Parameters<typeof RoleGuard.requireTenantAdmin>[0]);
  }

  /**
   * POST /api/tenant/users
   */
  static async createUser(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      TenantController.requireTenantUserManager(user);

      const body = await request.json();
      const created = await TenantService.createUser(
        user.organizationId,
        user.userId,
        body,
        user.role,
        Boolean(user.isImpersonating),
        user.coreAdminId
      );
      return ApiResponse.success(created, 'Tạo tài khoản nhân sự thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi tạo tài khoản nhân sự.');
    }
  }

  /**
   * PATCH /api/tenant/users/[id]/status
   */
  static async updateUserStatus(request: NextRequest, targetUserId: number) {
    try {
      const user = await RoleGuard.requireAuth(request);
      TenantController.requireTenantUserManager(user);

      const body = await request.json();
      const updated = await TenantService.updateUserStatus(
        user.organizationId,
        user.userId,
        targetUserId,
        body,
        user.role,
        Boolean(user.isImpersonating),
        user.coreAdminId
      );
      return ApiResponse.success(updated, 'Cập nhật tài khoản nhân sự thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi cập nhật tài khoản nhân sự.');
    }
  }
}

export default TenantController;

