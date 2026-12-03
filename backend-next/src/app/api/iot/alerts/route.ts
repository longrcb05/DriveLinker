import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

/**
 * POST /api/iot/alerts
 * Tiếp nhận cảnh báo an toàn từ thiết bị phần cứng IoT.
 */
export async function POST(request: NextRequest) {
  try {
    const deviceContext = await DeviceAuthenticationFilter.authenticate(request);
    const body = await request.json();

    await AlertService.saveAlert(body, deviceContext);
    return ApiResponse.success('Đã ghi nhận cảnh báo thành công');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tiếp nhận cảnh báo.');
  }
}
