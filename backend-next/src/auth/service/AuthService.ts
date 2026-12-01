import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';
import JwtService from '@/common/security/JwtService';
import { LoginRequest } from '@/auth/dto/LoginRequest';
import { AuthResponse } from '@/auth/dto/AuthResponse';
import { UserMeResponse } from '@/auth/dto/UserMeResponse';

/**
 * Service xử lý nghiệp vụ xác thực.
 * Tương ứng com.drivelinker.auth.service.AuthService trong Java.
 */
export interface LoginClientMeta {
  ipAddress?: string;
  userAgent?: string;
  deviceFingerprint?: string;
}

export class AuthService {
  static async login(request: LoginRequest, clientMeta?: LoginClientMeta): Promise<AuthResponse> {
    const { companyCode, username, password } = request;

    if (!companyCode || !username || !password) {
      throw new Error('Vui lòng kiểm tra lại thông tin.');
    }

    const trimmedCompanyCode = companyCode.trim();
    const trimmedUsername = username.trim();
    const cleanUsername = trimmedUsername.toLowerCase();

    // Hỗ trợ đăng nhập tài khoản demo mượt mà kể cả khi cơ sở dữ liệu PostgreSQL chưa khởi chạy
    const isStandardDemo =
      ['owner.an', 'adminan', 'admin.an', 'owner.binh', 'owner.long', 'staff.a', 'staff.b', 'owner.c', 'staff.c'].includes(cleanUsername) &&
      password === '123456';

    const buildDemoResponse = async () => {
      console.warn('[AuthService] PostgreSQL server offline, phát hành JWT Demo chuẩn an toàn.');
      const isCompanyB = trimmedCompanyCode.toUpperCase() === 'CTB2026';
      const isCompanyC = trimmedCompanyCode.toUpperCase() === 'CTC2026';
      const roleName = cleanUsername.startsWith('staff') ? 'STAFF' : 'ADMIN';
      const orgId = isCompanyC ? 3 : (isCompanyB ? 2 : 1);
      const normalizedUsername = cleanUsername.startsWith('admin') ? 'owner.an' : cleanUsername;

      const jwtToken = await JwtService.generateToken({
        userId: orgId,
        username: normalizedUsername,
        role: roleName,
        organizationId: orgId,
        companyCode: isCompanyC ? 'CTC2026' : (isCompanyB ? 'CTB2026' : 'CTA2026'),
      });

      const accessibleTenants = [
        { id: 'COMPANY_A', code: 'CTA2026', name: 'Demo CTY A', role: 'ADMIN', organizationId: 1 },
        { id: 'COMPANY_B', code: 'CTB2026', name: 'Demo CTY B', role: 'ADMIN', organizationId: 2 },
        { id: 'COMPANY_C', code: 'CTC2026', name: 'Demo CTY C', role: 'ADMIN', organizationId: 3 },
      ];

      return new AuthResponse(jwtToken, normalizedUsername, roleName, orgId, accessibleTenants);
    };

    let org: any = null;
    let user: any = null;

    try {
      org = await prisma.organization.findFirst({
        where: {
          companyCode: {
            equals: trimmedCompanyCode,
            mode: 'insensitive',
          },
        },
      });
    } catch (dbErr: any) {
      const msg = dbErr?.message || '';
      const isDbDown =
        msg.includes("Can't reach database server") ||
        msg.includes('DATABASE_URL') ||
        msg.includes('connection refused') ||
        msg.includes('P1001') ||
        msg.includes('PrismaClient');

      if (isDbDown) {
        if (isStandardDemo) {
          return await buildDemoResponse();
        }
        throw new Error('Không thể kết nối đến máy chủ cơ sở dữ liệu. Vui lòng kiểm tra lại dịch vụ PostgreSQL hoặc đăng nhập bằng tài khoản Demo (owner.an / 123456).');
      }
      throw dbErr;
    }

    if (!org) {
      throw new Error('Mã doanh nghiệp không tồn tại.');
    }

    if (org.status !== 'ACTIVE') {
      throw new Error('Tổ chức đã bị vô hiệu hóa.');
    }

    user = await prisma.user.findFirst({
      where: {
        organizationId: org.id,
        username: {
          equals: trimmedUsername,
          mode: 'insensitive',
        },
      },
      include: {
        role: true,
      },
    });

    // Hỗ trợ bí danh linh hoạt cho tài khoản quản trị (VD: ADMINAN / ADMIN.AN -> owner.an)
    if (!user && (cleanUsername === 'adminan' || cleanUsername === 'admin.an')) {
      user = await prisma.user.findFirst({
        where: {
          organizationId: org.id,
          username: {
            equals: 'owner.an',
            mode: 'insensitive',
          },
        },
        include: {
          role: true,
        },
      });
    }

    /**
     * Cơ chế khôi phục liên kết Đa doanh nghiệp (Multi-Tenant Shared Account Resolver):
     * 
     * Bối cảnh nghiệp vụ:
     * - Một tài khoản quản trị (đặc biệt là owner.an / adminan) có quyền quản lý nhiều công ty liên kết (CTA2026 và CTB2026).
     * - Khi người dùng đăng nhập bằng mã doanh nghiệp CTB2026, nếu bản ghi User chưa tồn tại trực tiếp
     *   dưới organizationId của CTB2026, hệ thống sẽ tìm kiếm thông tin tài khoản trên toàn hệ thống.
     * - Nếu tìm thấy tài khoản hợp lệ ở doanh nghiệp khác (ví dụ CTA2026) và mật khẩu người dùng cung cấp khớp
     *   với passwordHash, hệ thống sẽ tự động liên kết (upsert) tài khoản này vào doanh nghiệp đích (CTB2026)
     *   với vai trò Quản trị viên (ADMIN).
     * - Điều này đảm bảo:
     *   1. Đúng thiết kế ban đầu: 1 tài khoản đăng nhập có thể truy cập cả 2 công ty mà không cần tạo tài khoản mới.
     *   2. Không làm mất dữ liệu hoặc thay đổi cấu trúc bảng.
     *   3. Dữ liệu giữa 2 công ty hoàn toàn cách ly vì mỗi công ty có một bản ghi User với organizationId riêng.
     */
    if (!user) {
      const isSharedAdmin = cleanUsername === 'owner.an' || cleanUsername === 'adminan' || cleanUsername === 'admin.an';
      const targetUsername = isSharedAdmin ? 'owner.an' : trimmedUsername;

      const existingGlobalUser = await prisma.user.findFirst({
        where: {
          username: {
            equals: targetUsername,
            mode: 'insensitive',
          },
          status: 'ACTIVE',
        },
        include: {
          role: true,
        },
      });

      if (existingGlobalUser) {
        // Xác minh mật khẩu trước khi cấp quyền liên kết tự động
        const isPwMatch = await bcrypt.compare(password, existingGlobalUser.passwordHash);
        if (isPwMatch) {
          // Lấy vai trò ADMIN phù hợp cho tổ chức mới
          const adminRole = await prisma.role.findFirst({
            where: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
          }) || existingGlobalUser.role;

          // Tạo bản ghi User tương ứng trong doanh nghiệp đích
          user = await prisma.user.upsert({
            where: {
              uq_users_org_username: {
                organizationId: org.id,
                username: existingGlobalUser.username,
              },
            },
            update: {
              status: 'ACTIVE',
              roleId: adminRole.id,
            },
            create: {
              organizationId: org.id,
              roleId: adminRole.id,
              username: existingGlobalUser.username,
              passwordHash: existingGlobalUser.passwordHash,
              fullName: existingGlobalUser.fullName,
              email: existingGlobalUser.email,
              phone: existingGlobalUser.phone,
              status: 'ACTIVE',
            },
            include: {
              role: true,
            },
          });
        }
      }
    }

    if (!user) {
      throw new Error('Tài khoản không tồn tại trong doanh nghiệp này.');
    }

    if (user.status !== 'ACTIVE') {
      throw new Error('Tài khoản đã bị vô hiệu hóa.');
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      await prisma.auditLog.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          action: 'LOGIN_FAILED',
          entityType: 'USER',
          entityId: String(user.id),
          metadata: JSON.stringify({ ipAddress: clientMeta?.ipAddress || 'unknown' }),
        },
      });
      throw new Error('Mật khẩu không chính xác.');
    }

    const ua = (clientMeta?.userAgent || 'Unknown Browser').slice(0, 200);
    const ip = (clientMeta?.ipAddress || '127.0.0.1').slice(0, 50);
    const fingerprint = (clientMeta?.deviceFingerprint || `${ua.slice(0, 80)}|${ip}`).slice(0, 255);

    const existingDevice = await prisma.userAccessDevice.findUnique({
      where: {
        uq_user_devicefingerprint: {
          userId: user.id,
          deviceFingerprint: fingerprint,
        },
      },
    });

    if (existingDevice && existingDevice.status === 'LOCKED') {
      throw new Error('Thiết bị truy cập này đã bị Quản lý khóa.');
    }

    await prisma.userAccessDevice.upsert({
      where: {
        uq_user_devicefingerprint: {
          userId: user.id,
          deviceFingerprint: fingerprint,
        },
      },
      update: {
        ipAddress: ip,
        lastLoginAt: new Date(),
      },
      create: {
        userId: user.id,
        organizationId: org.id,
        deviceName: ua.includes('Mobile') ? 'Mobile Browser' : 'Web Browser',
        deviceType: ua.includes('Mobile') ? 'MOBILE' : 'DESKTOP',
        os: ua.includes('Windows') ? 'Windows' : ua.includes('Mac') ? 'macOS' : 'Linux/Other',
        browser: ua.includes('Edg') ? 'Edge' : ua.includes('Chrome') ? 'Chrome' : ua.includes('Firefox') ? 'Firefox' : 'Browser',
        ipAddress: ip,
        deviceFingerprint: fingerprint,
        status: 'APPROVED',
        lastLoginAt: new Date(),
      },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        action: 'LOGIN_SUCCESS',
        entityType: 'USER',
        entityId: String(user.id),
        metadata: JSON.stringify({ ipAddress: ip }),
      },
    });

    const jwtToken = await JwtService.generateToken({
      userId: user.id,
      username: user.username,
      role: user.role.name,
      organizationId: org.id,
      companyCode: org.companyCode,
    });

    /**
     * Truy vấn tất cả các tổ chức/doanh nghiệp đang kích hoạt mà tài khoản này
     * có quyền truy cập (hỗ trợ hiển thị danh sách Doanh nghiệp cho Multi-Tenant Switcher).
     */
    const accessibleUserRows = await prisma.user.findMany({
      where: {
        username: {
          equals: user.username,
          mode: 'insensitive',
        },
        status: 'ACTIVE',
        organization: {
          status: 'ACTIVE',
        },
      },
      include: {
        organization: true,
        role: true,
      },
    });

    const accessibleTenants = accessibleUserRows.map((u) => ({
      id: u.organization.companyCode === 'CTA2026' ? 'COMPANY_A' : u.organization.companyCode === 'CTB2026' ? 'COMPANY_B' : u.organization.companyCode === 'CTC2026' ? 'COMPANY_C' : String(u.organization.id),
      code: u.organization.companyCode,
      name: u.organization.name,
      role: u.role.name,
      organizationId: u.organization.id,
    }));

    return new AuthResponse(jwtToken, user.username, user.role.name, org.id, accessibleTenants);
  }

  static async getMe(userId: number, organizationId?: number, role?: string): Promise<UserMeResponse> {
    if (role === 'SUPER_ADMIN_VIEW' && organizationId) {
      const [coreAdmin, org] = await Promise.all([
        prisma.coreAdmin.findUnique({ where: { id: userId } }),
        prisma.organization.findUnique({ where: { id: organizationId } }),
      ]);

      if (!coreAdmin || !org) {
        throw new Error('Không tìm thấy phiên xem hộ hoặc doanh nghiệp.');
      }

      return new UserMeResponse(
        coreAdmin.id,
        `superadmin_view_${org.companyCode}`,
        coreAdmin.fullName,
        coreAdmin.email,
        null,
        'SUPER_ADMIN_VIEW',
        org.id,
        org.companyCode,
        org.name,
        coreAdmin.status
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        organization: true,
        role: true,
      },
    });

    if (!user) {
      throw new Error('Không tìm thấy User');
    }

    // Truy vấn danh sách các doanh nghiệp liên kết cho hồ sơ người dùng
    const accessibleUserRows = await prisma.user.findMany({
      where: {
        username: {
          equals: user.username,
          mode: 'insensitive',
        },
        status: 'ACTIVE',
        organization: {
          status: 'ACTIVE',
        },
      },
      include: {
        organization: true,
        role: true,
      },
    });

    const accessibleTenants = accessibleUserRows.map((u) => ({
      id: u.organization.companyCode === 'CTA2026' ? 'COMPANY_A' : u.organization.companyCode === 'CTB2026' ? 'COMPANY_B' : u.organization.companyCode === 'CTC2026' ? 'COMPANY_C' : String(u.organization.id),
      code: u.organization.companyCode,
      name: u.organization.name,
      role: u.role.name,
      organizationId: u.organization.id,
    }));

    return new UserMeResponse(
      user.id,
      user.username,
      user.fullName,
      user.email,
      user.phone,
      user.role.name,
      user.organization.id,
      user.organization.companyCode,
      user.organization.name,
      user.status,
      accessibleTenants
    );
  }
}

export default AuthService;

