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
}

export default EvidenceController;

