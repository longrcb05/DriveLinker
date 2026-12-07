import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import ReverseGeocodeService, { isValidGpsCoord } from '@/common/geo/ReverseGeocodeService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/tracking/reverse-geocode?lat=...&lng=...
 * Chuyển đổi tọa độ GPS sang địa chỉ vị trí thực tế tiếng Việt với cache phía server.
 */
export async function GET(request: NextRequest) {
  try {
    await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const lat = Number(searchParams.get('lat'));
    const lng = Number(searchParams.get('lng'));

    if (!isValidGpsCoord(lat, lng)) {
      return ApiResponse.error('Tọa độ GPS (lat, lng) không hợp lệ.', 400);
    }

    const address = await ReverseGeocodeService.resolve(lat, lng);
    return ApiResponse.success({
      latitude: lat,
      longitude: lng,
      location: address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      resolved: Boolean(address),
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi chuyển đổi tọa độ GPS sang địa chỉ.');
  }
}
