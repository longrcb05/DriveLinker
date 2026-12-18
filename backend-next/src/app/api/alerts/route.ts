import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/alerts
 * Lấy danh sách cảnh báo an toàn cho Web Frontend.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;

    const list = await AlertService.getAlerts(user.organizationId, status);
    const evidenceToken = await JwtService.signEvidenceToken(user.organizationId);
    const signedList = list.map((item) => {
      const url = item.evidenceImageUrl;
      if (url && url.startsWith('/api/tracking/ai-evidence/file') && !/[?&]token=/.test(url)) {
        const sep = url.includes('?') ? '&' : '?';
        return {
          ...item,
          evidenceImageUrl: `${url}${sep}token=${encodeURIComponent(evidenceToken)}`,
        };
      }
      return item;
    });

    const res = ApiResponse.success(signedList);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách cảnh báo.');
  }
}
