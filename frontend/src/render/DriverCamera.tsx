import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { trackingService } from '../api/trackingService';
import tenantService from '../api/tenantService';
import { getErrorMessage } from '../utils/errorUtils';
import {
  MobileAdaptiveController,
  acquireScreenWakeLock,
  computeAspectPreservingCrop,
  computeReconnectDelayMs,
  detectMobileEnvironment,
  openAdaptiveCameraStream,
  releaseScreenWakeLock,
  scaleFaceBoxToDisplay,
  triggerMobileHapticAlert,
  type WakeLockSentinelLike,
} from '../utils/mobileCameraEngine';
import {
  broadcastCameraSync,
  subscribeCameraSync,
} from '../utils/cameraTabSync';
import {
  getCachedReverseAddress,
  isValidGpsCoords,
  reverseGeocodeVietnamese,
} from '../utils/reverseGeocode';
import {
  dispatchOrQueueOfflineGps,
  dispatchOrQueueOfflineViolation,
  getOfflineSyncSnapshot,
  subscribeOfflineSyncState,
  syncOfflineQueueGlobally,
} from '../utils/offlineSyncManager';
import type { OfflineSyncCounts } from '../utils/offlineAlertQueue';

const nowEpochMs = (): number => Date.now();

const LAST_KNOWN_GPS_STORAGE_KEY = 'dl_last_known_gps_v3';
const LEGACY_LAST_KNOWN_GPS_STORAGE_KEYS = ['dl_last_known_gps_v1', 'dl_last_known_gps_v2'];
const MOBILE_LOCKED_MAX_ACCURACY_M = 100;   // Điện thoại sau khi khóa GPS: giữ chuẩn <= 100m
const MOBILE_INITIAL_MAX_ACCURACY_M = 500;  // Điện thoại cold-start / trong nhà: nhận tạm <= 500m rồi tự nâng cấp
const DESKTOP_MAX_ACCURACY_M = 1500;        // Laptop/PC (Windows Location / Wi-Fi): nhận <= 1.500m (vẫn chặn IP lệch thành phố)
const GOOD_GPS_ACCURACY_M = 35;             // Ngưỡng khóa vệ tinh GNSS chuẩn (1-2 số nhà)
const STRICT_OVERWRITE_MAX_ACCURACY_M = 65; // Khi đã khóa vệ tinh tốt (<= 35m), không cho tín hiệu > 65m ghi đè trong 3 phút
const GPS_ACTIVE_REFRESH_INTERVAL_MS = 8000; // Chủ động làm mới & đồng bộ định vị mỗi 8 giây khi bật camera nhận diện

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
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

interface CachedGpsFix {
  lat: number;
  lng: number;
  accuracy?: number;
  address: string;
  plate?: string;
  updatedAt: number;
}

interface StoredGpsCacheEnvelope {
  latest?: CachedGpsFix;
  byPlate?: Record<string, CachedGpsFix>;
}

function normalizePlateCacheKey(plate?: string): string {
  return (plate || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isValidCachedGpsFix(val: unknown): val is CachedGpsFix {
  if (!val || typeof val !== 'object') return false;
  const item = val as Partial<CachedGpsFix>;
  return (
    typeof item.lat === 'number' &&
    typeof item.lng === 'number' &&
    isValidGpsCoords(item.lat, item.lng)
  );
}

function readLastKnownGps(plate?: string): CachedGpsFix | null {
  if (typeof window === 'undefined') return null;
  try {
    // Dọn cache GPS cũ (từng lưu địa chỉ lỗi OSM / chưa lọc chặt sai số <= 500m)
    for (const oldKey of LEGACY_LAST_KNOWN_GPS_STORAGE_KEYS) {
      window.localStorage.removeItem(oldKey);
    }
    const raw = window.localStorage.getItem(LAST_KNOWN_GPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGpsCacheEnvelope | CachedGpsFix;
    if (isValidCachedGpsFix(parsed)) return parsed;
    const envelope = parsed as StoredGpsCacheEnvelope;
    const key = normalizePlateCacheKey(plate);
    if (key && envelope.byPlate && isValidCachedGpsFix(envelope.byPlate[key])) {
      return envelope.byPlate[key];
    }
    if (isValidCachedGpsFix(envelope.latest)) {
      return envelope.latest;
    }
    return null;
  } catch {
    return null;
  }
}

function saveLastKnownGps(fix: {
  lat: number;
  lng: number;
  accuracy?: number;
  address?: string;
  plate?: string;
  maxAcceptableAccuracyM?: number;
}): void {
  if (typeof window === 'undefined' || !isValidGpsCoords(fix.lat, fix.lng)) return;
  const maxAcc = fix.maxAcceptableAccuracyM ?? DESKTOP_MAX_ACCURACY_M;
  if (
    typeof fix.accuracy === 'number' &&
    Number.isFinite(fix.accuracy) &&
    fix.accuracy > maxAcc
  ) {
    return;
  }
  try {
    const raw = window.localStorage.getItem(LAST_KNOWN_GPS_STORAGE_KEY);
    let envelope: StoredGpsCacheEnvelope = {};
    if (raw) {
      const parsed = JSON.parse(raw) as StoredGpsCacheEnvelope | CachedGpsFix;
      if (!isValidCachedGpsFix(parsed) && parsed && typeof parsed === 'object') {
        envelope = parsed;
      }
    }
    const entry: CachedGpsFix = {
      lat: fix.lat,
      lng: fix.lng,
      accuracy:
        typeof fix.accuracy === 'number' && Number.isFinite(fix.accuracy)
          ? Math.round(fix.accuracy)
          : undefined,
      address: (fix.address || '').trim(),
      plate: fix.plate ? fix.plate.trim().toUpperCase() : undefined,
      updatedAt: nowEpochMs(),
    };
    envelope.latest = entry;
    const key = normalizePlateCacheKey(fix.plate);
    if (key) {
      envelope.byPlate = { ...(envelope.byPlate || {}), [key]: entry };
    }
    window.localStorage.setItem(LAST_KNOWN_GPS_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}
import {
  LocalOfflineAiEngine,
  preloadOfflineFaceLandmarker,
} from '../utils/localOfflineAiEngine';
import {
  ArrowLeft,
  Truck,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  AlertTriangle,
  ShieldCheck,
  Flame,
  RotateCcw,
  RefreshCw,
  MapPin,
  Siren,
  UserX,
  WifiOff,
  CloudUpload,
  CheckCircle2,
} from 'lucide-react';

export type CloudSoundType =
  | 'NONE'
  | 'EMERGENCY'
  | 'ORANGE_VOICE'
  | 'POST_RED_VOICE'
  | 'YAWN'
  | 'GENERAL'
  | 'FACE_MISSING';

export interface CloudBehaviorCounts {
  microsleepCount: number;
  lightYawnCount: number;
  deepYawnCount: number;
  yawnCount: number;
  slowBlinkCount: number;
  headDropCount: number;
  distractionCount?: number;
  yellowCount: number;
  yellowThreshold: number;
}

export interface CloudEvidenceCapture {
  folder: string;
  reason: string;
  fileName: string;
  alertEventId?: string;
  alertType?: string;
  severityLevel?: string;
  drowsinessScore?: number;
  ear?: number | null;
  mar?: number | null;
  duration?: string;
}

export interface CloudAiFrameResult {
  status: string;
  state?: 'Normal' | 'Warning' | 'Orange' | 'Danger' | string;
  alertLevel: 'NORMAL' | 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN';
  score: number;
  ear: number | null;
  mar: number | null;
  pitch?: number | null;
  fps?: number;
  faceDetected?: boolean;
  faceMissing?: boolean;
  missingDuration?: number;
  faceBox: [number, number, number, number] | null;
  boxLabel?: string;
  reason: string;
  soundType?: CloudSoundType;
  playSound: boolean;
  behaviors?: CloudBehaviorCounts;
  evidenceCaptured?: CloudEvidenceCapture | null;
  plate?: string;
  deviceCode?: string;
  locationAddress?: string | null;
  lat?: number | null;
  lng?: number | null;
  displayTimeVN?: string;
  serverMs?: number;
  timestamp: number;
}

interface SessionEvidenceItem extends CloudEvidenceCapture {
  capturedAt: string;
}

interface TenantVehicleOption {
  plate: string;
  model: string;
  deviceCode: string;
}

const DISPLAY_WIDTH = 640;
const DISPLAY_HEIGHT = 480;
const FACE_MISSING_REPEAT_MS = 4500;
const STALLED_FRAME_TIMEOUT_MS = 6000;
const MAX_WS_RECONNECT_ATTEMPTS = 5;

function resolveWsEndpoint(plate: string, deviceCode: string, sessionId: string): string {
  const rawWs = (import.meta.env.VITE_AI_WS_URL || '').trim();
  const rawHttp = (import.meta.env.VITE_AI_HTTP_URL || 'https://longrcb05-drivelinker-ai.hf.space').trim();

  let base =
    rawWs ||
    rawHttp.replace(/^https?:\/\//i, (m: string) =>
      m.toLowerCase().startsWith('https') ? 'wss://' : 'ws://'
    );
  base = base.replace(/\/+$/, '');
  if (!base.endsWith('/ws/detect')) {
    base = `${base}/ws/detect`;
  }

  const params = new URLSearchParams({
    plate: plate.trim(),
    deviceCode: deviceCode.trim(),
    sessionId,
  });
  return `${base}?${params.toString()}`;
}

function formatDateTimeVN(tsMs?: number): string {
  const d = tsMs ? new Date(tsMs) : new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    // Fallback thủ công UTC+7 nếu trình duyệt cũ không hỗ trợ timeZone
    const vn = new Date(d.getTime() + 7 * 3600 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()} ${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}:${pad(vn.getUTCSeconds())}`;
  }
}

function getStatusHudColor(alertLevel: CloudAiFrameResult['alertLevel'], state?: string): string {
  if (alertLevel === 'RED' || state === 'Danger') return '#ff2b45';
  if (alertLevel === 'ORANGE' || state === 'Orange') return '#ff9800';
  if (alertLevel === 'YELLOW' || state === 'Warning') return '#ffe600';
  if (alertLevel === 'UNKNOWN') return '#fb7185';
  return '#00ff41';
}

function getFolderBadge(folder: string): { label: string; className: string } {
  if (folder === 'CanhBaoDo') {
    return { label: 'Mức đỏ', className: 'bg-red-50 text-red-700 border-red-200' };
  }
  if (folder === 'CanhBaoCam') {
    return { label: 'Mức cam', className: 'bg-orange-50 text-orange-700 border-orange-200' };
  }
  if (folder === 'CanhBaoVang') {
    return { label: 'Mức vàng', className: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  return { label: 'Mất mặt', className: 'bg-purple-50 text-purple-700 border-purple-200' };
}

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fillStyle: string,
  font: string,
  strokeWidth = 3
): void {
  ctx.font = font;
  ctx.lineJoin = 'round';
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
}

function drawSmartFaceBox(
  ctx: CanvasRenderingContext2D,
  box: [number, number, number, number],
  color: string,
  label: string
): void {
  const [x, y, w, h] = box;
  if (w <= 4 || h <= 4) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  const cornerLen = Math.max(12, Math.min(26, Math.round(Math.min(w, h) * 0.2)));
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, y + cornerLen);
  ctx.lineTo(x, y);
  ctx.lineTo(x + cornerLen, y);

  ctx.moveTo(x + w - cornerLen, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + cornerLen);

  ctx.moveTo(x, y + h - cornerLen);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + cornerLen, y + h);

  ctx.moveTo(x + w - cornerLen, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - cornerLen);
  ctx.stroke();

  const cleanLabel = label.trim() || 'Tỉnh táo';
  ctx.font = 'bold 14px "Segoe UI", system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(cleanLabel);
  const padX = 8;
  const badgeW = Math.ceil(metrics.width) + padX * 2;
  const badgeH = 24;
  const badgeX = Math.max(4, Math.min(x, DISPLAY_WIDTH - badgeW - 4));
  const badgeY = y - badgeH - 2 >= 4 ? y - badgeH - 2 : y + 4;

  ctx.fillStyle = 'rgba(10, 14, 24, 0.85)';
  ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(badgeX, badgeY, badgeW, badgeH);

  ctx.fillStyle = '#ffffff';
  ctx.fillText(cleanLabel, badgeX + padX, badgeY + 17);
  ctx.restore();
}

export default function DriverCamera() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialPlateRef = useRef((searchParams.get('plate') || '').trim().toUpperCase());
  const [plate, setPlate] = useState<string>(() => (searchParams.get('plate') || '').trim().toUpperCase());
  const [deviceCode, setDeviceCode] = useState<string>(() => (searchParams.get('deviceCode') || '').trim().toUpperCase());
  const [vehicleOptions, setVehicleOptions] = useState<TenantVehicleOption[]>([]);
  const [isLoadingFleet, setIsLoadingFleet] = useState<boolean>(() => hasRealTenantToken());

  const [mobileEnv] = useState(() => detectMobileEnvironment());
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [isRunning, setIsRunning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [reconnectingMsg, setReconnectingMsg] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<CloudAiFrameResult | null>(null);
  const [evidenceFeed, setEvidenceFeed] = useState<SessionEvidenceItem[]>([]);
  const [initialCachedGps] = useState<CachedGpsFix | null>(() =>
    readLastKnownGps((searchParams.get('plate') || '').trim().toUpperCase())
  );
  const [resolvedAddress, setResolvedAddress] = useState<string>(
    () => initialCachedGps?.address || ''
  );
  const [currentCoords, setCurrentCoords] = useState<{ lat: number; lng: number } | null>(() =>
    initialCachedGps ? { lat: initialCachedGps.lat, lng: initialCachedGps.lng } : null
  );
  const [gpsSourceMode, setGpsSourceMode] = useState<'SATELLITE' | 'WIFI_OS' | 'CACHED' | 'NONE'>(() =>
    initialCachedGps ? 'CACHED' : 'NONE'
  );
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(() =>
    typeof initialCachedGps?.accuracy === 'number' ? initialCachedGps.accuracy : null
  );
  const [gpsDiagnostic, setGpsDiagnostic] = useState<{
    kind: 'ERROR' | 'WEAK' | 'SEARCHING';
    message: string;
  } | null>(null);
  const [remoteAlarmBanner, setRemoteAlarmBanner] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() => getOfflineSyncSnapshot().isOnline);
  const [pendingOfflineCounts, setPendingOfflineCounts] = useState<OfflineSyncCounts>(
    () => getOfflineSyncSnapshot().counts
  );
  const [isLocalAiActive, setIsLocalAiActive] = useState<boolean>(false);
  const [isSyncingOffline, setIsSyncingOffline] = useState<boolean>(
    () => getOfflineSyncSnapshot().isSyncing
  );
  const [offlineSyncNotice, setOfflineSyncNotice] = useState<string | null>(
    () => getOfflineSyncSnapshot().lastSyncNotice
  );
  const wsConnectedRef = useRef<boolean>(false);
  const localAiEngineRef = useRef<LocalOfflineAiEngine>(new LocalOfflineAiEngine());
  const localAiLoopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localAiActiveRef = useRef<boolean>(false);
  const localCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const resolvedAddressRef = useRef<string>(initialCachedGps?.address || '');
  const currentCoordsRef = useRef<{ lat: number; lng: number } | null>(
    initialCachedGps ? { lat: initialCachedGps.lat, lng: initialCachedGps.lng } : null
  );
  const lastResolvedAddrCoordsRef = useRef<{ lat: number; lng: number } | null>(
    initialCachedGps && initialCachedGps.address
      ? { lat: initialCachedGps.lat, lng: initialCachedGps.lng }
      : null
  );
  const gpsSourceModeRef = useRef<'SATELLITE' | 'WIFI_OS' | 'CACHED' | 'NONE'>(
    initialCachedGps ? 'CACHED' : 'NONE'
  );
  const sessionHasLiveGpsFixRef = useRef<boolean>(false);
  const sessionLockedStrictGpsRef = useRef<boolean>(false);
  const geoHighAccuracyFallbackRef = useRef<boolean>(false);
  const geoHighAccRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geoPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const geoPollInFlightRef = useRef<boolean>(false);
  const lastAcceptedAccuracyRef = useRef<number | null>(
    typeof initialCachedGps?.accuracy === 'number' ? initialCachedGps.accuracy : null
  );
  const lastAcceptedGpsAtRef = useRef<number>(initialCachedGps?.updatedAt || 0);
  const lastGoodGpsAtRef = useRef<number>(
    typeof initialCachedGps?.accuracy === 'number' && initialCachedGps.accuracy <= GOOD_GPS_ACCURACY_M
      ? initialCachedGps.updatedAt
      : 0
  );
  const lastBeSyncedCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastTabBroadcastAtRef = useRef<number>(0);
  const currentPlateStateRef = useRef<string>(plate);
  const currentDeviceStateRef = useRef<string>(deviceCode);
  const remoteSirenAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteAlarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledAlarmIdsRef = useRef<Set<string>>(new Set());
  const lastAlarmPollTsRef = useRef<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const frameLoopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const sessionIdRef = useRef<string>('');
  const activePlateRef = useRef<string>('');
  const activeDeviceRef = useRef<string>('');
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const adaptiveCtrlRef = useRef<MobileAdaptiveController>(new MobileAdaptiveController(mobileEnv));
  const lastSentDimsRef = useRef<{ width: number; height: number }>({
    width: DISPLAY_WIDTH,
    height: DISPLAY_HEIGHT,
  });
  const frameSentAtRef = useRef<number>(0);
  const latestResultRef = useRef<CloudAiFrameResult | null>(null);
  const targetBoxRef = useRef<[number, number, number, number] | null>(null);
  const smoothedBoxRef = useRef<[number, number, number, number] | null>(null);
  const hudRafRef = useRef<number | null>(null);

  const geoWatchIdRef = useRef<number | null>(null);
  const lastGpsPushAtRef = useRef<number>(0);
  const lastBeGpsSyncAtRef = useRef<number>(0);
  const lastBeGpsGridRef = useRef<string>('');
  const awaitingReplyRef = useRef(false);
  const manualStopRef = useRef(false);
  const isRunningRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  const frameCounterRef = useRef(0);
  const latestFpsRef = useRef(0);

  // 3 file âm thanh cảnh báo thật + phản hồi rung Haptic cho Mobile
  const sirenAudioRef = useRef<HTMLAudioElement | null>(null);
  const drowsyVoiceRef = useRef<HTMLAudioElement | null>(null);
  const faceMissingAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeSoundTypeRef = useRef<CloudSoundType>('NONE');
  const lastFaceMissingPlayAtRef = useRef<number>(0);
  const lastVibrateAtRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastFallbackBeepAtRef = useRef<number>(0);
  const lastSignalBeepRef = useRef<{ kind: 'OFFLINE' | 'ONLINE' | null; at: number }>({
    kind: null,
    at: 0,
  });
  const prevNetworkOnlineRef = useRef<boolean>(getOfflineSyncSnapshot().isOnline);

  const silenceRemoteCabinAudio = () => {
    if (remoteAlarmTimerRef.current) {
      clearTimeout(remoteAlarmTimerRef.current);
      remoteAlarmTimerRef.current = null;
    }
    const remoteAudio = remoteSirenAudioRef.current;
    if (remoteAudio) {
      try {
        remoteAudio.pause();
        remoteAudio.currentTime = 0;
        remoteAudio.loop = false;
      } catch {
        // Bỏ qua lỗi dừng còi từ xa
      }
    }
  };

  const stopRemoteCabinSiren = () => {
    silenceRemoteCabinAudio();
    setRemoteAlarmBanner(null);
  };

  const triggerRemoteCabinSiren = (alarmId: string, durationMs = 5000, targetPlate?: string) => {
    if (alarmId && handledAlarmIdsRef.current.has(alarmId)) {
      return;
    }
    if (alarmId) {
      handledAlarmIdsRef.current.add(alarmId);
      if (handledAlarmIdsRef.current.size > 50) {
        const first = handledAlarmIdsRef.current.values().next().value;
        if (first) handledAlarmIdsRef.current.delete(first);
      }
    }

    stopRemoteCabinSiren();
    const safeDuration = Math.max(2000, Math.min(15000, durationMs));
    const displayPlate = targetPlate || currentPlateStateRef.current || activePlateRef.current;
    setRemoteAlarmBanner(
      `Cảnh báo khẩn cấp từ Trung tâm điều hành${displayPlate ? ` (${displayPlate})` : ''} — Đang phát còi cabin!`
    );
    triggerMobileHapticAlert('EMERGENCY', lastVibrateAtRef);

    if (soundEnabledRef.current) {
      if (!remoteSirenAudioRef.current) {
        const audio = new Audio('/sounds/am_thanh_canh_bao.wav');
        audio.preload = 'auto';
        remoteSirenAudioRef.current = audio;
      }
      const remoteAudio = remoteSirenAudioRef.current;
      remoteAudio.loop = true;
      remoteAudio.currentTime = 0;
      void remoteAudio.play().catch(() => {
        playFallbackBeep(true);
      });
    }

    remoteAlarmTimerRef.current = setTimeout(() => {
      stopRemoteCabinSiren();
    }, safeDuration);
  };

  const stopAllAudio = () => {
    activeSoundTypeRef.current = 'NONE';
    const elements = [sirenAudioRef.current, drowsyVoiceRef.current, faceMissingAudioRef.current];
    for (const el of elements) {
      if (!el) continue;
      try {
        el.pause();
        el.currentTime = 0;
        el.loop = false;
      } catch {
        // Bỏ qua lỗi dừng audio
      }
    }
  };

  const ensureAudioElements = () => {
    if (!sirenAudioRef.current) {
      const a = new Audio('/sounds/am_thanh_canh_bao.wav');
      a.preload = 'auto';
      sirenAudioRef.current = a;
    }
    if (!drowsyVoiceRef.current) {
      const a = new Audio('/sounds/nhac_nho_tap_trung.mp3');
      a.preload = 'auto';
      drowsyVoiceRef.current = a;
    }
    if (!faceMissingAudioRef.current) {
      const a = new Audio('/sounds/canh_bao_mat_mat.mp3');
      a.preload = 'auto';
      faceMissingAudioRef.current = a;
    }
    if (!remoteSirenAudioRef.current) {
      const a = new Audio('/sounds/am_thanh_canh_bao.wav');
      a.preload = 'auto';
      remoteSirenAudioRef.current = a;
    }
  };

  const unlockAudioOnUserGesture = () => {
    ensureAudioElements();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        if (audioCtxRef.current.state === 'suspended') {
          void audioCtxRef.current.resume();
        }
      }
      const elements = [
        sirenAudioRef.current,
        drowsyVoiceRef.current,
        faceMissingAudioRef.current,
        remoteSirenAudioRef.current,
      ];
      for (const el of elements) {
        if (!el) continue;
        el.muted = true;
        const p = el.play();
        if (p) {
          void p
            .then(() => {
              el.pause();
              el.currentTime = 0;
              el.muted = false;
            })
            .catch(() => {
              el.muted = false;
            });
        } else {
          el.muted = false;
        }
      }
    } catch {
      // Bỏ qua nếu trình duyệt hạn chế
    }
  };

  const playFallbackBeep = (urgent: boolean) => {
    const now = Date.now();
    if (now - lastFallbackBeepAtRef.current < (urgent ? 850 : 1800)) return;
    lastFallbackBeepAtRef.current = now;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? 'sawtooth' : 'sine';
      osc.frequency.value = urgent ? 960 : 660;
      gain.gain.value = urgent ? 0.18 : 0.12;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (urgent ? 0.28 : 0.18));
    } catch {
      // Bỏ qua
    }
  };

  /**
   * Phát tiếng bíp còi áp điện (piezo buzzer)
   * - Sóng vuông qua bộ lọc bandpass ~2.95kHz tạo âm "Bíp" phần cứng sắc gọn, hoạt động 100% offline.
   * - OFFLINE (Mất mạng tạm thời): 3 tiếng bíp ngắn cảnh báo mất tín hiệu (Bíp · Bíp · Bíp).
   * - ONLINE (Có mạng trở lại): 2 tiếng bíp lên tông xác nhận có tín hiệu (Bíp · Bíiip).
   */
  const playTctGpsSignalBeep = (kind: 'OFFLINE' | 'ONLINE') => {
    if (!soundEnabledRef.current) return;
    const now = nowEpochMs();
    if (
      lastSignalBeepRef.current.kind === kind &&
      now - lastSignalBeepRef.current.at < 1500
    ) {
      return;
    }
    lastSignalBeepRef.current = { kind, at: now };

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const pattern: Array<{ freq: number; duration: number; gapAfter: number }> =
        kind === 'OFFLINE'
          ? [
            { freq: 2950, duration: 0.105, gapAfter: 0.085 },
            { freq: 2850, duration: 0.105, gapAfter: 0.085 },
            { freq: 2700, duration: 0.12, gapAfter: 0 },
          ]
          : [
            { freq: 2750, duration: 0.085, gapAfter: 0.075 },
            { freq: 3150, duration: 0.21, gapAfter: 0 },
          ];

      let cursor = ctx.currentTime + 0.015;
      for (const step of pattern) {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();

        osc.type = 'square';
        osc.frequency.setValueAtTime(step.freq, cursor);

        // Mô phỏng cộng hưởng loa piezo hộp đen TCTGPS (~2.95 kHz)
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(step.freq, cursor);
        filter.Q.setValueAtTime(3.2, cursor);

        gain.gain.setValueAtTime(0.0001, cursor);
        gain.gain.linearRampToValueAtTime(0.24, cursor + 0.006);
        gain.gain.setValueAtTime(0.24, cursor + Math.max(0.012, step.duration - 0.012));
        gain.gain.exponentialRampToValueAtTime(0.0001, cursor + step.duration);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);

        osc.start(cursor);
        osc.stop(cursor + step.duration + 0.008);
        cursor += step.duration + step.gapAfter;
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn phát âm thanh trước khi người dùng tương tác
    }
  };

  const syncAudioStateMachine = (soundType: CloudSoundType) => {
    if (soundType === 'EMERGENCY') {
      triggerMobileHapticAlert('EMERGENCY', lastVibrateAtRef);
    } else if (soundType === 'ORANGE_VOICE' || soundType === 'POST_RED_VOICE') {
      triggerMobileHapticAlert('ORANGE', lastVibrateAtRef);
    } else if (soundType === 'FACE_MISSING') {
      triggerMobileHapticAlert('FACE_MISSING', lastVibrateAtRef);
    } else if (soundType === 'YAWN') {
      triggerMobileHapticAlert('YAWN', lastVibrateAtRef);
    }

    if (!soundEnabledRef.current || soundType === 'NONE') {
      if (activeSoundTypeRef.current !== 'NONE') {
        stopAllAudio();
      }
      return;
    }

    ensureAudioElements();
    const prevType = activeSoundTypeRef.current;

    if (soundType === 'EMERGENCY') {
      if (prevType !== 'EMERGENCY') {
        stopAllAudio();
        activeSoundTypeRef.current = 'EMERGENCY';
        const siren = sirenAudioRef.current;
        if (siren) {
          siren.loop = true;
          siren.currentTime = 0;
          void siren.play().catch(() => playFallbackBeep(true));
        } else {
          playFallbackBeep(true);
        }
      }
      return;
    }

    if (soundType === 'ORANGE_VOICE' || soundType === 'POST_RED_VOICE') {
      if (prevType !== soundType) {
        stopAllAudio();
        activeSoundTypeRef.current = soundType;
        const voice = drowsyVoiceRef.current;
        if (voice) {
          voice.loop = false;
          voice.currentTime = 0;
          void voice.play().catch(() => playFallbackBeep(false));
        } else {
          playFallbackBeep(false);
        }
      }
      return;
    }

    if (soundType === 'FACE_MISSING') {
      const now = Date.now();
      const shouldReplay =
        prevType !== 'FACE_MISSING' || now - lastFaceMissingPlayAtRef.current >= FACE_MISSING_REPEAT_MS;
      if (shouldReplay) {
        if (prevType !== 'FACE_MISSING') {
          stopAllAudio();
        }
        activeSoundTypeRef.current = 'FACE_MISSING';
        lastFaceMissingPlayAtRef.current = now;
        const missingVoice = faceMissingAudioRef.current;
        if (missingVoice) {
          missingVoice.loop = false;
          missingVoice.currentTime = 0;
          void missingVoice.play().catch(() => playFallbackBeep(false));
        } else {
          playFallbackBeep(false);
        }
      }
      return;
    }

    if (soundType === 'YAWN' || soundType === 'GENERAL') {
      if (prevType !== soundType) {
        stopAllAudio();
        activeSoundTypeRef.current = soundType;
        const siren = sirenAudioRef.current;
        if (siren) {
          siren.loop = false;
          siren.currentTime = 0;
          void siren.play().catch(() => playFallbackBeep(false));
        } else {
          playFallbackBeep(false);
        }
      }
    }
  };

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    if (!soundEnabled) {
      stopAllAudio();
      silenceRemoteCabinAudio();
    }
  }, [soundEnabled]);

  useEffect(() => {
    currentPlateStateRef.current = plate;
    currentDeviceStateRef.current = deviceCode;
  }, [plate, deviceCode]);

  // Kiểm tra định kỳ lệnh phát còi cabin khẩn cấp từ Backend (/api/ai/cabin-alarm) để hoạt động xuyên thiết bị
  useEffect(() => {
    if (!hasRealTenantToken()) return;
    if (lastAlarmPollTsRef.current === 0) {
      lastAlarmPollTsRef.current = Date.now();
    }
    let mounted = true;

    const pollTimer = setInterval(() => {
      const targetPlate = (activePlateRef.current || currentPlateStateRef.current || '').trim().toUpperCase();
      const targetDevice = (activeDeviceRef.current || currentDeviceStateRef.current || '').trim().toUpperCase();
      if (!targetPlate && !targetDevice) return;

      void trackingService
        .pollCabinAlarm({
          plate: targetPlate || undefined,
          deviceCode: targetDevice || undefined,
          after: lastAlarmPollTsRef.current,
        })
        .then((res) => {
          if (!mounted) return;
          const payload = res?.data || res;
          const alarm = payload?.alarm as
            | { alarmId?: string; durationMs?: number; triggeredAt?: number; vehiclePlate?: string }
            | null
            | undefined;
          if (payload?.active && alarm?.alarmId) {
            if (typeof alarm.triggeredAt === 'number' && alarm.triggeredAt > lastAlarmPollTsRef.current) {
              lastAlarmPollTsRef.current = alarm.triggeredAt;
            }
            triggerRemoteCabinSiren(alarm.alarmId, alarm.durationMs || 5000, alarm.vehiclePlate);
          }
        })
        .catch(() => {
          // Bỏ qua lỗi mạng thoáng qua
        });
    }, 1800);

    return () => {
      mounted = false;
      clearInterval(pollTimer);
    };
  }, []);

  useEffect(() => {
    const fpsTimer = setInterval(() => {
      latestFpsRef.current = frameCounterRef.current;
      frameCounterRef.current = 0;
    }, 1000);
    return () => clearInterval(fpsTimer);
  }, []);

  // Tự động cấp lại Screen Wake Lock khi tài xế quay lại tab trình duyệt trên điện thoại
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isRunningRef.current) {
        void acquireScreenWakeLock().then((sentinel) => {
          if (sentinel) wakeLockRef.current = sentinel;
        });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Ghi nhận lịch sử truy cập hạng mục Camera AI giả lập
  useEffect(() => {
    void tenantService.recordModuleAccess('/camera');
  }, []);

  // Tải danh sách xe & thiết bị thuộc doanh nghiệp đang đăng nhập
  useEffect(() => {
    if (!hasRealTenantToken()) return;
    let mounted = true;

    Promise.allSettled([
      axiosClient.get('/vehicles'),
      axiosClient.get('/tracking/positions'),
    ])
      .then(([vehRes, posRes]) => {
        if (!mounted) return;
        const mapByPlate = new Map<string, TenantVehicleOption>();

        const posRaw = posRes.status === 'fulfilled' ? (posRes.value?.data?.data || posRes.value?.data) : [];
        if (Array.isArray(posRaw)) {
          for (const p of posRaw) {
            const lp = String(p.plateNumber || p.licensePlate || '').trim().toUpperCase();
            if (!lp) continue;
            const devCode = String(p.device?.deviceCode || p.device?.serialNumber || '').trim().toUpperCase();
            mapByPlate.set(lp, {
              plate: lp,
              model: [p.make, p.model].filter(Boolean).join(' '),
              deviceCode: devCode,
            });
          }
        }

        const vehRaw = vehRes.status === 'fulfilled' ? (vehRes.value?.data?.data || vehRes.value?.data) : [];
        if (Array.isArray(vehRaw)) {
          for (const v of vehRaw) {
            const lp = String(v.licensePlate || v.plateNumber || '').trim().toUpperCase();
            if (!lp) continue;
            const existing = mapByPlate.get(lp);
            const firstDev = Array.isArray(v.devices) && v.devices.length > 0 ? v.devices[0] : v.device;
            const devCode = String(
              firstDev?.deviceCode || firstDev?.serialNumber || existing?.deviceCode || ''
            )
              .trim()
              .toUpperCase();
            mapByPlate.set(lp, {
              plate: lp,
              model: existing?.model || [v.brand, v.model].filter(Boolean).join(' '),
              deviceCode: devCode,
            });
          }
        }

        const options = Array.from(mapByPlate.values());
        setVehicleOptions(options);

        // Chỉ tự điền mã thiết bị nếu URL có truyền sẵn ?plate=...; mặc định để trống cho người dùng tự chọn xe test giả lập
        const qpPlate = initialPlateRef.current;
        if (qpPlate && options.length > 0) {
          const matched = options.find((o) => o.plate === qpPlate);
          if (matched) {
            setPlate(matched.plate);
            setDeviceCode(matched.deviceCode || '');
          }
        }
      })
      .finally(() => {
        if (mounted) setIsLoadingFleet(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Vẽ HUD & khung mặt mượt 60 FPS (nội suy EMA tọa độ khung mặt để không bị giật cục theo độ trễ mạng Cloud)
  const drawOverlay = (
    result: CloudAiFrameResult,
    interpolatedBox: [number, number, number, number] | null
  ) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const hudState =
      result.state ||
      (result.alertLevel === 'RED'
        ? 'Danger'
        : result.alertLevel === 'ORANGE'
          ? 'Orange'
          : result.alertLevel === 'YELLOW'
            ? 'Warning'
            : 'Normal');
    const statusColor = getStatusHudColor(result.alertLevel, hudState);

    drawOutlinedText(
      ctx,
      `Score: ${result.score}/100`,
      16,
      36,
      statusColor,
      'bold 24px "Segoe UI", system-ui, sans-serif',
      4
    );
    drawOutlinedText(
      ctx,
      `State: ${hudState}`,
      16,
      68,
      statusColor,
      'bold 24px "Segoe UI", system-ui, sans-serif',
      4
    );

    let yCursor = 98;
    const hasViolationText =
      Boolean(result.reason) &&
      result.reason !== 'Tỉnh táo' &&
      !result.reason.startsWith('KHONG THAY KHUON MAT');

    if (hasViolationText) {
      const reasonColor =
        result.alertLevel === 'RED'
          ? '#ff3b4f'
          : result.alertLevel === 'ORANGE'
            ? '#ff9800'
            : '#ffe600';
      drawOutlinedText(
        ctx,
        `Reason: ${result.reason}`,
        16,
        yCursor,
        reasonColor,
        'bold 14px "Segoe UI", system-ui, sans-serif',
        3
      );
      yCursor += 24;
    }

    const b = result.behaviors;
    const microsleep = b?.microsleepCount ?? 0;
    const yawnTotal = b?.yawnCount ?? 0;
    const slowBlink = b?.slowBlinkCount ?? 0;
    const headDrop = b?.headDropCount ?? 0;
    const yellowCount = b?.yellowCount ?? 0;
    const yellowMax = b?.yellowThreshold ?? 5;

    drawOutlinedText(
      ctx,
      `Dem vi pham: Ngu gat: ${microsleep} | Ngap: ${yawnTotal} | Chop mat cham: ${slowBlink} | Guc dau: ${headDrop} | Vang: ${yellowCount}/${yellowMax}`,
      16,
      yCursor,
      '#ffffff',
      '600 13.5px "Segoe UI", system-ui, sans-serif',
      3
    );
    yCursor += 24;

    const shownFps = typeof result.fps === 'number' && result.fps > 0 ? result.fps : latestFpsRef.current;
    const metricsLine =
      result.faceDetected && result.ear !== null && result.mar !== null
        ? `EAR: ${result.ear.toFixed(2)} | MAR: ${result.mar.toFixed(2)} | Pitch: ${(result.pitch ?? 0).toFixed(1)} deg | FPS: ${shownFps.toFixed(1)}`
        : `EAR: -- | MAR: -- | Pitch: -- | FPS: ${shownFps.toFixed(1)} (NO FACE)`;

    drawOutlinedText(
      ctx,
      metricsLine,
      16,
      yCursor,
      result.faceDetected ? '#00e5ff' : '#cbd5e1',
      '600 13.5px "Consolas", "Segoe UI", monospace',
      3
    );
    yCursor += 22;

    drawOutlinedText(
      ctx,
      result.displayTimeVN || formatDateTimeVN(result.timestamp || Date.now()),
      16,
      yCursor,
      '#f8fafc',
      '500 13px "Consolas", monospace',
      3
    );

    if (result.faceMissing) {
      yCursor += 28;
      const missingText = `KHONG THAY KHUON MAT! (${(result.missingDuration ?? 0).toFixed(1)}s)`;
      drawOutlinedText(
        ctx,
        missingText,
        16,
        yCursor,
        '#ff3b4f',
        'bold 17px "Segoe UI", system-ui, sans-serif',
        4
      );
    }

    if (interpolatedBox && interpolatedBox.length === 4) {
      drawSmartFaceBox(ctx, interpolatedBox, statusColor, result.boxLabel || result.reason || 'Tỉnh táo');
    }
  };

  const stopHudLoop = () => {
    if (hudRafRef.current !== null) {
      cancelAnimationFrame(hudRafRef.current);
      hudRafRef.current = null;
    }
    latestResultRef.current = null;
    targetBoxRef.current = null;
    smoothedBoxRef.current = null;
  };

  const startHudLoop = () => {
    if (hudRafRef.current !== null) return;
    const renderTick = () => {
      if (!isRunningRef.current) {
        hudRafRef.current = null;
        return;
      }
      const res = latestResultRef.current;
      if (res) {
        const target = targetBoxRef.current;
        if (!target) {
          smoothedBoxRef.current = null;
        } else if (!smoothedBoxRef.current) {
          smoothedBoxRef.current = [...target];
        } else {
          const alpha = 0.35;
          smoothedBoxRef.current = [
            Math.round(smoothedBoxRef.current[0] + (target[0] - smoothedBoxRef.current[0]) * alpha),
            Math.round(smoothedBoxRef.current[1] + (target[1] - smoothedBoxRef.current[1]) * alpha),
            Math.round(smoothedBoxRef.current[2] + (target[2] - smoothedBoxRef.current[2]) * alpha),
            Math.round(smoothedBoxRef.current[3] + (target[3] - smoothedBoxRef.current[3]) * alpha),
          ];
        }
        drawOverlay(res, smoothedBoxRef.current);
      }
      hudRafRef.current = requestAnimationFrame(renderTick);
    };
    hudRafRef.current = requestAnimationFrame(renderTick);
  };

  const clearGeoWatchOnly = () => {
    if (geoHighAccRetryTimerRef.current) {
      clearTimeout(geoHighAccRetryTimerRef.current);
      geoHighAccRetryTimerRef.current = null;
    }
    if (geoWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
  };

  const stopGeolocation = () => {
    clearGeoWatchOnly();
    if (geoPollTimerRef.current) {
      clearInterval(geoPollTimerRef.current);
      geoPollTimerRef.current = null;
    }
    geoPollInFlightRef.current = false;
  };

  const hydrateCachedGpsIfEmpty = (targetPlate?: string) => {
    if (currentCoordsRef.current) return;
    const cached = readLastKnownGps(
      targetPlate || activePlateRef.current || currentPlateStateRef.current
    );
    if (!cached) return;
    currentCoordsRef.current = { lat: cached.lat, lng: cached.lng };
    setCurrentCoords({ lat: cached.lat, lng: cached.lng });
    gpsSourceModeRef.current = 'CACHED';
    setGpsSourceMode('CACHED');
    if (cached.address) {
      resolvedAddressRef.current = cached.address;
      lastResolvedAddrCoordsRef.current = { lat: cached.lat, lng: cached.lng };
      setResolvedAddress(cached.address);
    }
  };

  const startGeolocation = (forceRestart = false) => {
    hydrateCachedGpsIfEmpty();
    if (!('geolocation' in navigator)) {
      setGpsDiagnostic({
        kind: 'ERROR',
        message: 'Trình duyệt không hỗ trợ định vị GPS (Geolocation API).',
      });
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsDiagnostic({
        kind: 'ERROR',
        message: 'Cần truy cập qua HTTPS (hoặc localhost) để trình duyệt cho phép định vị GPS.',
      });
      return;
    }
    // Giữ nguyên luồng khóa vệ tinh GPS đang chạy khi chuyển qua lại giữa Cloud AI và Offline AI
    if (!forceRestart && geoWatchIdRef.current !== null) return;
    geoHighAccuracyFallbackRef.current = false;
    setGpsDiagnostic((prev) =>
      currentCoordsRef.current ? prev : { kind: 'SEARCHING', message: 'Đang dò tín hiệu định vị...' }
    );

    const isMobileDevice = mobileEnv.isMobile;
    const sourcePlatform: 'MOBILE' | 'DESKTOP' = isMobileDevice ? 'MOBILE' : 'DESKTOP';

    const handlePositionFix = (pos: GeolocationPosition) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (!isValidGpsCoords(lat, lng)) return;

      const now = Date.now();
      const rawAccuracy =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy >= 0
          ? Math.round(pos.coords.accuracy)
          : undefined;

      // 1. Bộ lọc sai số thích ứng 2 hệ (Điện thoại & Laptop/PC):
      //    - Điện thoại: nhận tạm <= 500m lúc cold-start/trong nhà; sau khi khóa <= 100m thì chặn > 100m.
      //    - Laptop/PC: nhận Windows Location/Wi-Fi <= 1.500m (vẫn chặn triệt để định vị IP lệch tỉnh/thành phố).
      const maxAllowedAccuracy = isMobileDevice
        ? sessionLockedStrictGpsRef.current
          ? MOBILE_LOCKED_MAX_ACCURACY_M
          : MOBILE_INITIAL_MAX_ACCURACY_M
        : sessionLockedStrictGpsRef.current &&
          lastGoodGpsAtRef.current > 0 &&
          now - lastGoodGpsAtRef.current < 3 * 60 * 1000
          ? MOBILE_LOCKED_MAX_ACCURACY_M
          : DESKTOP_MAX_ACCURACY_M;

      if (rawAccuracy !== undefined && rawAccuracy > maxAllowedAccuracy) {
        if (!sessionHasLiveGpsFixRef.current) {
          const accText =
            rawAccuracy >= 1000 ? `${(rawAccuracy / 1000).toFixed(1)}km` : `${rawAccuracy}m`;
          setGpsDiagnostic({
            kind: 'WEAK',
            message: `Tín hiệu định vị yếu (±${accText}) — Đang chờ khóa vị trí chính xác hơn...`,
          });
        }
        return;
      }

      // 2. Nếu vừa khóa vệ tinh GNSS chuẩn (<= 35m trong 3 phút gần nhất), không cho tín hiệu > 65m ghi đè ngược
      if (
        rawAccuracy !== undefined &&
        rawAccuracy > STRICT_OVERWRITE_MAX_ACCURACY_M &&
        lastGoodGpsAtRef.current > 0 &&
        now - lastGoodGpsAtRef.current < 3 * 60 * 1000
      ) {
        return;
      }

      // 3. Chặn xung nhảy GPS bất thường (> 250m trong < 10 giây khi độ chính xác > 35m và đã có tín hiệu khóa chặt)
      const prevCoords = currentCoordsRef.current;
      if (prevCoords && sessionLockedStrictGpsRef.current && lastAcceptedGpsAtRef.current > 0) {
        const dtSec = (now - lastAcceptedGpsAtRef.current) / 1000;
        if (dtSec > 0 && dtSec < 10) {
          const jumpMeters = haversineMeters(prevCoords.lat, prevCoords.lng, lat, lng);
          if (jumpMeters > 250 && (rawAccuracy === undefined || rawAccuracy > GOOD_GPS_ACCURACY_M)) {
            return;
          }
        }
      }

      const isStrictPrecision = rawAccuracy === undefined || rawAccuracy <= MOBILE_LOCKED_MAX_ACCURACY_M;
      sessionHasLiveGpsFixRef.current = true;
      if (isStrictPrecision) {
        sessionLockedStrictGpsRef.current = true;
      }

      currentCoordsRef.current = { lat, lng };
      setCurrentCoords({ lat, lng });
      setGpsDiagnostic(null);
      lastAcceptedGpsAtRef.current = now;
      if (rawAccuracy !== undefined) {
        lastAcceptedAccuracyRef.current = rawAccuracy;
        setGpsAccuracyMeters(rawAccuracy);
        if (rawAccuracy <= GOOD_GPS_ACCURACY_M) {
          lastGoodGpsAtRef.current = now;
        }
      }
      const nextSourceMode: 'SATELLITE' | 'WIFI_OS' = isStrictPrecision ? 'SATELLITE' : 'WIFI_OS';
      gpsSourceModeRef.current = nextSourceMode;
      setGpsSourceMode(nextSourceMode);

      const activePlate = (activePlateRef.current || currentPlateStateRef.current || '')
        .trim()
        .toUpperCase();
      const isCurrentlyOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      const cacheMaxAcc = isMobileDevice ? MOBILE_INITIAL_MAX_ACCURACY_M : DESKTOP_MAX_ACCURACY_M;

      // Chuyển đổi tọa độ GPS sang địa chỉ thực tế tiếng Việt (ưu tiên cache cục bộ để hoạt động cả khi ngoại tuyến)
      const cachedAddr = getCachedReverseAddress(lat, lng);
      if (cachedAddr) {
        resolvedAddressRef.current = cachedAddr;
        lastResolvedAddrCoordsRef.current = { lat, lng };
        setResolvedAddress(cachedAddr);
        saveLastKnownGps({
          lat,
          lng,
          accuracy: rawAccuracy,
          address: cachedAddr,
          plate: activePlate,
          maxAcceptableAccuracyM: cacheMaxAcc,
        });
      } else if (isCurrentlyOnline) {
        saveLastKnownGps({
          lat,
          lng,
          accuracy: rawAccuracy,
          address: resolvedAddressRef.current,
          plate: activePlate,
          maxAcceptableAccuracyM: cacheMaxAcc,
        });
        void reverseGeocodeVietnamese(lat, lng).then((addr) => {
          if (addr) {
            resolvedAddressRef.current = addr;
            lastResolvedAddrCoordsRef.current = { lat, lng };
            setResolvedAddress(addr);
            saveLastKnownGps({
              lat,
              lng,
              accuracy: rawAccuracy,
              address: addr,
              plate: activePlate,
              maxAcceptableAccuracyM: cacheMaxAcc,
            });
            const openWs = wsRef.current;
            if (openWs && openWs.readyState === WebSocket.OPEN) {
              openWs.send(JSON.stringify({ type: 'gps', lat, lng, address: addr }));
            }
          }
        });
      } else {
        // Khi đang ngoại tuyến và xe di chuyển xa vùng địa chỉ cũ (>150m), xóa tên đường cũ để hiển thị tọa độ vệ tinh thực
        const prevAddrCoords = lastResolvedAddrCoordsRef.current;
        if (
          prevAddrCoords &&
          haversineMeters(prevAddrCoords.lat, prevAddrCoords.lng, lat, lng) > 150
        ) {
          resolvedAddressRef.current = '';
          lastResolvedAddrCoordsRef.current = null;
          setResolvedAddress('');
        }
        saveLastKnownGps({
          lat,
          lng,
          accuracy: rawAccuracy,
          address: resolvedAddressRef.current,
          plate: activePlate,
          maxAcceptableAccuracyM: cacheMaxAcc,
        });
      }

      const rawSpeedMs = pos.coords.speed;
      const speedKmh =
        typeof rawSpeedMs === 'number' && Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0
          ? Math.round(rawSpeedMs * 3.6 * 10) / 10
          : undefined;
      const movementStatus: 'MOVING' | 'STOPPED' =
        speedKmh !== undefined && speedKmh < 2 ? 'STOPPED' : 'MOVING';

      // Đẩy GPS lên Backend (/api/tracking/camera-gps) mỗi 4 giây hoặc ngay khi xe di chuyển >= 10m
      // để định vị cuối cùng bám sát từng số nhà trên trục đường thực tế (tự xếp hàng IndexedDB khi ngoại tuyến).
      const movedMetersSinceSync = lastBeSyncedCoordsRef.current
        ? haversineMeters(
          lastBeSyncedCoordsRef.current.lat,
          lastBeSyncedCoordsRef.current.lng,
          lat,
          lng
        )
        : Infinity;
      const gridKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      if (
        hasRealTenantToken() &&
        activePlate &&
        (movedMetersSinceSync >= 10 ||
          (gridKey !== lastBeGpsGridRef.current && now - lastBeGpsSyncAtRef.current >= 2000) ||
          now - lastBeGpsSyncAtRef.current >= 4000)
      ) {
        lastBeGpsGridRef.current = gridKey;
        lastBeGpsSyncAtRef.current = now;
        lastBeSyncedCoordsRef.current = { lat, lng };
        void dispatchOrQueueOfflineGps({
          gpsPayload: {
            vehiclePlate: activePlate,
            latitude: lat,
            longitude: lng,
            accuracy: rawAccuracy,
            sourcePlatform,
            speed: speedKmh,
            movementStatus,
            recordedAt: new Date(now).toISOString(),
          },
          clientTimestampMs: now,
        });
      }

      if (now - lastGpsPushAtRef.current < 2000) return;
      lastGpsPushAtRef.current = now;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'gps',
            lat,
            lng,
            address: resolvedAddressRef.current || undefined,
          })
        );
      }
    };

    const beginWatch = (useHighAccuracy: boolean) => {
      clearGeoWatchOnly();
      try {
        geoWatchIdRef.current = navigator.geolocation.watchPosition(
          handlePositionFix,
          (err) => {
            // Luôn giữ lại vị trí GPS gần nhất đã lưu cục bộ khi thiết bị tạm mất tín hiệu định vị
            hydrateCachedGpsIfEmpty();

            if (err.code === 1) {
              setGpsDiagnostic({
                kind: 'ERROR',
                message: 'Chưa cấp quyền Vị trí — Hãy bật Quyền Vị trí (Location) cho trình duyệt.',
              });
              return;
            }

            if (err.code === 2 && !sessionHasLiveGpsFixRef.current) {
              setGpsDiagnostic({
                kind: 'ERROR',
                message: isMobileDevice
                  ? 'Không nhận được tín hiệu GPS — Hãy bật Định vị (Location/GPS) trên điện thoại.'
                  : 'Thiết bị chưa bật Dịch vụ vị trí (Windows Location) hoặc chưa quét được Wi-Fi.',
              });
            } else if (err.code === 3 && !sessionHasLiveGpsFixRef.current) {
              setGpsDiagnostic({
                kind: 'SEARCHING',
                message: 'Đang dò tín hiệu định vị (tự động chuyển chế độ dự phòng)...',
              });
            }

            const isCurrentlyOnline =
              typeof navigator === 'undefined' || navigator.onLine !== false;
            // Nếu chế độ vệ tinh quá thời gian chờ hoặc không sẵn có trên Laptop/trong nhà,
            // hạ tạm sang chế độ tiêu chuẩn (Wi-Fi/OS Location) nhưng tự thử nâng cấp lại lên độ chính xác cao sau 45 giây.
            if (
              useHighAccuracy &&
              isCurrentlyOnline &&
              !geoHighAccuracyFallbackRef.current &&
              (err.code === 2 || err.code === 3)
            ) {
              geoHighAccuracyFallbackRef.current = true;
              beginWatch(false);
              geoHighAccRetryTimerRef.current = setTimeout(() => {
                if (isRunningRef.current) {
                  geoHighAccuracyFallbackRef.current = false;
                  beginWatch(true);
                }
              }, 45000);
            }
          },
          {
            enableHighAccuracy: useHighAccuracy,
            maximumAge: useHighAccuracy ? 0 : 10000,
            timeout: useHighAccuracy ? (isMobileDevice ? 18000 : 10000) : 15000,
          }
        );
      } catch {
        hydrateCachedGpsIfEmpty();
      }
    };

    // Gọi mồi getCurrentPosition ngay trong user gesture để bật popup xin quyền tức thì trên iOS/Android & lấy nhanh điểm đầu trên Laptop
    const runSingleGpsRefresh = (isBootstrap: boolean) => {
      if (geoPollInFlightRef.current) return;
      geoPollInFlightRef.current = true;

      const syncHeartbeatFallback = () => {
        const now = nowEpochMs();
        const coordsNow = currentCoordsRef.current;
        const activePlate = (activePlateRef.current || currentPlateStateRef.current || '')
          .trim()
          .toUpperCase();
        if (
          !isBootstrap &&
          isRunningRef.current &&
          coordsNow &&
          isValidGpsCoords(coordsNow.lat, coordsNow.lng) &&
          hasRealTenantToken() &&
          activePlate &&
          now - lastBeGpsSyncAtRef.current >= GPS_ACTIVE_REFRESH_INTERVAL_MS
        ) {
          lastBeGpsSyncAtRef.current = now;
          void dispatchOrQueueOfflineGps({
            gpsPayload: {
              vehiclePlate: activePlate,
              latitude: coordsNow.lat,
              longitude: coordsNow.lng,
              accuracy: lastAcceptedAccuracyRef.current ?? undefined,
              sourcePlatform,
              movementStatus: 'MOVING',
              recordedAt: new Date(now).toISOString(),
            },
            clientTimestampMs: now,
          });
        }
      };

      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            geoPollInFlightRef.current = false;
            handlePositionFix(pos);
          },
          () => {
            geoPollInFlightRef.current = false;
            syncHeartbeatFallback();
          },
          {
            enableHighAccuracy: isBootstrap ? isMobileDevice : !geoHighAccuracyFallbackRef.current,
            maximumAge: isBootstrap ? 15000 : 0,
            timeout: 7000,
          }
        );
      } catch {
        geoPollInFlightRef.current = false;
      }
    };

    runSingleGpsRefresh(true);
    beginWatch(true);

    // Chủ động nạp lại & đồng bộ định vị định kỳ mỗi 8 giây khi camera nhận diện đang bật
    if (geoPollTimerRef.current) {
      clearInterval(geoPollTimerRef.current);
      geoPollTimerRef.current = null;
    }
    geoPollTimerRef.current = setInterval(() => {
      if (!isRunningRef.current) {
        if (geoPollTimerRef.current) {
          clearInterval(geoPollTimerRef.current);
          geoPollTimerRef.current = null;
        }
        return;
      }
      runSingleGpsRefresh(false);
    }, GPS_ACTIVE_REFRESH_INTERVAL_MS);
  };

  const clearFrameLoop = () => {
    if (frameLoopTimerRef.current) {
      clearTimeout(frameLoopTimerRef.current);
      frameLoopTimerRef.current = null;
    }
  };

  const clearReconnectTimer = () => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const stopCamera = (isManual = true) => {
    const wasRunning = isRunningRef.current;
    const prevSession = sessionIdRef.current;
    const prevPlate = activePlateRef.current;
    const prevDevice = activeDeviceRef.current;

    // Đẩy ngay tọa độ GPS cuối cùng trước khi tắt Camera để điểm "Kết thúc" bám đúng vị trí dừng xe thực tế
    const finalPlate = (prevPlate || currentPlateStateRef.current || '').trim().toUpperCase();
    const finalCoords = currentCoordsRef.current;
    if (
      wasRunning &&
      hasRealTenantToken() &&
      finalPlate &&
      finalCoords &&
      isValidGpsCoords(finalCoords.lat, finalCoords.lng)
    ) {
      const stopNow = nowEpochMs();
      lastBeGpsSyncAtRef.current = stopNow;
      lastBeSyncedCoordsRef.current = { lat: finalCoords.lat, lng: finalCoords.lng };
      void dispatchOrQueueOfflineGps({
        gpsPayload: {
          vehiclePlate: finalPlate,
          latitude: finalCoords.lat,
          longitude: finalCoords.lng,
          accuracy: lastAcceptedAccuracyRef.current ?? undefined,
          sourcePlatform: mobileEnv.isMobile ? 'MOBILE' : 'DESKTOP',
          speed: 0,
          movementStatus: 'STOPPED',
          recordedAt: new Date(stopNow).toISOString(),
        },
        clientTimestampMs: stopNow,
      });
    }

    manualStopRef.current = isManual;
    isRunningRef.current = false;
    stopLocalOfflineAiLoop();
    stopAllAudio();
    stopGeolocation();
    stopHudLoop();
    clearFrameLoop();
    clearReconnectTimer();
    reconnectAttemptRef.current = 0;

    if (wasRunning && prevSession) {
      broadcastCameraSync({
        type: 'CAMERA_STOPPED',
        sessionId: prevSession,
        plate: prevPlate,
        deviceCode: prevDevice,
        sentAt: nowEpochMs(),
      });
    }

    if (wakeLockRef.current) {
      void releaseScreenWakeLock(wakeLockRef.current);
      wakeLockRef.current = null;
    }
    if (wsRef.current) {
      const oldWs = wsRef.current;
      wsRef.current = null;
      oldWs.close();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (overlayCanvasRef.current) {
      const ctx = overlayCanvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, overlayCanvasRef.current.width, overlayCanvasRef.current.height);
    }
    awaitingReplyRef.current = false;
    wsConnectedRef.current = false;
    setWsConnected(false);
    setReconnectingMsg(null);
    setIsConnecting(false);
    setIsRunning(false);
  };

  /**
   * Gửi ngay 1 khung hình tối ưu kích thước (~8-15KB) sang HF AI Server:
   * - Gọi tức thì sau khi nhận phản hồi từ server (không chờ timer chết 100-220ms giữa các khung).
   * - Tự cắt trung tâm bảo toàn tỷ lệ trên điện thoại dọc & tự nén theo EMA RTT.
   */
  const dispatchSingleFrame = () => {
    if (!isRunningRef.current) return;
    const profile = adaptiveCtrlRef.current.getProfile();
    const video = videoRef.current;
    const ws = wsRef.current;
    const now = Date.now();

    if (awaitingReplyRef.current && now - frameSentAtRef.current > STALLED_FRAME_TIMEOUT_MS) {
      awaitingReplyRef.current = false;
      adaptiveCtrlRef.current.recordFrameRtt(STALLED_FRAME_TIMEOUT_MS);
    }

    if (
      !video ||
      !ws ||
      ws.readyState !== WebSocket.OPEN ||
      video.readyState < 2 ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0 ||
      awaitingReplyRef.current
    ) {
      return;
    }

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const cap = captureCanvasRef.current;
    if (cap.width !== profile.width || cap.height !== profile.height) {
      cap.width = profile.width;
      cap.height = profile.height;
    }
    const ctx = cap.getContext('2d');
    if (!ctx) return;

    const crop = computeAspectPreservingCrop(
      video.videoWidth,
      video.videoHeight,
      profile.width,
      profile.height
    );
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, profile.width, profile.height);
    awaitingReplyRef.current = true;
    frameSentAtRef.current = now;
    lastSentDimsRef.current = { width: profile.width, height: profile.height };

    cap.toBlob(
      (blob) => {
        if (blob && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(blob);
        } else {
          awaitingReplyRef.current = false;
        }
      },
      'image/jpeg',
      profile.jpegQuality
    );
  };

  const scheduleAdaptiveFrameLoop = (delayOverrideMs?: number) => {
    clearFrameLoop();
    if (!isRunningRef.current) return;
    const delay =
      typeof delayOverrideMs === 'number'
        ? Math.max(0, delayOverrideMs)
        : adaptiveCtrlRef.current.getProfile().intervalMs;

    frameLoopTimerRef.current = setTimeout(() => {
      dispatchSingleFrame();
      // Watchdog nhẹ 450ms để tự khôi phục nếu video chưa sẵn sàng hoặc 1 gói mạng bị treo
      if (isRunningRef.current) {
        scheduleAdaptiveFrameLoop(450);
      }
    }, delay);
  };

  const stopLocalOfflineAiLoop = () => {
    localAiActiveRef.current = false;
    setIsLocalAiActive(false);
    if (localAiLoopTimerRef.current) {
      clearTimeout(localAiLoopTimerRef.current);
      localAiLoopTimerRef.current = null;
    }
  };

  /**
   * Kích hoạt bộ máy AI nhận diện cục bộ (MediaPipe FaceLandmarker + FatigueManager 1:1)
   * ngay trên trình duyệt khi ngoại tuyến hoặc mất kết nối Cloud AI:
   * - Camera hoạt động & phát cảnh báo âm thanh cabin bình thường 100% không cần mạng.
   * - Mọi vi phạm (Vàng / Cam / Đỏ / Mất mặt) tự chụp ảnh JPEG 640x480 kèm HUD & lưu IndexedDB
   *   để tự động trả về hệ thống theo đúng thứ tự thời gian khi có mạng trở lại.
   */
  const startLocalOfflineAiLoop = async () => {
    if (!isRunningRef.current || manualStopRef.current || localAiActiveRef.current) return;
    localAiActiveRef.current = true;
    localAiEngineRef.current.resetTransientTimers();
    setIsLocalAiActive(true);
    setIsConnecting(false);
    startGeolocation();
    startHudLoop();

    let landmarker;
    try {
      landmarker = await preloadOfflineFaceLandmarker();
    } catch (err: unknown) {
      localAiActiveRef.current = false;
      setIsLocalAiActive(false);
      setErrorMsg(
        getErrorMessage(
          err,
          'Không thể nạp mô hình AI ngoại tuyến cục bộ. Vui lòng kết nối mạng 1 lần để trình duyệt tải sẵn tài nguyên AI.'
        )
      );
      return;
    }

    if (!isRunningRef.current || !localAiActiveRef.current) return;
    setErrorMsg(null);

    const runTick = () => {
      if (!isRunningRef.current || !localAiActiveRef.current) return;
      const onlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
      // Chỉ nhường lại cho Cloud AI khi mạng đã thực sự thông VÀ WebSocket đã mở hoàn chỉnh
      if (onlineNow && wsConnectedRef.current && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        stopLocalOfflineAiLoop();
        return;
      }

      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (!localCanvasRef.current) {
          localCanvasRef.current = document.createElement('canvas');
          localCanvasRef.current.width = DISPLAY_WIDTH;
          localCanvasRef.current.height = DISPLAY_HEIGHT;
        }
        const cap = localCanvasRef.current;
        const ctx = cap.getContext('2d');
        if (ctx) {
          const crop = computeAspectPreservingCrop(
            video.videoWidth,
            video.videoHeight,
            DISPLAY_WIDTH,
            DISPLAY_HEIGHT
          );
          ctx.drawImage(
            video,
            crop.sx,
            crop.sy,
            crop.sw,
            crop.sh,
            0,
            0,
            DISPLAY_WIDTH,
            DISPLAY_HEIGHT
          );

          try {
            const { frameResult, capturedViolations } = localAiEngineRef.current.processFrame(
              landmarker,
              cap,
              {
                plate: activePlateRef.current || currentPlateStateRef.current,
                deviceCode: activeDeviceRef.current || currentDeviceStateRef.current || 'PI-001',
                coords: currentCoordsRef.current,
                locationAddress: resolvedAddressRef.current,
                fps: latestFpsRef.current,
              }
            );

            frameCounterRef.current += 1;
            latestResultRef.current = frameResult;
            targetBoxRef.current = frameResult.faceBox;
            setLastResult(frameResult);
            syncAudioStateMachine(frameResult.soundType || 'NONE');

            const nowSync = Date.now();
            if (frameResult.alertLevel !== 'NORMAL' || nowSync - lastTabBroadcastAtRef.current >= 350) {
              lastTabBroadcastAtRef.current = nowSync;
              broadcastCameraSync({
                type: 'CAMERA_FRAME',
                sessionId: sessionIdRef.current,
                plate: frameResult.plate || activePlateRef.current,
                deviceCode: frameResult.deviceCode || activeDeviceRef.current,
                alertLevel: frameResult.alertLevel,
                score: frameResult.score,
                ear: frameResult.ear,
                mar: frameResult.mar,
                pitch: frameResult.pitch ?? null,
                reason: frameResult.reason,
                fps: frameResult.fps ?? latestFpsRef.current,
                locationAddress: frameResult.locationAddress || resolvedAddressRef.current || null,
                lat: frameResult.lat ?? currentCoordsRef.current?.lat ?? null,
                lng: frameResult.lng ?? currentCoordsRef.current?.lng ?? null,
                displayTimeVN: frameResult.displayTimeVN || formatDateTimeVN(frameResult.timestamp),
                timestamp: frameResult.timestamp || nowSync,
              });
            }

            for (const violation of capturedViolations) {
              const capturedAt = formatDateTimeVN(violation.clientTimestampMs);
              setEvidenceFeed((prev) =>
                [{ ...violation.uiCapture, capturedAt }, ...prev].slice(0, 6)
              );
              void dispatchOrQueueOfflineViolation({
                alertPayload: violation.alertPayload,
                evidencePayload: violation.evidencePayload,
                clientTimestampMs: violation.clientTimestampMs,
                defaultPlate: activePlateRef.current || currentPlateStateRef.current,
              });
            }
          } catch {
            // Bỏ qua lỗi khung đơn lẻ để giữ vòng lặp camera mượt
          }
        }
      }

      if (isRunningRef.current && localAiActiveRef.current) {
        // Nhịp lấy mẫu ~30 FPS (33ms) đồng bộ chuẩn Config.TARGET_FPS = 30 của localhost main.py
        // để đo chính xác thời gian chớp mắt thường (0.08–0.30s) vs chớp mắt chậm (>= 0.32s).
        localAiLoopTimerRef.current = setTimeout(runTick, 33);
      }
    };

    runTick();
  };

  const connectAiWebSocket = () => {
    if (!isRunningRef.current || manualStopRef.current) return;

    // Khi mất mạng hoàn toàn: kích hoạt ngay AI cục bộ trên thiết bị — camera & cảnh báo cabin hoạt động bình thường
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsConnecting(false);
      wsConnectedRef.current = false;
      setWsConnected(false);
      setReconnectingMsg(null);
      void startLocalOfflineAiLoop();
      return;
    }

    const wsUrl = resolveWsEndpoint(
      activePlateRef.current,
      activeDeviceRef.current,
      sessionIdRef.current
    );
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (wsRef.current !== ws || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        try {
          ws.close();
        } catch {
          // Bỏ qua
        }
        return;
      }
      wsConnectedRef.current = true;
      stopLocalOfflineAiLoop();
      reconnectAttemptRef.current = 0;
      awaitingReplyRef.current = false;
      setIsConnecting(false);
      setWsConnected(true);
      setReconnectingMsg(null);
      setErrorMsg(null);
      void syncOfflineQueueGlobally();
      broadcastCameraSync({
        type: 'CAMERA_STARTED',
        sessionId: sessionIdRef.current,
        plate: activePlateRef.current,
        deviceCode: activeDeviceRef.current,
        sentAt: Date.now(),
      });
      // Đồng bộ trạng thái vận hành đang lái xe lên Cloud AI server
      ws.send(JSON.stringify({ type: 'driving_state', isDriving: true }));
      startGeolocation();
      startHudLoop();
      // Bắn ngay khung đầu tiên không chờ trễ
      scheduleAdaptiveFrameLoop(0);
    };

    ws.onmessage = (event) => {
      const rtt = Date.now() - frameSentAtRef.current;
      awaitingReplyRef.current = false;
      const profile =
        frameSentAtRef.current > 0 && rtt > 0
          ? adaptiveCtrlRef.current.recordFrameRtt(rtt)
          : adaptiveCtrlRef.current.getProfile();

      try {
        const data: CloudAiFrameResult & { error?: string } = JSON.parse(event.data);
        if (data.status === 'error') {
          setErrorMsg(`Lỗi xử lý khung hình: ${data.error || 'Không rõ nguyên nhân'}`);
          scheduleAdaptiveFrameLoop(250);
          return;
        }
        if (data.status === 'ok') {
          setErrorMsg(null);
          frameCounterRef.current += 1;
          latestResultRef.current = data;
          targetBoxRef.current =
            data.faceBox && data.faceBox.length === 4
              ? scaleFaceBoxToDisplay(
                data.faceBox,
                lastSentDimsRef.current.width,
                lastSentDimsRef.current.height,
                DISPLAY_WIDTH,
                DISPLAY_HEIGHT
              )
              : null;
          setLastResult(data);
          if (data.locationAddress && data.locationAddress !== resolvedAddressRef.current) {
            resolvedAddressRef.current = data.locationAddress;
            setResolvedAddress(data.locationAddress);
            if (currentCoordsRef.current) {
              lastResolvedAddrCoordsRef.current = { ...currentCoordsRef.current };
              saveLastKnownGps({
                lat: currentCoordsRef.current.lat,
                lng: currentCoordsRef.current.lng,
                address: data.locationAddress,
                plate: activePlateRef.current || currentPlateStateRef.current,
              });
            }
          }

          // Đồng bộ tức thì sang tab Hệ thống chính (/tracking) qua BroadcastChannel (throttle nhẹ 350ms hoặc ngay khi có cảnh báo)
          const nowSync = Date.now();
          if (data.alertLevel !== 'NORMAL' || nowSync - lastTabBroadcastAtRef.current >= 350) {
            lastTabBroadcastAtRef.current = nowSync;
            broadcastCameraSync({
              type: 'CAMERA_FRAME',
              sessionId: sessionIdRef.current,
              plate: data.plate || activePlateRef.current,
              deviceCode: data.deviceCode || activeDeviceRef.current,
              alertLevel: data.alertLevel,
              score: data.score,
              ear: data.ear,
              mar: data.mar,
              pitch: data.pitch ?? null,
              reason: data.reason,
              fps: data.fps ?? latestFpsRef.current,
              locationAddress: data.locationAddress || resolvedAddressRef.current || null,
              lat: data.lat ?? currentCoordsRef.current?.lat ?? null,
              lng: data.lng ?? currentCoordsRef.current?.lng ?? null,
              displayTimeVN: data.displayTimeVN || formatDateTimeVN(data.timestamp),
              timestamp: data.timestamp || nowSync,
            });
          }

          const soundType: CloudSoundType =
            data.soundType ||
            (data.playSound
              ? data.alertLevel === 'RED'
                ? 'EMERGENCY'
                : data.alertLevel === 'ORANGE'
                  ? 'ORANGE_VOICE'
                  : data.alertLevel === 'UNKNOWN'
                    ? 'FACE_MISSING'
                    : 'GENERAL'
              : 'NONE');
          syncAudioStateMachine(soundType);

          if (data.evidenceCaptured) {
            const captured = data.evidenceCaptured;
            const capturedAt = formatDateTimeVN(data.timestamp);
            setEvidenceFeed((prev) => [{ ...captured, capturedAt }, ...prev].slice(0, 6));

            // Đồng bộ tức thì vi phạm của MỌI xe lên Backend (/api/alerts/camera-event) & báo sang tab Phân tích
            const folderLower = String(captured.folder || '').toLowerCase();
            const upperReason = `${captured.reason || ''} ${captured.fileName || ''}`.toUpperCase();
            const resolvedAlertType =
              captured.alertType ||
              (folderLower === 'unknown' ||
                upperReason.includes('KHONG_THAY_KHUON_MAT') ||
                upperReason.includes('KHÔNG THẤY KHUÔN MẶT') ||
                upperReason.includes('NO_FACE')
                ? 'NO_FACE'
                : upperReason.includes('CHOP_MAT') || upperReason.includes('CHOP MAT')
                  ? 'SLOW_BLINK'
                  : upperReason.includes('NGAP') || upperReason.includes('YAWN')
                    ? 'YAWN'
                    : upperReason.includes('GUC_DAU') || upperReason.includes('GUC DAU')
                      ? 'HEAD_DROP'
                      : 'DROWSINESS');
            const resolvedSeverity =
              captured.severityLevel ||
              (folderLower === 'canhbaodo'
                ? 'CRITICAL'
                : folderLower === 'canhbaocam'
                  ? 'DANGER'
                  : 'WARNING');
            const eventId =
              (captured.alertEventId && captured.alertEventId.trim()) ||
              `CAM-${(captured.fileName || String(data.timestamp || Date.now())).replace(/[^A-Za-z0-9]/g, '').slice(-32)}`;
            const targetPlate = (data.plate || activePlateRef.current || '').trim().toUpperCase();
            const clientTsMs =
              typeof data.timestamp === 'number' && data.timestamp > 0 ? data.timestamp : Date.now();
            const occurredIso = new Date(clientTsMs).toISOString();
            const coords = currentCoordsRef.current;

            void dispatchOrQueueOfflineViolation({
              alertPayload: {
                eventId,
                alertType: resolvedAlertType,
                severityLevel: resolvedSeverity,
                drowsinessScore:
                  typeof captured.drowsinessScore === 'number'
                    ? captured.drowsinessScore
                    : data.score,
                reason: String(captured.reason || data.reason || '').slice(0, 200),
                folder: String(captured.folder || 'CanhBaoVang').slice(0, 50),
                ear: typeof captured.ear === 'number' ? captured.ear : (data.ear ?? undefined),
                mar: typeof captured.mar === 'number' ? captured.mar : (data.mar ?? undefined),
                vehiclePlate: targetPlate || undefined,
                latitude: data.lat ?? coords?.lat ?? undefined,
                longitude: data.lng ?? coords?.lng ?? undefined,
                isDriving: true,
                movementStatus: 'MOVING',
                occurredAt: occurredIso,
              },
              clientTimestampMs: clientTsMs,
              defaultPlate: targetPlate,
            });
          }
        }
      } catch {
        // Bỏ qua gói không phải JSON
      }

      // Zero dead-wait: gửi khung tiếp theo ngay lập tức (chỉ giữ sàn tối thiểu nếu mạng siêu nhanh)
      const remainingFloor = Math.max(0, profile.intervalMs - Math.max(0, rtt));
      scheduleAdaptiveFrameLoop(remainingFloor);
    };

    ws.onerror = () => {
      // Lỗi sẽ đi qua ws.onclose để kích hoạt tự động kết nối lại trên mạng di động
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      clearFrameLoop();
      awaitingReplyRef.current = false;
      wsConnectedRef.current = false;
      setWsConnected(false);

      if (manualStopRef.current || !isRunningRef.current) {
        return;
      }

      // Khi trình duyệt mất mạng: KHÔNG tắt camera — chuyển tức thì sang AI cục bộ và chờ sự kiện 'online'
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsConnecting(false);
        clearReconnectTimer();
        setReconnectingMsg(null);
        void startLocalOfflineAiLoop();
        return;
      }

      // Chuyển ngay sang AI cục bộ trong lúc chờ kết nối lại Cloud AI để không gián đoạn nhận diện & cảnh báo cabin
      void startLocalOfflineAiLoop();

      // Tự động kết nối lại theo Exponential Backoff khi sóng 4G/Wi-Fi chập chờn
      const attempt = reconnectAttemptRef.current;
      if (attempt < MAX_WS_RECONNECT_ATTEMPTS) {
        reconnectAttemptRef.current = attempt + 1;
        const delayMs = computeReconnectDelayMs(attempt);
        setReconnectingMsg(
          `Mạng chập chờn, AI cục bộ đang tiếp quản và thử kết nối lại (${attempt + 1}/${MAX_WS_RECONNECT_ATTEMPTS})...`
        );
        clearReconnectTimer();
        reconnectTimerRef.current = setTimeout(() => {
          connectAiWebSocket();
        }, delayMs);
      } else {
        setIsConnecting(false);
        setReconnectingMsg(
          'Mất kết nối máy chủ Cloud AI — Camera vẫn nhận diện & cảnh báo cục bộ, tự đồng bộ khi có mạng.'
        );
        clearReconnectTimer();
        reconnectTimerRef.current = setTimeout(() => {
          reconnectAttemptRef.current = 0;
          connectAiWebSocket();
        }, 10000);
      }
    };
  };

  const handleResetSession = () => {
    stopAllAudio();
    localAiEngineRef.current.reset();
    setEvidenceFeed([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'reset' }));
    }
  };

  const handleReturnTracking = () => {
    stopCamera(true);
    navigate('/tracking');
  };

  const startCamera = async (overrideFacing?: 'user' | 'environment') => {
    const cleanPlate = plate.trim().toUpperCase();
    const cleanDeviceCode = deviceCode.trim().toUpperCase();
    if (!cleanPlate) {
      setErrorMsg('Vui lòng chọn xe giám sát trước khi bật camera.');
      return;
    }

    const targetFacing = overrideFacing || facingMode;
    unlockAudioOnUserGesture();
    stopCamera(true);
    localAiEngineRef.current.reset();
    manualStopRef.current = false;
    sessionHasLiveGpsFixRef.current = false;
    sessionLockedStrictGpsRef.current = false;
    activePlateRef.current = cleanPlate;
    activeDeviceRef.current = cleanDeviceCode || 'PI-001';
    // Khởi động định vị GPS NGAY TRONG THAO TÁC BẤM NÚT (user gesture) để bật popup xin quyền tức thì trên iOS/Android & Laptop
    startGeolocation(true);
    setErrorMsg(null);
    setReconnectingMsg(null);
    setEvidenceFeed([]);
    setLastResult(null);
    setIsConnecting(true);
    adaptiveCtrlRef.current = new MobileAdaptiveController(mobileEnv);

    try {
      const initialProfile = adaptiveCtrlRef.current.getProfile();
      const stream = await openAdaptiveCameraStream(targetFacing, initialProfile);
      streamRef.current = stream;
      isRunningRef.current = true;
      setIsRunning(true);

      // Giữ sáng màn hình điện thoại khi giám sát trên xe
      void acquireScreenWakeLock().then((sentinel) => {
        if (sentinel) wakeLockRef.current = sentinel;
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      sessionIdRef.current = `cabin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activePlateRef.current = cleanPlate;
      activeDeviceRef.current = cleanDeviceCode || 'PI-001';
      connectAiWebSocket();
    } catch (err: unknown) {
      stopCamera(false);
      const errName = err instanceof DOMException ? err.name : '';
      const rawMsg = getErrorMessage(err, '');
      if (errName === 'NotFoundError' || rawMsg.toLowerCase().includes('requested device not found')) {
        setErrorMsg(
          'Không tìm thấy webcam/camera trên thiết bị này. Vui lòng kiểm tra kết nối camera hoặc tắt ứng dụng khác đang sử dụng camera.'
        );
      } else {
        setErrorMsg(
          rawMsg ||
          'Không thể mở camera. Hãy cấp quyền camera cho trình duyệt (và dùng HTTPS trên điện thoại).'
        );
      }
    }
  };

  const handleSwitchMobileCamera = () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (isRunning) {
      void startCamera(nextFacing);
    }
  };

  // Lắng nghe lệnh điều khiển từ tab hệ thống chính (/tracking) & dọn sạch phiên khi đóng tab Camera
  useEffect(() => {
    const unsubscribe = subscribeCameraSync((msg) => {
      if (msg.type === 'COMMAND_STOP_CAMERA') {
        if (isRunningRef.current) {
          stopCamera(true);
        }
      } else if (msg.type === 'COMMAND_CABIN_ALARM') {
        const myPlate = (activePlateRef.current || currentPlateStateRef.current || '')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '');
        const msgPlate = (msg.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const myDev = (activeDeviceRef.current || currentDeviceStateRef.current || '')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '');
        const msgDev = (msg.deviceCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

        const plateMatches = !msgPlate || !myPlate || msgPlate === myPlate;
        const devMatches = !msgDev || !myDev || msgDev === myDev;
        if (plateMatches || devMatches) {
          if (msg.sentAt > lastAlarmPollTsRef.current) {
            lastAlarmPollTsRef.current = msg.sentAt;
          }
          triggerRemoteCabinSiren(msg.alarmId, msg.durationMs || 5000, msg.plate);
        }
      } else if (msg.type === 'COMMAND_PING_CAMERA') {
        if (isRunningRef.current && sessionIdRef.current) {
          broadcastCameraSync({
            type: 'CAMERA_STARTED',
            sessionId: sessionIdRef.current,
            plate: activePlateRef.current,
            deviceCode: activeDeviceRef.current,
            sentAt: Date.now(),
          });
        }
      }
    });

    const unsubscribeSync = subscribeOfflineSyncState((syncState) => {
      const prevOnline = prevNetworkOnlineRef.current;
      prevNetworkOnlineRef.current = syncState.isOnline;
      if (prevOnline !== syncState.isOnline) {
        playTctGpsSignalBeep(syncState.isOnline ? 'ONLINE' : 'OFFLINE');
      }
      setIsOnline(syncState.isOnline);
      setPendingOfflineCounts(syncState.counts);
      setIsSyncingOffline(syncState.isSyncing);
      setOfflineSyncNotice(syncState.lastSyncNotice);
    });

    const handleBeforeUnload = () => {
      if (isRunningRef.current) {
        stopCamera(true);
      }
    };
    const handleOnline = () => {
      prevNetworkOnlineRef.current = true;
      playTctGpsSignalBeep('ONLINE');
      void syncOfflineQueueGlobally();
      if (isRunningRef.current && !manualStopRef.current) {
        if (gpsSourceModeRef.current !== 'SATELLITE' || geoWatchIdRef.current === null) {
          startGeolocation(true);
        }
        const coordsNow = currentCoordsRef.current;
        if (coordsNow && !resolvedAddressRef.current) {
          void reverseGeocodeVietnamese(coordsNow.lat, coordsNow.lng).then((addr) => {
            if (addr) {
              resolvedAddressRef.current = addr;
              lastResolvedAddrCoordsRef.current = { ...coordsNow };
              setResolvedAddress(addr);
              saveLastKnownGps({
                lat: coordsNow.lat,
                lng: coordsNow.lng,
                address: addr,
                plate: activePlateRef.current || currentPlateStateRef.current,
              });
            }
          });
        }
      }
      if (
        isRunningRef.current &&
        !manualStopRef.current &&
        (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN)
      ) {
        reconnectAttemptRef.current = 0;
        clearReconnectTimer();
        setReconnectingMsg('Đã có mạng trở lại — Đang đồng bộ hình ảnh vi phạm & kết nối lại...');
        connectAiWebSocket();
      }
    };
    const handleOffline = () => {
      prevNetworkOnlineRef.current = false;
      playTctGpsSignalBeep('OFFLINE');
      clearReconnectTimer();
      clearFrameLoop();
      awaitingReplyRef.current = false;
      wsConnectedRef.current = false;
      setWsConnected(false);
      // Đóng ngay WebSocket đang treo để AI cục bộ tiếp quản tức thì (không bị kẹt ở readyState === OPEN)
      if (wsRef.current) {
        const staleWs = wsRef.current;
        wsRef.current = null;
        try {
          staleWs.close();
        } catch {
          // Bỏ qua
        }
      }
      setReconnectingMsg(null);
      if (isRunningRef.current) {
        void startLocalOfflineAiLoop();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Nạp sẵn 3 file âm thanh cabin và mô hình MediaPipe cục bộ vào RAM khi đang có mạng
    // để khi mất mạng camera & cảnh báo cabin hoạt động ngay lập tức 100% offline
    ensureAudioElements();
    void preloadOfflineFaceLandmarker().catch(() => {
      // Sẽ tự thử nạp lại khi chuyển sang chế độ ngoại tuyến
    });

    return () => {
      unsubscribe();
      unsubscribeSync();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      stopRemoteCabinSiren();
      stopCamera(true);
    };
  }, []);

  const alertLevel = lastResult?.alertLevel || 'NORMAL';
  const behaviors = lastResult?.behaviors;
  const yellowCount = behaviors?.yellowCount ?? 0;
  const yellowThreshold = behaviors?.yellowThreshold ?? 5;
  const yellowPercent = Math.min(100, Math.round((yellowCount / Math.max(1, yellowThreshold)) * 100));
  const selectedVehicleOption = vehicleOptions.find((o) => o.plate === plate);
  const isDeviceLockedToVehicle = Boolean(selectedVehicleOption?.deviceCode);

  const handleSelectVehicle = (selectedPlate: string) => {
    initialPlateRef.current = selectedPlate;
    setPlate(selectedPlate);
    const opt = vehicleOptions.find((o) => o.plate === selectedPlate);
    const nextDev = opt?.deviceCode || '';
    setDeviceCode(nextDev);
    setErrorMsg(null);
    setLastResult(null);
    setEvidenceFeed([]);
    lastBeGpsGridRef.current = '';
    const nextParams = new URLSearchParams();
    if (selectedPlate) nextParams.set('plate', selectedPlate);
    if (nextDev) nextParams.set('deviceCode', nextDev);
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <div className="min-h-dvh bg-[var(--dl-camera-page-bg)] text-slate-900 flex flex-col font-sans pb-[env(safe-area-inset-bottom)]">
      {/* Header đồng bộ logo hệ thống bên trái + nút Quay lại & Âm thanh gọn gàng bên phải */}
      <header className="bg-[var(--dl-camera-header-bg)] border-b border-[var(--dl-header-border)] px-3 sm:px-6 h-16 flex items-center sticky top-0 z-30">
        <div className="max-w-6xl w-full mx-auto flex items-center justify-between gap-2 sm:gap-4">
          <div
            className="flex items-center gap-2.5 sm:gap-3 group cursor-pointer min-w-0"
            onClick={handleReturnTracking}
            title="Quay về Theo dõi & AI"
          >
            <div className="w-9 h-9 bg-gradient-to-tr from-[var(--dl-logo-from)] to-[var(--dl-logo-to)] rounded-xl flex items-center justify-center shadow-md shadow-sky-500/20 shrink-0 transition-transform duration-200 group-hover:scale-105">
              <Truck className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-slate-900 font-bold text-sm sm:text-lg leading-tight tracking-wide truncate">
                DriveLinker AI - Giả lập
              </h1>
              <p className="text-[9px] sm:text-[10px] text-slate-500 font-semibold tracking-widest uppercase truncate">
                Drive Safe - Arrive Alive
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {(wsConnected || isLocalAiActive) && (
              <button
                type="button"
                onClick={handleResetSession}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer transition-colors"
                title="Đặt lại bộ đếm phiên hiện tại"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Đặt lại</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setSoundEnabled((v) => {
                  const next = !v;
                  if (next) unlockAudioOnUserGesture();
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${soundEnabled
                ? 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                : 'border-slate-200 bg-slate-100 text-slate-400'
                }`}
              title={soundEnabled ? 'Tắt âm thanh cảnh báo' : 'Bật âm thanh cảnh báo'}
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-emerald-600" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400" />
              )}
              <span className="hidden sm:inline">{soundEnabled ? 'Âm thanh' : 'Đã tắt tiếng'}</span>
            </button>

            <div className="h-5 w-px bg-slate-200 hidden sm:block" />

            <button
              type="button"
              onClick={handleReturnTracking}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-900 hover:border-slate-900 hover:text-white text-slate-800 text-xs font-semibold cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Quay lại Theo dõi &amp; AI</span>
              <span className="sm:hidden">Quay lại</span>
            </button>
          </div>
        </div>
      </header>

      {/* Nội dung chính */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-3 sm:p-6 flex flex-col gap-3.5 sm:gap-4">
        {/* Thanh chọn xe & nút Bật / Tắt camera (tối ưu vuốt chạm trên mobile) */}
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
            {vehicleOptions.length > 0 ? (
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs text-slate-600 w-full sm:w-auto">
                <span className="font-medium shrink-0">Xe giám sát:</span>
                <select
                  value={plate}
                  onChange={(e) => handleSelectVehicle(e.target.value)}
                  disabled={isRunning}
                  className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs font-medium focus:border-blue-500 outline-none disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">-- Chọn xe --</option>
                  {vehicleOptions.map((opt) => (
                    <option key={opt.plate} value={opt.plate}>
                      {opt.plate}
                      {opt.model ? ` (${opt.model})` : ''}
                      {opt.deviceCode ? ` - ${opt.deviceCode}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs text-slate-600 w-full sm:w-auto">
                <span className="font-medium shrink-0">Biển số xe:</span>
                <input
                  type="text"
                  value={plate}
                  onChange={(e) => setPlate(e.target.value.toUpperCase())}
                  disabled={isRunning || isLoadingFleet}
                  placeholder="Nhập biển số"
                  className="w-full sm:w-36 px-3 py-2 sm:py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs font-semibold focus:border-blue-500 outline-none disabled:bg-slate-100"
                />
              </label>
            )}

            <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs text-slate-600 w-full sm:w-auto">
              <span className="font-medium shrink-0">Mã thiết bị:</span>
              <input
                type="text"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value.toUpperCase())}
                disabled={isRunning}
                readOnly={isDeviceLockedToVehicle}
                placeholder="Chưa gán thiết bị"
                title={
                  isDeviceLockedToVehicle
                    ? 'Tự động khớp theo thiết bị đang gán cho xe giám sát'
                    : 'Nhập mã thiết bị cho xe này'
                }
                className={`w-full sm:w-32 px-3 py-2 sm:py-1.5 rounded-lg border text-slate-900 font-mono text-xs font-semibold outline-none ${isDeviceLockedToVehicle
                  ? 'bg-slate-50 border-slate-200 text-slate-700 cursor-default'
                  : 'bg-white border-slate-300 focus:border-blue-500 disabled:bg-slate-100'
                  }`}
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => {
              if (isRunning) {
                stopCamera(true);
              } else {
                void startCamera();
              }
            }}
            disabled={isConnecting}
            className={`w-full sm:w-auto justify-center px-4 py-2.5 sm:py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-60 ${isRunning
              ? 'bg-[var(--dl-camera-stop-bg)] hover:bg-[var(--dl-camera-stop-hover)] text-white'
              : 'bg-[var(--dl-camera-start-bg)] hover:bg-[var(--dl-camera-start-hover)] text-white'
              }`}
          >
            {isRunning ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
            <span>
              {isConnecting ? 'Đang bật camera...' : isRunning ? 'Tắt camera' : 'Bật camera'}
            </span>
          </button>
        </div>

        {remoteAlarmBanner && (
          <div className="px-4 py-3 rounded-xl bg-[var(--dl-camera-alarm-bg)] text-white text-xs font-semibold flex items-center justify-between gap-3 shadow-md animate-pulse">
            <div className="flex items-center gap-2 min-w-0">
              <Siren className="w-4 h-4 shrink-0" />
              <span className="truncate">{remoteAlarmBanner}</span>
            </div>
            <button
              type="button"
              onClick={stopRemoteCabinSiren}
              className="px-2.5 py-1 rounded-md bg-white/20 hover:bg-white/30 text-white text-[11px] font-semibold cursor-pointer shrink-0"
            >
              Tắt còi
            </button>
          </div>
        )}

        {offlineSyncNotice && (
          <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{offlineSyncNotice}</span>
          </div>
        )}

        {(!isOnline || pendingOfflineCounts.totalItems > 0 || isLocalAiActive) && (
          <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {!isOnline ? (
                <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
              ) : (
                <CloudUpload className="w-4 h-4 shrink-0 text-amber-700" />
              )}
              <span className="font-semibold">
                {!isOnline
                  ? isLocalAiActive
                    ? 'Ngoại tuyến — Camera AI & cảnh báo cabin đang hoạt động cục bộ'
                    : 'Đang ngoại tuyến — Camera & cảnh báo vẫn hoạt động cục bộ khi bật'
                  : isLocalAiActive
                    ? 'AI cục bộ đang giám sát — Tự động kết nối lại máy chủ'
                    : 'Đã có mạng — Tự động đồng bộ dữ liệu ngoại tuyến'}
              </span>
              {pendingOfflineCounts.totalItems > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900 font-mono font-bold text-[11px]">
                  Đã lưu cục bộ: {pendingOfflineCounts.alertCount} cảnh báo
                  {pendingOfflineCounts.evidenceCount > 0
                    ? ` • ${pendingOfflineCounts.evidenceCount} ảnh vi phạm`
                    : ''}
                  {pendingOfflineCounts.gpsCount > 0
                    ? ` • ${pendingOfflineCounts.gpsCount} điểm GPS`
                    : ''}
                </span>
              )}
            </div>

            {pendingOfflineCounts.totalItems > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-semibold shrink-0">
                <RefreshCw className={`w-3.5 h-3.5 ${isOnline || isSyncingOffline ? 'animate-spin text-amber-700' : 'text-amber-600'}`} />
                <span>
                  {isOnline || isSyncingOffline
                    ? 'Đang tự động đồng bộ...'
                    : 'Tự động đồng bộ khi có mạng'}
                </span>
              </span>
            )}
          </div>
        )}

        {reconnectingMsg && (
          <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{reconnectingMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Khung Camera + Thông số đơn giản, tối ưu cả Laptop & Mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8 relative rounded-xl overflow-hidden bg-slate-950 border border-slate-200 aspect-[4/3] w-full flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover object-center ${isRunning ? 'block' : 'hidden'}`}
            />
            <canvas
              ref={overlayCanvasRef}
              width={DISPLAY_WIDTH}
              height={DISPLAY_HEIGHT}
              className={`absolute inset-0 w-full h-full object-fill pointer-events-none ${isRunning ? 'block' : 'hidden'}`}
            />

            {/* Nút chuyển camera trước/sau chỉ hiển thị trên thiết bị di động khi đang chạy */}
            {mobileEnv.isMobile && isRunning && (
              <button
                type="button"
                onClick={handleSwitchMobileCamera}
                className="absolute bottom-3 right-3 px-2.5 py-2 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1.5 backdrop-blur-xs border border-white/15 cursor-pointer"
                title="Đổi camera trước / sau"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{facingMode === 'user' ? 'Cam sau' : 'Cam trước'}</span>
              </button>
            )}

            {!isRunning && (
              <div className="text-center p-6 space-y-2 max-w-xs">
                <VideoOff className="w-8 h-8 mx-auto text-slate-500" />
                <p className="text-sm font-semibold text-slate-200">Camera đang tắt</p>
                <p className="text-xs text-slate-400">
                  Chọn xe và bấm <strong className="text-slate-200">Bật camera</strong> để bắt đầu.
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 flex flex-col gap-3">
            {/* Trạng thái */}
            <div
              className={`p-3.5 rounded-xl border ${alertLevel === 'RED'
                ? 'bg-red-50 border-red-200 text-red-800'
                : alertLevel === 'ORANGE'
                  ? 'bg-orange-50 border-orange-200 text-orange-800'
                  : alertLevel === 'YELLOW'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : alertLevel === 'UNKNOWN'
                      ? 'bg-purple-50 border-purple-200 text-purple-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
            >
              <div className="text-[11px] font-medium opacity-80">Trạng thái hiện tại</div>
              <div className="mt-1 flex items-center gap-2 text-sm font-bold">
                {alertLevel === 'RED' ? (
                  <Flame className="w-4 h-4 text-red-600 shrink-0" />
                ) : alertLevel === 'UNKNOWN' ? (
                  <UserX className="w-4 h-4 text-purple-600 shrink-0" />
                ) : alertLevel === 'ORANGE' || alertLevel === 'YELLOW' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                <span className="truncate">{lastResult?.reason || 'Chưa hoạt động'}</span>
              </div>
              <div
                className="mt-2 pt-2 border-t border-current/10 flex flex-col gap-1 text-[11px] opacity-90"
                title={
                  currentCoords
                    ? `Tọa độ GPS lưu trữ: ${currentCoords.lat.toFixed(5)}, ${currentCoords.lng.toFixed(5)} (${gpsSourceMode === 'SATELLITE'
                      ? `Tín hiệu vệ tinh trực tiếp${gpsAccuracyMeters !== null ? ` ±${gpsAccuracyMeters}m` : ''}`
                      : gpsSourceMode === 'WIFI_OS'
                        ? `Định vị Wi-Fi / Hệ thống${gpsAccuracyMeters !== null ? ` ±${gpsAccuracyMeters}m` : ''}`
                        : 'Vị trí lưu cục bộ gần nhất'
                    })`
                    : 'Chưa có tọa độ GPS'
                }
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {resolvedAddress
                      ? !isOnline
                        ? `${resolvedAddress} (${gpsSourceMode === 'SATELLITE'
                          ? 'GPS vệ tinh ngoại tuyến'
                          : 'Vị trí gần nhất'
                        })`
                        : resolvedAddress
                      : currentCoords
                        ? !isOnline
                          ? `${gpsSourceMode === 'SATELLITE'
                            ? 'GPS vệ tinh ngoại tuyến'
                            : 'Vị trí gần nhất'
                          }: ${currentCoords.lat.toFixed(5)}, ${currentCoords.lng.toFixed(5)}`
                          : `Đang xác định địa chỉ (${currentCoords.lat.toFixed(4)}, ${currentCoords.lng.toFixed(4)})`
                        : gpsDiagnostic
                          ? gpsDiagnostic.message
                          : !isOnline
                            ? 'Ngoại tuyến — Đang dò tín hiệu GPS vệ tinh...'
                            : 'Chưa xác định vị trí GPS'}
                  </span>
                </div>
                {gpsDiagnostic && currentCoords && (
                  <div
                    className={`text-[10px] leading-snug ${gpsDiagnostic.kind === 'ERROR' ? 'text-red-700 font-semibold' : 'opacity-80'
                      }`}
                  >
                    {gpsDiagnostic.message}
                  </div>
                )}
              </div>
            </div>

            {/* Chỉ số cơ bản */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-xs font-semibold text-slate-700 mb-2.5">Chỉ số theo dõi</div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">EAR (Mắt)</div>
                  <div className="mt-0.5 text-base font-mono font-bold text-slate-900">
                    {lastResult && lastResult.ear !== null ? lastResult.ear.toFixed(2) : '--'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">MAR (Miệng)</div>
                  <div className="mt-0.5 text-base font-mono font-bold text-slate-900">
                    {lastResult && lastResult.mar !== null ? lastResult.mar.toFixed(2) : '--'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Pitch (Đầu)</div>
                  <div className="mt-0.5 text-base font-mono font-bold text-slate-900">
                    {lastResult && typeof lastResult.pitch === 'number'
                      ? `${lastResult.pitch.toFixed(1)}°`
                      : '--'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">Điểm mệt mỏi</div>
                  <div className="mt-0.5 text-base font-mono font-bold text-slate-900">
                    {lastResult ? `${lastResult.score}/100` : '--'}
                  </div>
                </div>
              </div>
            </div>

            {/* Bộ đếm vi phạm */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Thống kê vi phạm</span>
                <span className="font-mono text-amber-700 font-medium">
                  Vàng: {yellowCount}/{yellowThreshold}
                </span>
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${yellowPercent}%` }}
                />
              </div>

              <div className="divide-y divide-slate-100 text-xs">
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Ngủ gật</span>
                  <span className="font-mono font-semibold text-red-600">{behaviors?.microsleepCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Ngáp</span>
                  <span className="font-mono font-semibold text-amber-600">{behaviors?.yawnCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Chớp mắt chậm</span>
                  <span className="font-mono font-semibold text-slate-800">{behaviors?.slowBlinkCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Gục đầu</span>
                  <span className="font-mono font-semibold text-orange-600">{behaviors?.headDropCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Mất tập trung</span>
                  <span className="font-mono font-semibold text-sky-600">
                    {behaviors?.distractionCount ?? evidenceFeed.filter((item) => item.folder === 'Unknown').length}
                  </span>
                </div>
              </div>
            </div>

            {/* Danh sách bằng chứng */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Ảnh bằng chứng</span>
                <span className="text-[11px] text-slate-500">{evidenceFeed.length} ảnh</span>
              </div>

              {evidenceFeed.length === 0 ? (
                <p className="text-xs text-slate-400">Chưa có ảnh bằng chứng trong phiên này.</p>
              ) : (
                <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {evidenceFeed.map((item, idx) => {
                    const badge = getFolderBadge(item.folder);
                    return (
                      <li
                        key={`${item.fileName}-${idx}`}
                        className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-800 font-medium truncate">{item.reason}</div>
                          <div className="text-[10px] font-mono text-slate-500">{item.capturedAt}</div>
                        </div>
                        <span
                          className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
