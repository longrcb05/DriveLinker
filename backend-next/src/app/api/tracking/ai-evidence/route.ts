import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { parsePositiveIntId } from '@/common/validation/InputValidator';
import EvidenceService from '@/tracking/service/EvidenceService';

/**
 * GET /api/tracking/ai-evidence
 * Lấy danh sách hình ảnh bằng chứng AI (từ DB và thư mục DriverLinkerAI nếu local).
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);

    const vehicleIdParam = searchParams.get('vehicleId');
    const vehicleId = vehicleIdParam ? parsePositiveIntId(vehicleIdParam) ?? undefined : undefined;
    const licensePlate = searchParams.get('plate') || undefined;
    const folderParam = (searchParams.get('folder') || 'ALL').toUpperCase();

    const validFolders = ['YELLOW', 'ORANGE', 'RED', 'UNKNOWN', 'ALL'] as const;
    const folderFilter = validFolders.includes(folderParam as (typeof validFolders)[number])
      ? (folderParam as (typeof validFolders)[number])
      : 'ALL';

    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    const parsedFrom = fromParam ? new Date(fromParam) : undefined;
    const parsedTo = toParam ? new Date(toParam) : undefined;
    const fromDate = parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : undefined;
    const toDate = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : undefined;

    const data = await EvidenceService.getAiFolderEvidence({
      organizationId: user.organizationId,
      vehicleId,
      licensePlate,
      folderFilter,
      fromDate,
      toDate,
    });

    const evidenceToken = await JwtService.signEvidenceToken(user.organizationId);
    const attachToken = (url?: string | null) => {
      if (!url || !url.startsWith('/api/tracking/ai-evidence/file')) return url;
      const sep = url.includes('?') ? '&' : '?';
      return `${url}${sep}token=${encodeURIComponent(evidenceToken)}`;
    };

    if (data?.recent?.image) {
      data.recent.image = attachToken(data.recent.image) || data.recent.image;
    }
    if (Array.isArray(data?.items)) {
      data.items = data.items.map((item: any) => ({
        ...item,
        image: attachToken(item?.image) || item?.image,
      }));
    }

    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải bằng chứng AI.');
  }
}
