import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

/**
 * POST /api/alerts/[id]/resolve
 * Nhân viên xử lý và đóng cảnh báo.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const idStr = (id || '').trim();
  if (!/^[1-9]\d*$/.test(idStr)) {
    return ApiResponse.error('ID cảnh báo không hợp lệ (phải là số nguyên dương).', 400);
  }

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json().catch(() => null);
    const note = typeof body?.note === 'string' ? body.note : undefined;
    const action = typeof body?.action === 'string' ? body.action : undefined;

    const updated = await AlertService.resolveAlert(
      idStr,
      user.userId,
      user.organizationId,
      note,
      action
    );
    return ApiResponse.success(updated, 'Đã xử lý cảnh báo thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xử lý cảnh báo.');
  }
}
