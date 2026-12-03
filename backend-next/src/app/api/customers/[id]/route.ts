import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import { invalidIdResponse, parsePositiveIntId } from '@/common/validation/InputValidator';
import CustomerService from '@/customer/service/CustomerService';

/**
 * GET /api/customers/[id]
 * Lấy chi tiết khách hàng.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const customerId = parsePositiveIntId(id);
  if (!customerId) return invalidIdResponse('ID khách hàng');

  try {
    const user = await RoleGuard.requireAuth(request);
    const customer = await CustomerService.getCustomerById(customerId, user.organizationId);
    return ApiResponse.success(customer);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải chi tiết khách hàng.');
  }
}

/**
 * PUT /api/customers/[id]
 * Cập nhật thông tin khách hàng.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const customerId = parsePositiveIntId(id);
  if (!customerId) return invalidIdResponse('ID khách hàng');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json();
    const updated = await CustomerService.updateCustomer(customerId, user.organizationId, body);
    return ApiResponse.success(updated, 'Cập nhật khách hàng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật khách hàng.');
  }
}

/**
 * DELETE /api/customers/[id]
 * Xóa khách hàng (chỉ ADMIN/MANAGER).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const customerId = parsePositiveIntId(id);
  if (!customerId) return invalidIdResponse('ID khách hàng');

  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireTenantAdmin(user);

    await CustomerService.deleteCustomer(customerId, user.organizationId);
    return ApiResponse.success(null, 'Đã xóa khách hàng thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi xóa khách hàng.');
  }
}
