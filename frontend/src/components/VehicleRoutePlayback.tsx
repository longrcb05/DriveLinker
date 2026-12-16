/**
 * @file VehicleRoutePlayback.tsx
 * @module Frontend/DMS/RoutePlayback
 * @description Thành phần Xem lại Lộ trình Di chuyển (Journey Playback) cho 1 phương tiện.
 * Hỗ trợ 5 mốc thời gian lưu trạng thái: 1h, 4h, 8h, 24h và Khác (bộ lọc ngày + giờ tùy chỉnh).
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Route, Play, Pause, RotateCcw, SkipBack, SkipForward,
  Calendar, Clock, Gauge, Navigation, MapPin, Loader2,
  AlertCircle, Layers, ChevronDown, ChevronUp, RefreshCw
} from 'lucide-react';
import { useLanguage } from '../context/languageStore';
import { dashboardService, type JourneyPoint } from '../api/dashboardService';
import { hasRealTenantToken, isKnownDemoTenant } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import {
  getCachedReverseAddress,
  getCoordGridKey,
  isValidGpsCoords,
  reverseGeocodeVietnamese,
} from '../utils/reverseGeocode';

export type RouteTimePreset = '1H' | '4H' | '8H' | '24H' | 'CUSTOM';

export interface RoutePlaybackEvidenceHint {
  latitude?: number | null;
  longitude?: number | null;
  speed?: string;
  timestamp?: number;
  mtimeMs?: number;
  time?: string;
  date?: string;
}

export interface RoutePlaybackVehicle {
  id: string;
  backendId?: number;
  tenantId?: string;
  plate: string;
  driver: string;
  model: string;
  lat: number;
  lng: number;
  speed: number;
  historyEvidences?: RoutePlaybackEvidenceHint[];
}

interface NormalizedRoutePoint {
  latitude: number;
  longitude: number;
  speed: number;
  recordedAt: string;
  timestampMs: number;
  location?: string | null;
}

interface StoredRouteFilter {
  preset: RouteTimePreset;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

const FILTER_STORAGE_KEY = 'dl_route_playback_filter_v1';

const PRESET_HOURS: Record<Exclude<RouteTimePreset, 'CUSTOM'>, number> = {
  '1H': 1,
  '4H': 4,
  '8H': 8,
  '24H': 24,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeInput(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatDateTimeDisplay(isoOrMs: string | number, language: 'vi' | 'en'): string {
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '---';
  return d.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

function loadInitialFilter(): StoredRouteFilter {
  const now = new Date();
  const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000);
  const defaults: StoredRouteFilter = {
    preset: '4H',
    startDate: toLocalDateInput(fourHoursAgo),
    startTime: toLocalTimeInput(fourHoursAgo),
    endDate: toLocalDateInput(now),
    endTime: toLocalTimeInput(now),
  };
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredRouteFilter>;
    const validPreset: RouteTimePreset =
      parsed.preset === '1H' ||
      parsed.preset === '4H' ||
      parsed.preset === '8H' ||
      parsed.preset === '24H' ||
      parsed.preset === 'CUSTOM'
        ? parsed.preset
        : '4H';
    return {
      preset: validPreset,
      startDate: parsed.startDate || defaults.startDate,
      startTime: parsed.startTime || defaults.startTime,
      endDate: parsed.endDate || defaults.endDate,
      endTime: parsed.endTime || defaults.endTime,
    };
  } catch {
    return defaults;
  }
}

function buildDemoRoutePoints(
  vehicle: RoutePlaybackVehicle,
  fromMs: number,
  toMs: number
): NormalizedRoutePoint[] {
  const baseLat = isValidGpsCoords(vehicle.lat, vehicle.lng) ? vehicle.lat : 16.054407;
  const baseLng = isValidGpsCoords(vehicle.lat, vehicle.lng) ? vehicle.lng : 108.202167;
  const spanMs = Math.max(5 * 60 * 1000, toMs - fromMs);
  const hours = spanMs / (60 * 60 * 1000);
  const pointCount = Math.min(48, Math.max(12, Math.round(hours * 6)));

  // Tạo chuỗi điểm lộ trình thực tế dọc theo trục đường quanh tọa độ xe (deterministic theo biển số)
  let seed = 0;
  for (let i = 0; i < vehicle.plate.length; i++) {
    seed = (seed * 31 + vehicle.plate.charCodeAt(i)) % 997;
  }
  const headingRad = ((seed % 360) * Math.PI) / 180;
  const stepDist = 0.0022;

  const pts: NormalizedRoutePoint[] = [];
  for (let i = 0; i < pointCount; i++) {
    const ratio = i / Math.max(1, pointCount - 1);
    const wave = Math.sin(ratio * Math.PI * 2.5 + seed * 0.1) * 0.0045;
    const progress = (ratio - 0.5) * pointCount * stepDist * 0.55;
    const lat = Number((baseLat + Math.cos(headingRad) * progress - Math.sin(headingRad) * wave).toFixed(6));
    const lng = Number((baseLng + Math.sin(headingRad) * progress + Math.cos(headingRad) * wave).toFixed(6));
    const tMs = Math.round(fromMs + ratio * spanMs);
    const isStop = i === 0 || i === pointCount - 1 || i === Math.floor(pointCount / 2);
    const speed = isStop ? 0 : Math.round(32 + 24 * Math.abs(Math.sin(ratio * Math.PI * 3 + seed)));
    pts.push({
      latitude: lat,
      longitude: lng,
      speed,
      recordedAt: new Date(tMs).toISOString(),
      timestampMs: tMs,
    });
  }
  return pts;
}

function createEndpointIcon(kind: 'START' | 'END', label: string) {
  const bg = kind === 'START' ? '#059669' : '#E11D48';
  const ring = kind === 'START' ? 'rgba(5,150,105,0.22)' : 'rgba(225,29,72,0.22)';
  return L.divIcon({
    className: 'dl-route-endpoint-icon',
    html: `<div style="display:flex;align-items:center;gap:4px;transform:translate(-50%,-100%);white-space:nowrap;">
      <div style="width:24px;height:24px;border-radius:9999px;background:${bg};color:#fff;font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 0 0 4px ${ring},0 3px 8px rgba(15,23,42,0.25);">${kind === 'START' ? 'A' : 'B'}</div>
      <span style="background:#0F172A;color:#fff;font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;box-shadow:0 2px 6px rgba(15,23,42,0.25);">${label}</span>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createMovingVehicleIcon(plate: string, speed: number) {
  const safePlate = String(plate ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  return L.divIcon({
    className: 'dl-route-vehicle-icon',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
      <div style="background:#0284C7;color:#fff;font-family:ui-monospace,monospace;font-weight:800;font-size:11px;padding:3px 8px;border-radius:8px;border:2px solid #fff;box-shadow:0 4px 12px rgba(2,132,199,0.45);white-space:nowrap;">
        ${safePlate} · ${Math.round(speed)} km/h
      </div>
      <div style="width:14px;height:14px;margin-top:3px;border-radius:9999px;background:#0EA5E9;border:3px solid #fff;box-shadow:0 0 0 5px rgba(14,165,233,0.3);"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function MapBoundsController({
  points,
  activePoint,
  followActive,
  layoutKey,
}: {
  points: NormalizedRoutePoint[];
  activePoint: NormalizedRoutePoint | null;
  followActive: boolean;
  layoutKey: string;
}) {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [map, layoutKey]);

  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 15, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points.map((p) => [p.latitude, p.longitude] as [number, number]));
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
  }, [map, points]);

  useEffect(() => {
    if (!followActive || !activePoint) return;
    const currentBounds = map.getBounds();
    const ll = L.latLng(activePoint.latitude, activePoint.longitude);
    if (!currentBounds.pad(-0.15).contains(ll)) {
      map.panTo(ll, { animate: true, duration: 0.4 });
    }
  }, [map, activePoint, followActive]);

  return null;
}

interface VehicleRoutePlaybackProps {
  vehicle: RoutePlaybackVehicle;
}

export default function VehicleRoutePlayback({ vehicle }: VehicleRoutePlaybackProps) {
  const { language } = useLanguage();
  const initialFilter = useMemo(() => loadInitialFilter(), []);

  const [preset, setPreset] = useState<RouteTimePreset>(initialFilter.preset);
  const [customStartDate, setCustomStartDate] = useState<string>(initialFilter.startDate);
  const [customStartTime, setCustomStartTime] = useState<string>(initialFilter.startTime);
  const [customEndDate, setCustomEndDate] = useState<string>(initialFilter.endDate);
  const [customEndTime, setCustomEndTime] = useState<string>(initialFilter.endTime);

  const [appliedRange, setAppliedRange] = useState<{ from: Date; to: Date }>(() => {
    const now = new Date();
    if (initialFilter.preset === 'CUSTOM') {
      const s = new Date(`${initialFilter.startDate}T${initialFilter.startTime || '00:00'}:00`);
      const e = new Date(`${initialFilter.endDate}T${initialFilter.endTime || '23:59'}:59`);
      if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && s < e) {
        return { from: s, to: e };
      }
    }
    const hrs = initialFilter.preset === 'CUSTOM' ? 4 : PRESET_HOURS[initialFilter.preset];
    return { from: new Date(now.getTime() - hrs * 60 * 60 * 1000), to: now };
  });

  const [validationError, setValidationError] = useState<string>('');
  const [fetchError, setFetchError] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [points, setPoints] = useState<NormalizedRoutePoint[]>([]);
  const [dataSourceLabel, setDataSourceLabel] = useState<'BACKEND' | 'EVIDENCE' | 'DEMO' | 'EMPTY'>('EMPTY');
  const [reloadTick, setReloadTick] = useState<number>(0);

  // Playback state
  const [playIndex, setPlayIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 5 | 10>(2);
  const [mapType, setMapType] = useState<'m' | 'y'>('m');
  const [showWaypoints, setShowWaypoints] = useState<boolean>(false);
  const [addressByGrid, setAddressByGrid] = useState<Record<string, string>>({});
  const [failedGrids, setFailedGrids] = useState<Record<string, boolean>>({});

  // Lưu lựa chọn 5 mốc + bộ lọc tùy chỉnh vào localStorage
  useEffect(() => {
    try {
      const payload: StoredRouteFilter = {
        preset,
        startDate: customStartDate,
        startTime: customStartTime,
        endDate: customEndDate,
        endTime: customEndTime,
      };
      localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [preset, customStartDate, customStartTime, customEndDate, customEndTime]);

  const handleSelectPreset = (nextPreset: RouteTimePreset) => {
    setValidationError('');
    setPreset(nextPreset);
    if (nextPreset === 'CUSTOM') {
      return;
    }
    const now = new Date();
    const hours = PRESET_HOURS[nextPreset];
    const from = new Date(now.getTime() - hours * 60 * 60 * 1000);
    setCustomStartDate(toLocalDateInput(from));
    setCustomStartTime(toLocalTimeInput(from));
    setCustomEndDate(toLocalDateInput(now));
    setCustomEndTime(toLocalTimeInput(now));
    setAppliedRange({ from, to: now });
  };

  const handleApplyCustomRange = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!customStartDate || !customEndDate) {
      setValidationError(
        language === 'vi'
          ? 'Vui lòng chọn đầy đủ ngày bắt đầu và ngày kết thúc.'
          : 'Please select both start date and end date.'
      );
      return;
    }
    const from = new Date(`${customStartDate}T${customStartTime || '00:00'}:00`);
    const to = new Date(`${customEndDate}T${customEndTime || '23:59'}:59`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      setValidationError(
        language === 'vi'
          ? 'Định dạng ngày hoặc giờ không hợp lệ.'
          : 'Invalid date or time format.'
      );
      return;
    }
    if (from >= to) {
      setValidationError(
        language === 'vi'
          ? 'Thời gian bắt đầu phải nhỏ hơn thời gian kết thúc.'
          : 'Start date/time must be earlier than end date/time.'
      );
      return;
    }
    setValidationError('');
    setAppliedRange({ from, to });
  };

  const vehicleRef = useRef<RoutePlaybackVehicle>(vehicle);
  useEffect(() => {
    vehicleRef.current = vehicle;
  }, [vehicle]);

  const vehicleIdKey = vehicle.id;
  const vehicleBackendId = vehicle.backendId;
  const vehicleTenantId = vehicle.tenantId;
  const vehiclePlate = vehicle.plate;

  const handleReloadJourney = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;

      const currentVehicle = vehicleRef.current;
      setIsPlaying(false);
      setPlayIndex(0);
      setFetchError('');

      const fromIso = appliedRange.from.toISOString();
      const toIso = appliedRange.to.toISOString();
      const fromMs = appliedRange.from.getTime();
      const toMs = appliedRange.to.getTime();
      const tenantId = vehicleTenantId || localStorage.getItem('tenantId') || 'COMPANY_A';
      const isRealSession = hasRealTenantToken();

      // 1. Khi có xác thực Backend thật + backendId: truy vấn GPS Logs thực tế từ DB theo đúng 5 mốc (1h/4h/8h/24h/custom)
      if (isRealSession && vehicleBackendId) {
        setIsLoading(true);
        try {
          const rangeParam =
            preset === '1H'
              ? '1h'
              : preset === '4H'
                ? '4h'
                : preset === '8H'
                  ? '8h'
                  : preset === '24H'
                    ? '24h'
                    : 'custom';
          const res = await dashboardService.getVehicleJourney(vehicleBackendId, fromIso, toIso, {
            range: rangeParam,
            includeAddress: true,
            detailed: true,
          });
          if (cancelled) return;
          const payloadData = res?.data;
          const rawList: JourneyPoint[] = Array.isArray(payloadData?.points)
            ? payloadData.points
            : Array.isArray(payloadData)
              ? payloadData
              : Array.isArray(res)
                ? res
                : [];

          const normalized: NormalizedRoutePoint[] = rawList
            .filter((p) => isValidGpsCoords(Number(p.latitude), Number(p.longitude)))
            .map((p) => {
              const ts = new Date(p.recordedAt).getTime();
              return {
                latitude: Number(p.latitude),
                longitude: Number(p.longitude),
                speed: typeof p.speed === 'number' && Number.isFinite(p.speed) ? p.speed : 0,
                recordedAt: p.recordedAt,
                timestampMs: Number.isNaN(ts) ? fromMs : ts,
                location: p.location || null,
              };
            })
            .sort((a, b) => a.timestampMs - b.timestampMs);

          if (normalized.length > 0) {
            const serverAddresses: Record<string, string> = {};
            normalized.forEach((pt) => {
              if (pt.location) {
                serverAddresses[getCoordGridKey(pt.latitude, pt.longitude)] = pt.location;
              }
            });
            if (Object.keys(serverAddresses).length > 0) {
              setAddressByGrid((prev) => ({ ...prev, ...serverAddresses }));
            }
            setPoints(normalized);
            setDataSourceLabel('BACKEND');
            setIsLoading(false);
            return;
          }
        } catch (err: unknown) {
          if (cancelled) return;
          setFetchError(
            getErrorMessage(
              err,
              language === 'vi'
                ? 'Không thể tải dữ liệu hành trình từ máy chủ.'
                : 'Failed to load vehicle journey from server.'
            )
          );
        } finally {
          if (!cancelled) setIsLoading(false);
        }

        if (cancelled) return;

        // Fallback hợp lệ cho live mode: kiểm tra các điểm GPS thực có trong bằng chứng AI trong đúng khoảng thời gian
        const evidencePts: NormalizedRoutePoint[] = (currentVehicle.historyEvidences || [])
          .map((ev) => {
            const lat = Number(ev.latitude);
            const lng = Number(ev.longitude);
            if (!isValidGpsCoords(lat, lng)) return null;
            const ts = ev.timestamp || ev.mtimeMs || 0;
            if (!ts || ts < fromMs || ts > toMs) return null;
            const speedNum = parseFloat(String(ev.speed || '0')) || 0;
            return {
              latitude: lat,
              longitude: lng,
              speed: speedNum,
              recordedAt: new Date(ts).toISOString(),
              timestampMs: ts,
            };
          })
          .filter((x): x is NormalizedRoutePoint => x !== null)
          .sort((a, b) => a.timestampMs - b.timestampMs);

        if (evidencePts.length > 0) {
          setPoints(evidencePts);
          setDataSourceLabel('EVIDENCE');
          return;
        }

        setPoints([]);
        setDataSourceLabel('EMPTY');
        return;
      }

      // 2. Chế độ Demo tích hợp sẵn (COMPANY_A / COMPANY_B / COMPANY_C): dựng quỹ đạo mô phỏng sát thực tế để xem thử Playback
      if (!isRealSession && isKnownDemoTenant(tenantId)) {
        const demoPts = buildDemoRoutePoints(currentVehicle, fromMs, toMs);
        setPoints(demoPts);
        setDataSourceLabel('DEMO');
        return;
      }

      if (cancelled) return;
      setPoints([]);
      setDataSourceLabel('EMPTY');
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [appliedRange, preset, vehicleIdKey, vehicleBackendId, vehicleTenantId, vehiclePlate, language, reloadTick]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying || points.length <= 1) return;
    const intervalMs = Math.max(120, Math.round(900 / playbackSpeed));
    const timer = window.setInterval(() => {
      setPlayIndex((prev) => {
        if (prev >= points.length - 1) {
          setIsPlaying(false);
          return points.length - 1;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackSpeed, points.length]);

  const safePlayIndex = points.length > 0 ? Math.min(playIndex, points.length - 1) : 0;
  const currentPoint = points.length > 0 ? points[safePlayIndex] : null;
  const startPoint = points.length > 0 ? points[0] : null;
  const endPoint = points.length > 0 ? points[points.length - 1] : null;

  // Lấy tên vị trí thực tế (Số nhà, Tên đường, Phường/Xã, Tỉnh/TP) theo ô lưới tọa độ
  const getLocationLabel = useCallback(
    (pt: NormalizedRoutePoint | null): { text: string; isResolving: boolean; coordsText: string } => {
      if (!pt) {
        return {
          text: language === 'vi' ? 'Chưa xác định vị trí' : 'Location unavailable',
          isResolving: false,
          coordsText: '',
        };
      }
      const coordsText = `${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}`;
      const gridKey = getCoordGridKey(pt.latitude, pt.longitude);
      const resolved = addressByGrid[gridKey] || getCachedReverseAddress(pt.latitude, pt.longitude);
      if (resolved) {
        return { text: resolved, isResolving: false, coordsText };
      }
      if (failedGrids[gridKey]) {
        return { text: coordsText, isResolving: false, coordsText };
      }
      return {
        text: language === 'vi' ? 'Đang xác định vị trí...' : 'Resolving location...',
        isResolving: true,
        coordsText,
      };
    },
    [addressByGrid, failedGrids, language]
  );

  // Ưu tiên dịch địa chỉ cho điểm đang phát, điểm đầu (A), điểm cuối (B) và lần lượt các điểm khi mở bảng chi tiết
  useEffect(() => {
    if (points.length === 0) return;
    let cancelled = false;

    const queueTargets: NormalizedRoutePoint[] = [];
    const seenKeys = new Set<string>();
    const enqueue = (pt: NormalizedRoutePoint | null) => {
      if (!pt) return;
      const key = getCoordGridKey(pt.latitude, pt.longitude);
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      queueTargets.push(pt);
    };

    enqueue(currentPoint);
    enqueue(startPoint);
    enqueue(endPoint);
    if (showWaypoints) {
      points.forEach((pt) => enqueue(pt));
    }

    const resolveSequentially = async () => {
      const useBackendGeo = hasRealTenantToken();
      for (const pt of queueTargets) {
        if (cancelled) return;
        const key = getCoordGridKey(pt.latitude, pt.longitude);
        if (pt.location) {
          setAddressByGrid((prev) => (prev[key] === pt.location ? prev : { ...prev, [key]: pt.location as string }));
          continue;
        }
        const cached = getCachedReverseAddress(pt.latitude, pt.longitude);
        if (cached) {
          setAddressByGrid((prev) => (prev[key] === cached ? prev : { ...prev, [key]: cached }));
          continue;
        }
        let addr: string | null = null;
        if (useBackendGeo) {
          try {
            const beRes = await dashboardService.reverseGeocode(pt.latitude, pt.longitude);
            if (beRes?.data?.resolved && typeof beRes.data.location === 'string') {
              addr = beRes.data.location;
            }
          } catch {
            // fallback sang reverseGeocodeVietnamese phía client
          }
        }
        if (!addr && !cancelled) {
          addr = await reverseGeocodeVietnamese(pt.latitude, pt.longitude);
        }
        if (cancelled) return;
        if (addr) {
          setAddressByGrid((prev) => (prev[key] === addr ? prev : { ...prev, [key]: addr }));
        } else {
          setFailedGrids((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
        }
      }
    };

    void resolveSequentially();
    return () => {
      cancelled = true;
    };
  }, [points, currentPoint, startPoint, endPoint, showWaypoints]);

  const routeMetrics = useMemo(() => {
    if (points.length === 0) {
      return { totalKm: 0, avgSpeed: 0, maxSpeed: 0, durationLabel: '0m' };
    }
    let totalKm = 0;
    let speedSum = 0;
    let movingCount = 0;
    let maxSpeed = 0;

    for (let i = 0; i < points.length; i++) {
      const spd = points[i].speed || 0;
      if (spd > maxSpeed) maxSpeed = spd;
      if (spd > 0) {
        speedSum += spd;
        movingCount += 1;
      }
      if (i > 0) {
        totalKm += haversineKm(
          points[i - 1].latitude,
          points[i - 1].longitude,
          points[i].latitude,
          points[i].longitude
        );
      }
    }

    const diffMinutes = Math.max(
      0,
      Math.round((points[points.length - 1].timestampMs - points[0].timestampMs) / 60000)
    );
    const hrs = Math.floor(diffMinutes / 60);
    const mins = diffMinutes % 60;
    const durationLabel = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;

    return {
      totalKm,
      avgSpeed: movingCount > 0 ? Math.round(speedSum / movingCount) : 0,
      maxSpeed: Math.round(maxSpeed),
      durationLabel,
    };
  }, [points]);

  const fullPathCoords = useMemo(
    () => points.map((p) => [p.latitude, p.longitude] as [number, number]),
    [points]
  );

  const traversedPathCoords = useMemo(
    () => points.slice(0, safePlayIndex + 1).map((p) => [p.latitude, p.longitude] as [number, number]),
    [points, safePlayIndex]
  );

  const startIcon = useMemo(
    () => createEndpointIcon('START', language === 'vi' ? 'Xuất phát' : 'Start'),
    [language]
  );
  const endIcon = useMemo(
    () => createEndpointIcon('END', language === 'vi' ? 'Kết thúc' : 'End'),
    [language]
  );
  const movingIcon = useMemo(
    () => createMovingVehicleIcon(vehicle.plate, currentPoint?.speed || 0),
    [vehicle.plate, currentPoint?.speed]
  );

  const mapCenter: [number, number] = useMemo(() => {
    if (currentPoint) return [currentPoint.latitude, currentPoint.longitude];
    if (isValidGpsCoords(vehicle.lat, vehicle.lng)) return [vehicle.lat, vehicle.lng];
    return [16.054407, 108.202167];
  }, [currentPoint, vehicle.lat, vehicle.lng]);

  const PRESETS: Array<{ id: RouteTimePreset; labelVi: string; labelEn: string }> = [
    { id: '1H', labelVi: '1h', labelEn: '1h' },
    { id: '4H', labelVi: '4h', labelEn: '4h' },
    { id: '8H', labelVi: '8h', labelEn: '8h' },
    { id: '24H', labelVi: '24h', labelEn: '24h' },
    { id: 'CUSTOM', labelVi: 'Khác', labelEn: 'Custom' },
  ];

  return (
    <div className="flex-1 overflow-y-auto space-y-3.5 pr-0.5">
      {/* 1. THANH CHỌN 5 MỐC THỜI GIAN: 1h, 4h, 8h, 24h & KHÁC */}
      <section className="bg-white rounded-xl border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-sky-50 border border-sky-200/80 text-sky-600 flex items-center justify-center shrink-0">
              <Route className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {language === 'vi'
                  ? `Xem lại lộ trình xe ${vehicle.plate}`
                  : `Route Playback — ${vehicle.plate}`}
              </h4>
              <p className="text-[11px] text-slate-500 font-mono">
                {formatDateTimeDisplay(appliedRange.from.getTime(), language)} ➔{' '}
                {formatDateTimeDisplay(appliedRange.to.getTime(), language)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
            {/* 5 nút mốc thời gian */}
            <div className="flex flex-wrap sm:inline-flex items-center bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl gap-1">
              {PRESETS.map((item) => {
                const isActive = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPreset(item.id)}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1 ${
                      isActive
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {item.id === 'CUSTOM' && <Calendar className="w-3.5 h-3.5" />}
                    <span>{language === 'vi' ? item.labelVi : item.labelEn}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleReloadJourney}
              disabled={isLoading}
              title={language === 'vi' ? 'Tải lại lộ trình' : 'Refresh route'}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* BỘ LỌC NGÀY & GIỜ CHI TIẾT KHI ẤN "KHÁC" */}
        {preset === 'CUSTOM' && (
          <form
            onSubmit={handleApplyCustomRange}
            className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200/80 space-y-3"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-sky-900">
              <Calendar className="w-3.5 h-3.5 text-sky-600" />
              <span>
                {language === 'vi'
                  ? 'Chọn khoảng ngày và giờ xe di chuyển'
                  : 'Select Custom Date & Time Range'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {language === 'vi' ? 'Từ ngày' : 'Start Date'}
                </label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {language === 'vi' ? 'Từ giờ' : 'Start Time'}
                </label>
                <input
                  type="time"
                  value={customStartTime}
                  onChange={(e) => setCustomStartTime(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {language === 'vi' ? 'Đến ngày' : 'End Date'}
                </label>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {language === 'vi' ? 'Đến giờ' : 'End Time'}
                </label>
                <input
                  type="time"
                  value={customEndTime}
                  onChange={(e) => setCustomEndTime(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-9 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                >
                  {isLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Route className="w-3.5 h-3.5" />
                  )}
                  <span>{language === 'vi' ? 'Xem lộ trình' : 'Apply Range'}</span>
                </button>
              </div>
            </div>

            {validationError && (
              <div
                role="alert"
                className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{validationError}</span>
              </div>
            )}
          </form>
        )}

        {fetchError && (
          <div
            role="alert"
            className="flex items-center gap-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>{fetchError}</span>
          </div>
        )}

        {/* 4 THẺ CHỈ SỐ LỘ TRÌNH */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Navigation className="w-3 h-3 text-sky-500" />
              {language === 'vi' ? 'Tổng quãng đường' : 'Total Distance'}
            </span>
            <p className="text-lg font-extrabold text-slate-900 font-mono mt-0.5 tabular-nums">
              {routeMetrics.totalKm.toFixed(2)} <span className="text-xs font-semibold text-slate-500">km</span>
            </p>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Gauge className="w-3 h-3 text-emerald-500" />
              {language === 'vi' ? 'Tốc độ TB / Tối đa' : 'Avg / Max Speed'}
            </span>
            <p className="text-lg font-extrabold text-slate-900 font-mono mt-0.5 tabular-nums">
              {routeMetrics.avgSpeed} / {routeMetrics.maxSpeed}{' '}
              <span className="text-xs font-semibold text-slate-500">km/h</span>
            </p>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Clock className="w-3 h-3 text-indigo-500" />
              {language === 'vi' ? 'Thời gian hành trình' : 'Trip Duration'}
            </span>
            <p className="text-lg font-extrabold text-slate-900 font-mono mt-0.5 tabular-nums">
              {routeMetrics.durationLabel}
            </p>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-rose-500" />
              {language === 'vi' ? 'Điểm tọa độ GPS' : 'GPS Waypoints'}
            </span>
            <p className="text-lg font-extrabold text-slate-900 font-mono mt-0.5 tabular-nums">
              {points.length > 0 ? `${safePlayIndex + 1} / ${points.length}` : '0'}
            </p>
          </div>
        </div>
      </section>

      {/* 2. BẢN ĐỒ PHÁT LẠI LỘ TRÌNH & THANH TUA PLAYBACK */}
      <section className="bg-white rounded-xl border border-slate-200/80 overflow-hidden">
        <div className="relative h-[380px] sm:h-[420px] w-full bg-slate-100">
          {/* Nút chuyển chế độ bản đồ + nguồn dữ liệu */}
          <div className="absolute top-3 right-3 z-[400] flex items-center gap-1.5">
            {dataSourceLabel === 'DEMO' && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-50/95 border border-amber-200 text-amber-800 text-[10px] font-bold shadow-xs">
                {language === 'vi' ? 'Lộ trình mẫu (Demo)' : 'Demo Route'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setMapType((prev) => (prev === 'm' ? 'y' : 'm'))}
              className="px-2.5 py-1.5 rounded-lg bg-white/95 hover:bg-white border border-slate-200 text-slate-700 text-[11px] font-bold shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-sky-600" />
              <span>
                {mapType === 'm'
                  ? language === 'vi'
                    ? 'Vệ tinh'
                    : 'Satellite'
                  : language === 'vi'
                    ? 'Đường bộ'
                    : 'Roadmap'}
              </span>
            </button>
          </div>

          {isLoading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-8 h-8 animate-spin text-sky-600" />
              <p className="text-xs font-semibold">
                {language === 'vi' ? 'Đang tải dữ liệu lộ trình GPS...' : 'Loading GPS route history...'}
              </p>
            </div>
          ) : points.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center text-slate-500">
              <div className="w-12 h-12 rounded-2xl bg-slate-200/70 text-slate-400 flex items-center justify-center mb-3">
                <Route className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-700">
                {language === 'vi'
                  ? `Chưa có dữ liệu lộ trình của xe ${vehicle.plate}`
                  : `No route history found for ${vehicle.plate}`}
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md">
                {language === 'vi'
                  ? 'Không ghi nhận điểm tọa độ GPS nào trong khung thời gian đã chọn. Hãy chọn mốc rộng hơn (8h, 24h) hoặc chọn ngày/giờ khác ở mục "Khác".'
                  : 'No GPS coordinates were recorded within the selected time window. Try a wider preset (8h, 24h) or pick another date/time under "Custom".'}
              </p>
            </div>
          ) : (
            <MapContainer
              center={mapCenter}
              zoom={14}
              scrollWheelZoom={true}
              className="h-full w-full z-0"
            >
              <MapBoundsController
                points={points}
                activePoint={currentPoint}
                followActive={isPlaying}
                layoutKey={`${preset}-${vehicleIdKey}`}
              />
              <TileLayer
                attribution='&copy; <a href="https://maps.google.com" target="_blank" rel="noopener noreferrer">Google Maps</a>'
                url={`https://{s}.google.com/vt/lyrs=${mapType}&x={x}&y={y}&z={z}`}
                subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
              />

              {/* Toàn bộ tuyến đường (nét đứt nền) */}
              {fullPathCoords.length > 1 && (
                <Polyline
                  positions={fullPathCoords}
                  pathOptions={{ color: '#94A3B8', weight: 4, opacity: 0.75, dashArray: '8 6' }}
                />
              )}

              {/* Đoạn tuyến đường đã đi tới thời điểm đang phát */}
              {traversedPathCoords.length > 1 && (
                <Polyline
                  positions={traversedPathCoords}
                  pathOptions={{ color: '#0284C7', weight: 5, opacity: 0.95 }}
                />
              )}

              {/* Điểm xuất phát (A) */}
              {startPoint && (
                <Marker position={[startPoint.latitude, startPoint.longitude]} icon={startIcon}>
                  <Popup>
                    <div className="text-xs space-y-1 max-w-[240px]">
                      <p className="font-bold text-emerald-700">
                        {language === 'vi' ? 'Điểm xuất phát (A)' : 'Start Point (A)'}
                      </p>
                      <p className="font-medium text-slate-800 leading-snug">
                        📍 {getLocationLabel(startPoint).text}
                      </p>
                      <p className="font-mono text-slate-500 text-[11px]">
                        {formatDateTimeDisplay(startPoint.timestampMs, language)}
                      </p>
                    </div>
                  </Popup>
                </Marker>
              )}

              {/* Điểm kết thúc (B) */}
              {endPoint && points.length > 1 && (
                <Marker position={[endPoint.latitude, endPoint.longitude]} icon={endIcon}>
                  <Popup>
                    <div className="text-xs space-y-1 max-w-[240px]">
                      <p className="font-bold text-rose-700">
                        {language === 'vi' ? 'Điểm kết thúc (B)' : 'End Point (B)'}
                      </p>
                      <p className="font-medium text-slate-800 leading-snug">
                        📍 {getLocationLabel(endPoint).text}
                      </p>
                      <p className="font-mono text-slate-500 text-[11px]">
                        {formatDateTimeDisplay(endPoint.timestampMs, language)}
                      </p>
                    </div>
                  </Popup>
                </Marker>
              )}

              {/* Vị trí phương tiện tại mốc tua hiện tại */}
              {currentPoint && (
                <Marker position={[currentPoint.latitude, currentPoint.longitude]} icon={movingIcon}>
                  <Popup>
                    <div className="text-xs space-y-1 max-w-[250px]">
                      <p className="font-bold text-slate-900 font-mono">{vehicle.plate}</p>
                      <p className="text-slate-700 font-medium leading-snug">
                        📍 {getLocationLabel(currentPoint).text}
                      </p>
                      <p className="text-slate-600">
                        {language === 'vi' ? 'Thời điểm:' : 'Time:'}{' '}
                        <strong>{formatDateTimeDisplay(currentPoint.timestampMs, language)}</strong>
                      </p>
                      <p className="text-slate-600">
                        {language === 'vi' ? 'Tốc độ:' : 'Speed:'}{' '}
                        <strong>{Math.round(currentPoint.speed)} km/h</strong>
                      </p>
                    </div>
                  </Popup>
                </Marker>
              )}
            </MapContainer>
          )}
        </div>

        {/* THANH ĐIỀU KHIỂN PHÁT LẠI (PLAY / PAUSE / SCRUBBER / TỐC ĐỘ) */}
        {points.length > 0 && (
          <div className="p-3.5 border-t border-slate-100 bg-slate-50/70 space-y-2.5">
            {/* Thanh kéo tiến độ */}
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                {startPoint ? formatDateTimeDisplay(startPoint.timestampMs, language).slice(0, 8) : '--:--'}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0, points.length - 1)}
                value={safePlayIndex}
                onChange={(e) => {
                  setIsPlaying(false);
                  setPlayIndex(Number(e.target.value));
                }}
                aria-label={language === 'vi' ? 'Thanh tua lộ trình' : 'Route timeline scrubber'}
                className="flex-1 accent-sky-600 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
              />
              <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                {endPoint ? formatDateTimeDisplay(endPoint.timestampMs, language).slice(0, 8) : '--:--'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Nhóm nút tua */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayIndex(0);
                  }}
                  title={language === 'vi' ? 'Về điểm bắt đầu' : 'Reset to start'}
                  className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayIndex((p) => Math.max(0, p - 1));
                  }}
                  disabled={safePlayIndex <= 0}
                  title={language === 'vi' ? 'Điểm trước' : 'Previous point'}
                  className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-40"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (safePlayIndex >= points.length - 1) {
                      setPlayIndex(0);
                    }
                    setIsPlaying((prev) => !prev);
                  }}
                  disabled={points.length <= 1}
                  className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>
                    {isPlaying
                      ? language === 'vi'
                        ? 'Tạm dừng'
                        : 'Pause'
                      : language === 'vi'
                        ? 'Phát lại'
                        : 'Play'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayIndex((p) => Math.min(points.length - 1, p + 1));
                  }}
                  disabled={safePlayIndex >= points.length - 1}
                  title={language === 'vi' ? 'Điểm tiếp' : 'Next point'}
                  className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-40"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>

                {/* Tốc độ phát */}
                <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 ml-1">
                  {([1, 2, 5, 10] as const).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`px-2 py-1 rounded text-[11px] font-bold font-mono cursor-pointer transition ${
                        playbackSpeed === spd
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Thông số thời điểm & vị trí hiện tại */}
              {currentPoint && (() => {
                const curLoc = getLocationLabel(currentPoint);
                return (
                  <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600 tabular-nums min-w-0">
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 shrink-0">
                      <Clock className="w-3.5 h-3.5 text-sky-600" />
                      {formatDateTimeDisplay(currentPoint.timestampMs, language)}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 font-mono font-bold shrink-0">
                      {Math.round(currentPoint.speed)} km/h
                    </span>
                    <span
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 font-medium truncate max-w-[260px]"
                      title={`${curLoc.text} (${curLoc.coordsText})`}
                    >
                      <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      <span className={curLoc.isResolving ? 'italic text-slate-400 truncate' : 'truncate'}>
                        {curLoc.text}
                      </span>
                    </span>
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* 3. DANH SÁCH VỊ TRÍ TRÊN LỘ TRÌNH (CÓ THỂ BẤM NHẢY NHANH) */}
      {points.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowWaypoints((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 uppercase tracking-wide">
              <MapPin className="w-3.5 h-3.5 text-sky-600" />
              {language === 'vi'
                ? `Chi tiết vị trí hành trình (${points.length} điểm)`
                : `Route Location Log (${points.length} points)`}
            </span>
            {showWaypoints ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </button>

          {showWaypoints && (
            <div className="max-h-64 overflow-y-auto border-t border-slate-100">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 sticky top-0">
                  <tr>
                    <th className="py-2 px-3 w-10">#</th>
                    <th className="py-2 px-3 whitespace-nowrap">{language === 'vi' ? 'Thời gian' : 'Timestamp'}</th>
                    <th className="py-2 px-3 whitespace-nowrap">{language === 'vi' ? 'Tốc độ' : 'Speed'}</th>
                    <th className="py-2 px-3">{language === 'vi' ? 'Vị trí' : 'Location'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {points.map((pt, idx) => {
                    const isCurrent = idx === safePlayIndex;
                    const loc = getLocationLabel(pt);
                    return (
                      <tr
                        key={`${pt.timestampMs}-${idx}`}
                        onClick={() => {
                          setIsPlaying(false);
                          setPlayIndex(idx);
                        }}
                        className={`cursor-pointer transition-colors ${
                          isCurrent ? 'bg-sky-50 text-sky-900 font-bold' : 'hover:bg-slate-50 text-slate-600'
                        }`}
                      >
                        <td className="py-2 px-3 font-mono">{idx + 1}</td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{formatDateTimeDisplay(pt.timestampMs, language)}</td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{Math.round(pt.speed)} km/h</td>
                        <td className="py-2 px-3 max-w-[360px]" title={`GPS: ${loc.coordsText}`}>
                          <span className={`inline-flex items-center gap-1.5 ${loc.isResolving ? 'italic text-slate-400' : 'text-slate-700'}`}>
                            <MapPin className="w-3 h-3 text-rose-500 shrink-0" />
                            <span className="truncate">{loc.text}</span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
