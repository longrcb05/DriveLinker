import prisma from '@/lib/prisma';
import { AppError } from '@/common/errors/ApiErrorHandler';

export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MINUTES = 15;
export const LOGIN_LOCKOUT_MS = LOGIN_LOCKOUT_MINUTES * 60 * 1000;

interface LoginAttemptRecord {
  failedCount: number;
  lockedUntil: number | null;
  lastFailedAt: number;
}

export interface RateLimitFailureResult {
  locked: boolean;
  failedCount: number;
  remainingAttempts: number;
  retryAfterSeconds: number;
  lockedUntil: string | null;
}

/**
 * Lỗi giới hạn tốc độ đăng nhập (HTTP 429 Too Many Requests).
 */
export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;
  public readonly lockedUntil: string;
  public readonly remainingAttempts: number = 0;

  constructor(message: string, retryAfterSeconds: number, lockedUntilMs: number) {
    super(message, 429);
    this.name = 'RateLimitError';
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
    this.lockedUntil = new Date(lockedUntilMs).toISOString();
  }
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __dlLoginRateLimitStore?: Map<string, LoginAttemptRecord>;
};

const attemptStore: Map<string, LoginAttemptRecord> =
  globalForRateLimit.__dlLoginRateLimitStore ?? new Map<string, LoginAttemptRecord>();

if (!globalForRateLimit.__dlLoginRateLimitStore) {
  globalForRateLimit.__dlLoginRateLimitStore = attemptStore;
}

export class LoginRateLimiter {
  /**
   * Định dạng thời gian còn lại (giây) sang chuỗi tiếng Việt dễ đọc (VD: "14 phút 30 giây").
   */
  public static formatRemainingVi(totalSeconds: number): string {
    const safeSec = Math.max(1, Math.ceil(totalSeconds));
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    if (mins <= 0) {
      return `${secs} giây`;
    }
    return `${mins} phút ${String(secs).padStart(2, '0')} giây`;
  }

  private static getFreshRecord(key: string, nowMs: number): LoginAttemptRecord | null {
    const rec = attemptStore.get(key);
    if (!rec) return null;

    // Nếu đã hết thời hạn khóa 15 phút -> tự động mở khóa và reset bộ đếm
    if (rec.lockedUntil && nowMs >= rec.lockedUntil) {
      attemptStore.delete(key);
      return null;
    }

    // Nếu chưa bị khóa nhưng lần sai gần nhất đã quá cửa sổ 15 phút -> reset bộ đếm
    if (!rec.lockedUntil && nowMs - rec.lastFailedAt > LOGIN_LOCKOUT_MS) {
      attemptStore.delete(key);
      return null;
    }

    return rec;
  }

  /**
   * Kiểm tra xem tài khoản (theo key) có đang bị tạm khóa 15 phút hay không.
   */
  public static assertNotLocked(key: string): void {
    const nowMs = Date.now();
    const rec = this.getFreshRecord(key, nowMs);
    if (rec?.lockedUntil && rec.lockedUntil > nowMs) {
      const retryAfterSeconds = Math.ceil((rec.lockedUntil - nowMs) / 1000);
      throw new RateLimitError(
        `Tài khoản đang bị tạm khóa đăng nhập do nhập sai mật khẩu ${LOGIN_MAX_FAILED_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau ${this.formatRemainingVi(retryAfterSeconds)}.`,
        retryAfterSeconds,
        rec.lockedUntil
      );
    }
  }

  /**
   * Kiểm tra khóa tạm thời kết hợp bộ nhớ trong & lịch sử AuditLog trong PostgreSQL
   * (bảo đảm ngay cả khi server restart, lệnh khóa 15 phút vẫn còn hiệu lực).
   */
  public static async assertTenantUserNotLocked(
    organizationId: number,
    userId: number,
    key: string
  ): Promise<void> {
    this.assertNotLocked(key);

    const nowMs = Date.now();
    const windowStart = new Date(nowMs - LOGIN_LOCKOUT_MS);

    try {
      const recentLogs = await prisma.auditLog.findMany({
        where: {
          organizationId,
          userId,
          action: { in: ['LOGIN_FAILED', 'LOGIN_SUCCESS'] },
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: 'desc' },
        take: LOGIN_MAX_FAILED_ATTEMPTS + 1,
        select: { action: true, createdAt: true },
      });

      let consecutiveFails = 0;
      let latestFailMs: number | null = null;
      for (const entry of recentLogs) {
        if (entry.action === 'LOGIN_SUCCESS') break;
        if (entry.action === 'LOGIN_FAILED') {
          consecutiveFails += 1;
          if (latestFailMs === null) {
            latestFailMs = entry.createdAt.getTime();
          }
        }
      }

      if (consecutiveFails >= LOGIN_MAX_FAILED_ATTEMPTS && latestFailMs !== null) {
        const lockedUntilMs = latestFailMs + LOGIN_LOCKOUT_MS;
        if (lockedUntilMs > nowMs) {
          attemptStore.set(key, {
            failedCount: consecutiveFails,
            lockedUntil: lockedUntilMs,
            lastFailedAt: latestFailMs,
          });
          const retryAfterSeconds = Math.ceil((lockedUntilMs - nowMs) / 1000);
          throw new RateLimitError(
            `Tài khoản đang bị tạm khóa đăng nhập do nhập sai mật khẩu ${LOGIN_MAX_FAILED_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau ${this.formatRemainingVi(retryAfterSeconds)}.`,
            retryAfterSeconds,
            lockedUntilMs
          );
        }
      } else if (consecutiveFails > 0 && latestFailMs !== null) {
        const existing = this.getFreshRecord(key, nowMs);
        if (!existing || existing.failedCount < consecutiveFails) {
          attemptStore.set(key, {
            failedCount: consecutiveFails,
            lockedUntil: null,
            lastFailedAt: latestFailMs,
          });
        }
      }
    } catch (err: unknown) {
      if (err instanceof RateLimitError) throw err;
      // Nếu DB auditLog tạm thời lỗi thì vẫn giữ kiểm tra theo bộ nhớ ở trên
    }
  }

  /**
   * Ghi nhận 1 lần nhập sai mật khẩu. Khi chạm ngưỡng 5 lần liên tiếp -> khóa 15 phút.
   */
  public static recordFailure(key: string): RateLimitFailureResult {
    const nowMs = Date.now();
    const current = this.getFreshRecord(key, nowMs);
    const nextCount = (current?.failedCount ?? 0) + 1;

    if (nextCount >= LOGIN_MAX_FAILED_ATTEMPTS) {
      const lockedUntilMs = nowMs + LOGIN_LOCKOUT_MS;
      attemptStore.set(key, {
        failedCount: nextCount,
        lockedUntil: lockedUntilMs,
        lastFailedAt: nowMs,
      });
      return {
        locked: true,
        failedCount: nextCount,
        remainingAttempts: 0,
        retryAfterSeconds: Math.ceil(LOGIN_LOCKOUT_MS / 1000),
        lockedUntil: new Date(lockedUntilMs).toISOString(),
      };
    }

    attemptStore.set(key, {
      failedCount: nextCount,
      lockedUntil: null,
      lastFailedAt: nowMs,
    });

    return {
      locked: false,
      failedCount: nextCount,
      remainingAttempts: LOGIN_MAX_FAILED_ATTEMPTS - nextCount,
      retryAfterSeconds: 0,
      lockedUntil: null,
    };
  }

  /**
   * Xóa trạng thái đếm sai ngay khi đăng nhập thành công.
   */
  public static reset(key: string): void {
    attemptStore.delete(key);
  }
}

export default LoginRateLimiter;
