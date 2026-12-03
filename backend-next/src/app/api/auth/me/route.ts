import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AuthService from '@/auth/service/AuthService';

/**
 * GET /api/auth/me
 * Lấy thông tin tài khoản hiện tại và danh sách chi nhánh được phép truy cập.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const data = await AuthService.getMe(user.userId, user.organizationId, user.role);
    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xử lý yêu cầu.');
  }
}
