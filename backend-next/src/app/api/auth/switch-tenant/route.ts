import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AuthService from '@/auth/service/AuthService';

/**
 * POST /api/auth/switch-tenant
 * Chuyển đổi doanh nghiệp/chi nhánh và cấp lại JWT mới gắn đúng organizationId đích.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const body = await request.json().catch(() => ({}));

    const data = await AuthService.switchTenant(user, {
      companyCode: body?.companyCode,
      organizationId: body?.organizationId !== undefined ? Number(body.organizationId) : undefined,
    });

    return ApiResponse.success(data, 'Chuyển đổi doanh nghiệp thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể chuyển đổi doanh nghiệp.');
  }
}
