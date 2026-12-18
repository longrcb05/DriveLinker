import prisma from '@/lib/prisma';
import { CustomerRequest } from '@/customer/dto/CustomerRequest';
import { CustomerResponse } from '@/customer/dto/CustomerResponse';
import { AppError, ConflictError } from '@/common/errors/ApiErrorHandler';

/**
 * Service chứa logic nghiệp vụ liên quan đến quản lý Khách hàng.
 * Tương ứng 1:1 với com.drivelinker.customer.service.CustomerService trong Java.
 */
export class CustomerService {
  private static validatePhone(phone: string): void {
    if (!phone || phone.length !== 10 || phone.charAt(0) !== '0') {
      throw new AppError('Số điện thoại phải có đúng 10 chữ số và bắt đầu bằng số 0');
    }
    for (let i = 0; i < phone.length; i++) {
      if (phone.charAt(i) < '0' || phone.charAt(i) > '9') {
        throw new AppError('Số điện thoại phải có đúng 10 chữ số và bắt đầu bằng số 0');
      }
    }
  }

  private static validateIdCard(idCard: string): void {
    if (!idCard || idCard.length !== 12) {
      throw new AppError('Căn cước công dân phải bao gồm đúng 12 chữ số');
    }
    for (let i = 0; i < idCard.length; i++) {
      if (idCard.charAt(i) < '0' || idCard.charAt(i) > '9') {
        throw new AppError('Căn cước công dân phải bao gồm đúng 12 chữ số');
      }
    }
  }

  /**
   * Thêm khách hàng thuê xe mới thuộc doanh nghiệp (kiểm tra trùng SĐT và CCCD trong cùng organizationId).
   */
  public static async createCustomer(
    request: CustomerRequest,
    organizationId: number
  ): Promise<CustomerResponse> {
    if (!request.fullName || request.fullName.trim() === '' || request.fullName.trim().length > 100) {
      throw new AppError('Tên khách hàng không được để trống và tối đa 100 ký tự.');
    }
    const cleanLicense = request.drivingLicense?.trim() || '';
    if (cleanLicense.length > 50) {
      throw new AppError('Giấy phép lái xe tối đa 50 ký tự.');
    }
    if (request.address && request.address.trim().length > 255) {
      throw new AppError('Địa chỉ tối đa 255 ký tự.');
    }

    const cleanPhone = String(request.phone || '').trim();
    const cleanIdCard = String(request.idCardNumber || '').trim();
    this.validatePhone(cleanPhone);
    this.validateIdCard(cleanIdCard);

    const existingIdCard = await prisma.customer.findFirst({
      where: { organizationId, idCardNumber: cleanIdCard },
    });
    if (existingIdCard) {
      throw new ConflictError(
        `Số CCCD ${cleanIdCard} đã tồn tại trong doanh nghiệp (thuộc khách hàng "${existingIdCard.fullName}"). Không được tạo trùng CCCD!`
      );
    }

    const existingPhone = await prisma.customer.findFirst({
      where: { organizationId, phone: cleanPhone },
    });
    if (existingPhone) {
      throw new ConflictError(
        `Số điện thoại ${cleanPhone} đã được sử dụng trong doanh nghiệp (thuộc khách hàng "${existingPhone.fullName}")!`
      );
    }

    const newCustomer = await prisma.customer.create({
      data: {
        fullName: request.fullName.trim(),
        phone: cleanPhone,
        idCardNumber: cleanIdCard,
        drivingLicense: cleanLicense || null,
        address: request.address?.trim() || null,
        organizationId: organizationId,
      },
    });

    return new CustomerResponse(newCustomer);
  }

  /**
   * Lấy danh sách toàn bộ khách hàng thuộc doanh nghiệp hiện tại.
   */
  public static async getAllCustomer(orgId: number): Promise<CustomerResponse[]> {
    const listFromDB = await prisma.customer.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    return listFromDB.map((cus) => new CustomerResponse(cus));
  }

  /**
   * Lấy thông tin chi tiết một khách hàng theo ID (đảm bảo cô lập dữ liệu đúng doanh nghiệp).
   */
  public static async getCustomerById(customerId: number, orgId: number): Promise<CustomerResponse> {
    const customer = await prisma.customer.findFirst({
      where: {
        id: customerId,
        organizationId: orgId,
      },
    });

    if (!customer) {
      throw new AppError('Không tìm thấy khách hàng hoặc không có quyền truy cập.', 404);
    }

    return new CustomerResponse(customer);
  }

  /**
   * Cập nhật thông tin khách hàng (kiểm tra trùng SĐT/CCCD trong nội bộ doanh nghiệp).
   */
  public static async updateCustomer(
    customerId: number,
    orgId: number,
    data: {
      fullName?: string;
      phone?: string;
      idCardNumber?: string;
      drivingLicense?: string | null;
      address?: string | null;
    }
  ): Promise<CustomerResponse> {
    const existing = await prisma.customer.findFirst({
      where: { id: customerId, organizationId: orgId },
    });
    if (!existing) {
      throw new AppError('Không tìm thấy khách hàng hoặc không có quyền truy cập.', 404);
    }

    if (data.fullName !== undefined) {
      const cleanName = data.fullName.trim();
      if (!cleanName || cleanName.length > 100) {
        throw new AppError('Tên khách hàng không được để trống và tối đa 100 ký tự.');
      }
    }

    if (data.phone !== undefined) {
      const cleanPhone = data.phone.trim();
      this.validatePhone(cleanPhone);
      if (cleanPhone !== existing.phone) {
        const dupPhone = await prisma.customer.findFirst({
          where: { organizationId: orgId, phone: cleanPhone, id: { not: customerId } },
        });
        if (dupPhone) {
          throw new ConflictError(
            `Số điện thoại ${cleanPhone} đã được sử dụng trong doanh nghiệp (thuộc khách hàng "${dupPhone.fullName}")!`
          );
        }
      }
    }

    if (data.idCardNumber !== undefined) {
      const cleanIdCard = data.idCardNumber.trim();
      this.validateIdCard(cleanIdCard);
      if (cleanIdCard !== existing.idCardNumber) {
        const dupIdCard = await prisma.customer.findFirst({
          where: { organizationId: orgId, idCardNumber: cleanIdCard, id: { not: customerId } },
        });
        if (dupIdCard) {
          throw new ConflictError(
            `Số CCCD ${cleanIdCard} đã tồn tại trong doanh nghiệp (thuộc khách hàng "${dupIdCard.fullName}")!`
          );
        }
      }
    }

    if (data.drivingLicense !== undefined && data.drivingLicense !== null && data.drivingLicense.trim().length > 50) {
      throw new AppError('Giấy phép lái xe tối đa 50 ký tự.');
    }

    if (data.address !== undefined && data.address !== null && data.address.trim().length > 255) {
      throw new AppError('Địa chỉ tối đa 255 ký tự.');
    }

    const updated = await prisma.customer.update({
      where: { id: customerId },
      data: {
        fullName: data.fullName?.trim(),
        phone: data.phone?.trim(),
        idCardNumber: data.idCardNumber?.trim(),
        drivingLicense: data.drivingLicense === null ? null : data.drivingLicense?.trim(),
        address: data.address === null ? null : data.address?.trim(),
      },
    });

    return new CustomerResponse(updated);
  }

  /**
   * Xóa hồ sơ khách hàng (chặn xóa nếu khách đang có hợp đồng thuê xe liên kết).
   */
  public static async deleteCustomer(customerId: number, orgId: number): Promise<void> {
    const existing = await prisma.customer.findFirst({
      where: { id: customerId, organizationId: orgId },
    });
    if (!existing) {
      throw new AppError('Không tìm thấy khách hàng hoặc không có quyền truy cập.', 404);
    }

    const blockingContract = await prisma.rentalContract.findFirst({
      where: { customerId, status: { in: ['ACTIVE', 'CONFIRMED'] } },
    });
    if (blockingContract) {
      throw new ConflictError('Không thể xóa khách hàng đang có hợp đồng ACTIVE hoặc CONFIRMED.');
    }

    await prisma.customer.delete({ where: { id: customerId } });
  }
}

export default CustomerService;
