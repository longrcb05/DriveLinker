import prisma from '@/lib/prisma';
import { VehicleRequest } from '@/vehicle/dto/VehicleRequest';
import { VehicleResponse } from '@/vehicle/dto/VehicleResponse';

/**
 * Service chứa logic nghiệp vụ quản lý Phương tiện.
 * Tương ứng 1:1 với com.drivelinker.vehicle.service.VehicleService trong Java.
 */
export class VehicleService {
  private static validateLicensePlate(licensePlate: string, vehicleType: string): void {
    if (!licensePlate || licensePlate.length < 8 || licensePlate.length > 10) {
      throw new Error('Biển số xe không hợp lệ về độ dài (phải từ 8 - 10 ký tự)!');
    }

    if (
      licensePlate.charAt(0) < '0' ||
      licensePlate.charAt(0) > '9' ||
      licensePlate.charAt(1) < '0' ||
      licensePlate.charAt(1) > '9'
    ) {
      throw new Error('Biển số xe phải bắt đầu bằng 2 chữ số mã tỉnh!');
    }

    const typeUpper = vehicleType ? vehicleType.toUpperCase() : '';

    if (typeUpper === 'CAR' || typeUpper === 'TRUCK') {
      // Mẫu Ô TÔ: 43A-12345 (length 9) hoặc 43A-1234 (length 8)
      const char2 = licensePlate.charAt(2);
      if (!((char2 >= 'A' && char2 <= 'Z') || (char2 >= 'a' && char2 <= 'z'))) {
        throw new Error('Biển số Ô tô/Tải: Ký tự thứ 3 phải là chữ cái in hoa (VD: 43A-12345)');
      }
      if (licensePlate.charAt(3) !== '-') {
        throw new Error('Biển số Ô tô/Tải: Phải có dấu gạch ngang sau phần chữ (VD: 43A-12345)');
      }
      for (let i = 4; i < licensePlate.length; i++) {
        const c = licensePlate.charAt(i);
        if (c < '0' || c > '9') {
          throw new Error('Phần đuôi của biển số Ô tô/Tải chỉ được chứa số!');
        }
      }
    } else if (typeUpper === 'MOTORCYCLE') {
      // Mẫu XE MÁY: 43H1-34615 (length 10) hoặc 43H1-1234 (length 9)
      const char2 = licensePlate.charAt(2);
      if (!((char2 >= 'A' && char2 <= 'Z') || (char2 >= 'a' && char2 <= 'z'))) {
        throw new Error('Biển số Xe máy: Ký tự thứ 3 phải là chữ cái (VD: 43H1-34615)');
      }
      const char3 = licensePlate.charAt(3);
      const isAlphaNum =
        (char3 >= '0' && char3 <= '9') ||
        (char3 >= 'A' && char3 <= 'Z') ||
        (char3 >= 'a' && char3 <= 'z');
      if (!isAlphaNum) {
        throw new Error('Biển số Xe máy: Ký tự thứ 4 phải là số hoặc chữ (VD: 43H1-34615)');
      }
      if (licensePlate.charAt(4) !== '-') {
        throw new Error('Biển số Xe máy: Phải có dấu gạch ngang sau mã vùng (VD: 43H1-34615)');
      }
      for (let i = 5; i < licensePlate.length; i++) {
        const c = licensePlate.charAt(i);
        if (c < '0' || c > '9') {
          throw new Error('Phần đuôi của biển số Xe máy chỉ được chứa số!');
        }
      }
    } else {
      throw new Error('Loại xe (vehicleType) phải là CAR, TRUCK hoặc MOTORCYCLE');
    }
  }

  private static readonly VALID_STATUSES = [
    'AVAILABLE',
    'RENTED',
    'RESERVED',
    'MAINTENANCE',
    'PENDING_INSPECTION',
    'INACTIVE',
  ];

  private static normalizeAssignedDriverName(raw?: string | null): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed === 'Chưa xếp tài' ||
      trimmed === 'Chưa phân công' ||
      trimmed.toLowerCase() === 'unassigned'
    ) {
      return null;
    }
    return trimmed;
  }

  private static normalizeAssignedDriverPhone(raw?: string | null): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '---') return null;
    return trimmed;
  }

  private static validateOptionalSpecs(data: {
    year?: number | null;
    seats?: number | null;
    driverName?: string | null;
    driverPhone?: string | null;
  }): void {
    if (data.year !== undefined && data.year !== null) {
      const currentYear = new Date().getFullYear();
      if (!Number.isInteger(data.year) || data.year < 1980 || data.year > currentYear + 1) {
        throw new Error(`Năm sản xuất phải từ 1980 đến ${currentYear + 1}.`);
      }
    }

    if (data.seats !== undefined && data.seats !== null) {
      if (!Number.isInteger(data.seats) || data.seats < 2 || data.seats > 60) {
        throw new Error('Số chỗ ngồi phải từ 2 đến 60.');
      }
    }

    const cleanDriverName = this.normalizeAssignedDriverName(data.driverName);
    if (cleanDriverName && cleanDriverName.length > 100) {
      throw new Error('Tên tài xế phụ trách tối đa 100 ký tự.');
    }

    const cleanDriverPhone = this.normalizeAssignedDriverPhone(data.driverPhone);
    if (cleanDriverPhone && !/^0\d{9}$/.test(cleanDriverPhone)) {
      throw new Error('Số điện thoại tài xế phải gồm 10 chữ số và bắt đầu bằng số 0.');
    }
  }

  /**
   * Thêm phương tiện mới vào đội xe của doanh nghiệp (kiểm tra định dạng biển số, trùng biển số và thông số kỹ thuật).
   */
  public static async createVehicle(
    request: VehicleRequest,
    organizationId: number
  ): Promise<VehicleResponse> {
    const normalizedPlate = (request.licensePlate || '').trim().toUpperCase().replace(/\./g, '');
    const normalizedType = (request.vehicleType || '').trim().toUpperCase();
    const normalizedBrand = (request.brand || '').trim();
    const normalizedModel = (request.model || '').trim();

    if (!normalizedPlate) {
      throw new Error('Biển số xe không được để trống');
    }
    if (!normalizedType) {
      throw new Error('Loại xe không được để trống');
    }
    if (!normalizedBrand || normalizedBrand.length > 50) {
      throw new Error('Hãng xe không được để trống và tối đa 50 ký tự');
    }
    if (!normalizedModel || normalizedModel.length > 50) {
      throw new Error('Dòng xe không được để trống và tối đa 50 ký tự');
    }

    this.validateLicensePlate(normalizedPlate, normalizedType);
    this.validateOptionalSpecs(request);

    const existingVehicle = await prisma.vehicle.findUnique({
      where: { licensePlate: normalizedPlate },
    });
    if (existingVehicle) {
      throw new Error('Biển số xe này đã tồn tại trong hệ thống!');
    }

    const newVehicle = await prisma.vehicle.create({
      data: {
        licensePlate: normalizedPlate,
        vehicleType: normalizedType,
        brand: normalizedBrand,
        model: normalizedModel,
        year: request.year ?? null,
        seats: request.seats ?? null,
        driverName: this.normalizeAssignedDriverName(request.driverName),
        driverPhone: this.normalizeAssignedDriverPhone(request.driverPhone),
        organizationId: organizationId,
        status: 'AVAILABLE',
      },
    });

    return new VehicleResponse(newVehicle);
  }

  private static readonly DEVICE_INCLUDE = {
    devices: {
      select: {
        id: true,
        deviceCode: true,
        deviceType: true,
        imei: true,
        serialNumber: true,
        inventoryStatus: true,
        status: true,
        lastSeenAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' as const },
    },
  };

  /**
   * Lấy toàn bộ danh sách phương tiện thuộc doanh nghiệp kèm thiết bị GPS / Camera AI đang gắn trên xe.
   */
  public static async getAllVehicle(orgId: number): Promise<VehicleResponse[]> {
    // Nguồn dữ liệu chuẩn duy nhất cho tài xế phụ trách phương tiện nằm trực tiếp tại bảng vehicles (Fleet Management)
    const listFromDB = await prisma.vehicle.findMany({
      where: { organizationId: orgId },
      include: this.DEVICE_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    return listFromDB.map((v) => new VehicleResponse(v));
  }

  /**
   * Lấy thông tin chi tiết một phương tiện theo ID (đảm bảo cô lập dữ liệu đúng doanh nghiệp).
   */
  public static async getVehicleById(vehicleId: number, orgId: number): Promise<VehicleResponse> {
    const vehicle = await prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        organizationId: orgId,
      },
      include: this.DEVICE_INCLUDE,
    });

    if (!vehicle) {
      throw new Error('Không tìm thấy phương tiện hoặc bạn không có quyền truy cập.');
    }

    return new VehicleResponse(vehicle);
  }

  /**
   * Cập nhật thông tin phương tiện (chặn đổi trạng thái khi có hợp đồng ACTIVE/CONFIRMED và cấm gán tay RENTED).
   */
  public static async updateVehicle(
    vehicleId: number,
    orgId: number,
    data: {
      licensePlate?: string;
      vehicleType?: string;
      brand?: string;
      model?: string;
      year?: number;
      seats?: number;
      driverName?: string | null;
      driverPhone?: string | null;
      status?: string;
    }
  ): Promise<VehicleResponse> {
    const existing = await prisma.vehicle.findFirst({
      where: { id: vehicleId, organizationId: orgId },
    });
    if (!existing) {
      throw new Error('Không tìm thấy phương tiện hoặc bạn không có quyền truy cập.');
    }

    this.validateOptionalSpecs(data);

    const normalizedType = data.vehicleType
      ? data.vehicleType.trim().toUpperCase()
      : undefined;
    if (normalizedType && !['CAR', 'TRUCK', 'MOTORCYCLE'].includes(normalizedType)) {
      throw new Error('Loại xe (vehicleType) phải là CAR, TRUCK hoặc MOTORCYCLE');
    }

    if (data.status && !this.VALID_STATUSES.includes(data.status)) {
      throw new Error('Trạng thái phương tiện không hợp lệ.');
    }

    const normalizedUpdatePlate = data.licensePlate
      ? data.licensePlate.trim().toUpperCase().replace(/\./g, '')
      : undefined;

    if (normalizedUpdatePlate || (normalizedType && normalizedType !== existing.vehicleType)) {
      this.validateLicensePlate(
        normalizedUpdatePlate || existing.licensePlate,
        normalizedType || existing.vehicleType || 'CAR'
      );
    }

    if (normalizedUpdatePlate && normalizedUpdatePlate !== existing.licensePlate) {
      const dup = await prisma.vehicle.findUnique({ where: { licensePlate: normalizedUpdatePlate } });
      if (dup && dup.id !== vehicleId) {
        throw new Error('Biển số xe này đã tồn tại trong hệ thống!');
      }
    }

    if (data.status && data.status !== existing.status) {
      const activeContract = await prisma.rentalContract.findFirst({
        where: { vehicleId, status: 'ACTIVE' },
      });
      if (activeContract) {
        throw new Error('Không thể thay đổi trạng thái khi xe đang có hợp đồng ACTIVE.');
      }

      if (data.status === 'RENTED') {
        throw new Error('Trạng thái RENTED chỉ được thiết lập thông qua bàn giao hợp đồng.');
      }

      if (data.status === 'INACTIVE' || data.status === 'MAINTENANCE') {
        const confirmedContract = await prisma.rentalContract.findFirst({
          where: { vehicleId, status: 'CONFIRMED' },
        });
        if (confirmedContract) {
          throw new Error('Không thể chuyển trạng thái khi xe đang có hợp đồng CONFIRMED.');
        }
      }
    }

    const updated = await prisma.vehicle.update({
      where: { id: vehicleId },
      include: this.DEVICE_INCLUDE,
      data: {
        licensePlate: normalizedUpdatePlate,
        vehicleType: normalizedType,
        brand: data.brand?.trim(),
        model: data.model?.trim(),
        year: data.year,
        seats: data.seats,
        driverName:
          data.driverName === undefined
            ? undefined
            : this.normalizeAssignedDriverName(data.driverName),
        driverPhone:
          data.driverPhone === undefined
            ? undefined
            : this.normalizeAssignedDriverPhone(data.driverPhone),
        status: data.status,
      },
    });

    return new VehicleResponse(updated);
  }

  /**
   * Xóa phương tiện khỏi hệ thống (chặn xóa nếu xe đang có hợp đồng ACTIVE hoặc CONFIRMED).
   */
  public static async deleteVehicle(vehicleId: number, orgId: number): Promise<void> {
    const existing = await prisma.vehicle.findFirst({
      where: { id: vehicleId, organizationId: orgId },
    });
    if (!existing) {
      throw new Error('Không tìm thấy phương tiện hoặc bạn không có quyền truy cập.');
    }

    const blockingContract = await prisma.rentalContract.findFirst({
      where: { vehicleId, status: { in: ['ACTIVE', 'CONFIRMED'] } },
    });
    if (blockingContract) {
      throw new Error('Không thể xóa phương tiện đang có hợp đồng ACTIVE hoặc CONFIRMED.');
    }

    await prisma.vehicle.delete({ where: { id: vehicleId } });
  }

  /**
   * Nghiệm thu phương tiện sau thu hồi hoặc bảo trì (chỉ nhận xe PENDING_INSPECTION / MAINTENANCE -> AVAILABLE hoặc MAINTENANCE).
   */
  public static async inspectVehicle(
    vehicleId: number,
    orgId: number,
    passed: boolean
  ): Promise<VehicleResponse> {
    const existing = await prisma.vehicle.findFirst({
      where: { id: vehicleId, organizationId: orgId },
    });
    if (!existing) {
      throw new Error('Không tìm thấy phương tiện hoặc bạn không có quyền truy cập.');
    }

    if (existing.status !== 'PENDING_INSPECTION' && existing.status !== 'MAINTENANCE') {
      throw new Error('Chỉ có thể nghiệm thu xe ở trạng thái PENDING_INSPECTION hoặc MAINTENANCE.');
    }

    const updated = await prisma.vehicle.update({
      where: { id: vehicleId },
      include: this.DEVICE_INCLUDE,
      data: {
        status: passed ? 'AVAILABLE' : 'MAINTENANCE',
        ...(passed ? { driverName: null, driverPhone: null } : {}),
      },
    });

    return new VehicleResponse(updated);
  }
}

export default VehicleService;
