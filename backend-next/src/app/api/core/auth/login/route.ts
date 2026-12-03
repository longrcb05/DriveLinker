import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CoreAdminService from '@/core/service/CoreAdminService';

/**
 * POST /api/core/auth/login
 * Đăng nhập tài khoản quản trị nền tảng (Core Admin).
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { username, password } = body;
    const result = await CoreAdminService.login(username, password);
    return ApiResponse.success(result);
  } catch (error: unknown) {
    return handleApiError(error, 'Đăng nhập Core Admin thất bại.');
  }
}
