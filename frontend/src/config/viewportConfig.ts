/**
 * @file viewportConfig.ts
 * @description Cấu hình tự động co giãn giao diện theo kích thước màn hình (Auto-Responsive Viewport Scaling).
 *
 * Nguyên lý hoạt động chuẩn Web hiện đại (không dùng `transform: scale()` để tránh lệch tọa độ bản đồ Leaflet & modal):
 * - Toàn bộ hệ thống dùng Tailwind (`rem`), nên khi điều chỉnh tỷ lệ `font-size` (%) trên thẻ gốc `<html>`
 *   theo cả chiều rộng (width) lẫn chiều cao (height) của màn hình, toàn bộ chữ, thẻ KPI, khoảng cách,
 *   sidebar và biểu đồ sẽ đồng bộ phóng to trên màn hình lớn (FHD/2K/4K) hoặc thu gọn trên laptop nhỏ (HD/1366px).
 * - Dùng đơn vị `%` (thay vì `px` cứng) và giới hạn tỷ lệ `max / min <= 1.5` để tuân thủ WCAG 1.4.4
 *   (tôn trọng cài đặt cỡ chữ hệ điều hành và phóng to trình duyệt Ctrl +).
 * - Trên điện thoại (< 768px) luôn giữ 100% để đảm bảo vùng chạm và khả năng đọc tự nhiên.
 */

export type ViewportTier =
  | 'mobile'
  | 'tablet'
  | 'laptop-sm'
  | 'desktop'
  | 'desktop-lg'
  | 'desktop-xl';

export interface ViewportScaleConfig {
  /** Kích thước màn hình chuẩn làm gốc (scale = 1.00 = 100% = 16px) */
  designWidth: number;
  designHeight: number;
  /** Giới hạn tỷ lệ thu nhỏ / phóng to trên Desktop (>= 1024px) */
  desktopMinScale: number;
  desktopMaxScale: number;
  /** Giới hạn tỷ lệ trên Tablet (768px - 1023px) */
  tabletMinScale: number;
  tabletMaxScale: number;
  /** Tỷ lệ mặc định trên Mobile (< 768px): giữ nguyên 1.0 để dễ đọc & chạm */
  mobileScale: number;
  /** Độ rộng sidebar (tính bằng rem — tự co giãn theo root font-size) */
  sidebarWidthRem: number;
  /** Độ rộng tối đa vùng nội dung trang quản trị (tính bằng rem) */
  pageMaxWidthRem: number;
  /** Bật/tắt cơ chế tự động co giãn toàn cục */
  enabled: boolean;
}

export const VIEWPORT_SCALE_CONFIG: ViewportScaleConfig = {
  designWidth: 1536,
  designHeight: 864,
  desktopMinScale: 0.88,
  desktopMaxScale: 1.12,
  tabletMinScale: 0.94,
  tabletMaxScale: 1.0,
  mobileScale: 1.0,
  sidebarWidthRem: 16.25, // 260px tại scale 1.0, tự thu/phóng nhẹ đồng bộ theo màn hình
  pageMaxWidthRem: 118,
  enabled: true,
};

export interface ComputedViewportMetrics {
  width: number;
  height: number;
  scale: number;
  tier: ViewportTier;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function resolveViewportTier(width: number): ViewportTier {
  if (width < 768) return 'mobile';
  if (width < 1024) return 'tablet';
  if (width <= 1366) return 'laptop-sm';
  if (width <= 1680) return 'desktop';
  if (width <= 2048) return 'desktop-lg';
  return 'desktop-xl';
}

/**
 * Tính tỷ lệ thu/phóng tối ưu theo cả chiều rộng & chiều cao cửa sổ hiển thị:
 * - 1280×720 / 1366×768 (Laptop nhỏ): ~0.88 – 0.90 (tự thu gọn, tránh tràn khung)
 * - 1440×900 / 1536×864 (Laptop chuẩn): ~0.95 – 1.00 (giữ nguyên tỷ lệ gốc)
 * - 1920×1080 (Màn hình rời FHD): ~1.06 – 1.08 (phóng nhẹ tinh gọn, nhường không gian cho bản đồ & bảng)
 * - 2560×1440 / 4K (Màn hình lớn): tối đa 1.12 (cân đối, không bị phóng quá khổ)
 */
export function computeViewportMetrics(
  width: number,
  height: number,
  config: ViewportScaleConfig = VIEWPORT_SCALE_CONFIG
): ComputedViewportMetrics {
  const safeW = Math.max(320, Math.round(width || 1536));
  const safeH = Math.max(480, Math.round(height || 864));
  const tier = resolveViewportTier(safeW);

  if (!config.enabled) {
    return { width: safeW, height: safeH, scale: 1, tier };
  }

  if (tier === 'mobile') {
    return { width: safeW, height: safeH, scale: config.mobileScale, tier };
  }

  if (tier === 'tablet') {
    const rawTablet = clamp(safeW / 1024, config.tabletMinScale, config.tabletMaxScale);
    return {
      width: safeW,
      height: safeH,
      scale: Number(rawTablet.toFixed(3)),
      tier,
    };
  }

  const widthRatio = safeW / config.designWidth;
  const heightRatio = safeH / config.designHeight;
  // Kết hợp cả 2 trục (ưu tiên trục nhỏ hơn 70% + chiều rộng 30%) để không tràn dọc trên màn rộng-thấp
  const minAxis = Math.min(widthRatio, heightRatio);
  const blended = minAxis * 0.7 + widthRatio * 0.3;

  // Khi mở rộng hơn màn gốc (> 1.0), tăng rất nhẹ (hệ số 0.32, trần 1.12) để giữ giao diện sắc gọn trên màn hình lớn
  const eased = blended > 1 ? 1 + (blended - 1) * 0.32 : blended;
  const scale = clamp(eased, config.desktopMinScale, config.desktopMaxScale);

  return {
    width: safeW,
    height: safeH,
    scale: Number(scale.toFixed(3)),
    tier,
  };
}

/**
 * Áp dụng tỷ lệ co giãn và biến CSS lên thẻ gốc `<html>`.
 */
export function applyViewportMetrics(
  config: ViewportScaleConfig = VIEWPORT_SCALE_CONFIG
): ComputedViewportMetrics | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const metrics = computeViewportMetrics(width, height, config);
  const root = document.documentElement;

  root.style.fontSize = `${(metrics.scale * 100).toFixed(2)}%`;
  root.style.setProperty('--dl-scale', String(metrics.scale));
  root.style.setProperty('--dl-viewport-w', `${metrics.width}px`);
  root.style.setProperty('--dl-viewport-h', `${metrics.height}px`);
  root.style.setProperty('--dl-sidebar-width', `${config.sidebarWidthRem}rem`);
  root.style.setProperty('--dl-page-max-width', `${config.pageMaxWidthRem}rem`);
  root.dataset.viewportTier = metrics.tier;

  return metrics;
}

/**
 * Khởi chạy bộ lắng nghe thay đổi kích thước màn hình (resize / orientationchange / visualViewport)
 * với cơ chế gộp khung hình `requestAnimationFrame` để mượt 60 FPS và không gây giật layout.
 */
export function initResponsiveViewport(
  config: ViewportScaleConfig = VIEWPORT_SCALE_CONFIG
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }

  applyViewportMetrics(config);

  let rafId: number | null = null;
  const scheduleUpdate = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      applyViewportMetrics(config);
    });
  };

  window.addEventListener('resize', scheduleUpdate, { passive: true });
  window.addEventListener('orientationchange', scheduleUpdate, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleUpdate, { passive: true });

  return () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
    }
    window.removeEventListener('resize', scheduleUpdate);
    window.removeEventListener('orientationchange', scheduleUpdate);
    window.visualViewport?.removeEventListener('resize', scheduleUpdate);
  };
}

export default VIEWPORT_SCALE_CONFIG;
