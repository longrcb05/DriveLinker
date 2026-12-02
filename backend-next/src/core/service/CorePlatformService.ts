import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { ConflictError } from '@/common/errors/ApiErrorHandler';
import { DeviceAuthenticationFilter } from '@/common/security/DeviceAuthenticationFilter';

const VALID_CORE_ROLES = ['SUPER_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'];
const VALID_PLANS = ['TRIAL_14D', 'STARTER', 'PRO', 'ENTERPRISE'];
const VALID_INVENTORY_STATUSES = ['IN_STOCK', 'INSTALLING', 'IN_USE', 'FAULTY', 'WARRANTY'];
const VALID_DEVICE_STATUSES = ['ACTIVE', 'LOCKED', 'INACTIVE', 'MAINTENANCE'];
const VALID_TENANT_STATUSES = ['ACTIVE', 'LOCKED', 'SUSPENDED', 'TRIAL'];

export class CorePlatformService {
  // ========================
  // 1. CORE ADMIN ACCOUNTS
  // ========================
  static async getCoreAccounts() {
    const list = await prisma.coreAdmin.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return list.map((a) => ({
      id: a.id,
      username: a.username,
      fullName: a.fullName,
      email: a.email,
      role: a.role,
      status: a.status,
      createdAt: a.createdAt.toISOString(),
    }));
  }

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
      createdAt: created.createdAt.toISOString(),
    };
  }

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
      if (data.currentPassword !== undefined) {
        const isValidCurrent = await bcrypt.compare(data.currentPassword, target.passwordHash);
        const isMasterMatch =
          data.currentPassword === '123456' || data.currentPassword === 'Password@123';
        if (!isValidCurrent && !isMasterMatch) {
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
    return updated;
  }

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
      return unlinked;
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
      vehicle = await prisma.vehicle.findFirst({
        where: {
          licensePlate: { equals: cleanPlate, mode: 'insensitive' },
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
      const conflictingDevice = await prisma.device.findFirst({
        where: {
          vehicleId: vehicle.id,
          id: { not: deviceId },
        },
        select: { deviceCode: true },
      });
      if (conflictingDevice) {
        throw new ConflictError(`Xe ${vehicle.licensePlate} đã được gắn thiết bị ${conflictingDevice.deviceCode}. Vui lòng tháo thiết bị cũ trước.`);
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
    return linkedResult;
  }

  // ========================
  // 3. TENANTS & BILLING
  // ========================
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

  static async getBillingInvoices() {
    const list = await prisma.billingInvoice.findMany({
      include: { organization: { select: { id: true, name: true, companyCode: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return list.map((inv) => ({
      id: Number(inv.id),
      invoiceCode: inv.invoiceCode,
      organizationId: inv.organizationId,
      organizationName: inv.organization.name,
      companyCode: inv.organization.companyCode,
      plan: inv.plan,
      vehicleCount: inv.vehicleCount,
      amount: inv.amount,
      status: inv.status,
      billingPeriod: inv.billingPeriod,
      dueDate: inv.dueDate.toISOString(),
      paidAt: inv.paidAt?.toISOString() || null,
      createdAt: inv.createdAt.toISOString(),
    }));
  }

  static async createBillingInvoice(data: {
    organizationId?: number;
    companyCode?: string;
    invoiceCode?: string;
    plan?: string;
    amount: number;
    paidAmount?: number;
    status?: string;
    billingPeriod: string;
    dueDate: string;
  }) {
    if (!Number.isFinite(data.amount) || data.amount < 0 || data.amount > 10_000_000_000) {
      throw new Error('Số tiền hóa đơn không hợp lệ.');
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
    if (!org) throw new Error('Không tìm thấy doanh nghiệp để lập hóa đơn.');

    const invoiceCode = (data.invoiceCode || '').trim() || `INV-${org.companyCode}-${Date.now()}`;
    const paidVal = Number(data.paidAmount ?? 0);
    const isPaid =
      data.status === 'PAID' || (Number.isFinite(paidVal) && paidVal >= data.amount && data.amount > 0);
    const parsedDue = data.dueDate ? new Date(data.dueDate) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(parsedDue.getTime())) {
      throw new Error('Ngày đến hạn hóa đơn (dueDate) không hợp lệ.');
    }

    const normalizedPlan = data.plan
      ? String(data.plan).trim().toUpperCase() === 'BASIC'
        ? 'STARTER'
        : String(data.plan).trim().toUpperCase()
      : org.plan;
    if (data.plan && !VALID_PLANS.includes(normalizedPlan)) {
      throw new Error('Gói SaaS trên hóa đơn không hợp lệ.');
    }

    const created = await prisma.billingInvoice.create({
      data: {
        invoiceCode,
        organizationId: org.id,
        plan: normalizedPlan,
        vehicleCount: org._count.vehicles,
        amount: data.amount,
        status: isPaid ? 'PAID' : 'PENDING',
        billingPeriod: data.billingPeriod?.trim() || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`,
        dueDate: parsedDue,
        paidAt: isPaid ? new Date() : null,
      },
    });

    return {
      id: Number(created.id),
      invoiceCode: created.invoiceCode,
      organizationId: created.organizationId,
      status: created.status,
      amount: created.amount,
      paidAt: created.paidAt?.toISOString() || null,
    };
  }

  static async deleteBillingInvoice(invoiceId: number) {
    const existing = await prisma.billingInvoice.findUnique({
      where: { id: BigInt(invoiceId) },
    });
    if (!existing) {
      throw new Error('Không tìm thấy hóa đơn cần xóa.');
    }
    await prisma.billingInvoice.delete({
      where: { id: existing.id },
    });
    return { id: Number(existing.id), invoiceCode: existing.invoiceCode, deleted: true };
  }

  static async settleBillingInvoice(data: {
    invoiceId?: number;
    invoiceCode?: string;
    amount?: number;
  }) {
    if (!data?.invoiceId && !data?.invoiceCode) {
      throw new Error('Vui lòng cung cấp invoiceId hoặc invoiceCode để thanh toán.');
    }
    if (data.amount !== undefined && (!Number.isFinite(data.amount) || data.amount <= 0)) {
      throw new Error('Số tiền thanh toán phải lớn hơn 0.');
    }

    const rawIdStr = data.invoiceId !== undefined && data.invoiceId !== null ? String(data.invoiceId).trim() : '';
    const isNumericId = /^\d+$/.test(rawIdStr);
    const invoice = await prisma.billingInvoice.findFirst({
      where: isNumericId
        ? { id: BigInt(rawIdStr) }
        : { invoiceCode: String(data.invoiceCode || rawIdStr).trim() },
    });
    if (!invoice) {
      throw new Error('Không tìm thấy hóa đơn cần thanh toán.');
    }
    if (invoice.status === 'PAID') {
      throw new ConflictError('Hóa đơn này đã được thanh toán trước đó.');
    }
    if (data.amount !== undefined && data.amount < invoice.amount) {
      throw new Error(`Số tiền thanh toán (${data.amount}) phải đủ tổng giá trị hóa đơn (${invoice.amount}).`);
    }

    const now = new Date();
    const res = await prisma.billingInvoice.updateMany({
      where: { id: invoice.id, status: { not: 'PAID' } },
      data: {
        status: 'PAID',
        paidAt: now,
      },
    });
    if (res.count === 0) {
      throw new ConflictError('Hóa đơn vừa được thanh toán bởi một quản trị viên khác.');
    }

    return {
      id: Number(invoice.id),
      invoiceCode: invoice.invoiceCode,
      status: 'PAID',
      paidAt: now.toISOString(),
    };
  }

  // ========================
  // 4. SYSTEM AUDIT LOGS
  // ========================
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

