import { SignJWT, jwtVerify } from 'jose';

const DEV_FALLBACK_JWT_SECRET = 'drivelinker-local-dev-only-jwt-secret-change-in-production';

function getEncodedSecret(): Uint8Array {
  const envSecret = (process.env.JWT_SECRET || '').trim();
  if (envSecret) {
    return new TextEncoder().encode(envSecret);
  }
  const isProdRuntime =
    (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL || process.env.RENDER)) &&
    process.env.NEXT_PHASE !== 'phase-production-build';
  if (isProdRuntime) {
    throw new Error('Thiếu biến môi trường JWT_SECRET trên môi trường Production.');
  }
  return new TextEncoder().encode(DEV_FALLBACK_JWT_SECRET);
}

export interface JwtUserPayload {
  userId: number;
  username: string;
  role: string;
  organizationId: number;
  companyCode: string;
  isImpersonating?: boolean;
  coreAdminId?: number;
}

/**
 * Service xử lý mã hóa và giải mã JWT Token.
 * Tương ứng 1:1 với com.drivelinker.common.security.JwtService trong Java.
 */
export class JwtService {
  /**
   * Sinh Token JWT với Subject là userId
   */
  static async generateToken(user: JwtUserPayload): Promise<string> {
    return await new SignJWT({
      userId: user.userId,
      username: user.username,
      role: user.role,
      organizationId: user.organizationId,
      companyCode: user.companyCode,
      isImpersonating: user.isImpersonating ?? false,
      coreAdminId: user.coreAdminId,
      sub: user.userId.toString(),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('24h')
      .sign(getEncodedSecret());
  }

  /**
   * Trích xuất thông tin người dùng từ Token (chặn token scoped chỉ dành cho ảnh bằng chứng)
   */
  static async extractUser(token: string): Promise<JwtUserPayload | null> {
    try {
      const { payload } = await jwtVerify(token, getEncodedSecret());
      if (payload.purpose === 'EVIDENCE_FILE') {
        return null;
      }
      return {
        userId: Number(payload.userId),
        username: String(payload.username),
        role: String(payload.role),
        organizationId: Number(payload.organizationId),
        companyCode: String(payload.companyCode),
        isImpersonating: Boolean(payload.isImpersonating),
        coreAdminId: payload.coreAdminId ? Number(payload.coreAdminId) : undefined,
      };
    } catch (error) {
      return null;
    }
  }

  /**
   * Tạo token ngắn hạn chỉ dùng để tải ảnh bằng chứng (không dùng thay thế JWT đăng nhập).
   */
  static async signEvidenceToken(organizationId: number): Promise<string> {
    return new SignJWT({
      purpose: 'EVIDENCE_FILE',
      organizationId,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(getEncodedSecret());
  }

  /**
   * Xác thực token tải ảnh bằng chứng (chấp nhận cả evidence token ngắn hạn hoặc user JWT).
   */
  static async verifyEvidenceToken(token: string): Promise<{ organizationId: number } | null> {
    try {
      const { payload } = await jwtVerify(token, getEncodedSecret());
      const organizationId = Number(payload.organizationId);
      if (Number.isNaN(organizationId) || organizationId < 0) {
        return null;
      }
      return { organizationId };
    } catch {
      return null;
    }
  }

  /**
   * Lấy token từ Header Request 'Authorization: Bearer <token>'
   */
  static getTokenFromHeader(authHeader: string | null): string | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    return authHeader.substring(7).trim();
  }
}

export default JwtService;

