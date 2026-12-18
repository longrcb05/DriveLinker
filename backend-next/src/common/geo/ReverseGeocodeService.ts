/**
 * @file ReverseGeocodeService.ts
 * @description Dịch vụ chuyển đổi tọa độ GPS (lat, lng) sang địa chỉ vị trí thực tế tiếng Việt
 * phía Backend với bộ nhớ đệm theo ô lưới ~11m (4 chữ số thập phân) và tính khoảng cách Haversine.
 */

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAIL_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const MIN_ARCGIS_INTERVAL_MS = 220;
const MIN_NOMINATIM_INTERVAL_MS = 1100;
const FETCH_TIMEOUT_MS = 4000;

interface CacheEntry {
  address: string;
  expiresAt: number;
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

const memoryCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<string | null>>();
let lastRequestSentAt = 0;
let lastNominatimSentAt = 0;
let queueTail: Promise<void> = Promise.resolve();

/**
 * Kiểm tra cặp tọa độ GPS (latitude, longitude) có nằm trong phạm vi hợp lệ và khác (0, 0) hay không.
 */
export function isValidGpsCoord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

/**
 * Tạo khóa cache theo ô lưới ~11m (làm tròn tọa độ xuống 4 chữ số thập phân) để tái sử dụng địa chỉ O(1).
 */
export function getCoordGridKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

/**
 * Tính khoảng cách đường cong (km) giữa 2 tọa độ GPS trên bề mặt hình cầu Trái Đất bằng công thức Haversine.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatVietnameseAddress(addr?: NominatimAddress, displayName?: string): string {
  const house = (addr?.house_number || '').trim();
  const road = (
    addr?.road ||
    addr?.pedestrian ||
    addr?.residential ||
    addr?.highway ||
    ''
  ).trim();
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

  const resolvedProvince = (
    addr?.state ||
    addr?.province ||
    isoProvince ||
    extractProvinceFromDisplayName(displayName) ||
    ''
  ).trim();

  const rawCity = (addr?.city || '').trim();
  const isCentrallyGovernedCity = /^(Thành phố|TP\.)/i.test(resolvedProvince);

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

export class ReverseGeocodeService {
  /**
   * Lấy địa chỉ đã lưu trong bộ nhớ đệm theo ô lưới ~11m (trả về null nếu chưa có hoặc đã hết TTL).
   */
  public static getCached(lat: number, lng: number): string | null {
    if (!isValidGpsCoord(lat, lng)) return null;
    const key = getCoordGridKey(lat, lng);
    const entry = memoryCache.get(key);
    if (entry && entry.expiresAt > Date.now() && entry.address) {
      return entry.address;
    }
    return null;
  }

  /**
   * Chuyển đổi tọa độ GPS (lat, lng) sang địa chỉ tiếng Việt thực tế (ưu tiên cache -> ArcGIS -> fallback Nominatim).
   */
  public static async resolve(lat: number, lng: number): Promise<string | null> {
    if (!isValidGpsCoord(lat, lng)) return null;
    const key = getCoordGridKey(lat, lng);
    const now = Date.now();
    const cached = memoryCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.address || null;
    }

    const existing = inFlight.get(key);
    if (existing) {
      return existing;
    }

    const promise = new Promise<string | null>((resolvePromise) => {
      queueTail = queueTail.then(async () => {
        const waitMs = MIN_ARCGIS_INTERVAL_MS - (Date.now() - lastRequestSentAt);
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        lastRequestSentAt = Date.now();

        let resolvedAddress = '';

        // 1. Ưu tiên ArcGIS World ReverseGeocode (chính xác 1-2 số nhà trên đúng trục đường Việt Nam)
        {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
          try {
            const arcgisUrl =
              `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode` +
              `?f=pjson&location=${encodeURIComponent(lng.toFixed(6))},${encodeURIComponent(lat.toFixed(6))}` +
              `&distance=100&langCode=VI&featureTypes=PointAddress,StreetAddress,StreetInt,StreetName,POI`;
            const resp = await fetch(arcgisUrl, {
              signal: controller.signal,
              headers: {
                Accept: 'application/json',
                'User-Agent': 'DriveLinker-Telematics/1.0',
              },
            });
            if (resp.ok) {
              const json = (await resp.json()) as { address?: ArcGisAddress; error?: unknown };
              if (!json.error && json.address) {
                resolvedAddress = formatArcGisVietnameseAddress(json.address);
              }
            }
          } catch {
            resolvedAddress = '';
          } finally {
            clearTimeout(timeoutId);
          }
        }

        // 2. Fallback sang Nominatim zoom=17 (mức trục đường chính, tránh node số nhà OSM gắn nhầm ở zoom=18)
        if (!resolvedAddress) {
          const nomWaitMs = MIN_NOMINATIM_INTERVAL_MS - (Date.now() - lastNominatimSentAt);
          if (nomWaitMs > 0) {
            await new Promise((r) => setTimeout(r, nomWaitMs));
          }
          lastNominatimSentAt = Date.now();

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
          try {
            const url =
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}` +
              `&lon=${encodeURIComponent(lng.toFixed(6))}&addressdetails=1&zoom=17&accept-language=vi`;
            const resp = await fetch(url, {
              signal: controller.signal,
              headers: {
                Accept: 'application/json',
                'Accept-Language': 'vi,en;q=0.8',
                'User-Agent': 'DriveLinker-Telematics/1.0',
              },
            });
            if (resp.ok) {
              const json = (await resp.json()) as {
                address?: NominatimAddress;
                display_name?: string;
              };
              resolvedAddress = formatVietnameseAddress(json.address, json.display_name);
            }
          } catch {
            resolvedAddress = '';
          } finally {
            clearTimeout(timeoutId);
          }
        }

        if (memoryCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = memoryCache.keys().next().value;
          if (oldestKey) memoryCache.delete(oldestKey);
        }

        memoryCache.set(key, {
          address: resolvedAddress,
          expiresAt: Date.now() + (resolvedAddress ? CACHE_TTL_MS : FAIL_TTL_MS),
        });

        inFlight.delete(key);
        resolvePromise(resolvedAddress || null);
      });
    });

    inFlight.set(key, promise);
    return promise;
  }
}

export default ReverseGeocodeService;
