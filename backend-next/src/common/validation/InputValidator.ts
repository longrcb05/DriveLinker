import ApiResponse from '@/common/response/ApiResponse';

const INT32_MAX = 2_147_483_647;

/**
 * Parse ID nguyên dương chuẩn Int32 từ chuỗi URL param.
 * Trả về null nếu không phải chuỗi số nguyên dương hợp lệ (chống NaN, số âm, tràn Int32, hoặc "12abc").
 */
export function parsePositiveIntId(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;

  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0 || num > INT32_MAX) {
    return null;
  }
  return num;
}

/**
 * Trả về NextResponse 400 nếu ID không hợp lệ.
 */
export function invalidIdResponse(label: string = 'ID') {
  return ApiResponse.error(`${label} không hợp lệ (phải là số nguyên dương).`, 400);
}

/**
 * Giới hạn limit phân trang chống tràn bộ nhớ (OOM).
 */
export function clampLimit(raw: number | undefined | null, defaultVal: number = 50, maxVal: number = 200): number {
  if (!raw || !Number.isFinite(raw) || raw < 1) return defaultVal;
  return Math.min(Math.floor(raw), maxVal);
}

/**
 * Chống CSV Formula Injection (=, +, -, @, \t, \r) và escape dấu ngoặc kép.
 */
export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

