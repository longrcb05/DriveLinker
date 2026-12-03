import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

/**
 * POST /api/alerts/[id]/action
 * Ghi nhận thao tác can thiệp (ví dụ kích hoạt còi cabin) mà không đóng cảnh báo.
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
    const action =
      typeof body?.action === 'string' && body.action.trim()
        ? body.action.trim()
        : 'CABIN_ALARM';

    const recorded = await AlertService.recordAlertAction(
      idStr,
      user.userId,
      user.organizationId,
      action,
      note
    );
    return ApiResponse.success(recorded, 'Đã ghi nhận thao tác can thiệp cảnh báo.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi ghi nhận thao tác cảnh báo.');
  }
}
