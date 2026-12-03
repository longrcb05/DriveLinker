import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import EvidenceService from '@/tracking/service/EvidenceService';

/**
 * POST /api/iot/evidence
 * Tiếp nhận ảnh bằng chứng vi phạm từ thiết bị Edge IoT.
 */
export async function POST(request: NextRequest) {
  try {
    const device = await DeviceAuthenticationFilter.authenticate(request);
    const body = await request.json();

    const result = await EvidenceService.saveEvidence(
      device.organizationId,
      device.vehicleId,
      body,
      {
        deviceCode: device.deviceCode,
        licensePlate: device.licensePlate,
      }
    );
    return ApiResponse.success(result, 'Đã lưu ảnh bằng chứng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lưu ảnh bằng chứng.');
  }
}
