import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import PlanGuard from '@/common/security/PlanGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AiResultService from '@/ai/service/AiResultService';

/**
 * POST /api/iot/ai-results
 * Tiếp nhận kết quả phân tích AI từ thiết bị Edge IoT.
 */
export async function POST(request: NextRequest) {
  try {
    const deviceContext = await DeviceAuthenticationFilter.authenticate(request);
    await PlanGuard.requireAiFeature(deviceContext.organizationId);
    const body = await request.json();

    await AiResultService.saveAiResult(body, deviceContext);
    return ApiResponse.success('Đã ghi nhận kết quả AI thành công');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tiếp nhận kết quả AI.');
  }
}
