import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import TelemetryService from '@/telemetry/service/TelemetryService';

/**
 * POST /api/iot/telemetry
 * Tiếp nhận dữ liệu GPS từ thiết bị IoT.
 */
export async function POST(request: NextRequest) {
  try {
    const deviceContext = await DeviceAuthenticationFilter.authenticate(request);
    const body = await request.json();

    await TelemetryService.saveGpsLog(body, deviceContext.deviceId);
    return ApiResponse.success('Đã ghi nhận GPS thành công');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tiếp nhận dữ liệu GPS.');
  }
}
