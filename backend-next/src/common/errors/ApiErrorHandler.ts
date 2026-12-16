import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import ApiResponse from '@/common/response/ApiResponse';
import { AuthError } from '@/common/security/RoleGuard';

export class AppError extends Error {
  public readonly status: number;

  constructor(message: string, status: number = 400) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export class ConflictError extends AppError {
  constructor(message: string = 'Dữ liệu đã bị thay đổi hoặc xử lý bởi người khác.') {
    super(message, 409);
    this.name = 'ConflictError';
  }
}

/**
 * Xử lý lỗi tập trung cho toàn bộ API backend-next:
 * - AuthError -> 401 / 403
 * - AppError / ConflictError -> 400 / 404 / 409
 * - ZodError -> 400 kèm thông báo chi tiết
 * - Prisma P2002 (Unique) -> 409 Conflict
 * - Prisma P2025 (Not Found) -> 404 Not Found
 * - Không bao giờ rò rỉ stack trace SQL ra client.
 */
export function handleApiError(
  error: unknown,
  fallbackMessage: string = 'Lỗi xử lý yêu cầu.'
): NextResponse {
  if (error instanceof AuthError) {
    return ApiResponse.error(error.message, error.status);
  }

  if (error instanceof AppError) {
    const maybeRateLimit = error as AppError & {
      retryAfterSeconds?: number;
      lockedUntil?: string;
      remainingAttempts?: number;
    };
    if (error.status === 429 && typeof maybeRateLimit.retryAfterSeconds === 'number') {
      const res = NextResponse.json(
        {
          success: false,
          message: error.message,
          data: {
            locked: true,
            retryAfterSeconds: maybeRateLimit.retryAfterSeconds,
            lockedUntil: maybeRateLimit.lockedUntil ?? null,
            remainingAttempts: maybeRateLimit.remainingAttempts ?? 0,
          },
        },
        { status: 429 }
      );
      res.headers.set('Retry-After', String(maybeRateLimit.retryAfterSeconds));
      return res;
    }
    return ApiResponse.error(error.message, error.status);
  }

  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    const field = firstIssue?.path?.join('.');
    const msg = field ? `${field}: ${firstIssue.message}` : firstIssue?.message || 'Dữ liệu đầu vào không hợp lệ.';
    return ApiResponse.error(msg, 400);
  }

  const errObj = error as { code?: string; message?: string };
  if (errObj?.code === 'P2002') {
    return ApiResponse.error('Dữ liệu bị trùng lặp với bản ghi đã tồn tại.', 409);
  }
  if (errObj?.code === 'P2003') {
    return ApiResponse.error(
      'Không thể xóa hoặc sửa đổi do bản ghi đang được liên kết bởi dữ liệu lịch sử khác.',
      409
    );
  }
  if (errObj?.code === 'P2025') {
    return ApiResponse.error('Không tìm thấy bản ghi yêu cầu.', 404);
  }

  const safeMessage =
    typeof errObj?.message === 'string' && !errObj.message.includes('Prisma') && !errObj.message.includes('SELECT ')
      ? errObj.message
      : fallbackMessage;

  return ApiResponse.error(safeMessage, 400);
}

