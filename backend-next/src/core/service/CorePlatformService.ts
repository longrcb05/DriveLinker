import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { ConflictError } from '@/common/errors/ApiErrorHandler';

const VALID_CORE_ROLES = ['SUPER_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'];
const VALID_PLANS = ['TRIAL_14D', 'STARTER', 'PRO', 'ENTERPRISE'];
const VALID_INVENTORY_STATUSES = ['IN_STOCK', 'INSTALLING', 'IN_USE', 'FAULTY', 'WARRANTY'];

export class CorePlatformService {
  // ========================
  // 1. CORE ADMIN ACCOUNTS
  // ========================
  static async getCoreAccounts() {
    const list = await prisma.coreAdmin.findMany({
      orderBy: { createdAt: 'desc' },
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
    data: { status?: string; role?: string; newPassword?: string }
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
      if (data.newPassword.length < 8) {
        throw new Error('Mật khẩu mới phải có ít nhất 8 ký tự.');
      }
      updateData.passwordHash = await bcrypt.hash(data.newPassword, 10);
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

    const updated = await prisma.device.update({
      where: { id: deviceId },
      data: {
        inventoryStatus: data.inventoryStatus,
        status: data.status,
        imei: data.imei?.trim(),
        serialNumber: data.serialNumber?.trim(),
      },
    });
    return updated;
  }

  static async assignDevice(
    deviceId: number,
    adminId: number,
    data: { vehicleId: number | null; note?: string }
  ) {
    const device = await prisma.device.findUnique({ where: { id: deviceId } });
    if (!device) throw new Error('Không tìm thấy thiết bị.');

    if (data.vehicleId === null) {
      return await prisma.$transaction(async (tx) => {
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
    }

    const vehicle = await prisma.vehicle.findUnique({ where: { id: data.vehicleId } });
    if (!vehicle) throw new Error('Không tìm thấy phương tiện cần gắn thiết bị.');

    return await prisma.$transaction(async (tx) => {
      const updated = await tx.device.update({
        where: { id: deviceId },
        data: {
          vehicleId: vehicle.id,
          organizationId: vehicle.organizationId,
          inventoryStatus: 'IN_USE',
        },
      });
      await tx.deviceLinkHistory.create({
        data: {
          deviceId,
          vehicleId: vehicle.id,
          organizationId: vehicle.organizationId,
          action: 'LINKED',
          note: data.note || `Gắn thiết bị vào xe ${vehicle.licensePlate}`,
          performedByAdminId: adminId,
        },
      });
      return updated;
    });
  }

  // ========================
  // 3. TENANTS & BILLING
  // ========================
  static async updateTenant(
    tenantId: number,
    data: { status?: string; plan?: string; planExpiresAt?: string; coreServices?: unknown }
  ) {
    const org = await prisma.organization.findUnique({ where: { id: tenantId } });
    if (!org) throw new Error('Không tìm thấy doanh nghiệp.');

    if (data.plan && !VALID_PLANS.includes(data.plan)) {
      throw new Error('Gói SaaS không hợp lệ (TRIAL_14D, STARTER, PRO, ENTERPRISE).');
    }

    const updated = await prisma.organization.update({
      where: { id: tenantId },
      data: {
        status: data.status,
        plan: data.plan,
        planExpiresAt: data.planExpiresAt ? new Date(data.planExpiresAt) : undefined,
        coreServicesJson: data.coreServices !== undefined ? JSON.stringify(data.coreServices) : undefined,
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      companyCode: updated.companyCode,
      status: updated.status,
      plan: updated.plan,
      planExpiresAt: updated.planExpiresAt?.toISOString() || null,
    };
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
    organizationId: number;
    plan: string;
    amount: number;
    billingPeriod: string;
    dueDate: string;
  }) {
    if (!Number.isFinite(data.amount) || data.amount < 0 || data.amount > 10_000_000_000) {
      throw new Error('Số tiền hóa đơn không hợp lệ.');
    }

    const org = await prisma.organization.findUnique({
      where: { id: data.organizationId },
      include: { _count: { select: { vehicles: true } } },
    });
    if (!org) throw new Error('Không tìm thấy doanh nghiệp.');

    const invoiceCode = `INV-${org.companyCode}-${Date.now()}`;
    const created = await prisma.billingInvoice.create({
      data: {
        invoiceCode,
        organizationId: org.id,
        plan: data.plan || org.plan,
        vehicleCount: org._count.vehicles,
        amount: data.amount,
        status: 'PENDING',
        billingPeriod: data.billingPeriod,
        dueDate: new Date(data.dueDate),
      },
    });

    return {
      id: Number(created.id),
      invoiceCode: created.invoiceCode,
      status: created.status,
      amount: created.amount,
    };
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

