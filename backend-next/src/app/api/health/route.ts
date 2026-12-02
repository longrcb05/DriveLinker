import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import ApiResponse from '@/common/response/ApiResponse';

const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'https://longrcb05-drivelinker-ai.hf.space'
)
  .trim()
  .replace(/\/$/, '');

/**
 * Endpoint kiểm tra sức khỏe hệ thống, kết nối Cơ sở dữ liệu Supabase
 * và (tùy chọn ?checkAi=1) kiểm tra kết nối tới AI Service trên Hugging Face.
 * GET /api/health
 */
export async function GET(request: NextRequest) {
  try {
    // Chạy câu lệnh nhẹ SELECT 1 để kiểm tra kết nối PostgreSQL (Supabase)
    await prisma.$queryRaw`SELECT 1`;

    const checkAi = request.nextUrl.searchParams.get('checkAi') === '1';
    let aiService: Record<string, unknown> = {
      url: AI_SERVICE_URL,
      configured: Boolean(process.env.AI_SERVICE_URL),
    };

    if (checkAi && AI_SERVICE_URL) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(`${AI_SERVICE_URL}/health`, {
          method: 'GET',
          signal: controller.signal,
          cache: 'no-store',
        });
        const body = res.ok ? await res.json().catch(() => null) : null;
        aiService = {
          ...aiService,
          reachable: res.ok,
          httpStatus: res.status,
          details: body,
        };
      } catch (aiErr: any) {
        aiService = {
          ...aiService,
          reachable: false,
          error: aiErr?.message || 'Không kết nối được AI Service',
        };
      } finally {
        clearTimeout(timer);
      }
    }

    return ApiResponse.success({
      status: 'UP',
      database: 'CONNECTED',
      aiService,
      serverTime: new Date().toISOString(),
      engine: 'Next.js App Router API',
    });
  } catch (error: any) {
    return ApiResponse.error(
      `Không thể kết nối đến Database: ${error.message || 'Lỗi không xác định'}`,
      503
    );
  }
}
