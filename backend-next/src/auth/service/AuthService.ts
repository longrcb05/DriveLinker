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

    const org = await prisma.organization.findFirst({
      where: {
        companyCode: {
          equals: trimmedCompanyCode,
          mode: 'insensitive',
        },
      },
    });

    if (!org) {
      throw new Error('Mã doanh nghiệp không tồn tại.');
    }

    if (org.status !== 'ACTIVE') {
      throw new Error('Tổ chức đã bị vô hiệu hóa.');
    }

    let user = await prisma.user.findFirst({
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

    return new AuthResponse(jwtToken, user.username, user.role.name, org.id);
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
      user.status
    );
  }
}

export default AuthService;

