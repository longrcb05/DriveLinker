import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import CustomerService from '@/customer/service/CustomerService';

/**
 * POST /api/customers
 * Tạo khách hàng mới thuộc doanh nghiệp hiện tại.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const customer = await CustomerService.createCustomer(body, user.organizationId);
    return ApiResponse.success(customer);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tạo khách hàng.');
  }
}

/**
 * GET /api/customers
 * Lấy danh sách khách hàng của doanh nghiệp hiện tại.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const list = await CustomerService.getAllCustomer(user.organizationId);
    return ApiResponse.success(list);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách khách hàng.');
  }
}
