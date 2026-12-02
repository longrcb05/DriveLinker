import prisma from '@/lib/prisma';
import { CustomerRequest } from '@/customer/dto/CustomerRequest';
import { CustomerResponse } from '@/customer/dto/CustomerResponse';

/**
 * Service chứa logic nghiệp vụ liên quan đến quản lý Khách hàng.
 * Tương ứng 1:1 với com.drivelinker.customer.service.CustomerService trong Java.
 */
export class CustomerService {
  private static validatePhone(phone: string): void {
    if (!phone || phone.length !== 10 || phone.charAt(0) !== '0') {
      throw new Error('Số điện thoại phải có đúng 10 chữ số và bắt đầu bằng số 0');
    }
    for (let i = 0; i < phone.length; i++) {
      if (phone.charAt(i) < '0' || phone.charAt(i) > '9') {
        throw new Error('Số điện thoại phải có đúng 10 chữ số và bắt đầu bằng số 0');
      }
    }
  }

  private static validateIdCard(idCard: string): void {
    if (!idCard || idCard.length !== 12) {
      throw new Error('Căn cước công dân phải bao gồm đúng 12 chữ số');
    }
    for (let i = 0; i < idCard.length; i++) {
      if (idCard.charAt(i) < '0' || idCard.charAt(i) > '9') {
        throw new Error('Căn cước công dân phải bao gồm đúng 12 chữ số');
      }
    }
  }

  public static async createCustomer(
    request: CustomerRequest,
    organizationId: number
  ): Promise<CustomerResponse> {
    if (!request.fullName || request.fullName.trim() === '' || request.fullName.trim().length > 100) {
      throw new Error('Tên khách hàng không được để trống và tối đa 100 ký tự.');
    }
    const cleanLicense = request.drivingLicense?.trim() || '';
    if (cleanLicense.length > 50) {
      throw new Error('Giấy phép lái xe tối đa 50 ký tự.');
    }
    if (request.address && request.address.trim().length > 255) {
      throw new Error('Địa chỉ tối đa 255 ký tự.');
    }

    this.validatePhone(request.phone);
    this.validateIdCard(request.idCardNumber);

    const existingPhone = await prisma.customer.findFirst({
      where: { organizationId, phone: request.phone.trim() },
    });
    if (existingPhone) {
      throw new Error('Số điện thoại này đã được sử dụng trong doanh nghiệp!');
    }

    const existingIdCard = await prisma.customer.findFirst({
      where: { organizationId, idCardNumber: request.idCardNumber.trim() },
    });
    if (existingIdCard) {
      throw new Error('Số CMND/CCCD này đã được sử dụng trong doanh nghiệp!');
    }

    const newCustomer = await prisma.customer.create({
      data: {
        fullName: request.fullName.trim(),
        phone: request.phone.trim(),
        idCardNumber: request.idCardNumber.trim(),
        drivingLicense: cleanLicense || null,
        address: request.address?.trim() || null,
        organizationId: organizationId,
      },
    });

    return new CustomerResponse(newCustomer);
  }

  public static async getAllCustomer(orgId: number): Promise<CustomerResponse[]> {
    const listFromDB = await prisma.customer.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    return listFromDB.map((cus) => new CustomerResponse(cus));
  }

  public static async getCustomerById(customerId: number, orgId: number): Promise<CustomerResponse> {
    const customer = await prisma.customer.findFirst({
      where: {
        id: customerId,
        organizationId: orgId,
      },
    });

    if (!customer) {
      throw new Error('Không tìm thấy khách hàng hoặc không có quyền truy cập.');
    }

    return new CustomerResponse(customer);
  }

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
      throw new Error('Không tìm thấy khách hàng hoặc không có quyền truy cập.');
    }

    if (data.fullName !== undefined) {
      const cleanName = data.fullName.trim();
      if (!cleanName || cleanName.length > 100) {
        throw new Error('Tên khách hàng không được để trống và tối đa 100 ký tự.');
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
          throw new Error('Số điện thoại này đã được sử dụng trong doanh nghiệp!');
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
          throw new Error('Số CMND/CCCD này đã được sử dụng trong doanh nghiệp!');
        }
      }
    }

    if (data.drivingLicense !== undefined && data.drivingLicense !== null && data.drivingLicense.trim().length > 50) {
      throw new Error('Giấy phép lái xe tối đa 50 ký tự.');
    }

    if (data.address !== undefined && data.address !== null && data.address.trim().length > 255) {
      throw new Error('Địa chỉ tối đa 255 ký tự.');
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

  public static async deleteCustomer(customerId: number, orgId: number): Promise<void> {
    const existing = await prisma.customer.findFirst({
      where: { id: customerId, organizationId: orgId },
    });
    if (!existing) {
      throw new Error('Không tìm thấy khách hàng hoặc không có quyền truy cập.');
    }

    const blockingContract = await prisma.rentalContract.findFirst({
      where: { customerId, status: { in: ['ACTIVE', 'CONFIRMED'] } },
    });
    if (blockingContract) {
      throw new Error('Không thể xóa khách hàng đang có hợp đồng ACTIVE hoặc CONFIRMED.');
    }

    await prisma.customer.delete({ where: { id: customerId } });
  }
}

export default CustomerService;
