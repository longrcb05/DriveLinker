import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TrackingService from '@/tracking/service/TrackingService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/tracking/camera-gps
 * Cập nhật tọa độ GPS thực tế từ giao diện Camera giả lập (/camera) trực tiếp vào đúng xe
 * thuộc doanh nghiệp đang đăng nhập để Overview & LiveTracking đồng bộ 100% một nguồn GPS duy nhất.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);
    const body = await request.json();

    const result = await TrackingService.updateVehicleCameraGps(user.organizationId, body);
    const res = ApiResponse.success(result, 'Đã cập nhật vị trí GPS phương tiện.');
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật tọa độ GPS từ Camera.');
  }
}
