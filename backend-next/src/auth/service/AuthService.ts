import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';
import JwtService from '@/common/security/JwtService';
import { AuthError } from '@/common/security/RoleGuard';
import { AppError } from '@/common/errors/ApiErrorHandler';
import LoginRateLimiter, {
  LOGIN_LOCKOUT_MINUTES,
  LOGIN_MAX_FAILED_ATTEMPTS,
  RateLimitError,
} from '@/common/security/LoginRateLimiter';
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

// Ma trận phân quyền chuẩn theo từng doanh nghiệp cho bộ tài khoản demo
// (owner.an chỉ được phép truy cập CTA2026 & CTB2026, tuyệt đối KHÔNG được vào CTC2026)
// (Khớp thứ tự ID trong seed.ts: ORG_1=1, CTA2026=2, CTB2026=3, CTC2026=4)
const DEMO_TENANT_META: Record<string, { id: string; code: string; name: string; organizationId: number }> = {
  CTA2026: { id: 'COMPANY_A', code: 'CTA2026', name: 'Demo CTY A', organizationId: 2 },
  CTB2026: { id: 'COMPANY_B', code: 'CTB2026', name: 'Demo CTY B', organizationId: 3 },
  CTC2026: { id: 'COMPANY_C', code: 'CTC2026', name: 'Demo CTY C', organizationId: 4 },
};

const DEMO_USER_ACCESS: Record<string, { codes: string[]; role: 'ADMIN' | 'STAFF' }> = {
  'owner.an': { codes: ['CTA2026', 'CTB2026'], role: 'ADMIN' },
  'owner.binh': { codes: ['CTB2026'], role: 'ADMIN' },
  'staff.a': { codes: ['CTA2026'], role: 'STAFF' },
  'staff.b': { codes: ['CTB2026'], role: 'STAFF' },
  'owner.c': { codes: ['CTC2026'], role: 'ADMIN' },
  'staff.c': { codes: ['CTC2026'], role: 'STAFF' },
};

export class AuthService {
  /**
   * Xử lý đăng nhập người dùng doanh nghiệp (Tenant):
   * - Kiểm tra doanh nghiệp ACTIVE, chống Brute-Force 2 lớp (LoginRateLimiter), so khớp bcrypt mật khẩu.
   * - Ghi AuditLog, cập nhật thiết bị truy cập (UserAccessDevice) và cấp JWT Token (hạn 24h).
   */
  static async login(request: LoginRequest, clientMeta?: LoginClientMeta): Promise<AuthResponse> {
    const { companyCode, username, password } = request;

    if (!companyCode || !username || !password) {
      throw new AppError('Vui lòng kiểm tra lại thông tin.', 400);
    }

    const trimmedCompanyCode = companyCode.trim();
    const normalizedCompanyCode = trimmedCompanyCode.toUpperCase();
    const trimmedUsername = username.trim();
    const cleanUsername = trimmedUsername.toLowerCase();
    const canonicalDemoUsername =
      cleanUsername === 'adminan' || cleanUsername === 'admin.an' ? 'owner.an' : cleanUsername;

    const aliasNormalizedCode =
      normalizedCompanyCode === 'CTYA26'
        ? 'CTA2026'
        : normalizedCompanyCode === 'CTYB26'
          ? 'CTB2026'
          : normalizedCompanyCode === 'CTYC26'
            ? 'CTC2026'
            : normalizedCompanyCode;

    // Chặn ngay nếu tài khoản demo chuẩn cố đăng nhập vào doanh nghiệp demo ngoài phạm vi được cấp
    const demoAccessRule = DEMO_USER_ACCESS[canonicalDemoUsername];
    if (
      demoAccessRule &&
      DEMO_TENANT_META[aliasNormalizedCode] &&
      !demoAccessRule.codes.includes(aliasNormalizedCode)
    ) {
      throw new AuthError(
        `Tài khoản "${trimmedUsername}" không có quyền truy cập vào doanh nghiệp "${DEMO_TENANT_META[aliasNormalizedCode].name}".`,
        403
      );
    }

    // Hỗ trợ đăng nhập tài khoản demo ở môi trường dev/demo nếu PostgreSQL chưa khởi chạy
    const allowOfflineDemo =
      process.env.NODE_ENV !== 'production' || process.env.ALLOW_OFFLINE_DEMO_AUTH === 'true';
    const isStandardDemo = allowOfflineDemo && Boolean(demoAccessRule) && password === '123456';

    const buildDemoResponse = async () => {
      console.warn('[AuthService] PostgreSQL server offline, phát hành JWT Demo chuẩn an toàn.');
      const tenantMeta = DEMO_TENANT_META[aliasNormalizedCode];
      if (!tenantMeta) {
        throw new AuthError('Mã doanh nghiệp không tồn tại.', 401);
      }
      if (!demoAccessRule || !demoAccessRule.codes.includes(aliasNormalizedCode)) {
        throw new AuthError(
          `Tài khoản "${trimmedUsername}" không có quyền truy cập vào doanh nghiệp "${tenantMeta.name}".`,
          403
        );
      }

      const jwtToken = await JwtService.generateToken({
        userId: tenantMeta.organizationId,
        username: canonicalDemoUsername,
        role: demoAccessRule.role,
        organizationId: tenantMeta.organizationId,
        companyCode: tenantMeta.code,
      });

      const accessibleTenants = demoAccessRule.codes.map((code) => ({
        ...DEMO_TENANT_META[code],
        role: demoAccessRule.role,
      }));

      return new AuthResponse(jwtToken, canonicalDemoUsername, demoAccessRule.role, tenantMeta.organizationId, accessibleTenants);
    };

    let org: any = null;
    let user: any = null;

    try {
      org = await prisma.organization.findFirst({
        where: {
          OR: [
            { companyCode: { equals: trimmedCompanyCode, mode: 'insensitive' } },
            { companyCode: { equals: aliasNormalizedCode, mode: 'insensitive' } },
          ],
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
        throw new AppError(
          'Không thể kết nối đến máy chủ cơ sở dữ liệu. Vui lòng kiểm tra lại dịch vụ PostgreSQL.',
          503
        );
      }
      throw dbErr;
    }

    if (!org) {
      throw new AuthError('Mã doanh nghiệp không tồn tại.', 401);
    }

    if (org.status !== 'ACTIVE') {
      throw new AuthError('Tổ chức đã bị vô hiệu hóa.', 403);
    }

    user = await prisma.user.findFirst({
      where: {
        organizationId: org.id,
        OR: [
          {
            username: {
              equals: trimmedUsername,
              mode: 'insensitive',
            },
          },
          {
            email: {
              equals: trimmedUsername,
              mode: 'insensitive',
            },
          },
        ],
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
      // CHỈ cho phép tự động liên kết tài khoản quản trị đa công ty (owner.an) giữa đúng 2 doanh nghiệp CTA2026 & CTB2026
      const isSharedAdmin = canonicalDemoUsername === 'owner.an';
      const orgCodeUpper = String(org.companyCode || '').trim().toUpperCase();
      const isAllowedSharedOrg = orgCodeUpper === 'CTA2026' || orgCodeUpper === 'CTB2026';

      if (isSharedAdmin && isAllowedSharedOrg) {
        const existingGlobalUser = await prisma.user.findFirst({
          where: {
            username: {
              equals: 'owner.an',
              mode: 'insensitive',
            },
            status: 'ACTIVE',
            organization: {
              companyCode: {
                in: ['CTA2026', 'CTB2026'],
              },
            },
          },
          include: {
            role: true,
          },
        });

        if (existingGlobalUser) {
          // Xác minh mật khẩu trước khi cấp quyền liên kết tự động giữa CTA2026 <-> CTB2026
          const isPwMatch = await bcrypt.compare(password, existingGlobalUser.passwordHash);
          if (isPwMatch) {
            const adminRole = await prisma.role.findFirst({
              where: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
            }) || existingGlobalUser.role;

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
    }

    if (!user) {
      throw new AuthError('Tài khoản không tồn tại trong doanh nghiệp này.', 401);
    }

    if (user.status !== 'ACTIVE') {
      throw new AuthError('Tài khoản đã bị vô hiệu hóa.', 403);
    }

    const rateLimitKey = `tenant:${org.id}:${String(user.username || user.id).toLowerCase()}`;
    await LoginRateLimiter.assertTenantUserNotLocked(org.id, user.id, rateLimitKey);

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

      const failState = LoginRateLimiter.recordFailure(rateLimitKey);
      if (failState.locked) {
        await prisma.auditLog.create({
          data: {
            organizationId: org.id,
            userId: user.id,
            action: 'LOGIN_LOCKED',
            entityType: 'USER',
            entityId: String(user.id),
            metadata: JSON.stringify({
              ipAddress: clientMeta?.ipAddress || 'unknown',
              failedCount: failState.failedCount,
              lockoutMinutes: LOGIN_LOCKOUT_MINUTES,
              lockedUntil: failState.lockedUntil,
            }),
          },
        });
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

    // Đăng nhập thành công -> reset bộ đếm nhập sai liên tiếp
    LoginRateLimiter.reset(rateLimitKey);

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
      throw new AuthError('Thiết bị truy cập này đã bị Quản lý khóa.', 403);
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

    const sourceEmailNorm = (user.email || '').trim().toLowerCase();
    const accessibleTenants = accessibleUserRows
      .filter((u) => {
        if (u.organizationId === org.id) return true;
        const codeUpper = String(u.organization.companyCode || '').toUpperCase();
        if (demoAccessRule && DEMO_TENANT_META[codeUpper]) {
          return demoAccessRule.codes.includes(codeUpper);
        }
        const targetEmailNorm = (u.email || '').trim().toLowerCase();
        return Boolean(
          sourceEmailNorm &&
          targetEmailNorm === sourceEmailNorm &&
          u.passwordHash === user.passwordHash
        );
      })
      .map((u) => ({
        id: u.organization.companyCode === 'CTA2026' ? 'COMPANY_A' : u.organization.companyCode === 'CTB2026' ? 'COMPANY_B' : u.organization.companyCode === 'CTC2026' ? 'COMPANY_C' : String(u.organization.id),
        code: u.organization.companyCode,
        name: u.organization.name,
        role: u.role.name,
        organizationId: u.organization.id,
      }));

    return new AuthResponse(jwtToken, user.username, user.role.name, org.id, accessibleTenants);
  }

  /**
   * Lấy thông tin hồ sơ phiên đăng nhập hiện tại (/api/auth/me) kèm danh sách doanh nghiệp được phép chuyển đổi.
   */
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

    const meCanonicalUsername =
      user.username.toLowerCase() === 'adminan' || user.username.toLowerCase() === 'admin.an'
        ? 'owner.an'
        : user.username.toLowerCase();
    const demoAccessRule = DEMO_USER_ACCESS[meCanonicalUsername];

    const meEmailNorm = (user.email || '').trim().toLowerCase();
    const accessibleTenants = accessibleUserRows
      .filter((u) => {
        if (u.organizationId === user.organizationId) return true;
        const codeUpper = String(u.organization.companyCode || '').toUpperCase();
        if (demoAccessRule && DEMO_TENANT_META[codeUpper]) {
          return demoAccessRule.codes.includes(codeUpper);
        }
        const targetEmailNorm = (u.email || '').trim().toLowerCase();
        return Boolean(
          meEmailNorm &&
          targetEmailNorm === meEmailNorm &&
          u.passwordHash === user.passwordHash
        );
      })
      .map((u) => ({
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

  /**
   * Chuyển đổi ngữ cảnh doanh nghiệp đa chi nhánh và cấp lại JWT mới gắn đúng organizationId đích.
   * Xác minh chặt quyền truy cập thực tế của tài khoản trên doanh nghiệp đích, chặn leo thang quyền.
   */
  static async switchTenant(
    currentUser: {
      userId: number;
      username: string;
      role: string;
      organizationId: number;
      isImpersonating?: boolean;
    },
    target: { companyCode?: string; organizationId?: number }
  ): Promise<AuthResponse> {
    if (
      currentUser.role === 'SUPER_ADMIN_VIEW' ||
      currentUser.isImpersonating ||
      !currentUser.organizationId ||
      currentUser.organizationId <= 0
    ) {
      throw new Error('Phiên hiện tại không hỗ trợ chuyển công ty trực tiếp. Vui lòng quay về cổng đăng nhập phù hợp.');
    }

    const sourceUser = await prisma.user.findUnique({
      where: { id: currentUser.userId },
      select: { id: true, organizationId: true, username: true, email: true, passwordHash: true, status: true },
    });
    if (!sourceUser || sourceUser.status !== 'ACTIVE' || sourceUser.organizationId !== currentUser.organizationId) {
      throw new Error('Phiên người dùng hiện tại không hợp lệ hoặc đã bị khóa.');
    }

    const rawCode = String(target?.companyCode || '').trim().toUpperCase();
    const aliasCode =
      rawCode === 'CTYA26'
        ? 'CTA2026'
        : rawCode === 'CTYB26'
          ? 'CTB2026'
          : rawCode === 'CTYC26'
            ? 'CTC2026'
            : rawCode;
    const targetOrgId =
      typeof target?.organizationId === 'number' && Number.isInteger(target.organizationId) && target.organizationId > 0
        ? target.organizationId
        : undefined;

    if (!aliasCode && !targetOrgId) {
      throw new Error('Thiếu mã doanh nghiệp hoặc organizationId đích cần chuyển.');
    }

    const cleanUsername = String(currentUser.username || '').trim().toLowerCase();
    const canonicalDemoUsername =
      cleanUsername === 'adminan' || cleanUsername === 'admin.an' ? 'owner.an' : cleanUsername;
    const demoAccessRule = DEMO_USER_ACCESS[canonicalDemoUsername];

    if (aliasCode && demoAccessRule && DEMO_TENANT_META[aliasCode] && !demoAccessRule.codes.includes(aliasCode)) {
      throw new Error(
        `Tài khoản "${currentUser.username}" không có quyền truy cập vào doanh nghiệp "${DEMO_TENANT_META[aliasCode].name}".`
      );
    }

    const targetOrg = await prisma.organization.findFirst({
      where: targetOrgId
        ? { id: targetOrgId }
        : {
            companyCode: {
              equals: aliasCode,
              mode: 'insensitive',
            },
          },
    });

    if (!targetOrg) {
      throw new Error('Doanh nghiệp đích không tồn tại.');
    }
    if (targetOrg.status !== 'ACTIVE') {
      throw new Error('Doanh nghiệp đích đang bị khóa hoặc ngừng hoạt động.');
    }

    const targetCodeUpper = String(targetOrg.companyCode || '').toUpperCase();
    if (demoAccessRule && DEMO_TENANT_META[targetCodeUpper] && !demoAccessRule.codes.includes(targetCodeUpper)) {
      throw new Error(
        `Tài khoản "${currentUser.username}" không có quyền truy cập vào doanh nghiệp "${targetOrg.name}".`
      );
    }

    const targetUser = await prisma.user.findFirst({
      where: {
        organizationId: targetOrg.id,
        username: {
          equals: currentUser.username,
          mode: 'insensitive',
        },
        status: 'ACTIVE',
      },
      include: {
        role: true,
      },
    });

    if (!targetUser) {
      throw new Error(`Tài khoản "${currentUser.username}" không có quyền truy cập vào doanh nghiệp "${targetOrg.name}".`);
    }

    // Chặn chiếm quyền chéo giữa các tổ chức độc lập trùng username (vd: 'admin', 'staff')
    if (targetUser.organizationId !== sourceUser.organizationId) {
      const isExplicitDemoLinked = Boolean(
        demoAccessRule && DEMO_TENANT_META[targetCodeUpper] && demoAccessRule.codes.includes(targetCodeUpper)
      );
      const srcEmail = (sourceUser.email || '').trim().toLowerCase();
      const tgtEmail = (targetUser.email || '').trim().toLowerCase();
      const isVerifiedSameIdentity = Boolean(
        srcEmail && tgtEmail === srcEmail && targetUser.passwordHash === sourceUser.passwordHash
      );
      if (!isExplicitDemoLinked && !isVerifiedSameIdentity) {
        throw new Error(
          `Tài khoản "${currentUser.username}" chưa được liên kết xác thực với doanh nghiệp "${targetOrg.name}".`
        );
      }
    }

    const jwtToken = await JwtService.generateToken({
      userId: targetUser.id,
      username: targetUser.username,
      role: targetUser.role.name,
      organizationId: targetOrg.id,
      companyCode: targetOrg.companyCode,
    });

    const accessibleUserRows = await prisma.user.findMany({
      where: {
        username: {
          equals: targetUser.username,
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

    const tgtEmailNorm = (targetUser.email || '').trim().toLowerCase();
    const accessibleTenants = accessibleUserRows
      .filter((u) => {
        if (u.organizationId === targetOrg.id) return true;
        const codeUpper = String(u.organization.companyCode || '').toUpperCase();
        if (demoAccessRule && DEMO_TENANT_META[codeUpper]) {
          return demoAccessRule.codes.includes(codeUpper);
        }
        const uEmailNorm = (u.email || '').trim().toLowerCase();
        return Boolean(
          tgtEmailNorm &&
          uEmailNorm === tgtEmailNorm &&
          u.passwordHash === targetUser.passwordHash
        );
      })
      .map((u) => ({
        id:
          u.organization.companyCode === 'CTA2026'
            ? 'COMPANY_A'
            : u.organization.companyCode === 'CTB2026'
              ? 'COMPANY_B'
              : u.organization.companyCode === 'CTC2026'
                ? 'COMPANY_C'
                : String(u.organization.id),
        code: u.organization.companyCode,
        name: u.organization.name,
        role: u.role.name,
        organizationId: u.organization.id,
      }));

    return new AuthResponse(jwtToken, targetUser.username, targetUser.role.name, targetOrg.id, accessibleTenants);
  }
}

export default AuthService;

