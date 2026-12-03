import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AuthService from '@/auth/service/AuthService';

/**
 * POST /api/auth/login
 * Đăng nhập người dùng doanh nghiệp (Tenant) và cấp JWT Token.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const ipAddress =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      '127.0.0.1';
    const userAgent = request.headers.get('user-agent') || 'Unknown';

    const data = await AuthService.login(body, {
      ipAddress,
      userAgent,
      deviceFingerprint: body?.deviceFingerprint,
    });

    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Đăng nhập thất bại.');
  }
}
