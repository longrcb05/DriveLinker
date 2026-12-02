import { NextRequest, NextResponse } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import RoleGuard from '@/common/security/RoleGuard';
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
        body
      );
      return ApiResponse.success(result, 'Đã lưu ảnh bằng chứng thành công.');
    } catch (error: any) {
      const status =
        error?.message?.includes('Header') || error?.message?.includes('Token') ? 401 : 400;
      return ApiResponse.error(error.message || 'Lỗi lưu ảnh bằng chứng.', status);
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
      const vehicleId = searchParams.get('vehicleId') ? Number(searchParams.get('vehicleId')) : undefined;
      const licensePlate = searchParams.get('plate') || undefined;
      const folderParam = (searchParams.get('folder') || 'ALL').toUpperCase();

      const validFolders = ['YELLOW', 'ORANGE', 'RED', 'UNKNOWN', 'ALL'];
      const folderFilter = validFolders.includes(folderParam) ? (folderParam as any) : 'ALL';

      const data = await EvidenceService.getAiFolderEvidence({
        organizationId: user.organizationId,
        vehicleId,
        licensePlate,
        folderFilter
      });

      return ApiResponse.success(data);
    } catch (error: any) {
      return (
        RoleGuard.toErrorResponse(error) ||
        ApiResponse.error(error.message || 'Lỗi tải bằng chứng AI.', 400)
      );
    }
  }

  /**
   * GET /api/tracking/ai-evidence/file?id=<dbId> hoặc ?folder=CanhBaoVang&file=...
   * Stream dữ liệu nhị phân của file ảnh bằng chứng trực tiếp cho Frontend hiển thị.
   */
  static async streamEvidenceFile(request: NextRequest) {
    try {
      const { searchParams } = new URL(request.url);
      const id = searchParams.get('id') || '';
      const folder = searchParams.get('folder') || '';
      const file = searchParams.get('file') || '';

      const { buffer, contentType } = id
        ? await EvidenceService.streamEvidenceById(id)
        : folder && file
          ? await EvidenceService.streamEvidenceFile(folder, file)
          : (() => {
              throw new Error('Thiếu tham số id hoặc folder/file');
            })();

      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=3600',
        },
      });
    } catch (error: any) {
      return new NextResponse(error.message || 'Không tìm thấy file ảnh', { status: 404 });
    }
  }
}

export default EvidenceController;

