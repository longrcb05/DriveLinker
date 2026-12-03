import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TrackingService from '@/tracking/service/TrackingService';

/**
 * GET /api/tracking/kpi
 * Lấy chỉ số KPI giám sát đội xe theo thời gian thực.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const kpi = await TrackingService.getKpi(user.organizationId);
    return ApiResponse.success(kpi);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy thông tin KPI giám sát.');
  }
}
