/**
 * @file reverseGeocode.ts
 * @description Chuyển đổi tọa độ GPS (vĩ độ, kinh độ) sang địa chỉ thực tế tiếng Việt
 * theo cấu trúc: Số nhà (nếu có), Tên đường, Phường/Xã, Tỉnh/Thành phố.
 * - Tối ưu tài nguyên bằng cache theo ô lưới ~11m (4 chữ số thập phân) trong RAM + localStorage (TTL 24h).
 * - Gộp các yêu cầu trùng lặp đang chạy (in-flight deduplication) và giãn cách gọi API >= 1.1s.
 * - KHÔNG bao giờ hardcode địa chỉ giả lập; luôn giữ nguyên tọa độ gốc cho tầng dữ liệu.
 */

const STORAGE_CACHE_KEY = 'dl_reverse_geocode_cache_v3';
const LEGACY_STORAGE_CACHE_KEYS = ['dl_reverse_geocode_cache_v1', 'dl_reverse_geocode_cache_v2'];
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
const FAIL_TTL_MS = 2 * 60 * 1000;        // 2 phút nếu mạng lỗi
const MAX_CACHE_ENTRIES = 200;
const MIN_ARCGIS_INTERVAL_MS = 220;
const MIN_NOMINATIM_INTERVAL_MS = 1150;

interface CachedEntry {
  address: string;
  expiresAt: number;
}

const memoryCache = new Map<string, CachedEntry>();
const inFlightRequests = new Map<string, Promise<string | null>>();
let lastRequestSentAt = 0;
let lastNominatimSentAt = 0;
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
    // Xóa cache v1/v2 cũ từng lưu số nhà lỗi từ OSM zoom=18 (VD: 71 Lê Thiết Hùng / Hội An)
    for (const oldKey of LEGACY_STORAGE_CACHE_KEYS) {
      localStorage.removeItem(oldKey);
    }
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

interface ArcGisAddress {
  Address?: string;
  ShortLabel?: string;
  Match_addr?: string;
  PlaceName?: string;
  Neighborhood?: string;
  District?: string;
  City?: string;
  Subregion?: string;
  Region?: string;
}

function formatArcGisVietnameseAddress(addr?: ArcGisAddress): string {
  if (!addr) return '';
  const street = (addr.Address || addr.ShortLabel || addr.PlaceName || '').trim();
  const wardOrCity = (addr.City || addr.District || addr.Neighborhood || '').trim();
  const region = (addr.Region || addr.Subregion || '').trim();

  const parts: string[] = [];
  for (const part of [street, wardOrCity, region]) {
    if (part && !parts.some((p) => p.toLowerCase() === part.toLowerCase())) {
      parts.push(part);
    }
  }
  if (parts.length > 0) return parts.join(', ');

  if (addr.Match_addr) {
    return addr.Match_addr.split(',')
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && !/^\d{5,6}$/.test(s) && !/^VNM|Việt Nam|Vietnam$/i.test(s))
      .slice(0, 4)
      .join(', ');
  }
  return '';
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
  district?: string;
  city?: string;
  state?: string;
  province?: string;
  county?: string;
  'ISO3166-2-lvl4'?: string;
}

const VN_ISO_PROVINCE_MAP: Record<string, string> = {
  'VN-DN': 'Thành phố Đà Nẵng',
  'VN-HN': 'Thành phố Hà Nội',
  'VN-SG': 'Thành phố Hồ Chí Minh',
  'VN-HP': 'Thành phố Hải Phòng',
  'VN-CT': 'Thành phố Cần Thơ',
  'VN-26': 'Thành phố Huế',
  'VN-27': 'Tỉnh Quảng Nam',
  'VN-29': 'Tỉnh Quảng Ngãi',
  'VN-31': 'Tỉnh Bình Định',
  'VN-34': 'Tỉnh Khánh Hòa',
  'VN-35': 'Tỉnh Lâm Đồng',
  'VN-39': 'Tỉnh Đồng Nai',
  'VN-43': 'Tỉnh Bà Rịa - Vũng Tàu',
  'VN-57': 'Tỉnh Bình Dương',
  'VN-25': 'Tỉnh Quảng Trị',
  'VN-24': 'Tỉnh Quảng Bình',
  'VN-22': 'Tỉnh Nghệ An',
  'VN-21': 'Tỉnh Thanh Hóa',
  'VN-13': 'Tỉnh Quảng Ninh',
  'VN-56': 'Tỉnh Bắc Ninh',
};

function extractProvinceFromDisplayName(displayName?: string): string {
  if (!displayName) return '';
  const tokens = displayName
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i];
    if (/^(Thành phố|TP\.|Tỉnh)\s+/i.test(t)) {
      return t;
    }
  }
  return '';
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
    ''
  ).trim();

  const district = (addr?.city_district || addr?.district || addr?.county || '').trim();
  const isoCode = (addr?.['ISO3166-2-lvl4'] || '').trim().toUpperCase();
  const isoProvince = isoCode ? VN_ISO_PROVINCE_MAP[isoCode] || '' : '';

  // Ưu tiên tỉnh/thành phố trực thuộc TW từ state/province, ISO3166-2-lvl4 hoặc display_name
  // để tránh lỗi ranh giới OSM gắn nhầm addr.city (VD: Phường Hòa Xuân VN-DN bị gán "Hội An").
  const resolvedProvince = (
    addr?.state ||
    addr?.province ||
    isoProvince ||
    extractProvinceFromDisplayName(displayName) ||
    ''
  ).trim();

  const rawCity = (addr?.city || '').trim();
  const isCentrallyGovernedCity = /^(Thành phố|TP\.)/i.test(resolvedProvince);

  // Chỉ giữ rawCity nếu không có tỉnh/thành phố chuẩn, hoặc rawCity là thành phố thuộc tỉnh (Tỉnh ...)
  const locality = resolvedProvince || rawCity;
  const subCity =
    rawCity &&
    locality &&
    !isCentrallyGovernedCity &&
    rawCity.toLowerCase() !== locality.toLowerCase()
      ? rawCity
      : '';

  const parts: string[] = [];
  for (const part of [street, ward, district, subCity, locality]) {
    if (part && !parts.some((p) => p.toLowerCase() === part.toLowerCase())) {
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
      const waitMs = MIN_ARCGIS_INTERVAL_MS - (Date.now() - lastRequestSentAt);
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      lastRequestSentAt = Date.now();

      let resolvedAddress = '';

      // 1. Ưu tiên ArcGIS World ReverseGeocode (dữ liệu số nhà & tên đường Việt Nam chính xác 1-2 số nhà, miễn phí)
      try {
        const arcgisUrl =
          `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode` +
          `?f=pjson&location=${encodeURIComponent(lng.toFixed(6))},${encodeURIComponent(lat.toFixed(6))}` +
          `&distance=100&langCode=VI&featureTypes=PointAddress,StreetAddress,StreetInt,StreetName,POI`;
        const resp = await fetch(arcgisUrl, {
          headers: { Accept: 'application/json' },
        });
        if (resp.ok) {
          const json = (await resp.json()) as { address?: ArcGisAddress; error?: unknown };
          if (!json.error && json.address) {
            resolvedAddress = formatArcGisVietnameseAddress(json.address);
          }
        }
      } catch {
        resolvedAddress = '';
      }

      // 2. Fallback sang Nominatim zoom=17 (mức trục đường chính, tránh các node số nhà OSM gắn nhầm ở zoom=18)
      if (!resolvedAddress) {
        const nomWaitMs = MIN_NOMINATIM_INTERVAL_MS - (Date.now() - lastNominatimSentAt);
        if (nomWaitMs > 0) {
          await new Promise((r) => setTimeout(r, nomWaitMs));
        }
        lastNominatimSentAt = Date.now();
        try {
          const url =
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}` +
            `&lon=${encodeURIComponent(lng.toFixed(6))}&addressdetails=1&zoom=17&accept-language=vi`;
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
