import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AiProcessService from '@/ai/service/AiProcessService';

/**
 * POST /api/ai/control
 * Body: { action: 'start' | 'stop', deviceCode?: string }
 * Điều khiển bật/tắt tiến trình DriverLinkerAI cục bộ (yêu cầu quyền sở hữu thiết bị thuộc doanh nghiệp).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '').toLowerCase();
    const deviceCode =
      typeof body?.deviceCode === 'string' && body.deviceCode.trim()
        ? body.deviceCode.trim()
        : process.env.LOCAL_AI_DEVICE_CODE || process.env.DEFAULT_DEVICE_CODE || 'PI-001';

    if (action !== 'start' && action !== 'stop') {
      return ApiResponse.error('Tham số action không hợp lệ (chỉ nhận "start" hoặc "stop").', 400);
    }

    // Xác minh thiết bị thuộc doanh nghiệp người gọi trước khi điều khiển tiến trình
    const ownedDevice = await prisma.device.findFirst({
      where: { organizationId: user.organizationId, deviceCode },
      select: { id: true },
    });
    if (!ownedDevice) {
      return ApiResponse.error('Thiết bị không thuộc doanh nghiệp của bạn.', 403);
    }

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    if (isCloudEnv) {
      return ApiResponse.success({
        online: action === 'start',
        mode: 'cloud',
        action,
        message:
          action === 'start'
            ? 'Đang ở môi trường Cloud — vui lòng mở trang Camera độc lập (/camera).'
            : 'Vui lòng tắt Camera trên tab/thiết bị đang mở (/camera).',
      });
    }

    const result =
      action === 'start'
        ? await AiProcessService.startLocalCamera(deviceCode)
        : AiProcessService.stopLocalCamera(deviceCode);

    return ApiResponse.success(result);
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể điều khiển tiến trình Camera.');
  }
}
