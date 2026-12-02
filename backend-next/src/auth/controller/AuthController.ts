import { NextRequest } from 'next/server';
import AuthService from '@/auth/service/AuthService';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';

/**
 * Controller xử lý các API liên quan đến xác thực (Authentication).
 * Tương ứng 1:1 với com.drivelinker.auth.controller.AuthController trong Java.
 */
export class AuthController {
  /**
   * POST /api/auth/login
   */
  static async login(request: NextRequest) {
    try {
      const body = await request.json();
      const ipAddress =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        request.headers.get('x-real-ip') ||
        '127.0.0.1';
      const userAgent = request.headers.get('user-agent') || 'Unknown';
      const responseData = await AuthService.login(body, {
        ipAddress,
        userAgent,
        deviceFingerprint: body?.deviceFingerprint,
      });
      return ApiResponse.success(responseData);
    } catch (error: any) {
      return ApiResponse.error(error.message || 'Đăng nhập thất bại.', 400);
    }
  }

  /**
   * GET /api/auth/me
   */
  static async getMe(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const responseData = await AuthService.getMe(user.userId, user.organizationId, user.role);
      return ApiResponse.success(responseData);
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xử lý yêu cầu.');
    }
  }

  /**
   * POST /api/auth/switch-tenant
   * Chuyển đổi chi nhánh / doanh nghiệp và cấp lại JWT mới gắn đúng organizationId đích.
   */
  static async switchTenant(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const body = await request.json().catch(() => ({}));
      const responseData = await AuthService.switchTenant(user, {
        companyCode: body?.companyCode,
        organizationId: body?.organizationId !== undefined ? Number(body.organizationId) : undefined,
      });
      return ApiResponse.success(responseData, 'Chuyển đổi doanh nghiệp thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Không thể chuyển đổi doanh nghiệp.');
    }
  }
}

export default AuthController;

