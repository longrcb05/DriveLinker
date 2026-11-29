import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import JwtService from '@/common/security/JwtService';

export class CoreAdminService {
  /**
   * ÄÄƒng nháº­p Super Admin quáº£n trá»‹ ná»n táº£ng (Platform Core Admin).
   */
  static async login(username: string, password: string) {
    if (!username || !password) {
      throw new Error('Vui lÃ²ng cung cáº¥p Ä‘áº§y Ä‘á»§ tÃªn Ä‘Äƒng nháº­p vÃ  máº­t kháº©u.');
    }

    // Tá»± Ä‘á»™ng khá»Ÿi táº¡o tÃ i khoáº£n Super Admin máº·c Ä‘á»‹nh náº¿u DB chÆ°a cÃ³ (chá»‰ á»Ÿ mÃ´i trÆ°á»ng dev/test)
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
      throw new Error('TÃ i khoáº£n quáº£n trá»‹ viÃªn khÃ´ng tá»“n táº¡i hoáº·c Ä‘Ã£ bá»‹ vÃ´ hiá»‡u hÃ³a.');
    }

    const isValid = bcrypt.compareSync(password, admin.passwordHash);
    if (!isValid) {
      throw new Error('Máº­t kháº©u khÃ´ng chÃ­nh xÃ¡c.');
    }

    // Sinh JWT vá»›i quyá»n Core Admin thá»±c táº¿ (SUPER_ADMIN / SUPPORT_ADMIN / BILLING_ADMIN)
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
   * Láº¥y danh sÃ¡ch toÃ n bá»™ cÃ¡c doanh nghiá»‡p (Tenants) trong há»‡ thá»‘ng.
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
   * Táº¡o doanh nghiá»‡p (Tenant) má»›i cÃ¹ng tÃ i khoáº£n Quáº£n trá»‹ viÃªn khá»Ÿi táº¡o.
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
    if (!data?.name || typeof data.name !== 'string' || !data.name.trim()) {
      throw new Error('TÃªn doanh nghiá»‡p khÃ´ng Ä‘Æ°á»£c Ä‘á»ƒ trá»‘ng.');
    }
    if (!data?.companyCode || typeof data.companyCode !== 'string' || !data.companyCode.trim()) {
      throw new Error('MÃ£ doanh nghiá»‡p khÃ´ng Ä‘Æ°á»£c Ä‘á»ƒ trá»‘ng.');
    }

    const code = data.companyCode.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) {
      throw new Error('MÃ£ doanh nghiá»‡p pháº£i tá»« 3-32 kÃ½ tá»± (chá»¯, sá»‘, _, -).');
    }

    const existing = await prisma.organization.findUnique({
      where: { companyCode: code },
    });
    if (existing) {
      throw new Error(`MÃ£ doanh nghiá»‡p "${code}" Ä‘Ã£ tá»“n táº¡i trÃªn há»‡ thá»‘ng.`);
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

      // Táº¡o tÃ i khoáº£n admin máº·c Ä‘á»‹nh cho cÃ´ng ty náº¿u cÃ³ thÃ´ng tin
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
   * Táº¡o Token Nháº­p vai (Impersonate) vÃ o má»™t doanh nghiá»‡p cá»¥ thá»ƒ.
   */
  static async impersonate(tenantId: number, adminId: number) {
    const org = await prisma.organization.findUnique({
      where: { id: tenantId },
    });

    if (!org) {
      throw new Error(`KhÃ´ng tÃ¬m tháº¥y doanh nghiá»‡p vá»›i ID ${tenantId}.`);
    }

    // Sinh Token mang quyá»n SUPER_ADMIN_VIEW gáº¯n vá»›i Organization ID Ä‘Ã³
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
   * Láº¥y lá»‹ch sá»­ cÃ¡c báº£n vÃ¡ cáº¥u hÃ¬nh / Ä‘á»“ng bá»™ há»‡ thá»‘ng (System Patches).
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
   * Äá»“ng bá»™ lÃªn Production (Sync Production / System Patch).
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
