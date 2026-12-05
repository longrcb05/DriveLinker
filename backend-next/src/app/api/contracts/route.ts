import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import RentalContractService from '@/rental/service/RentalContractService';

export const dynamic = 'force-dynamic';

/**
 * POST /api/contracts
 * Tạo hợp đồng thuê xe mới ở trạng thái DRAFT.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const contract = await RentalContractService.createContract(
      body,
      user.userId,
      user.organizationId
    );
    return ApiResponse.success(contract);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lập hợp đồng thuê xe.');
  }
}

/**
 * GET /api/contracts
 * Lấy danh sách hợp đồng thuộc doanh nghiệp hiện tại (có thể lọc theo status).
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || undefined;

    const list = await RentalContractService.getAllContracts(user.organizationId, status);
    const res = ApiResponse.success(list);
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res;
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi lấy danh sách hợp đồng.');
  }
}
