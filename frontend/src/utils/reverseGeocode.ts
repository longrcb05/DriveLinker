/**
 * @file reverseGeocode.ts
 * @description Chuyển đổi tọa độ GPS (vĩ độ, kinh độ) sang địa chỉ thực tế tiếng Việt
 * theo cấu trúc: Số nhà (nếu có), Tên đường, Phường/Xã, Tỉnh/Thành phố.
 * - Tối ưu tài nguyên bằng cache theo ô lưới ~11m (4 chữ số thập phân) trong RAM + localStorage (TTL 24h).
 * - Gộp các yêu cầu trùng lặp đang chạy (in-flight deduplication) và giãn cách gọi API >= 1.1s.
 * - KHÔNG bao giờ hardcode địa chỉ giả lập; luôn giữ nguyên tọa độ gốc cho tầng dữ liệu.
 */

const STORAGE_CACHE_KEY = 'dl_reverse_geocode_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
const FAIL_TTL_MS = 2 * 60 * 1000;        // 2 phút nếu mạng lỗi
const MAX_CACHE_ENTRIES = 200;
const MIN_REQUEST_INTERVAL_MS = 1150;

interface CachedEntry {
  address: string;
  expiresAt: number;
}

const memoryCache = new Map<string, CachedEntry>();
const inFlightRequests = new Map<string, Promise<string | null>>();
let lastRequestSentAt = 0;
let queueTail: Promise<void> = Promise.resolve();
let storageLoaded = false;

export function isValidGpsCoords(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function getCoordGridKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

function hydrateStorageCache(): void {
  if (storageLoaded || typeof window === 'undefined') return;
  storageLoaded = true;
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedEntry>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.address === 'string' && typeof entry.expiresAt === 'number' && entry.expiresAt > now) {
        memoryCache.set(key, entry);
      }
    }
  } catch {
    // Bỏ qua lỗi đọc cache
  }
}

function persistStorageCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const obj: Record<string, CachedEntry> = {};
    const now = Date.now();
    for (const [k, v] of memoryCache.entries()) {
      if (v.address && v.expiresAt > now) {
        obj[k] = v;
      }
    }
    localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(obj));
  } catch {
    // Bỏ qua nếu localStorage đầy
  }
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  residential?: string;
  highway?: string;
  quarter?: string;
  suburb?: string;
  village?: string;
  hamlet?: string;
  town?: string;
  city_district?: string;
  city?: string;
  state?: string;
  province?: string;
  county?: string;
}

function formatVietnameseAddress(addr?: NominatimAddress, displayName?: string): string {
  const house = (addr?.house_number || '').trim();
  const road = (addr?.road || addr?.pedestrian || addr?.residential || addr?.highway || '').trim();
  const street = house && road ? `${house} ${road}` : road || house;

  const ward = (
    addr?.quarter ||
    addr?.suburb ||
    addr?.village ||
    addr?.hamlet ||
    addr?.town ||
    addr?.city_district ||
    ''
  ).trim();

  const city = (addr?.city || addr?.state || addr?.province || addr?.county || '').trim();

  const parts: string[] = [];
  for (const part of [street, ward, city]) {
    if (part && !parts.includes(part)) {
      parts.push(part);
    }
  }

  if (parts.length > 0) {
    return parts.join(', ');
  }

  if (displayName) {
    const fallback = displayName
      .split(',')
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && !/^\d+$/.test(s) && !/^việt nam|vietnam$/i.test(s));
    if (fallback.length > 0) {
      return fallback.slice(0, 4).join(', ');
    }
  }

  return '';
}

export function getCachedReverseAddress(lat: number, lng: number): string | null {
  if (!isValidGpsCoords(lat, lng)) return null;
  hydrateStorageCache();
  const key = getCoordGridKey(lat, lng);
  const entry = memoryCache.get(key);
  if (entry && entry.expiresAt > Date.now() && entry.address) {
    return entry.address;
  }
  return null;
}

export async function reverseGeocodeVietnamese(lat: number, lng: number): Promise<string | null> {
  if (!isValidGpsCoords(lat, lng)) return null;
  hydrateStorageCache();

  const key = getCoordGridKey(lat, lng);
  const cached = memoryCache.get(key);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return cached.address || null;
  }

  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing;
  }

  const promise = new Promise<string | null>((resolve) => {
    queueTail = queueTail.then(async () => {
      const waitMs = MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestSentAt);
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      lastRequestSentAt = Date.now();

      let resolvedAddress = '';
      try {
        const url =
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}` +
          `&lon=${encodeURIComponent(lng.toFixed(6))}&addressdetails=1&zoom=18&accept-language=vi`;
        const resp = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'Accept-Language': 'vi,en;q=0.8',
          },
        });
        if (resp.ok) {
          const json = (await resp.json()) as { address?: NominatimAddress; display_name?: string };
          resolvedAddress = formatVietnameseAddress(json.address, json.display_name);
        }
      } catch {
        resolvedAddress = '';
      }

      if (memoryCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = memoryCache.keys().next().value;
        if (firstKey) memoryCache.delete(firstKey);
      }

      memoryCache.set(key, {
        address: resolvedAddress,
        expiresAt: Date.now() + (resolvedAddress ? CACHE_TTL_MS : FAIL_TTL_MS),
      });
      if (resolvedAddress) {
        persistStorageCache();
      }

      inFlightRequests.delete(key);
      resolve(resolvedAddress || null);
    });
  });

  inFlightRequests.set(key, promise);
  return promise;
}
