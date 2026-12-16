import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import RentalContractService from '@/rental/service/RentalContractService';

export const dynamic = 'force-dynamic';

/**
 * GET /api/contracts/[id]
 * Lấy chi tiết hợp đồng thuê xe.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const contractId = parsePositiveIntId(id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');

  try {
    const user = await RoleGuard.requireAuth(request);
    const contract = await RentalContractService.getContractById(contractId, user.organizationId);
    const res = ApiResponse.success(contract);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy chi tiết hợp đồng.');
  }
}

/**
 * PUT /api/contracts/[id]
 * Cập nhật hợp đồng thuê xe (chỉ ADMIN/MANAGER thuộc doanh nghiệp mới có quyền chỉnh sửa hợp đồng chính thức).
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const contractId = parsePositiveIntId(id);
  if (!contractId) return invalidIdResponse('ID hợp đồng');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    const body = await request.json();
    const updated = await RentalContractService.updateContract(contractId, user.organizationId, body);
    return ApiResponse.success(updated, 'Cập nhật hợp đồng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật hợp đồng.');
  }
}
