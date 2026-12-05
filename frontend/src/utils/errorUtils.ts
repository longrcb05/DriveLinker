/**
 * @file errorUtils.ts
 * @description Helper chuẩn hóa trích xuất thông điệp lỗi và mã trạng thái HTTP từ `catch (err: unknown)` mà không dùng `any`.
 */

export interface ApiErrorShape {
  message?: string;
  code?: string;
  response?: {
    status?: number;
    headers?: Record<string, string | undefined>;
    data?: {
      message?: string;
      error?: string;
      code?: string;
      data?: {
        locked?: boolean;
        retryAfterSeconds?: number;
        lockedUntil?: string | null;
        remainingAttempts?: number;
      } | null;
    };
  };
}

export function asApiError(err: unknown): ApiErrorShape {
  if (err && typeof err === 'object') {
    return err as ApiErrorShape;
  }
  return {};
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) return err;
  const apiErr = asApiError(err);
  const serverMsg = apiErr.response?.data?.message || apiErr.response?.data?.error;
  if (typeof serverMsg === 'string' && serverMsg.trim()) return serverMsg;
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof apiErr.message === 'string' && apiErr.message.trim()) return apiErr.message;
  return fallback;
}

export function getErrorStatus(err: unknown): number | undefined {
  return asApiError(err).response?.status;
}
