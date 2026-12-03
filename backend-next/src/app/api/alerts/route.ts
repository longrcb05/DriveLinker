import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

/**
 * GET /api/alerts
 * Lấy danh sách cảnh báo an toàn cho Web Frontend.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;

    const list = await AlertService.getAlerts(user.organizationId, status);
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách cảnh báo.');
  }
}
