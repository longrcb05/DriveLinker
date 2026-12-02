import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'https://longrcb05-drivelinker-ai.hf.space'
)
  .trim()
  .replace(/\/$/, '');

/**
 * POST /api/ai/analyze
 * Proxy mỏng chuyển tiếp frame ảnh từ Frontend/Client qua Backend (Render)
 * đến AI Service độc lập trên Hugging Face (/api/analyze-frame) và trả nguyên kết quả.
 * Không gộp xử lý AI vào Backend — giữ nguyên kiến trúc dịch vụ độc lập.
 */
export async function POST(request: NextRequest) {
  try {
    await RoleGuard.requireAuth(request);

    if (!AI_SERVICE_URL) {
      return ApiResponse.error('Chưa cấu hình AI_SERVICE_URL trên Backend.', 503);
    }

    const incomingForm = await request.formData();
    const file = incomingForm.get('file');
    if (!file || !(file instanceof Blob)) {
      return ApiResponse.error('Thiếu trường ảnh "file" trong form-data.', 400);
    }

    const plate = String(
      incomingForm.get('plate') ||
        request.nextUrl.searchParams.get('plate') ||
        AiLiveStateManager.getVehiclePlate() ||
        ''
    ).trim();
    const deviceCode = String(
      incomingForm.get('deviceCode') || request.nextUrl.searchParams.get('deviceCode') || ''
    ).trim();
    const sessionId =
      String(incomingForm.get('sessionId') || request.nextUrl.searchParams.get('sessionId') || 'backend-proxy').trim();

    const forwardForm = new FormData();
    forwardForm.append('file', file, 'frame.jpg');

    const targetUrl = new URL(`${AI_SERVICE_URL}/api/analyze-frame`);
    targetUrl.searchParams.set('plate', plate);
    targetUrl.searchParams.set('deviceCode', deviceCode);
    targetUrl.searchParams.set('sessionId', sessionId);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const hfRes = await fetch(targetUrl.toString(), {
        method: 'POST',
        body: forwardForm,
        signal: controller.signal,
      });

      const payload = await hfRes.json().catch(() => null);
      if (!hfRes.ok) {
        return ApiResponse.error(
          payload?.detail || payload?.error || `AI Service trả về mã lỗi ${hfRes.status}`,
          hfRes.status
        );
      }

      return ApiResponse.success(payload, 'Phân tích khung hình qua AI Service thành công.');
    } finally {
      clearTimeout(timer);
    }
  } catch (error: any) {
    const authErr = RoleGuard.toErrorResponse(error);
    if (authErr) return authErr;
    const isTimeout = error?.name === 'AbortError';
    return ApiResponse.error(
      isTimeout
        ? 'Kết nối tới AI Service (Hugging Face) bị quá thời gian chờ.'
        : error?.message || 'Không thể chuyển tiếp yêu cầu tới AI Service.',
      isTimeout ? 504 : 502
    );
  }
}
