import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import JwtService from '@/common/security/JwtService';
import CoreAdminService from '@/core/service/CoreAdminService';

export class CoreAdminController {
  private static async extractAdmin(request: NextRequest) {
    const authHeader = request.headers.get('authorization');
    const token = JwtService.getTokenFromHeader(authHeader);
    if (!token) throw new Error('Chưa xác thực quyền Quản trị viên nền tảng.');

    const user = await JwtService.extractUser(token);
    if (!user || user.role !== 'SUPER_ADMIN') {
      throw new Error('Yêu cầu quyền Super Admin để thực hiện thao tác này.');
    }

    return user;
  }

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
      return ApiResponse.error(error.message || 'Đăng nhập Core Admin thất bại.', 401);
    }
  }

  /**
   * GET /api/core/tenants
   */
  static async getTenants(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const tenants = await CoreAdminService.getTenants();
      return ApiResponse.success(tenants);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi lấy danh sách doanh nghiệp.', 403);
    }
  }

  /**
   * POST /api/core/tenants
   */
  static async createTenant(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const body = await request.json();
      const tenant = await CoreAdminService.createTenant(body);
      return ApiResponse.success(tenant, 'Tạo doanh nghiệp thành công', 201);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi khởi tạo doanh nghiệp mới.', 400);
    }
  }

  /**
   * POST /api/core/tenants/[id]/impersonate
   */
  static async impersonate(request: NextRequest, tenantIdStr: string) {
    try {
      const admin = await this.extractAdmin(request);
      const tenantId = parseInt(tenantIdStr, 10);
      if (isNaN(tenantId)) {
        return ApiResponse.error('Mã doanh nghiệp không hợp lệ.', 400);
      }

      const result = await CoreAdminService.impersonate(tenantId, admin.userId);
      return ApiResponse.success(result);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi tạo phiên nhập vai doanh nghiệp.', 403);
    }
  }

  /**
   * GET /api/core/patches
   */
  static async getPatches(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const patches = await CoreAdminService.getPatches();
      return ApiResponse.success(patches);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi lấy danh sách System Patches.', 403);
    }
  }

  /**
   * POST /api/core/sync-production
   */
  static async syncProduction(request: NextRequest) {
    try {
      const admin = await this.extractAdmin(request);
      const body = await request.json();
      const result = await CoreAdminService.syncProduction(admin.userId, body);
      return ApiResponse.success(result);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi đồng bộ cấu hình Production.', 400);
    }
  }

  // ================= CONTROLLER TÀI KHOẢN ADMIN =================
  /**
   * GET /api/core/accounts
   */
  static async getAccounts(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const list = await CoreAdminService.getAccounts();
      return ApiResponse.success(list);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi lấy danh sách tài khoản Core Admin.', 403);
    }
  }

  /**
   * POST /api/core/accounts
   */
  static async createAccount(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const body = await request.json();
      const account = await CoreAdminService.createAccount(body);
      return ApiResponse.success(account, 'Tạo tài khoản quản trị thành công', 201);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi tạo tài khoản quản trị.', 400);
    }
  }

  /**
   * PUT /api/core/accounts/[id]/lock
   */
  static async toggleAccountLock(request: NextRequest, accountIdStr: string) {
    try {
      await this.extractAdmin(request);
      const id = parseInt(accountIdStr, 10);
      if (isNaN(id)) return ApiResponse.error('Mã tài khoản không hợp lệ.', 400);

      const result = await CoreAdminService.toggleAccountLock(id);
      return ApiResponse.success(result, 'Cập nhật trạng thái tài khoản thành công');
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi cập nhật trạng thái tài khoản.', 400);
    }
  }

  // ================= CONTROLLER KHO THIẾT BỊ =================
  /**
   * GET /api/core/devices
   */
  static async getDevices(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const list = await CoreAdminService.getDevices();
      return ApiResponse.success(list);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi lấy danh sách kho thiết bị.', 403);
    }
  }

  /**
   * POST /api/core/devices
   */
  static async createDevice(request: NextRequest) {
    try {
      const admin = await this.extractAdmin(request);
      const body = await request.json();
      const device = await CoreAdminService.createDevice(admin.userId, body);
      return ApiResponse.success(device, 'Nhập thiết bị vào kho thành công', 201);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi nhập thiết bị vào kho.', 400);
    }
  }

  /**
   * PUT /api/core/devices/[id]
   */
  static async updateDevice(request: NextRequest, deviceIdStr: string) {
    try {
      const admin = await this.extractAdmin(request);
      const body = await request.json();
      const updated = await CoreAdminService.updateDevice(admin.userId, deviceIdStr, body);
      return ApiResponse.success(updated, 'Cập nhật thiết bị thành công');
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi cập nhật thiết bị.', 400);
    }
  }

  // ================= CONTROLLER BILLING & HÓA ĐƠN =================
  /**
   * GET /api/core/billing/invoices
   */
  static async getBillingInvoices(request: NextRequest) {
    try {
      await this.extractAdmin(request);
      const invoices = await CoreAdminService.getBillingInvoices();
      return ApiResponse.success(invoices);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi lấy danh sách hóa đơn gói cước.', 403);
    }
  }

  /**
   * POST /api/core/billing/settle
   */
  static async settleInvoice(request: NextRequest) {
    try {
      const admin = await this.extractAdmin(request);
      const body = await request.json();
      const settled = await CoreAdminService.settleInvoice(admin.userId, body);
      return ApiResponse.success(settled, 'Quyết toán công nợ thành công');
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Lỗi quyết toán công nợ.', 400);
    }
  }
}

export default CoreAdminController;
