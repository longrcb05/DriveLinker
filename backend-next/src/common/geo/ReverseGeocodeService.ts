/**
 * @file ReverseGeocodeService.ts
 * @description Dịch vụ chuyển đổi tọa độ GPS (lat, lng) sang địa chỉ vị trí thực tế tiếng Việt
 * phía Backend với bộ nhớ đệm theo ô lưới ~11m (4 chữ số thập phân) và tính khoảng cách Haversine.
 */

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAIL_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;
const MIN_REQUEST_INTERVAL_MS = 1100;
const FETCH_TIMEOUT_MS = 3500;

interface CacheEntry {
  address: string;
  expiresAt: number;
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

const memoryCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<string | null>>();
let lastRequestSentAt = 0;
let queueTail: Promise<void> = Promise.resolve();

export function isValidGpsCoord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function getCoordGridKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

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
    addr?.city_district ||
    ''
  ).trim();

  const city = (
    addr?.city ||
    addr?.state ||
    addr?.province ||
    addr?.county ||
    ''
  ).trim();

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

export class ReverseGeocodeService {
  public static getCached(lat: number, lng: number): string | null {
    if (!isValidGpsCoord(lat, lng)) return null;
    const key = getCoordGridKey(lat, lng);
    const entry = memoryCache.get(key);
    if (entry && entry.expiresAt > Date.now() && entry.address) {
      return entry.address;
    }
    return null;
  }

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
        const waitMs = MIN_REQUEST_INTERVAL_MS - (Date.now() - lastRequestSentAt);
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        lastRequestSentAt = Date.now();

        let resolvedAddress = '';
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

        try {
          const url =
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}` +
            `&lon=${encodeURIComponent(lng.toFixed(6))}&addressdetails=1&zoom=18&accept-language=vi`;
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
