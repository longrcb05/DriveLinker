import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { AppError, ConflictError } from '@/common/errors/ApiErrorHandler';
import { DeviceAuthenticationFilter } from '@/common/security/DeviceAuthenticationFilter';
import { uploadImageDataUrlToCloudinary } from '@/lib/cloudinaryStorage';

const VALID_CORE_ROLES = ['SUPER_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'];
const VALID_PLANS = ['TRIAL_14D', 'STARTER', 'PRO', 'ENTERPRISE'];
const VALID_INVENTORY_STATUSES = ['IN_STOCK', 'INSTALLING', 'IN_USE', 'FAULTY', 'WARRANTY'];
const VALID_DEVICE_STATUSES = ['ACTIVE', 'LOCKED', 'INACTIVE', 'MAINTENANCE'];
const VALID_TENANT_STATUSES = ['ACTIVE', 'LOCKED', 'SUSPENDED', 'TRIAL'];

const OFFICIAL_PACKAGE_PRICES: Record<'BASIC' | 'ENTERPRISE', Record<6 | 12, number>> = {
  BASIC: { 6: 9_000_000, 12: 16_200_000 },
  ENTERPRISE: { 6: 24_000_000, 12: 43_200_000 },
};

const normalizeTierFromPlan = (plan?: string): 'BASIC' | 'ENTERPRISE' => {
  const upper = String(plan || '').trim().toUpperCase();
  if (upper === 'BASIC' || upper === 'STARTER' || upper === 'TRIAL_14D') return 'BASIC';
  return 'ENTERPRISE';
};

const stripParentheticalText = (value?: string | null): string =>
  String(value || '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Nếu ảnh minh chứng (biên lai VietQR / hợp đồng gói cước) là chuỗi Base64 Data URL,
 * tự động đẩy lên Cloudinary để lấy secure_url nhằm giảm tải cho PostgreSQL.
 * Nếu đã là URL hoặc Cloudinary chưa cấu hình thì giữ nguyên giá trị làm fallback an toàn.
 */
async function resolveBillingProofImage(
  rawProofImage: string | undefined,
  organizationId: number,
  invoiceCode: string
): Promise<string | undefined> {
  const trimmed = String(rawProofImage || '').trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\//i.test(trimmed)) {
    const uploaded = await uploadImageDataUrlToCloudinary({
      dataUrl: trimmed,
      organizationId,
      subFolder: 'BillingProofs',
      fileName: `${invoiceCode}_proof`,
    });
    if (uploaded?.secureUrl) {
      return uploaded.secureUrl;
    }
  }
  return trimmed;
}

export class CorePlatformService {
  // ========================
  // 1. CORE ADMIN ACCOUNTS
  // ========================
  /**
   * Lấy danh sách tài khoản Core Admin (tự động dọn chuỗi trong ngoặc đơn và trả kèm lastLoginAt / lastLogin).
   */
  static async getCoreAccounts() {
    const list = await prisma.coreAdmin.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const toClean = list.filter((a) => /\([^)]*\)/.test(a.fullName || ''));
    if (toClean.length > 0) {
      await Promise.allSettled(
        toClean.map((a) =>
          prisma.coreAdmin.update({
            where: { id: a.id },
            data: { fullName: stripParentheticalText(a.fullName) || a.username },
          })
        )
      );
    }
    return list.map((a) => {
      const lastLoginIso = a.lastLoginAt ? a.lastLoginAt.toISOString() : null;
      return {
        id: a.id,
        username: a.username,
        fullName: stripParentheticalText(a.fullName) || a.username,
        email: a.email,
        role: a.role,
        status: a.status,
        lastLoginAt: lastLoginIso,
        lastLogin: lastLoginIso,
        createdAt: a.createdAt.toISOString(),
      };
    });
  }

  /**
   * Tạo tài khoản quản trị viên nền tảng lõi (CoreAdmin) mới với mật khẩu băm bcrypt.
   */
  static async createCoreAccount(data: {
    username: string;
    password: string;
    fullName: string;
    email: string;
    role?: string;
  }) {
    const username = (data.username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
      throw new Error('Tên đăng nhập Core Admin phải từ 3-50 ký tự.');
    }
    if (!data.password || data.password.length < 8) {
      throw new Error('Mật khẩu Core Admin phải có ít nhất 8 ký tự.');
    }
    if (!data.email || !data.email.includes('@')) {
      throw new Error('Email không hợp lệ.');
    }
    const role = data.role && VALID_CORE_ROLES.includes(data.role) ? data.role : 'SUPPORT_ADMIN';

    const existing = await prisma.coreAdmin.findFirst({
      where: { OR: [{ username }, { email: data.email.trim() }] },
    });
    if (existing) {
      throw new Error('Username hoặc email Core Admin đã tồn tại.');
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    const created = await prisma.coreAdmin.create({
      data: {
        username,
        passwordHash,
        fullName: (data.fullName || username).trim(),
        email: data.email.trim(),
        role,
        status: 'ACTIVE',
      },
    });

    return {
      id: created.id,
      username: created.username,
      fullName: created.fullName,
      email: created.email,
      role: created.role,
      status: created.status,
      lastLoginAt: created.lastLoginAt ? created.lastLoginAt.toISOString() : null,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * Cập nhật trạng thái (ACTIVE/LOCKED), vai trò hoặc đổi mật khẩu tài khoản Core Admin (chặn tự khóa chính mình).
   */
  static async updateCoreAccountStatus(
    targetId: number,
    actorId: number,
    data: { status?: string; role?: string; currentPassword?: string; newPassword?: string }
  ) {
    const target = await prisma.coreAdmin.findUnique({ where: { id: targetId } });
    if (!target) throw new Error('Không tìm thấy tài khoản Core Admin.');
    if (target.id === actorId && data.status === 'LOCKED') {
      throw new Error('Không thể tự khóa tài khoản của chính mình.');
    }

    const updateData: Record<string, string> = {};
    if (data.status) {
      if (data.status !== 'ACTIVE' && data.status !== 'LOCKED') {
        throw new Error('Trạng thái chỉ chấp nhận ACTIVE hoặc LOCKED.');
      }
      updateData.status = data.status;
    }
    if (data.role && VALID_CORE_ROLES.includes(data.role)) {
      updateData.role = data.role;
    }
    if (data.newPassword) {
      if (data.newPassword.length < 6) {
        throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
      if (target.id === actorId) {
        if (!data.currentPassword) {
          throw new Error('Vui lòng nhập mật khẩu hiện tại để xác nhận đổi mật khẩu.');
        }
        const isValidCurrent = await bcrypt.compare(data.currentPassword, target.passwordHash);
        if (!isValidCurrent) {
          throw new Error('Mật khẩu hiện tại không chính xác.');
        }
      }
      updateData.passwordHash = await bcrypt.hash(data.newPassword, 10);
    }

    if (Object.keys(updateData).length === 0) {
      throw new Error('Không có dữ liệu thay đổi hợp lệ.');
    }

    const updated = await prisma.coreAdmin.update({
      where: { id: targetId },
      data: updateData,
    });

    return {
      id: updated.id,
      username: updated.username,
      role: updated.role,
      status: updated.status,
    };
  }

  // ========================
  // 2. HARDWARE DEVICE INVENTORY
  // ========================
  /**
   * Lấy danh sách toàn bộ thiết bị phần cứng (GPS / Camera AI) trong kho và lịch sử gắn/tháo gần nhất.
   */
  static async getDevices() {
    const devices = await prisma.device.findMany({
      include: {
        organization: { select: { id: true, name: true, companyCode: true } },
        vehicle: { select: { id: true, licensePlate: true } },
        linkHistories: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return devices.map((d) => ({
      id: d.id,
      deviceCode: d.deviceCode,
      deviceType: d.deviceType,
      imei: d.imei,
      serialNumber: d.serialNumber,
      inventoryStatus: d.inventoryStatus,
      status: d.status,
      organizationId: d.organizationId,
      organizationName: d.organization?.name || null,
      organizationCode: d.organization?.companyCode || null,
      vehicleId: d.vehicleId,
      licensePlate: d.vehicle?.licensePlate || null,
      lastSeenAt: d.lastSeenAt?.toISOString() || null,
      createdAt: d.createdAt.toISOString(),
      recentHistories: d.linkHistories.map((h) => ({
        id: Number(h.id),
        action: h.action,
        vehicleId: h.vehicleId,
        note: h.note,
        createdAt: h.createdAt.toISOString(),
      })),
    }));
  }

  /**
   * Nhập thiết bị phần cứng mới vào kho (kiểm tra IMEI 15 chữ số, chống trùng mã thiết bị/IMEI/Serial).
   */
  static async createDevice(data: {
    deviceCode: string;
    deviceType: string;
    imei?: string;
    serialNumber?: string;
    secretToken?: string;
    inventoryStatus?: string;
  }) {
    const deviceCode = (data.deviceCode || '').trim().toUpperCase();
    if (!deviceCode) throw new Error('Mã thiết bị (deviceCode) không được để trống.');

    const imei = data.imei?.trim() || null;
    if (imei && !/^\d{15}$/.test(imei)) {
      throw new Error('IMEI thiết bị phải gồm đúng 15 chữ số.');
    }

    const dup = await prisma.device.findFirst({
      where: {
        OR: [
          { deviceCode },
          ...(imei ? [{ imei }] : []),
          ...(data.serialNumber ? [{ serialNumber: data.serialNumber.trim() }] : []),
        ],
      },
    });
    if (dup) throw new Error('Mã thiết bị, IMEI hoặc Serial đã tồn tại.');

    const rawSecret = data.secretToken || '123456';
    const secretHash = await bcrypt.hash(rawSecret, 10);
    const invStatus =
      data.inventoryStatus && VALID_INVENTORY_STATUSES.includes(data.inventoryStatus)
        ? data.inventoryStatus
        : 'IN_STOCK';

    const created = await prisma.device.create({
      data: {
        deviceCode,
        deviceType: data.deviceType || 'CAMERA',
        imei,
        serialNumber: data.serialNumber?.trim() || null,
        inventoryStatus: invStatus,
        secretHash,
        status: 'ACTIVE',
      },
    });

    return {
      id: created.id,
      deviceCode: created.deviceCode,
      deviceType: created.deviceType,
      imei: created.imei,
      serialNumber: created.serialNumber,
      inventoryStatus: created.inventoryStatus,
      status: created.status,
    };
  }

  /**
   * Cập nhật trạng thái kho/hoạt động hoặc thông tin IMEI/Serial của thiết bị và xóa cache xác thực ngay lập tức.
   */
  static async updateDevice(
    deviceId: number,
    data: { inventoryStatus?: string; status?: string; imei?: string; serialNumber?: string }
  ) {
    const existing = await prisma.device.findUnique({ where: { id: deviceId } });
    if (!existing) throw new Error('Không tìm thấy thiết bị.');

    if (data.imei && !/^\d{15}$/.test(data.imei.trim())) {
      throw new Error('IMEI thiết bị phải gồm đúng 15 chữ số.');
    }
    if (data.inventoryStatus && !VALID_INVENTORY_STATUSES.includes(data.inventoryStatus)) {
      throw new Error('Trạng thái kho thiết bị không hợp lệ.');
    }
    if (data.status && !VALID_DEVICE_STATUSES.includes(data.status)) {
      throw new Error('Trạng thái hoạt động thiết bị không hợp lệ.');
    }

    const updated = await prisma.device.update({
      where: { id: deviceId },
      data: {
        inventoryStatus: data.inventoryStatus,
        status: data.status,
        imei: data.imei?.trim(),
        serialNumber: data.serialNumber?.trim(),
      },
    });
    DeviceAuthenticationFilter.invalidateCache(updated.deviceCode);
    const { secretHash: _omitSecret, ...safeDevice } = updated;
    return safeDevice;
  }

  /**
   * Gắn thiết bị vào doanh nghiệp/phương tiện hoặc tháo về kho IN_STOCK:
   * - Chặn gắn trùng loại (tối đa 1 Camera AI + 1 GPS/xe), chặn thiết bị FAULTY.
   * - Lưu lịch sử DeviceLinkHistory và xóa cache xác thực DeviceAuthenticationFilter.
   */
  static async assignDevice(
    deviceId: number,
    adminId: number,
    data: {
      vehicleId?: number | null;
      organizationId?: number | null;
      companyCode?: string | null;
      licensePlate?: string | null;
      note?: string;
    }
  ) {
    const device = await prisma.device.findUnique({ where: { id: deviceId } });
    if (!device) throw new Error('Không tìm thấy thiết bị.');

    const cleanPlate = (data.licensePlate || '').trim().toUpperCase();
    const cleanCode = (data.companyCode || '').trim().toUpperCase();
    const hasOrgTarget = Boolean(data.organizationId || cleanCode);
    const hasVehicleTarget = Boolean(data.vehicleId || cleanPlate);

    // Tháo thiết bị về kho khi không chỉ định cả xe lẫn doanh nghiệp
    if (!hasVehicleTarget && !hasOrgTarget) {
      const unlinked = await prisma.$transaction(async (tx) => {
        const updated = await tx.device.update({
          where: { id: deviceId },
          data: { vehicleId: null, organizationId: null, inventoryStatus: 'IN_STOCK' },
        });
        await tx.deviceLinkHistory.create({
          data: {
            deviceId,
            vehicleId: device.vehicleId,
            organizationId: device.organizationId,
            action: 'UNLINKED',
            note: data.note || 'Tháo thiết bị về kho',
            performedByAdminId: adminId,
          },
        });
        return updated;
      });
      DeviceAuthenticationFilter.invalidateCache(device.deviceCode);
      const { secretHash: _omitUnlinkedSecret, ...safeUnlinked } = unlinked;
      return safeUnlinked;
    }

    if (device.inventoryStatus === 'FAULTY' || device.status !== 'ACTIVE') {
      throw new ConflictError('Không thể gắn thiết bị đang lỗi (FAULTY) hoặc không ở trạng thái ACTIVE.');
    }

    // Xác định doanh nghiệp mục tiêu (nếu có)
    let targetOrgId: number | null = data.organizationId ?? null;
    if (!targetOrgId && cleanCode) {
      const org = await prisma.organization.findFirst({
        where: { companyCode: { equals: cleanCode, mode: 'insensitive' } },
      });
      if (!org) {
        throw new Error(`Không tìm thấy doanh nghiệp với mã "${cleanCode}".`);
      }
      targetOrgId = org.id;
    }

    // Xác định phương tiện mục tiêu (theo vehicleId hoặc licensePlate)
    let vehicle = null;
    if (data.vehicleId) {
      vehicle = await prisma.vehicle.findUnique({ where: { id: data.vehicleId } });
      if (!vehicle) throw new Error('Không tìm thấy phương tiện cần gắn thiết bị.');
    } else if (cleanPlate) {
      const compactPlate = cleanPlate.replace(/\./g, '');
      const plateCandidates = compactPlate !== cleanPlate ? [cleanPlate, compactPlate] : [cleanPlate];
      vehicle = await prisma.vehicle.findFirst({
        where: {
          OR: plateCandidates.map((candidate) => ({
            licensePlate: { equals: candidate, mode: 'insensitive' as const },
          })),
          ...(targetOrgId ? { organizationId: targetOrgId } : {}),
        },
      });
      if (!vehicle) {
        throw new Error(`Không tìm thấy phương tiện mang biển số "${cleanPlate}" trong doanh nghiệp đã chọn.`);
      }
    }

    const finalOrgId = vehicle ? vehicle.organizationId : targetOrgId;
    if (!finalOrgId) {
      throw new Error('Không xác định được doanh nghiệp nhận thiết bị.');
    }

    if (vehicle) {
      const resolveDeviceCategory = (rawType: string): 'CAMERA' | 'GPS' | string => {
        const upper = String(rawType || '').trim().toUpperCase();
        if (upper.includes('CAM') || upper.includes('DMS') || upper.includes('AI')) return 'CAMERA';
        if (upper.includes('GPS') || upper.includes('TRACK')) return 'GPS';
        return upper || 'OTHER';
      };

      const incomingCategory = resolveDeviceCategory(device.deviceType);
      const existingOnVehicle = await prisma.device.findMany({
        where: {
          vehicleId: vehicle.id,
          id: { not: deviceId },
        },
        select: { deviceCode: true, deviceType: true },
      });

      const sameCategoryConflict = existingOnVehicle.find(
        (other) => resolveDeviceCategory(other.deviceType) === incomingCategory
      );
      if (sameCategoryConflict) {
        const catLabel =
          incomingCategory === 'CAMERA'
            ? 'Camera AI'
            : incomingCategory === 'GPS'
              ? 'thiết bị GPS'
              : `thiết bị loại ${incomingCategory}`;
        throw new ConflictError(
          `Xe ${vehicle.licensePlate} đã được gắn ${catLabel} (${sameCategoryConflict.deviceCode}). Vui lòng tháo thiết bị cùng loại trước khi gắn mới.`
        );
      }
    }

    const linkedResult = await prisma.$transaction(async (tx) => {
      const updated = await tx.device.update({
        where: { id: deviceId },
        data: {
          vehicleId: vehicle ? vehicle.id : null,
          organizationId: finalOrgId,
          inventoryStatus: vehicle ? 'IN_USE' : 'INSTALLING',
        },
      });
      await tx.deviceLinkHistory.create({
        data: {
          deviceId,
          vehicleId: vehicle ? vehicle.id : null,
          organizationId: finalOrgId,
          action: 'LINKED',
          note:
            data.note ||
            (vehicle
              ? `Gắn thiết bị vào xe ${vehicle.licensePlate}`
              : `Cấp phát thiết bị cho doanh nghiệp #${finalOrgId}`),
          performedByAdminId: adminId,
        },
      });
      return updated;
    });
    DeviceAuthenticationFilter.invalidateCache(device.deviceCode);
    const { secretHash: _omitLinkedSecret, ...safeLinked } = linkedResult;
    return safeLinked;
  }

  // ========================
  // 3. TENANTS & BILLING
  // ========================
  /**
   * Cập nhật thông tin doanh nghiệp (Tenant), hạng gói SaaS (STARTER/ENTERPRISE), ngày hết hạn và trạng thái hoạt động.
   */
  static async updateTenant(
    tenantId: number,
    data: {
      name?: string;
      companyCode?: string;
      email?: string;
      contactEmail?: string;
      phone?: string;
      contactPhone?: string;
      address?: string;
      status?: string;
      plan?: string;
      planExpiresAt?: string;
      coreServices?: unknown;
    }
  ) {
    const org = await prisma.organization.findUnique({ where: { id: tenantId } });
    if (!org) throw new Error('Không tìm thấy doanh nghiệp.');

    if (data.status && !VALID_TENANT_STATUSES.includes(data.status)) {
      throw new Error('Trạng thái doanh nghiệp không hợp lệ (ACTIVE, LOCKED, SUSPENDED, TRIAL).');
    }

    const normalizedPlan = data.plan
      ? String(data.plan).trim().toUpperCase() === 'BASIC'
        ? 'STARTER'
        : String(data.plan).trim().toUpperCase()
      : undefined;

    if (normalizedPlan && !VALID_PLANS.includes(normalizedPlan)) {
      throw new Error('Gói SaaS không hợp lệ (TRIAL_14D, STARTER, PRO, ENTERPRISE).');
    }

    let cleanCode: string | undefined;
    if (typeof data.companyCode === 'string' && data.companyCode.trim()) {
      cleanCode = data.companyCode.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
        throw new Error('Mã doanh nghiệp phải từ 3-32 ký tự (chữ, số, _, -).');
      }
      if (cleanCode !== org.companyCode) {
        const dup = await prisma.organization.findUnique({ where: { companyCode: cleanCode } });
        if (dup) {
          throw new ConflictError(`Mã doanh nghiệp "${cleanCode}" đã tồn tại trên hệ thống.`);
        }
      }
    }

    const parsedExpiry = data.planExpiresAt ? new Date(data.planExpiresAt) : undefined;
    if (parsedExpiry && Number.isNaN(parsedExpiry.getTime())) {
      throw new Error('Ngày hết hạn gói dịch vụ không hợp lệ.');
    }

    const emailVal = data.contactEmail !== undefined ? data.contactEmail : data.email;
    const phoneVal = data.contactPhone !== undefined ? data.contactPhone : data.phone;

    const updated = await prisma.organization.update({
      where: { id: tenantId },
      data: {
        ...(typeof data.name === 'string' && data.name.trim() ? { name: data.name.trim() } : {}),
        ...(cleanCode ? { companyCode: cleanCode } : {}),
        ...(emailVal !== undefined ? { email: emailVal?.trim() || null } : {}),
        ...(phoneVal !== undefined ? { phone: phoneVal?.trim() || null } : {}),
        ...(data.address !== undefined ? { address: data.address?.trim() || null } : {}),
        status: data.status,
        plan: normalizedPlan,
        planExpiresAt: parsedExpiry,
        coreServicesJson: data.coreServices !== undefined ? JSON.stringify(data.coreServices) : undefined,
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      companyCode: updated.companyCode,
      contactEmail: updated.email,
      contactPhone: updated.phone,
      address: updated.address,
      status: updated.status,
      plan: updated.plan,
      planExpiresAt: updated.planExpiresAt?.toISOString() || null,
    };
  }

  /**
   * Xóa doanh nghiệp an toàn trong Transaction: tháo toàn bộ phần cứng về kho IN_STOCK (không xóa thiết bị vật lý) rồi xóa dữ liệu phụ thuộc theo thứ tự khóa ngoại.
   */
  static async deleteTenant(tenantId: number) {
    const org = await prisma.organization.findUnique({ where: { id: tenantId } });
    if (!org) throw new Error('Không tìm thấy doanh nghiệp cần xóa.');

    return await prisma.$transaction(async (tx) => {
      const vehicles = await tx.vehicle.findMany({
        where: { organizationId: tenantId },
        select: { id: true },
      });
      const vehicleIds = vehicles.map((v) => v.id);

      const contracts = await tx.rentalContract.findMany({
        where: { organizationId: tenantId },
        select: { id: true },
      });
      const contractIds = contracts.map((c) => c.id);

      const alerts = await tx.alert.findMany({
        where: { organizationId: tenantId },
        select: { id: true },
      });
      const alertIds = alerts.map((a) => a.id);

      // 1. Tháo thiết bị phần cứng về kho (không xóa phần cứng vật lý)
      await tx.device.updateMany({
        where: { organizationId: tenantId },
        data: { organizationId: null, vehicleId: null, inventoryStatus: 'IN_STOCK' },
      });
      if (vehicleIds.length > 0) {
        await tx.deviceLinkHistory.updateMany({
          where: { vehicleId: { in: vehicleIds } },
          data: { vehicleId: null },
        });
      }

      // 2. Xóa các bản ghi phụ thuộc theo đúng thứ tự khóa ngoại
      await tx.aiEvidenceImage.deleteMany({ where: { organizationId: tenantId } });
      if (alertIds.length > 0) {
        await tx.alertAction.deleteMany({ where: { alertId: { in: alertIds } } });
      }
      await tx.alert.deleteMany({ where: { organizationId: tenantId } });

      if (vehicleIds.length > 0) {
        await tx.aiResult.deleteMany({ where: { vehicleId: { in: vehicleIds } } });
        await tx.gpsLog.deleteMany({ where: { vehicleId: { in: vehicleIds } } });
      }
      if (contractIds.length > 0) {
        await tx.monitoringSession.deleteMany({ where: { contractId: { in: contractIds } } });
        await tx.priceChangeRequest.deleteMany({ where: { contractId: { in: contractIds } } });
      }
      await tx.rentalContract.deleteMany({ where: { organizationId: tenantId } });
      await tx.vehicle.deleteMany({ where: { organizationId: tenantId } });
      await tx.customer.deleteMany({ where: { organizationId: tenantId } });
      await tx.userAccessDevice.deleteMany({ where: { organizationId: tenantId } });
      await tx.user.deleteMany({ where: { organizationId: tenantId } });
      await tx.billingInvoice.deleteMany({ where: { organizationId: tenantId } });
      await tx.auditLog.deleteMany({ where: { organizationId: tenantId } });
      await tx.organization.delete({ where: { id: tenantId } });

      return { id: org.id, companyCode: org.companyCode, name: org.name, deleted: true };
    });
  }

  /**
   * Tự động chuẩn hóa 1 lần duy nhất 9 hóa đơn seed cũ (theo tháng <= 4tr hoặc hạng PRO cũ 15tr/27tr)
   * sang đúng 2 hạng gói chính thức: Cơ bản (Chỉ có định vị: 9tr/16.2tr) & Cao cấp (Định vị + Camera AI: 24tr/43.2tr).
   */
  private static async migrateLegacyMonthlySeedInvoices() {
    const legacyRows = await prisma.billingInvoice.findMany({
      where: {
        invoiceCode: { startsWith: 'INV-CT' },
        OR: [
          { amount: { lte: 4_000_000 } },
          { plan: 'PRO' },
          { amount: { in: [15_000_000, 27_000_000] } },
        ],
      },
      include: { organization: { select: { id: true, companyCode: true, plan: true, createdAt: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    if (legacyRows.length === 0) return;

    // Phân bổ đều 2 hạng (Cơ bản: Chỉ có định vị / Cao cấp: Định vị + Camera AI) x 2 kỳ hạn (6 tháng / 12 tháng)
    const presetByOrgAndRank: Record<string, Array<{ tier: 'BASIC' | 'ENTERPRISE'; duration: 6 | 12 }>> = {
      CTA2026: [
        { tier: 'ENTERPRISE', duration: 12 }, // 43.200.000 đ (hạn 12/2027)
        { tier: 'BASIC', duration: 12 },      // 16.200.000 đ (hạn 11/2027)
        { tier: 'ENTERPRISE', duration: 6 },  // 24.000.000 đ (hạn 04/2027)
      ],
      CTB2026: [
        { tier: 'BASIC', duration: 6 },       // 9.000.000 đ (PENDING, hạn 06/2027)
        { tier: 'ENTERPRISE', duration: 6 },  // 24.000.000 đ (hạn 05/2027)
        { tier: 'BASIC', duration: 6 },       // 9.000.000 đ (hạn 04/2027)
      ],
      CTC2026: [
        { tier: 'ENTERPRISE', duration: 12 }, // 43.200.000 đ (hạn 12/2027)
        { tier: 'ENTERPRISE', duration: 6 },  // 24.000.000 đ (hạn 05/2027)
        { tier: 'BASIC', duration: 6 },       // 9.000.000 đ (hạn 04/2027)
      ],
    };

    const byOrg = new Map<number, typeof legacyRows>();
    for (const row of legacyRows) {
      const arr = byOrg.get(row.organizationId) || [];
      arr.push(row);
      byOrg.set(row.organizationId, arr);
    }

    await prisma.$transaction(async (tx) => {
      for (const [, rows] of byOrg.entries()) {
        for (let rank = 0; rank < rows.length; rank++) {
          const row = rows[rank];
          const companyCode = String(row.organization.companyCode || '').toUpperCase();
          const presets = presetByOrgAndRank[companyCode];
          const fallbackTier = normalizeTierFromPlan(row.plan || row.organization.plan);
          const chosen = presets?.[rank % presets.length] || {
            tier: fallbackTier,
            duration: rank === 0 ? (12 as const) : (6 as const),
          };

          const targetDuration = chosen.duration;
          const targetTier = chosen.tier;
          const targetDbPlan = targetTier === 'ENTERPRISE' ? 'ENTERPRISE' : 'STARTER';
          const targetAmount = OFFICIAL_PACKAGE_PRICES[targetTier][targetDuration];
          const isPaid = row.status === 'PAID';
          const paidVal = isPaid ? targetAmount : 0;
          const remainingVal = Math.max(0, targetAmount - paidVal);

          const startDateStr = row.createdAt.toISOString().slice(0, 10);
          const endDateObj = new Date(`${startDateStr}T00:00:00Z`);
          endDateObj.setUTCMonth(endDateObj.getUTCMonth() + targetDuration);
          const endDateStr = endDateObj.toISOString().slice(0, 10);
          const newBillingPeriod = `${String(row.billingPeriod).slice(0, 7)}-${targetDuration}M`;

          await tx.billingInvoice.update({
            where: { id: row.id },
            data: {
              plan: targetDbPlan,
              amount: targetAmount,
              billingPeriod: newBillingPeriod,
            },
          });

          if (rank === 0) {
            await tx.organization.update({
              where: { id: row.organizationId },
              data: {
                plan: targetDbPlan,
                planExpiresAt: endDateObj,
              },
            });
          }

          await tx.auditLog.create({
            data: {
              organizationId: row.organizationId,
              action: 'BILLING_INVOICE_META',
              entityType: 'BILLING_INVOICE',
              entityId: row.invoiceCode,
              metadata: JSON.stringify({
                paidAmount: paidVal,
                remainingAmount: remainingVal,
                tier: targetTier,
                duration: targetDuration,
                startDate: startDateStr,
                endDate: endDateStr,
                paymentMethod: 'BANK_TRANSFER',
                note: `Gói ${targetDuration} tháng (${targetTier === 'BASIC' ? 'Cơ bản · Chỉ có định vị' : 'Cao cấp · Định vị + Camera AI'})`,
              }),
            },
          });
        }
      }
    });
  }

  /**
   * Lấy danh sách hóa đơn cước phí SaaS kèm thông tin dư nợ, kỳ hạn 6T/12T và ảnh minh chứng VietQR từ AuditLog.
   */
  static async getBillingInvoices() {
    await this.migrateLegacyMonthlySeedInvoices();

    const list = await prisma.billingInvoice.findMany({
      include: { organization: { select: { id: true, name: true, companyCode: true, planExpiresAt: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const invoiceCodes = list.map((inv) => inv.invoiceCode).filter(Boolean);
    const metaLogs =
      invoiceCodes.length > 0
        ? await prisma.auditLog.findMany({
            where: {
              entityType: 'BILLING_INVOICE',
              entityId: { in: invoiceCodes },
            },
            orderBy: { createdAt: 'desc' },
          })
        : [];

    const metaByCode = new Map<string, Record<string, unknown>>();
    for (const log of metaLogs) {
      const code = String(log.entityId || '').trim();
      if (!code || metaByCode.has(code)) continue;
      if (log.metadata) {
        try {
          const parsed = JSON.parse(log.metadata);
          if (parsed && typeof parsed === 'object') {
            metaByCode.set(code, parsed as Record<string, unknown>);
          }
        } catch {
          // ignore invalid json
        }
      }
    }

    return list.map((inv) => {
      const meta = metaByCode.get(inv.invoiceCode) || {};
      const storedPaid =
        typeof meta.paidAmount === 'number' && Number.isFinite(meta.paidAmount)
          ? Math.min(inv.amount, Math.max(0, meta.paidAmount))
          : inv.status === 'PAID'
            ? inv.amount
            : 0;
      const remainingAmount = Math.max(0, inv.amount - storedPaid);
      const effectiveStatus =
        remainingAmount === 0 && inv.amount > 0
          ? 'PAID'
          : storedPaid > 0
            ? 'PARTIAL'
            : inv.status;

      const bpStr = String(inv.billingPeriod || '').trim();
      const inferredDuration: 6 | 12 =
        meta.duration === 12 || /(?:^|[-_\s])12M$/i.test(bpStr) ? 12 : 6;
      const startDateStr =
        typeof meta.startDate === 'string'
          ? meta.startDate
          : inv.createdAt.toISOString().slice(0, 10);
      const computeEndByMonths = (iso: string, months: 6 | 12): string => {
        const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(d.getTime())) return iso;
        d.setUTCMonth(d.getUTCMonth() + months);
        return d.toISOString().slice(0, 10);
      };
      const resolvedEndDate =
        typeof meta.endDate === 'string'
          ? meta.endDate
          : computeEndByMonths(startDateStr, inferredDuration);

      return {
        id: Number(inv.id),
        invoiceCode: inv.invoiceCode,
        organizationId: inv.organizationId,
        organizationName: inv.organization.name,
        companyCode: inv.organization.companyCode,
        plan: inv.plan,
        tier: typeof meta.tier === 'string' ? meta.tier : undefined,
        duration: inferredDuration,
        vehicleCount: inv.vehicleCount,
        amount: inv.amount,
        totalAmount: inv.amount,
        paidAmount: storedPaid,
        remainingAmount,
        status: effectiveStatus,
        billingPeriod: inv.billingPeriod,
        startDate: startDateStr,
        endDate: resolvedEndDate,
        remainingDueDate: typeof meta.remainingDueDate === 'string' ? meta.remainingDueDate : undefined,
        paymentMethod: typeof meta.paymentMethod === 'string' ? meta.paymentMethod : 'BANK_TRANSFER',
        proofImage: typeof meta.proofImage === 'string' ? meta.proofImage : undefined,
        note: typeof meta.note === 'string' ? meta.note : undefined,
        dueDate: inv.dueDate.toISOString(),
        paidAt: inv.paidAt?.toISOString() || null,
        createdAt: inv.createdAt.toISOString(),
      };
    });
  }

  /**
   * Tạo hóa đơn cước phí SaaS mới, tự động đẩy ảnh biên lai VietQR lên Cloudinary (BillingProofs) và gia hạn gói doanh nghiệp.
   */
  static async createBillingInvoice(data: {
    organizationId?: number;
    companyCode?: string;
    invoiceCode?: string;
    plan?: string;
    tier?: string;
    duration?: number;
    amount: number;
    paidAmount?: number;
    status?: string;
    billingPeriod: string;
    startDate?: string;
    endDate?: string;
    dueDate: string;
    remainingDueDate?: string;
    paymentMethod?: string;
    proofImage?: string;
    note?: string;
  }) {
    if (!Number.isFinite(data.amount) || data.amount <= 0 || data.amount > 10_000_000_000) {
      throw new AppError('Số tiền hóa đơn không hợp lệ (phải > 0).', 400);
    }

    const paidVal = data.paidAmount !== undefined ? Number(data.paidAmount) : (data.status === 'PAID' ? data.amount : 0);
    if (!Number.isFinite(paidVal) || paidVal < 0) {
      throw new AppError('Số tiền thanh toán không hợp lệ.', 400);
    }
    if (paidVal > data.amount) {
      throw new AppError(
        `Số tiền thanh toán (${paidVal.toLocaleString('vi-VN')} đ) không được vượt quá tổng giá trị gói (${data.amount.toLocaleString('vi-VN')} đ).`,
        400
      );
    }

    const org = data.organizationId
      ? await prisma.organization.findUnique({
          where: { id: data.organizationId },
          include: { _count: { select: { vehicles: true } } },
        })
      : data.companyCode
        ? await prisma.organization.findFirst({
            where: { companyCode: { equals: data.companyCode.trim(), mode: 'insensitive' } },
            include: { _count: { select: { vehicles: true } } },
          })
        : null;
    if (!org) throw new AppError('Không tìm thấy doanh nghiệp để lập hóa đơn.', 404);

    const invoiceCode = (data.invoiceCode || '').trim() || `INV-${org.companyCode}-${Date.now()}`;
    const remainingAmount = Math.max(0, data.amount - paidVal);
    const isPaid = remainingAmount === 0 && data.amount > 0;
    const isPartial = paidVal > 0 && remainingAmount > 0;
    const dbStatus = isPaid ? 'PAID' : isPartial ? 'PARTIAL' : 'PENDING';

    const parsedDue = data.dueDate ? new Date(data.dueDate) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(parsedDue.getTime())) {
      throw new AppError('Ngày đến hạn hóa đơn (dueDate) không hợp lệ.', 400);
    }

    const normalizedPlan = data.plan
      ? String(data.plan).trim().toUpperCase() === 'BASIC'
        ? 'STARTER'
        : String(data.plan).trim().toUpperCase()
      : org.plan;
    if (data.plan && !VALID_PLANS.includes(normalizedPlan)) {
      throw new AppError('Gói SaaS trên hóa đơn không hợp lệ.', 400);
    }

    const resolvedProofImage = await resolveBillingProofImage(
      data.proofImage,
      org.id,
      invoiceCode
    );

    const created = await prisma.$transaction(async (tx) => {
      const inv = await tx.billingInvoice.create({
        data: {
          invoiceCode,
          organizationId: org.id,
          plan: normalizedPlan,
          vehicleCount: org._count.vehicles,
          amount: data.amount,
          status: dbStatus,
          billingPeriod:
            data.billingPeriod?.trim() ||
            `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
          dueDate: parsedDue,
          paidAt: isPaid ? new Date() : null,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          action: 'BILLING_INVOICE_META',
          entityType: 'BILLING_INVOICE',
          entityId: inv.invoiceCode,
          metadata: JSON.stringify({
            paidAmount: paidVal,
            remainingAmount,
            tier: data.tier || (normalizedPlan === 'STARTER' ? 'BASIC' : 'ENTERPRISE'),
            duration: data.duration === 12 ? 12 : 6,
            startDate: data.startDate || new Date().toISOString().slice(0, 10),
            endDate: data.endDate || undefined,
            remainingDueDate: isPartial ? data.remainingDueDate || undefined : undefined,
            paymentMethod: data.paymentMethod || 'BANK_TRANSFER',
            proofImage: resolvedProofImage,
            note: data.note || undefined,
          }),
        },
      });

      if (data.endDate) {
        const parsedEnd = new Date(data.endDate);
        if (!Number.isNaN(parsedEnd.getTime())) {
          await tx.organization.update({
            where: { id: org.id },
            data: {
              plan: normalizedPlan,
              planExpiresAt: parsedEnd,
              status: 'ACTIVE',
            },
          });
        }
      }

      return inv;
    });

    return {
      id: Number(created.id),
      invoiceCode: created.invoiceCode,
      organizationId: created.organizationId,
      status: created.status,
      amount: created.amount,
      paidAmount: paidVal,
      remainingAmount,
      proofImage: resolvedProofImage || null,
      paidAt: created.paidAt?.toISOString() || null,
    };
  }

  /**
   * Xóa hóa đơn cước phí và dọn sạch bản ghi metadata liên quan trong AuditLog.
   */
  static async deleteBillingInvoice(invoiceId: number) {
    const existing = await prisma.billingInvoice.findUnique({
      where: { id: BigInt(invoiceId) },
    });
    if (!existing) {
      throw new AppError('Không tìm thấy hóa đơn cần xóa.', 404);
    }
    await prisma.$transaction(async (tx) => {
      await tx.billingInvoice.delete({
        where: { id: existing.id },
      });
      await tx.auditLog.deleteMany({
        where: { entityType: 'BILLING_INVOICE', entityId: existing.invoiceCode },
      });
    });
    return { id: Number(existing.id), invoiceCode: existing.invoiceCode, deleted: true };
  }

  /**
   * Thanh toán / gạch nợ hóa đơn theo từng đợt (PENDING -> PARTIAL -> PAID), chặn trả vượt dư nợ và tự đẩy ảnh biên lai lên Cloudinary.
   */
  static async settleBillingInvoice(data: {
    invoiceId?: number;
    invoiceCode?: string;
    amount?: number;
    remainingDueDate?: string;
    paymentNote?: string;
    proofImage?: string;
  }) {
    if (!data?.invoiceId && !data?.invoiceCode) {
      throw new AppError('Vui lòng cung cấp invoiceId hoặc invoiceCode để thanh toán.', 400);
    }
    if (data.amount !== undefined && (!Number.isFinite(data.amount) || data.amount <= 0)) {
      throw new AppError('Số tiền thanh toán phải lớn hơn 0.', 400);
    }

    const rawIdStr = data.invoiceId !== undefined && data.invoiceId !== null ? String(data.invoiceId).trim() : '';
    const isNumericId = /^\d+$/.test(rawIdStr);
    const invoice = await prisma.billingInvoice.findFirst({
      where: isNumericId
        ? { id: BigInt(rawIdStr) }
        : { invoiceCode: String(data.invoiceCode || rawIdStr).trim() },
    });
    if (!invoice) {
      throw new AppError('Không tìm thấy hóa đơn cần thanh toán.', 404);
    }
    if (invoice.status === 'PAID') {
      throw new ConflictError('Hóa đơn này đã được thanh toán đầy đủ trước đó.');
    }

    // Đọc metadata thanh toán mới nhất để biết chính xác số đã trả và dư nợ hiện tại
    const latestMetaLog = await prisma.auditLog.findFirst({
      where: { entityType: 'BILLING_INVOICE', entityId: invoice.invoiceCode },
      orderBy: { createdAt: 'desc' },
    });
    let prevMeta: Record<string, unknown> = {};
    if (latestMetaLog?.metadata) {
      try {
        prevMeta = JSON.parse(latestMetaLog.metadata) as Record<string, unknown>;
      } catch {
        prevMeta = {};
      }
    }

    const currentPaid =
      typeof prevMeta.paidAmount === 'number' && Number.isFinite(prevMeta.paidAmount)
        ? Math.min(invoice.amount, Math.max(0, prevMeta.paidAmount))
        : 0;
    const remainingDebt = Math.max(0, invoice.amount - currentPaid);
    const paymentAmount = data.amount !== undefined ? Number(data.amount) : remainingDebt;

    if (paymentAmount > remainingDebt) {
      throw new AppError(
        `Số tiền thanh toán (${paymentAmount.toLocaleString('vi-VN')} đ) không được vượt quá công nợ còn lại (${remainingDebt.toLocaleString('vi-VN')} đ).`,
        400
      );
    }

    const nextPaid = Math.min(invoice.amount, currentPaid + paymentAmount);
    const nextRemaining = Math.max(0, invoice.amount - nextPaid);
    const nextStatus = nextRemaining === 0 ? 'PAID' : 'PARTIAL';
    const now = new Date();
    const resolvedSettleProof = data.proofImage
      ? await resolveBillingProofImage(data.proofImage, invoice.organizationId, `${invoice.invoiceCode}_settle`)
      : (typeof prevMeta.proofImage === 'string' ? prevMeta.proofImage : undefined);

    await prisma.$transaction(async (tx) => {
      const res = await tx.billingInvoice.updateMany({
        where: { id: invoice.id, status: { not: 'PAID' } },
        data: {
          status: nextStatus,
          ...(nextStatus === 'PAID' ? { paidAt: now } : {}),
        },
      });
      if (res.count === 0) {
        throw new ConflictError('Hóa đơn vừa được thanh toán bởi một quản trị viên khác.');
      }

      await tx.auditLog.create({
        data: {
          organizationId: invoice.organizationId,
          action: 'BILLING_INVOICE_META',
          entityType: 'BILLING_INVOICE',
          entityId: invoice.invoiceCode,
          metadata: JSON.stringify({
            ...prevMeta,
            paidAmount: nextPaid,
            remainingAmount: nextRemaining,
            remainingDueDate: nextRemaining > 0 ? (data.remainingDueDate || prevMeta.remainingDueDate) : undefined,
            lastPaymentAmount: paymentAmount,
            lastPaymentAt: now.toISOString(),
            proofImage: resolvedSettleProof,
            note: data.paymentNote || prevMeta.note,
          }),
        },
      });

      if (nextStatus === 'PAID') {
        await tx.organization.update({
          where: { id: invoice.organizationId },
          data: { status: 'ACTIVE' },
        });
      }
    });

    return {
      id: Number(invoice.id),
      invoiceCode: invoice.invoiceCode,
      status: nextStatus,
      amount: invoice.amount,
      paidAmount: nextPaid,
      remainingAmount: nextRemaining,
      proofImage: resolvedSettleProof || null,
      paidAt: nextStatus === 'PAID' ? now.toISOString() : null,
    };
  }

  /**
   * Tự động quét & cập nhật trạng thái quá hạn ở tầng DB:
   * - Hóa đơn PENDING / PARTIAL đã quá dueDate -> OVERDUE.
   * - Doanh nghiệp ACTIVE / TRIAL đã quá planExpiresAt -> SUSPENDED (kèm ghi AuditLog).
   */
  static async syncOverdueSubscriptionsAndInvoices() {
    const now = new Date();

    const overdueInvoicesResult = await prisma.billingInvoice.updateMany({
      where: {
        status: { in: ['PENDING', 'PARTIAL'] },
        dueDate: { lt: now },
      },
      data: {
        status: 'OVERDUE',
      },
    });

    const expiredOrgs = await prisma.organization.findMany({
      where: {
        status: { in: ['ACTIVE', 'TRIAL'] },
        planExpiresAt: { lt: now },
      },
      select: { id: true, companyCode: true, name: true, plan: true, planExpiresAt: true },
    });

    if (expiredOrgs.length > 0) {
      const expiredIds = expiredOrgs.map((o) => o.id);
      await prisma.$transaction(async (tx) => {
        await tx.organization.updateMany({
          where: { id: { in: expiredIds }, status: { in: ['ACTIVE', 'TRIAL'] } },
          data: { status: 'SUSPENDED' },
        });

        for (const org of expiredOrgs) {
          await tx.auditLog.create({
            data: {
              organizationId: org.id,
              action: 'SUBSCRIPTION_EXPIRED_AUTO_SUSPEND',
              entityType: 'ORGANIZATION',
              entityId: org.companyCode,
              metadata: JSON.stringify({
                plan: org.plan,
                planExpiresAt: org.planExpiresAt?.toISOString() || null,
                suspendedAt: now.toISOString(),
              }),
            },
          });
        }
      });
    }

    return {
      checkedAt: now.toISOString(),
      overdueInvoicesUpdated: overdueInvoicesResult.count,
      suspendedOrganizationsUpdated: expiredOrgs.length,
      suspendedOrganizationCodes: expiredOrgs.map((o) => o.companyCode),
    };
  }

  // ========================
  // 4. SYSTEM AUDIT LOGS
  // ========================
  /**
   * Truy xuất nhật ký hệ thống (AuditLog) toàn nền tảng cho Core Admin theo bộ lọc doanh nghiệp và hành động.
   */
  static async getSystemAuditLogs(filters: {
    organizationId?: number;
    action?: string;
    limit?: number;
  }) {
    const safeLimit = Math.min(Math.max(filters.limit || 50, 1), 200);
    const logs = await prisma.auditLog.findMany({
      where: {
        ...(filters.organizationId ? { organizationId: filters.organizationId } : {}),
        ...(filters.action ? { action: { contains: filters.action, mode: 'insensitive' } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
    });

    return logs.map((l) => ({
      id: Number(l.id),
      organizationId: l.organizationId,
      userId: l.userId,
      action: l.action,
      entityType: l.entityType,
      entityId: l.entityId,
      metadata: l.metadata,
      createdAt: l.createdAt.toISOString(),
    }));
  }
}

export default CorePlatformService;

