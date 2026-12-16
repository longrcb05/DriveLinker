import { NextRequest } from 'next/server';
import JwtService, { JwtUserPayload } from './JwtService';
import ApiResponse from '../response/ApiResponse';

export const TENANT_ROLES = {
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  STAFF: 'STAFF',
  SUPER_ADMIN_VIEW: 'SUPER_ADMIN_VIEW',
} as const;

export const CORE_ADMIN_ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  SUPPORT_ADMIN: 'SUPPORT_ADMIN',
  BILLING_ADMIN: 'BILLING_ADMIN',
} as const;

export class AuthError extends Error {
  public readonly status: number;

  constructor(message: string, status: number = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

export class RoleGuard {
  /**
   * Xác thực JWT từ header Authorization: Bearer <token>.
   * Ném AuthError(401) nếu thiếu hoặc token không hợp lệ.
   */
  static async requireAuth(req: NextRequest): Promise<JwtUserPayload> {
    const token = JwtService.getTokenFromHeader(req.headers.get('authorization'));
    if (!token) {
      throw new AuthError('Chưa xác thực hoặc thiếu Bearer Token.', 401);
    }

    const user = await JwtService.extractUser(token);
    if (
      !user ||
      user.organizationId === undefined ||
      user.organizationId === null ||
      Number.isNaN(user.organizationId) ||
      !user.role
    ) {
      throw new AuthError('Token không hợp lệ hoặc đã hết hạn.', 401);
    }

    return user;
  }

  /**
   * Chặn phiên xem hộ (SUPER_ADMIN_VIEW) thực hiện các thao tác ghi dữ liệu.
   */
  static requireWriteAccess(user: JwtUserPayload): void {
    if (user.role === TENANT_ROLES.SUPER_ADMIN_VIEW) {
      throw new AuthError('Phiên xem hộ (SUPER_ADMIN_VIEW) chỉ có quyền xem, không được chỉnh sửa dữ liệu.', 403);
    }
  }

  /**
   * Yêu cầu quyền Quản lý Tenant (ADMIN hoặc MANAGER) và không phải phiên xem hộ.
   */
  static requireTenantAdmin(user: JwtUserPayload): void {
    this.requireWriteAccess(user);
    const allowed = ['ADMIN', 'TENANT_ADMIN', 'MANAGER', 'TENANT_MANAGER'];
    if (!allowed.includes(String(user.role || '').toUpperCase())) {
      throw new AuthError('Chỉ Quản trị viên (Admin / Manage) mới có quyền thực hiện thao tác này.', 403);
    }
  }

  /**
   * Yêu cầu quyền Core Platform Admin (mặc định SUPER_ADMIN).
   * Bắt buộc organizationId === 0 và không phải phiên giả lập tenant.
   */
  static async requireCoreAdmin(
    req: NextRequest,
    allowedRoles: string[] = [CORE_ADMIN_ROLES.SUPER_ADMIN]
  ): Promise<JwtUserPayload> {
    const user = await this.requireAuth(req);
    if (
      user.organizationId !== 0 ||
      user.isImpersonating ||
      !allowedRoles.includes(user.role)
    ) {
      throw new AuthError('Bạn không có quyền truy cập khu vực quản trị lõi.', 403);
    }
    return user;
  }

  /**
   * Chuyển AuthError thành NextResponse chuẩn (401/403), trả về null nếu không phải AuthError.
   */
  static toErrorResponse(error: unknown) {
    if (error instanceof AuthError) {
      return ApiResponse.error(error.message, error.status);
    }
    return null;
  }
}

export default RoleGuard;

