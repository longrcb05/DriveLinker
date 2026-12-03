import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TrackingService from '@/tracking/service/TrackingService';

/**
 * GET /api/tracking/positions
 * Lấy vị trí GPS thời gian thực của các xe đang hoạt động.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const positions = await TrackingService.getPositions(user.organizationId);
    return ApiResponse.success(positions);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy vị trí phương tiện thời gian thực.');
  }
}
