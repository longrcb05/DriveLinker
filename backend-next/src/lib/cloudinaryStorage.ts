import crypto from 'crypto';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  bytes: number;
}

interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  baseFolder: string;
}

function isPlaceholder(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    (trimmed.startsWith('<') && trimmed.endsWith('>')) ||
    trimmed.toUpperCase().includes('YOUR_CLOUDINARY') ||
    trimmed.toUpperCase().includes('DAN_API_SECRET')
  );
}

/**
 * Đọc và kiểm tra cấu hình Cloudinary từ biến môi trường (CLOUDINARY_CLOUD_NAME, API_KEY, API_SECRET).
 */
export function getCloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const baseFolder = (process.env.CLOUDINARY_FOLDER || 'drivelinker-evidence')
    .trim()
    .replace(/^\/+|\/+$/g, '') || 'drivelinker-evidence';

  if (isPlaceholder(cloudName) || isPlaceholder(apiKey) || isPlaceholder(apiSecret)) {
    return null;
  }

  return { cloudName, apiKey, apiSecret, baseFolder };
}

/**
 * Trả về true nếu hệ thống đã cấu hình đầy đủ khóa Cloudinary hợp lệ.
 */
export function isCloudinaryConfigured(): boolean {
  return getCloudinaryConfig() !== null;
}

/**
 * Tạo chữ ký SHA-1 chuẩn Cloudinary Upload API (không cần cài thêm SDK ngoài).
 * Các tham số được sắp xếp theo bảng chữ cái a-z, nối dạng `k=v&...` rồi cộng `apiSecret`.
 */
export function buildCloudinarySignature(
  params: Record<string, string | number>,
  apiSecret: string
): string {
  const serialized = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && String(params[k]) !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');

  return crypto
    .createHash('sha1')
    .update(`${serialized}${apiSecret}`)
    .digest('hex');
}

function sanitizePublicId(rawFileName: string): string {
  const withoutExt = rawFileName.replace(/\.[a-zA-Z0-9]+$/, '');
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 110);
  const suffix = Date.now().toString(36).slice(-5);
  return `${cleaned || 'evidence'}_${suffix}`;
}

/**
 * Đẩy ảnh bằng chứng AI lên Cloudinary theo thư mục riêng từng doanh nghiệp và mức cảnh báo:
 * `<CLOUDINARY_FOLDER>/org_<organizationId>/<CanhBaoDo|CanhBaoCam|CanhBaoVang|Unknown>/<public_id>`
 *
 * Trả về `null` nếu chưa cấu hình hoặc Cloudinary tạm lỗi để EvidenceService tự fallback sang DB.
 */
export async function uploadEvidenceToCloudinary(params: {
  base64Payload: string;
  mimeType: string;
  organizationId: number;
  folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown';
  fileName: string;
}): Promise<CloudinaryUploadResult | null> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;

  const targetFolder = `${cfg.baseFolder}/org_${params.organizationId}/${params.folder}`;
  const publicId = sanitizePublicId(params.fileName);
  const timestamp = Math.floor(Date.now() / 1000);

  const signParams = {
    folder: targetFolder,
    public_id: publicId,
    timestamp,
  };
  const signature = buildCloudinarySignature(signParams, cfg.apiSecret);

  const form = new FormData();
  form.append('file', `data:${params.mimeType};base64,${params.base64Payload}`);
  form.append('api_key', cfg.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', targetFolder);
  form.append('public_id', publicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(
        `[Cloudinary] Upload thất bại (HTTP ${res.status}): ${errText.slice(0, 240)}`
      );
      return null;
    }

    const json = (await res.json()) as {
      secure_url?: string;
      public_id?: string;
      bytes?: number;
    };

    if (!json?.secure_url) {
      console.warn('[Cloudinary] Phản hồi không chứa secure_url.');
      return null;
    }

    return {
      secureUrl: json.secure_url,
      publicId: json.public_id || `${targetFolder}/${publicId}`,
      bytes: typeof json.bytes === 'number' ? json.bytes : 0,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Cloudinary] Lỗi kết nối khi upload ảnh bằng chứng: ${msg}`);
    return null;
  }
}

const DATA_URL_IMAGE_REGEX = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Helper upload tổng quát cho ảnh dạng Data URL (chữ ký điện tử hợp đồng, ảnh biên bản thu hồi xe...).
 * Giới hạn 5MB/ảnh, sử dụng cùng cấu hình CLOUDINARY_* sẵn có, trả về null nếu chưa cấu hình hoặc lỗi tạm thời.
 */
export async function uploadImageDataUrlToCloudinary(params: {
  dataUrl: string;
  organizationId: number;
  subFolder: string;
  fileName: string;
}): Promise<CloudinaryUploadResult | null> {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;

  const raw = String(params.dataUrl || '').trim();
  const match = DATA_URL_IMAGE_REGEX.exec(raw);
  if (!match) return null;

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Payload = match[2].replace(/\s+/g, '');
  const estimatedBytes = Math.floor((base64Payload.length * 3) / 4);
  if (estimatedBytes <= 0 || estimatedBytes > 5 * 1024 * 1024) {
    return null;
  }

  const cleanSub = params.subFolder
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Misc';
  const targetFolder = `${cfg.baseFolder}/org_${params.organizationId}/${cleanSub}`;
  const publicId = sanitizePublicId(params.fileName);
  const timestamp = Math.floor(Date.now() / 1000);

  const signature = buildCloudinarySignature(
    { folder: targetFolder, public_id: publicId, timestamp },
    cfg.apiSecret
  );

  const form = new FormData();
  form.append('file', `data:${mimeType};base64,${base64Payload}`);
  form.append('api_key', cfg.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', targetFolder);
  form.append('public_id', publicId);
  form.append('signature', signature);

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[Cloudinary] Upload ${cleanSub} thất bại (HTTP ${res.status}): ${errText.slice(0, 240)}`);
      return null;
    }

    const json = (await res.json()) as {
      secure_url?: string;
      public_id?: string;
      bytes?: number;
    };

    if (!json?.secure_url) return null;

    return {
      secureUrl: json.secure_url,
      publicId: json.public_id || `${targetFolder}/${publicId}`,
      bytes: typeof json.bytes === 'number' ? json.bytes : estimatedBytes,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Cloudinary] Lỗi kết nối khi upload ${cleanSub}: ${msg}`);
    return null;
  }
}
