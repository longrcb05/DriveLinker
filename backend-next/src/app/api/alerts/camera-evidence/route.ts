import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import EvidenceService from '@/tracking/service/EvidenceService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/alerts/camera-evidence
 * Tiếp nhận ảnh bằng chứng vi phạm (JPEG Base64) chụp từ giao diện Camera (/camera),
 * bao gồm ảnh chụp trong lúc ngoại tuyến được đồng bộ lại khi có kết nối mạng (AI_07).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);
    const body = await request.json();

    const result = await EvidenceService.saveCameraEvidenceForOrg(user.organizationId, body);
    const res = ApiResponse.success(result, 'Đã đồng bộ ảnh bằng chứng vi phạm thành công.');
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi đồng bộ ảnh bằng chứng từ Camera.');
  }
}
