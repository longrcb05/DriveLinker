/**
 * @file mobileCameraEngine.ts
 * @description Thuật toán thích ứng Web Mobile cho hệ thống giám sát tài xế DriveLinker AI:
 * 1. Aspect-Preserving Center-Crop: Chống méo tỷ lệ khung hình dọc (Portrait 9:16 / 3:4) trên điện thoại
 *    khi chuyển đổi về khung 4:3 gửi lên AI, bảo toàn chính xác chỉ số EAR / MAR / Pitch.
 * 2. Adaptive Bitrate / Framerate Controller (EMA RTT + Hysteresis): Tự động điều chỉnh độ phân giải,
 *    chất lượng JPEG và chu kỳ gửi theo tốc độ mạng 4G/5G/3G/Wi-Fi thực tế.
 * 3. Constraint Fallback Cascade cho iOS Safari & Android Chrome: Tránh lỗi OverconstrainedError.
 * 4. Screen Wake Lock + Haptic Vibration + Exponential Backoff Reconnect cho môi trường di động.
 */

export type AdaptiveTier = 'HIGH' | 'MEDIUM' | 'LOW';

export interface AdaptiveStreamProfile {
  tier: AdaptiveTier;
  width: number;
  height: number;
  jpegQuality: number;
  intervalMs: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface MobileEnvInfo {
  isMobile: boolean;
  isIOS: boolean;
  isTouch: boolean;
  effectiveNetwork: string;
  saveData: boolean;
}

interface NetworkInformationLike {
  effectiveType?: string;
  saveData?: boolean;
}

interface NavigatorWithConnection extends Navigator {
  connection?: NetworkInformationLike;
  mozConnection?: NetworkInformationLike;
  webkitConnection?: NetworkInformationLike;
}

export interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

const STREAM_PROFILES: Record<AdaptiveTier, AdaptiveStreamProfile> = {
  // Giữ nguyên độ phân giải gốc 640x480 giống 100% Localhost (Config.FRAME_WIDTH=640, FRAME_HEIGHT=480)
  // trên mọi mức mạng để MediaPipe/YOLO nhận diện chính xác tuyệt đối như bản localhost (chỉ điều chỉnh chất lượng JPEG/nhịp gửi).
  HIGH: {
    tier: 'HIGH',
    width: 640,
    height: 480,
    jpegQuality: 0.9,
    intervalMs: 33,
  },
  MEDIUM: {
    tier: 'MEDIUM',
    width: 640,
    height: 480,
    jpegQuality: 0.85,
    intervalMs: 45,
  },
  LOW: {
    tier: 'LOW',
    width: 640,
    height: 480,
    jpegQuality: 0.78,
    intervalMs: 70,
  },
};

export function detectMobileEnvironment(): MobileEnvInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isMobile: false,
      isIOS: false,
      isTouch: false,
      effectiveNetwork: '4g',
      saveData: false,
    };
  }

  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isTouch = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
  const isSmallViewport = window.matchMedia('(max-width: 1023px)').matches;
  const isMobile = isIOS || isAndroid || (isTouch && isSmallViewport);

  const navExt = navigator as NavigatorWithConnection;
  const conn = navExt.connection || navExt.mozConnection || navExt.webkitConnection;

  return {
    isMobile,
    isIOS,
    isTouch,
    effectiveNetwork: conn?.effectiveType || '4g',
    saveData: Boolean(conn?.saveData),
  };
}

/**
 * Thuật toán cắt trung tâm bảo toàn tỷ lệ (Aspect-Preserving Center-Crop):
 * Khi điện thoại cầm dọc (VD 480x640 hoặc 720x1280) mà vẽ thẳng vào canvas 640x480 sẽ làm
 * dẹt mắt/miệng (sai lệch EAR/MAR). Hàm này tính vùng cắt trung tâm khớp đúng tỷ lệ khung đích
 * để khuôn mặt tài xế luôn giữ nguyên tỷ lệ hình học thật 1:1.
 */
export function computeAspectPreservingCrop(
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number
): CropRect {
  if (srcWidth <= 0 || srcHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return { sx: 0, sy: 0, sw: Math.max(1, srcWidth), sh: Math.max(1, srcHeight) };
  }

  const srcRatio = srcWidth / srcHeight;
  const targetRatio = targetWidth / targetHeight;

  if (Math.abs(srcRatio - targetRatio) < 0.01) {
    return { sx: 0, sy: 0, sw: srcWidth, sh: srcHeight };
  }

  if (srcRatio > targetRatio) {
    // Nguồn rộng hơn đích -> cắt đều 2 bên trái/phải
    const sw = Math.round(srcHeight * targetRatio);
    const sx = Math.round((srcWidth - sw) / 2);
    return { sx, sy: 0, sw, sh: srcHeight };
  }

  // Nguồn cao hơn đích (điện thoại cầm dọc Portrait) -> cắt đúng tâm 50% để khớp tuyệt đối 0px với CSS object-cover object-center
  const sh = Math.round(srcWidth / targetRatio);
  const sy = Math.max(0, Math.round((srcHeight - sh) / 2));
  return { sx: 0, sy, sw: srcWidth, sh };
}

/**
 * Quy đổi tọa độ bounding box khuôn mặt từ khung hình đã nén (VD 480x360 hoặc 384x288)
 * về tọa độ canvas hiển thị chuẩn (640x480) để vẽ khung chữ L chính xác tuyệt đối.
 */
export function scaleFaceBoxToDisplay(
  box: [number, number, number, number] | null,
  sentWidth: number,
  sentHeight: number,
  displayWidth: number,
  displayHeight: number
): [number, number, number, number] | null {
  if (!box || box.length !== 4 || sentWidth <= 0 || sentHeight <= 0) return box;
  if (sentWidth === displayWidth && sentHeight === displayHeight) return box;

  const scaleX = displayWidth / sentWidth;
  const scaleY = displayHeight / sentHeight;
  return [
    Math.round(box[0] * scaleX),
    Math.round(box[1] * scaleY),
    Math.round(box[2] * scaleX),
    Math.round(box[3] * scaleY),
  ];
}

/**
 * Bộ điều khiển thích ứng băng thông & độ trễ theo thuật toán EMA RTT + Hysteresis:
 * - Tự động hạ độ phân giải & chất lượng JPEG khi mạng di động chậm (RTT cao), giúp tránh treo khung.
 * - Tự động nâng lại khi mạng ổn định trở lại (yêu cầu nhiều frame tốt liên tiếp để tránh dao động).
 */
export class MobileAdaptiveController {
  private env: MobileEnvInfo;
  private currentTier: AdaptiveTier;
  private emaRttMs: number;
  private slowStreak = 0;
  private fastStreak = 0;

  constructor(env?: MobileEnvInfo) {
    this.env = env || detectMobileEnvironment();
    if (this.env.saveData || this.env.effectiveNetwork === '2g' || this.env.effectiveNetwork === 'slow-2g') {
      this.currentTier = 'LOW';
    } else if (this.env.isMobile || this.env.effectiveNetwork === '3g') {
      this.currentTier = 'MEDIUM';
    } else {
      this.currentTier = 'HIGH';
    }
    this.emaRttMs = this.currentTier === 'HIGH' ? 140 : this.currentTier === 'MEDIUM' ? 240 : 420;
  }

  getProfile(): AdaptiveStreamProfile {
    return STREAM_PROFILES[this.currentTier];
  }

  getAverageRttMs(): number {
    return Math.round(this.emaRttMs);
  }

  recordFrameRtt(rttMs: number): AdaptiveStreamProfile {
    const clamped = Math.max(20, Math.min(5000, rttMs));
    this.emaRttMs = 0.75 * this.emaRttMs + 0.25 * clamped;

    if (this.emaRttMs > 460) {
      this.slowStreak += 1;
      this.fastStreak = 0;
      if (this.slowStreak >= 3) {
        if (this.currentTier === 'HIGH') this.currentTier = 'MEDIUM';
        else if (this.currentTier === 'MEDIUM') this.currentTier = 'LOW';
        this.slowStreak = 0;
      }
    } else if (this.emaRttMs > 280 && this.currentTier === 'HIGH') {
      this.slowStreak += 1;
      this.fastStreak = 0;
      if (this.slowStreak >= 4) {
        this.currentTier = 'MEDIUM';
        this.slowStreak = 0;
      }
    } else if (this.emaRttMs < 190) {
      this.fastStreak += 1;
      this.slowStreak = 0;
      // Chỉ nâng cấp bậc sau 12 khung hình liên tiếp ổn định (Hysteresis chống giật)
      if (this.fastStreak >= 12) {
        if (this.currentTier === 'LOW') {
          this.currentTier = 'MEDIUM';
        } else if (this.currentTier === 'MEDIUM' && !this.env.saveData) {
          this.currentTier = 'HIGH';
        }
        this.fastStreak = 0;
      }
    } else {
      this.slowStreak = 0;
      this.fastStreak = 0;
    }

    return STREAM_PROFILES[this.currentTier];
  }

  reset(): void {
    this.slowStreak = 0;
    this.fastStreak = 0;
  }
}

/**
 * Tính thời gian chờ tự kết nối lại WebSocket theo Exponential Backoff (1s -> 2s -> 4s -> 8s).
 */
export function computeReconnectDelayMs(attempt: number): number {
  const base = Math.min(8000, 1000 * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.round(Math.random() * 350);
  return base + jitter;
}

/**
 * Mở Camera đa tầng fallback tương thích iOS Safari, Android Chrome & Desktop:
 * Tránh lỗi OverconstrainedError khi thiết bị di động không hỗ trợ chính xác độ phân giải yêu cầu.
 */
export async function openAdaptiveCameraStream(
  facingMode: 'user' | 'environment',
  profile: AdaptiveStreamProfile
): Promise<MediaStream> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new Error(
      'Trình duyệt không hỗ trợ mở Camera (cần truy cập qua kết nối bảo mật HTTPS trên điện thoại).'
    );
  }

  const attempts: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: { ideal: facingMode },
        // Luôn mở luồng camera hiển thị sắc nét (640x480); canvas gửi AI tự thu gọn theo profile để upload siêu nhanh
        width: { ideal: Math.max(640, profile.width) },
        height: { ideal: Math.max(480, profile.height) },
        frameRate: { ideal: 24, max: 30 },
      },
      audio: false,
    },
    {
      video: {
        facingMode,
      },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];

  let lastError: unknown = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err: unknown) {
      lastError = err;
      const errName = err instanceof DOMException ? err.name : '';
      // Nếu người dùng từ chối quyền Camera thì dừng ngay, không lặp thử tiếp
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        throw err;
      }
    }
  }
  throw lastError || new Error('Không thể khởi tạo Camera trên thiết bị này.');
}

/**
 * Giữ màn hình điện thoại luôn sáng khi gắn trên taplo xe (Screen Wake Lock API).
 */
export async function acquireScreenWakeLock(): Promise<WakeLockSentinelLike | null> {
  try {
    if ('wakeLock' in navigator && typeof navigator.wakeLock?.request === 'function') {
      return await navigator.wakeLock.request('screen');
    }
  } catch {
    // Bỏ qua nếu trình duyệt không hỗ trợ hoặc tiết kiệm pin từ chối
  }
  return null;
}

export async function releaseScreenWakeLock(sentinel: WakeLockSentinelLike | null): Promise<void> {
  if (!sentinel || sentinel.released) return;
  try {
    await sentinel.release();
  } catch {
    // Bỏ qua
  }
}

/**
 * Rung phản hồi xúc giác trên điện thoại (Android Chrome / Mobile Web) khi có cảnh báo nguy hiểm.
 */
export function triggerMobileHapticAlert(
  level: 'EMERGENCY' | 'ORANGE' | 'FACE_MISSING' | 'YAWN',
  lastVibrateAtRef: { current: number }
): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  const now = Date.now();
  const cooldown = level === 'EMERGENCY' ? 1800 : 3500;
  if (now - lastVibrateAtRef.current < cooldown) return;
  lastVibrateAtRef.current = now;

  try {
    if (level === 'EMERGENCY') {
      navigator.vibrate([280, 120, 280, 120, 420]);
    } else if (level === 'ORANGE' || level === 'FACE_MISSING') {
      navigator.vibrate([200, 100, 200]);
    } else {
      navigator.vibrate(150);
    }
  } catch {
    // Bỏ qua nếu thiết bị chặn rung
  }
}
