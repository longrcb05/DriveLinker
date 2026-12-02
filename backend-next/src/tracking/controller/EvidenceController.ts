import { NextRequest, NextResponse } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import RoleGuard, { AuthError } from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { parsePositiveIntId } from '@/common/validation/InputValidator';
import EvidenceService from '@/tracking/service/EvidenceService';

export class EvidenceController {
  /**
   * POST /api/iot/evidence
   */
  static async uploadEvidence(request: NextRequest) {
    try {
      const device = await DeviceAuthenticationFilter.authenticate(request);
      const body = await request.json();
      const result = await EvidenceService.saveEvidence(
        device.organizationId,
        device.vehicleId,
        body,
        {
          deviceCode: device.deviceCode,
          licensePlate: device.licensePlate,
        }
      );
      return ApiResponse.success(result, 'Đã lưu ảnh bằng chứng thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi lưu ảnh bằng chứng.');
    }
  }

  /**
   * GET /api/tracking/contracts/[contractId]/evidence
   */
  static async getContractEvidence(request: NextRequest, contractId: number) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const data = await EvidenceService.getContractEvidence(contractId, user.organizationId);
      return ApiResponse.success(data);
    } catch (error: any) {
      return (
        RoleGuard.toErrorResponse(error) ||
        ApiResponse.error(error.message || 'Lỗi tải bằng chứng vi phạm hợp đồng.', 400)
      );
    }
  }

  /**
   * GET /api/tracking/contracts/[contractId]/export-dossier
   */
  static async exportDossier(request: NextRequest, contractId: number) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const html = await EvidenceService.exportContractDossierHtml(contractId, user.organizationId);
      return new NextResponse(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `inline; filename="dossier_contract_${contractId}.html"`,
        },
      });
    } catch (error: any) {
      return (
        RoleGuard.toErrorResponse(error) ||
        ApiResponse.error(error.message || 'Lỗi xuất hồ sơ vi phạm hợp đồng.', 400)
      );
    }
  }
  /**
   * GET /api/tracking/ai-evidence
   * Cung cấp danh sách hình ảnh bằng chứng AI được quét trực tiếp từ 3 thư mục gốc của DriverLinkerAI.
   */
  static async getAiEvidence(request: NextRequest) {
    try {
      const user = await RoleGuard.requireAuth(request);
      const { searchParams } = new URL(request.url);
      const vehicleIdParam = searchParams.get('vehicleId');
      const vehicleId = vehicleIdParam ? parsePositiveIntId(vehicleIdParam) ?? undefined : undefined;
      const licensePlate = searchParams.get('plate') || undefined;
      const folderParam = (searchParams.get('folder') || 'ALL').toUpperCase();

      const validFolders = ['YELLOW', 'ORANGE', 'RED', 'UNKNOWN', 'ALL'];
      const folderFilter = validFolders.includes(folderParam) ? (folderParam as any) : 'ALL';

      const data = await EvidenceService.getAiFolderEvidence({
        organizationId: user.organizationId,
        vehicleId,
        licensePlate,
        folderFilter,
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

  /**
   * GET /api/tracking/ai-evidence/file?id=<dbId> hoặc ?folder=CanhBaoVang&file=...
   * Stream dữ liệu nhị phân của file ảnh bằng chứng trực tiếp cho Frontend hiển thị.
   */
  static async streamEvidenceFile(request: NextRequest) {
    try {
      const { searchParams } = new URL(request.url);
      const token =
        JwtService.getTokenFromHeader(request.headers.get('authorization')) ||
        searchParams.get('token')?.trim() ||
        null;

      if (!token) {
        throw new AuthError('Chưa xác thực để tải ảnh bằng chứng.', 401);
      }

      const authCtx = await JwtService.verifyEvidenceToken(token);
      if (!authCtx) {
        throw new AuthError('Token tải ảnh bằng chứng không hợp lệ hoặc đã hết hạn.', 401);
      }

      const id = searchParams.get('id') || '';
      const folder = searchParams.get('folder') || '';
      const file = searchParams.get('file') || '';

      const { buffer, contentType } = id
        ? await EvidenceService.streamEvidenceById(id, authCtx.organizationId)
        : folder && file
          ? await EvidenceService.streamEvidenceFile(folder, file, authCtx.organizationId)
          : (() => {
              throw new Error('Thiếu tham số id hoặc folder/file');
            })();

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    } catch (error: unknown) {
      if (error instanceof AuthError) {
        return new NextResponse(error.message, { status: error.status });
      }
      const status = typeof (error as any)?.status === 'number' ? (error as any).status : 404;
      const message = error instanceof Error ? error.message : 'Không tìm thấy file ảnh';
      return new NextResponse(message, { status });
    }
  }
}

export default EvidenceController;

