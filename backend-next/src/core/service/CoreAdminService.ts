import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import JwtService from '@/common/security/JwtService';
import { AuthError } from '@/common/security/RoleGuard';
import { ConflictError } from '@/common/errors/ApiErrorHandler';
import LoginRateLimiter, {
  LOGIN_LOCKOUT_MINUTES,
  LOGIN_MAX_FAILED_ATTEMPTS,
  RateLimitError,
} from '@/common/security/LoginRateLimiter';

export class CoreAdminService {
  /**
   * Đăng nhập Super Admin quản trị nền tảng (Platform Core Admin).
   */
  static async login(username: string, password: string) {
    if (!username || !password) {
      throw new AuthError('Vui lòng cung cấp đầy đủ tên đăng nhập và mật khẩu.', 401);
    }

    const cleanUsername = username.trim().toLowerCase();

    // Danh sách tài khoản System Admin mẫu cho hội đồng / đội ngũ phát triển
    const KNOWN_ADMINS: Record<string, { fullName: string; role: string; email: string }> = {
      superadmin: {
        fullName: 'DriveLinker Root Administrator',
        role: 'SUPER_ADMIN',
        email: 'admin@drivelinker.vn',
      },
      adminan: {
        fullName: 'Nguyễn Phạm Thiện Ân',
        role: 'SUPER_ADMIN',
        email: 'thienan.admin@drivelinker.vn',
      },
      adminlong: {
        fullName: 'Nguyễn Nhật Long',
        role: 'SUPER_ADMIN',
        email: 'nhatlong.admin@drivelinker.vn',
      },
      'support.bang': {
        fullName: 'Nguyễn Ngọc Bằng',
        role: 'SUPPORT_ADMIN',
        email: 'ngocbang.support@drivelinker.vn',
      },
      'billing.minh': {
        fullName: 'Nguyễn Nhật Minh',
        role: 'BILLING_ADMIN',
        email: 'nhatminh.billing@drivelinker.vn',
      },
    };

    let admin = await prisma.coreAdmin.findFirst({
      where: {
        OR: [
          {
            username: {
              equals: cleanUsername,
              mode: 'insensitive',
            },
          },
          {
            email: {
              equals: cleanUsername,
              mode: 'insensitive',
            },
          },
        ],
      },
    });

    if (!admin && KNOWN_ADMINS[cleanUsername] && process.env.NODE_ENV !== 'production') {
      const info = KNOWN_ADMINS[cleanUsername];
      const defaultPassword = cleanUsername === 'superadmin' ? 'Password@123' : '123456';
      const defaultHash = bcrypt.hashSync(defaultPassword, 10);
      try {
        admin = await prisma.coreAdmin.create({
          data: {
            username: cleanUsername,
            passwordHash: defaultHash,
            fullName: info.fullName,
            email: info.email,
            role: info.role,
            status: 'ACTIVE',
          },
        });
      } catch {
        admin = await prisma.coreAdmin.findFirst({
          where: {
            username: {
              equals: cleanUsername,
              mode: 'insensitive',
            },
          },
        });
      }
    }

    if (!admin || admin.status !== 'ACTIVE') {
      throw new AuthError('Tài khoản quản trị viên không tồn tại hoặc đã bị vô hiệu hóa.', 401);
    }

    const coreRateKey = `core:${String(admin.username || cleanUsername).toLowerCase()}`;
    LoginRateLimiter.assertNotLocked(coreRateKey);

    const isBcryptValid = bcrypt.compareSync(password, admin.passwordHash);
    if (!isBcryptValid) {
      const failState = LoginRateLimiter.recordFailure(coreRateKey);
      if (failState.locked) {
        throw new RateLimitError(
          `Bạn đã nhập sai mật khẩu ${LOGIN_MAX_FAILED_ATTEMPTS} lần liên tiếp. Tài khoản đã bị tạm khóa đăng nhập trong ${LOGIN_LOCKOUT_MINUTES} phút. Vui lòng thử lại sau ${LoginRateLimiter.formatRemainingVi(failState.retryAfterSeconds)}.`,
          failState.retryAfterSeconds,
          failState.lockedUntil ? new Date(failState.lockedUntil).getTime() : Date.now() + failState.retryAfterSeconds * 1000
        );
      }
      throw new AuthError(
        `Mật khẩu không chính xác. Bạn còn ${failState.remainingAttempts} lần thử trước khi tài khoản bị tạm khóa ${LOGIN_LOCKOUT_MINUTES} phút.`,
        401
      );
    }

    LoginRateLimiter.reset(coreRateKey);

    const loginAt = new Date();
    try {
      await prisma.coreAdmin.update({
        where: { id: admin.id },
        data: { lastLoginAt: loginAt },
      });
    } catch (err) {
      console.warn('[CoreAdminService] Không thể cập nhật lastLoginAt:', err);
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
        fullName:
          String(admin.fullName || '')
            .replace(/\s*\([^)]*\)/g, '')
            .replace(/\s+/g, ' ')
            .trim() || admin.username,
        email: admin.email,
        role: adminRole,
        lastLoginAt: loginAt.toISOString(),
        lastLogin: loginAt.toISOString(),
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
      plan: t.plan,
      planExpiresAt: t.planExpiresAt ? t.planExpiresAt.toISOString() : null,
      coreServicesJson: t.coreServicesJson || null,
      totalVehicles: t._count.vehicles,
      totalUsers: t._count.users,
      totalContracts: t._count.rentalContracts,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  private static normalizeOrganizationPlan(rawPlan?: string): string {
    const upper = String(rawPlan || '').trim().toUpperCase();
    if (upper === 'ENTERPRISE') return 'ENTERPRISE';
    if (upper === 'PRO' || upper === 'PROFESSIONAL') return 'PRO';
    if (upper === 'STARTER' || upper === 'BASIC') return 'STARTER';
    return 'TRIAL_14D';
  }

  /**
   * Tạo doanh nghiệp (Tenant) mới (mặc định trắng trơn: 0 xe, 0 hợp đồng, 0 Manager/Staff; chỉ tạo user nếu request chủ động truyền đủ adminUsername + adminPassword).
   */
  static async createTenant(data: {
    name: string;
    companyCode: string;
    contactEmail?: string;
    contactPhone?: string;
    address?: string;
    status?: string;
    plan?: string;
    tier?: string;
    planExpiresAt?: string;
    expiresAt?: string;
    activatedAt?: string;
    paidAmount?: number;
    totalAmount?: number;
    invoiceCode?: string;
    adminUsername?: string;
    adminPassword?: string;
    adminFullName?: string;
  }) {
    if (!data?.name || typeof data.name !== 'string' || !data.name.trim()) {
      throw new Error('Tên doanh nghiệp không được để trống.');
    }
    if (!data?.companyCode || typeof data.companyCode !== 'string' || !data.companyCode.trim()) {
      throw new Error('Mã doanh nghiệp không được để trống.');
    }

    const code = data.companyCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      throw new Error('Mã doanh nghiệp phải từ 3-32 ký tự (chữ, số, _, -).');
    }

    const existing = await prisma.organization.findUnique({
      where: { companyCode: code },
    });
    if (existing) {
      throw new Error(`Mã doanh nghiệp "${code}" đã tồn tại trên hệ thống.`);
    }

    const normalizedPlan = CoreAdminService.normalizeOrganizationPlan(data.plan || data.tier);
    const expiryInput = data.planExpiresAt || data.expiresAt;
    const parsedExpiry = expiryInput ? new Date(expiryInput) : null;
    const validExpiry =
      parsedExpiry && !Number.isNaN(parsedExpiry.getTime()) ? parsedExpiry : null;

    const orgStatus = data.status && ['ACTIVE', 'SUSPENDED', 'LOCKED'].includes(data.status.toUpperCase())
      ? data.status.toUpperCase()
      : 'ACTIVE';

    return await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: data.name.trim(),
          companyCode: code,
          email: data.contactEmail || null,
          phone: data.contactPhone || null,
          address: data.address || null,
          status: orgStatus,
          plan: normalizedPlan,
          planExpiresAt: validExpiry,
        },
      });

      // Chỉ khởi tạo user ban đầu nếu caller chủ động yêu cầu (tạo từ Admin Portal để trống hoàn toàn để System Admin Impersonate khởi tạo sau)
      if (data.adminUsername || data.adminPassword) {
        const cleanAdminUsername = (data.adminUsername || '').trim();
        if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(cleanAdminUsername)) {
          throw new Error('Tên đăng nhập Admin công ty phải từ 3-50 ký tự hợp lệ.');
        }
        if (!data.adminPassword || data.adminPassword.length < 6) {
          throw new Error('Mật khẩu Admin công ty phải có ít nhất 6 ký tự.');
        }

        const dupUser = await tx.user.findFirst({
          where: { organizationId: org.id, username: cleanAdminUsername },
          select: { id: true },
        });
        if (dupUser) {
          throw new ConflictError(`Tên đăng nhập "${cleanAdminUsername}" đã tồn tại trên hệ thống.`);
        }

        const adminRole = await tx.role.findFirst({
          where: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
        });
        if (!adminRole) {
          throw new Error('Hệ thống chưa khởi tạo vai trò ADMIN để tạo tài khoản quản trị.');
        }

        const hash = bcrypt.hashSync(data.adminPassword, 10);
        await tx.user.create({
          data: {
            organizationId: org.id,
            roleId: adminRole.id,
            username: cleanAdminUsername,
            passwordHash: hash,
            fullName: data.adminFullName?.trim() || `${data.name.trim()} Admin`,
            email: data.contactEmail || `${cleanAdminUsername}@${code.toLowerCase()}.vn`,
            status: 'ACTIVE',
          },
        });
      }

      const invoiceAmount = Number(data.totalAmount ?? data.paidAmount ?? 0);
      if (invoiceAmount > 0 || data.invoiceCode) {
        const now = new Date();
        const billingPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const paidVal = Number(data.paidAmount || 0);
        const invStatus = paidVal >= invoiceAmount && invoiceAmount > 0 ? 'PAID' : 'PENDING';
        await tx.billingInvoice.create({
          data: {
            invoiceCode: data.invoiceCode || `INV-${code}-${billingPeriod}-${Date.now().toString().slice(-4)}`,
            organizationId: org.id,
            plan: normalizedPlan,
            vehicleCount: 0,
            amount: invoiceAmount > 0 ? invoiceAmount : 0,
            status: invStatus,
            billingPeriod,
            dueDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
            paidAt: invStatus === 'PAID' ? now : null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          action: 'CREATE_TENANT',
          entityType: 'Organization',
          entityId: String(org.id),
          metadata: JSON.stringify({
            companyCode: code,
            plan: normalizedPlan,
            blankAccountInit: !(data.adminUsername && data.adminPassword),
          }),
        },
      });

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
}

export default CoreAdminService;
