import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import JwtService from '@/common/security/JwtService';

export class CoreAdminService {
  /**
   * Đăng nhập Super Admin quản trị nền tảng (Platform Core Admin).
   */
  static async login(username: string, password: string) {
    if (!username || !password) {
      throw new Error('Vui lòng cung cấp đầy đủ tên đăng nhập và mật khẩu.');
    }

    // Tự động khởi tạo tài khoản Super Admin mặc định nếu DB chưa có (chỉ ở môi trường dev/test)
    if (process.env.NODE_ENV !== 'production') {
      const adminCount = await prisma.coreAdmin.count();
      if (adminCount === 0) {
        const defaultHash = bcrypt.hashSync('Password@123', 10);
        await prisma.coreAdmin.create({
          data: {
            username: 'superadmin',
            passwordHash: defaultHash,
            fullName: 'DriveLinker Root Administrator',
            email: 'admin@drivelinker.vn',
            status: 'ACTIVE',
          },
        });
      }
    }

    const admin = await prisma.coreAdmin.findUnique({
      where: { username },
    });

    if (!admin || admin.status !== 'ACTIVE') {
      throw new Error('Tài khoản quản trị viên không tồn tại hoặc đã bị vô hiệu hóa.');
    }

    const isValid = bcrypt.compareSync(password, admin.passwordHash);
    if (!isValid) {
      throw new Error('Mật khẩu không chính xác.');
    }

    // Sinh JWT với quyền Core Admin thực tế (SUPER_ADMIN / SUPPORT_ADMIN / BILLING_ADMIN)
    const adminRole = admin.role || 'SUPER_ADMIN';
    const token = await JwtService.generateToken({
      userId: admin.id,
      username: admin.username,
      role: adminRole,
      organizationId: 0,
      companyCode: 'ROOT',
    });

    return {
      token,
      admin: {
        id: admin.id,
        username: admin.username,
        fullName: admin.fullName,
        email: admin.email,
        role: adminRole,
      },
    };
  }

  /**
   * Lấy danh sách toàn bộ các doanh nghiệp (Tenants) trong hệ thống.
   */
  static async getTenants() {
    const tenants = await prisma.organization.findMany({
      include: {
        _count: {
          select: {
            vehicles: true,
            users: true,
            rentalContracts: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return tenants.map((t) => ({
      id: t.id,
      name: t.name,
      companyCode: t.companyCode,
      contactEmail: t.email,
      contactPhone: t.phone,
      address: t.address,
      status: t.status,
      totalVehicles: t._count.vehicles,
      totalUsers: t._count.users,
      totalContracts: t._count.rentalContracts,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  /**
   * Tạo doanh nghiệp (Tenant) mới cùng tài khoản Quản trị viên khởi tạo.
   */
  static async createTenant(data: {
    name: string;
    companyCode: string;
    contactEmail?: string;
    contactPhone?: string;
    address?: string;
    adminUsername?: string;
    adminPassword?: string;
    adminFullName?: string;
  }) {
    const code = data.companyCode.trim().toUpperCase();

    const existing = await prisma.organization.findUnique({
      where: { companyCode: code },
    });
    if (existing) {
      throw new Error(`Mã doanh nghiệp "${code}" đã tồn tại trên hệ thống.`);
    }

    return await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: data.name,
          companyCode: code,
          email: data.contactEmail || null,
          phone: data.contactPhone || null,
          address: data.address || null,
          status: 'ACTIVE',
        },
      });

      // Tạo tài khoản admin mặc định cho công ty nếu có thông tin
      if (data.adminUsername && data.adminPassword) {
        const adminRole = await tx.role.findFirst({
          where: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
        });

        const hash = bcrypt.hashSync(data.adminPassword, 10);
        await tx.user.create({
          data: {
            organizationId: org.id,
            roleId: adminRole ? adminRole.id : 1,
            username: data.adminUsername,
            passwordHash: hash,
            fullName: data.adminFullName || `${data.name} Admin`,
            email: data.contactEmail || `${data.adminUsername}@${code.toLowerCase()}.vn`,
            status: 'ACTIVE',
          },
        });
      }

      return org;
    });
  }

  /**
   * Tạo Token Nhập vai (Impersonate) vào một doanh nghiệp cụ thể.
   */
  static async impersonate(tenantId: number, adminId: number) {
    const org = await prisma.organization.findUnique({
      where: { id: tenantId },
    });

    if (!org) {
      throw new Error(`Không tìm thấy doanh nghiệp với ID ${tenantId}.`);
    }

    // Sinh Token mang quyền SUPER_ADMIN_VIEW gắn với Organization ID đó
    const token = await JwtService.generateToken({
      userId: adminId,
      username: `superadmin_view_${org.companyCode}`,
      role: 'SUPER_ADMIN_VIEW',
      organizationId: org.id,
      companyCode: org.companyCode,
      isImpersonating: true,
      coreAdminId: adminId,
    });

    return {
      token,
      tenant: {
        id: org.id,
        name: org.name,
        companyCode: org.companyCode,
      },
    };
  }

  /**
   * Lấy lịch sử các bản vá cấu hình / đồng bộ hệ thống (System Patches).
   */
  static async getPatches() {
    const patches = await prisma.systemPatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return patches.map((p) => {
      let parsedConfig: unknown = null;
      if (p.configData) {
        try {
          parsedConfig = JSON.parse(p.configData);
        } catch {
          parsedConfig = p.configData;
        }
      }
      return {
        id: Number(p.id),
        patchCode: p.patchCode,
        module: p.module,
        description: p.description,
        configData: parsedConfig,
        targetTenantId: p.targetTenantId,
        status: p.status,
        authorAdminId: p.authorAdminId,
        createdAt: p.createdAt.toISOString(),
        appliedAt: p.appliedAt ? p.appliedAt.toISOString() : null,
      };
    });
  }

  /**
   * Đồng bộ lên Production (Sync Production / System Patch).
   */
  static async syncProduction(
    authorAdminId: number,
    data: {
      patchCode?: string;
      module: string;
      description: string;
      configData?: any;
      targetTenantId?: number;
    }
  ) {
    const patchCode = data.patchCode || `PATCH_${Date.now()}`;

    const patch = await prisma.systemPatch.create({
      data: {
        patchCode,
        module: data.module,
        description: data.description,
        configData: JSON.stringify(data.configData || {}),
        targetTenantId: data.targetTenantId || null,
        status: 'APPLIED',
        authorAdminId,
        appliedAt: new Date(),
      },
    });

    return {
      id: Number(patch.id),
      patchCode: patch.patchCode,
      status: patch.status,
      appliedAt: patch.appliedAt?.toISOString(),
    };
  }

  // ================= QUẢN LÝ TÀI KHOẢN ADMIN NỀN TẢNG =================
  /**
   * Lấy danh sách tài khoản Quản trị viên nền tảng (Core Admin).
   */
  static async getAccounts() {
    const list = await prisma.coreAdmin.findMany({
      orderBy: { createdAt: 'desc' },
    });

    return list.map((a) => ({
      id: String(a.id),
      username: a.username,
      fullName: a.fullName,
      email: a.email,
      role: 'SUPER_ADMIN',
      isLocked: a.status === 'LOCKED',
      lastLogin: a.createdAt.toISOString(),
    }));
  }

  /**
   * Tạo tài khoản Quản trị viên nền tảng mới.
   */
  static async createAccount(data: {
    username: string;
    password: string;
    fullName: string;
    email: string;
    role?: string;
  }) {
    if (!data.username || !data.password || !data.fullName || !data.email) {
      throw new Error('Vui lòng điền đầy đủ thông tin tài khoản.');
    }

    const cleanUsername = data.username.trim().toLowerCase();
    const cleanEmail = data.email.trim().toLowerCase();

    const existing = await prisma.coreAdmin.findFirst({
      where: {
        OR: [{ username: cleanUsername }, { email: cleanEmail }],
      },
    });

    if (existing) {
      throw new Error(`Tên đăng nhập hoặc Email "${cleanUsername}" đã tồn tại trên hệ thống.`);
    }

    const passwordHash = bcrypt.hashSync(data.password, 10);
    const newAdmin = await prisma.coreAdmin.create({
      data: {
        username: cleanUsername,
        passwordHash,
        fullName: data.fullName.trim(),
        email: cleanEmail,
        status: 'ACTIVE',
      },
    });

    return {
      id: String(newAdmin.id),
      username: newAdmin.username,
      fullName: newAdmin.fullName,
      email: newAdmin.email,
      role: data.role || 'SUPER_ADMIN',
      isLocked: false,
      lastLogin: newAdmin.createdAt.toISOString(),
    };
  }

  /**
   * Khóa hoặc Mở khóa tài khoản Quản trị viên nền tảng.
   */
  static async toggleAccountLock(id: number) {
    const admin = await prisma.coreAdmin.findUnique({
      where: { id },
    });

    if (!admin) {
      throw new Error('Không tìm thấy tài khoản quản trị.');
    }

    const nextStatus = admin.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
    const updated = await prisma.coreAdmin.update({
      where: { id },
      data: { status: nextStatus },
    });

    return {
      id: String(updated.id),
      isLocked: updated.status === 'LOCKED',
      status: updated.status,
    };
  }

  // ================= QUẢN LÝ KHO THIẾT BỊ NỀN TẢNG (INVENTORY) =================
  /**
   * Lấy danh sách thiết bị kho phần cứng nền tảng.
   */
  static async getDevices() {
    const dbDevices = await prisma.device.findMany({
      include: {
        organization: true,
        vehicle: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Tra cứu thêm các bản ghi bổ sung đã lưu trong system patch
    const patch = await prisma.systemPatch.findFirst({
      where: { module: 'INVENTORY_DEVICES' },
      orderBy: { id: 'desc' },
    });

    let patchDevices: any[] = [];
    if (patch?.configData) {
      try {
        patchDevices = JSON.parse(patch.configData);
      } catch {
        patchDevices = [];
      }
    }

    const mappedDbDevices = dbDevices.map((d) => {
      let statusStr = 'Tồn kho';
      if (d.vehicle) {
        statusStr = 'Đang sử dụng';
      } else if (d.status === 'MAINTENANCE') {
        statusStr = 'Bảo hành';
      } else if (d.status === 'INSTALLING') {
        statusStr = 'Đang lắp đặt';
      }

      return {
        id: String(d.id),
        imei: d.deviceCode,
        serial: `SN-${d.id.toString().padStart(4, '0')}`,
        type: d.deviceType.toUpperCase().includes('CAM') ? 'Camera' : 'DL GPS',
        received: d.createdAt.toISOString().split('T')[0],
        status: statusStr,
        tenantId: d.organization?.companyCode || '',
        vehicle: d.vehicle?.licensePlate || '',
        history: [
          {
            time: d.createdAt.toISOString(),
            detail: `Khởi tạo thiết bị trong hệ thống ${d.organization?.name ? 'thuộc ' + d.organization.name : ''}`,
          },
        ],
      };
    });

    // Gộp kết hợp DB devices và patch devices
    const mergedMap = new Map();
    [...mappedDbDevices, ...patchDevices].forEach((dev) => {
      if (dev && dev.imei) mergedMap.set(dev.imei, dev);
    });

    return Array.from(mergedMap.values());
  }

  /**
   * Thêm thiết bị mới vào kho phần cứng nền tảng.
   */
  static async createDevice(authorAdminId: number, data: {
    imei: string;
    serial: string;
    type: string;
    received?: string;
    status: string;
    tenantId?: string;
    vehicle?: string;
  }) {
    if (!data.imei || !data.serial) {
      throw new Error('Vui lòng cung cấp IMEI và Serial của thiết bị.');
    }

    // Tra cứu tổ chức nếu có tenantId
    let orgId = 1;
    if (data.tenantId) {
      const org = await prisma.organization.findFirst({
        where: {
          OR: [{ companyCode: data.tenantId }, { name: data.tenantId }],
        },
      });
      if (org) orgId = org.id;
    }

    const secretHash = bcrypt.hashSync(data.imei, 10);
    const newDbDevice = await prisma.device.create({
      data: {
        deviceCode: data.imei.trim(),
        deviceType: data.type === 'Camera' ? 'CAMERA' : 'GPS',
        organizationId: orgId,
        secretHash,
        status: data.status === 'Đang sử dụng' ? 'ACTIVE' : data.status === 'Bảo hành' ? 'MAINTENANCE' : 'INACTIVE',
      },
    });

    const newDevice = {
      id: String(newDbDevice.id),
      imei: data.imei.trim(),
      serial: data.serial.trim(),
      type: data.type,
      received: data.received || new Date().toISOString().split('T')[0],
      status: data.status,
      tenantId: data.tenantId || '',
      vehicle: data.vehicle || '',
      history: [
        {
          time: new Date().toISOString(),
          detail: 'Nhập thiết bị vào kho hệ thống DriveLinker',
        },
      ],
    };

    // Đồng bộ vào patch để lưu giữ nguyên vẹn lịch sử thiết bị
    const existingDevices = await this.getDevices();
    const updated = [newDevice, ...existingDevices];
    await this.syncProduction(authorAdminId, {
      module: 'INVENTORY_DEVICES',
      description: `Thêm thiết bị kho ${data.imei}`,
      configData: updated,
    });

    return newDevice;
  }

  /**
   * Cập nhật trạng thái / liên kết xe của thiết bị kho.
   */
  static async updateDevice(authorAdminId: number, deviceId: string, data: any) {
    const devices = await this.getDevices();
    const idx = devices.findIndex((d) => d.id === deviceId || d.imei === deviceId);
    if (idx === -1) {
      throw new Error(`Không tìm thấy thiết bị "${deviceId}"`);
    }

    const historyEntry = data.historyEntry || {
      time: new Date().toISOString(),
      detail: `Cập nhật trạng thái sang ${data.status || devices[idx].status}`,
    };

    const updatedDevice = {
      ...devices[idx],
      ...data,
      history: [historyEntry, ...(devices[idx].history || [])],
    };

    devices[idx] = updatedDevice;

    await this.syncProduction(authorAdminId, {
      module: 'INVENTORY_DEVICES',
      description: `Cập nhật thiết bị ${updatedDevice.imei}`,
      configData: devices,
    });

    return updatedDevice;
  }

  // ================= QUẢN LÝ GÓI CƯỚC & HÓA ĐƠN B2B (BILLING) =================
  /**
   * Lấy danh sách hóa đơn và tình hình gói cước của các doanh nghiệp.
   */
  static async getBillingInvoices() {
    const orgs = await prisma.organization.findMany({
      include: {
        _count: {
          select: { vehicles: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Tra cứu cấu hình hóa đơn đã lưu trong system patch nếu có
    const patch = await prisma.systemPatch.findFirst({
      where: { module: 'BILLING_INVOICES' },
      orderBy: { id: 'desc' },
    });

    let savedInvoices: any[] = [];
    if (patch?.configData) {
      try {
        savedInvoices = JSON.parse(patch.configData);
      } catch {
        savedInvoices = [];
      }
    }

    const defaultInvoices = orgs.map((org, index) => {
      const vehicleCount = org._count.vehicles || 5;
      let packageId = 'starter';
      let packageName = 'Gói Khởi nghiệp';
      let totalAmount = 7200000;
      let cycle = 12;

      if (vehicleCount >= 10) {
        packageId = 'premium';
        packageName = 'Gói Cao cấp';
        totalAmount = 24000000;
        cycle = 12;
      } else if (vehicleCount >= 3) {
        packageId = 'standard';
        packageName = 'Gói Tiêu chuẩn';
        totalAmount = 14400000;
        cycle = 12;
      }

      const invId = `INV-2026-${(index + 1).toString().padStart(3, '0')}`;
      const saved = savedInvoices.find((s) => s.id === invId || s.tenantId === org.companyCode);

      if (saved) return saved;

      return {
        id: invId,
        tenantId: org.companyCode,
        tenantName: org.name,
        packageId,
        packageName,
        cycle,
        totalAmount,
        paidAmount: totalAmount,
        remainingBalance: 0,
        status: 'PAID',
        startDate: org.createdAt.toISOString().split('T')[0],
        expiryDate: new Date(org.createdAt.getTime() + 86400000 * 365).toISOString().split('T')[0],
        dueDate: new Date(org.createdAt.getTime() + 86400000 * 30).toISOString().split('T')[0],
      };
    });

    return defaultInvoices;
  }

  /**
   * Quyết toán công nợ hoặc thanh toán hóa đơn gói cước doanh nghiệp.
   */
  static async settleInvoice(authorAdminId: number, data: {
    invoiceId: string;
    amount: number;
    paymentNote?: string;
  }) {
    const invoices = await this.getBillingInvoices();
    const target = invoices.find((inv: any) => inv.id === data.invoiceId);
    if (!target) {
      throw new Error(`Không tìm thấy hóa đơn "${data.invoiceId}"`);
    }

    const paidAddition = Number(data.amount) || 0;
    const newPaid = Number(target.paidAmount || 0) + paidAddition;
    const newRemaining = Math.max(0, Number(target.totalAmount || 0) - newPaid);

    target.paidAmount = newPaid;
    target.remainingBalance = newRemaining;
    target.status = newRemaining === 0 ? 'PAID' : 'PARTIAL';
    target.lastPaymentAt = new Date().toISOString();
    target.paymentNote = data.paymentNote || 'Quyết toán công nợ qua Core Admin';

    await this.syncProduction(authorAdminId, {
      module: 'BILLING_INVOICES',
      description: `Quyết toán hóa đơn ${data.invoiceId} (+${paidAddition.toLocaleString('vi-VN')} đ)`,
      configData: invoices,
    });

    return target;
  }
}

export default CoreAdminService;
