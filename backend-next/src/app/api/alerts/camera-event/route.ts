import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import PlanGuard from '@/common/security/PlanGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/alerts/camera-event
 * Ghi nhận trực tiếp cảnh báo vi phạm phát sinh từ giao diện Camera giả lập (/camera)
 * thuộc doanh nghiệp đang đăng nhập để trang Phân tích nhảy dữ liệu kịp thời cho MỌI phương tiện.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);
    await PlanGuard.requireAiFeature(user.organizationId);
    const body = await request.json();

    const result = await AlertService.saveCameraAlertForOrg(user.organizationId, body);
    const res = ApiResponse.success(result, 'Đã đồng bộ cảnh báo Camera vào hệ thống Phân tích.');
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi ghi nhận cảnh báo từ Camera giả lập.');
  }
}
