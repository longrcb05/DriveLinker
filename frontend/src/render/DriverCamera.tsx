import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import {
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  AlertTriangle,
  ShieldCheck,
  Flame,
  RefreshCw,
  Car,
  Cpu,
  RotateCcw,
  Camera,
  MapPin,
  UserX,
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
  yellowCount: number;
  yellowThreshold: number;
}

export interface CloudEvidenceCapture {
  folder: string;
  reason: string;
  fileName: string;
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

const FRAME_WIDTH = 640;
const FRAME_HEIGHT = 480;
const SEND_INTERVAL_MS = 100; // Tự động điều tiết theo backpressure awaitingReplyRef
const FACE_MISSING_REPEAT_MS = 4500;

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
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getStatusHudColor(alertLevel: CloudAiFrameResult['alertLevel'], state?: string): string {
  if (alertLevel === 'RED' || state === 'Danger') return '#ff2b45';
  if (alertLevel === 'ORANGE' || state === 'Orange') return '#ff9800';
  if (alertLevel === 'YELLOW' || state === 'Warning') return '#ffe600';
  if (alertLevel === 'UNKNOWN') return '#fb7185';
  return '#00ff41';
}

function getSoundBadgeText(soundType: CloudSoundType | undefined): string {
  switch (soundType) {
    case 'EMERGENCY':
      return 'Đang phát còi khẩn cấp';
    case 'ORANGE_VOICE':
    case 'POST_RED_VOICE':
      return 'Đang phát giọng nhắc tập trung';
    case 'FACE_MISSING':
      return 'Đang phát cảnh báo mất khuôn mặt';
    case 'YAWN':
    case 'GENERAL':
      return 'Đang phát tín hiệu nhắc nhở';
    default:
      return 'Yên tĩnh';
  }
}

function getFolderBadgeStyle(folder: string): string {
  if (folder === 'CanhBaoDo') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (folder === 'CanhBaoCam') return 'bg-orange-500/20 text-orange-300 border-orange-500/40';
  if (folder === 'CanhBaoVang') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40';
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

  // Khung viền mỏng toàn bộ mặt giống main.py
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  // 4 góc bo chữ L dày kiểu Edge AI
  const cornerLen = Math.max(12, Math.min(26, Math.round(Math.min(w, h) * 0.2)));
  ctx.lineWidth = 4;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + cornerLen);
  ctx.lineTo(x, y);
  ctx.lineTo(x + cornerLen, y);
  // Top-right
  ctx.moveTo(x + w - cornerLen, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + cornerLen);
  // Bottom-left
  ctx.moveTo(x, y + h - cornerLen);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x + cornerLen, y + h);
  // Bottom-right
  ctx.moveTo(x + w - cornerLen, y + h);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w, y + h - cornerLen);
  ctx.stroke();

  // Nhãn tiếng Việt có dấu trên góc trái khung mặt giống hệt localhost
  const cleanLabel = label.trim() || 'Tỉnh táo';
  ctx.font = 'bold 14px "Segoe UI", system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(cleanLabel);
  const padX = 8;
  const badgeW = Math.ceil(metrics.width) + padX * 2;
  const badgeH = 24;
  const badgeX = Math.max(4, Math.min(x, FRAME_WIDTH - badgeW - 4));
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
  const [searchParams] = useSearchParams();
  const [plate, setPlate] = useState<string>(() => (searchParams.get('plate') || '').trim().toUpperCase());
  const [deviceCode, setDeviceCode] = useState<string>(() => (searchParams.get('deviceCode') || '').trim().toUpperCase());
  const [vehicleOptions, setVehicleOptions] = useState<TenantVehicleOption[]>([]);
  const [isLoadingFleet, setIsLoadingFleet] = useState<boolean>(() => hasRealTenantToken());
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');

  const [isRunning, setIsRunning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'active' | 'denied'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<CloudAiFrameResult | null>(null);
  const [fpsCount, setFpsCount] = useState<number>(0);
  const [evidenceFeed, setEvidenceFeed] = useState<SessionEvidenceItem[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const geoWatchIdRef = useRef<number | null>(null);
  const lastGpsPushAtRef = useRef<number>(0);
  const awaitingReplyRef = useRef(false);
  const manualStopRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);
  const frameCounterRef = useRef(0);
  const latestFpsRef = useRef(0);

  // 3 đối tượng âm thanh thật đồng bộ 100% với DriverLinkerAI/main.py
  const sirenAudioRef = useRef<HTMLAudioElement | null>(null);
  const drowsyVoiceRef = useRef<HTMLAudioElement | null>(null);
  const faceMissingAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeSoundTypeRef = useRef<CloudSoundType>('NONE');
  const lastFaceMissingPlayAtRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastFallbackBeepAtRef = useRef<number>(0);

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
      // Prime 3 audio elements trong user gesture để Chrome/Safari không chặn phát sau đó
      const elements = [sirenAudioRef.current, drowsyVoiceRef.current, faceMissingAudioRef.current];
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

  const syncAudioStateMachine = (soundType: CloudSoundType) => {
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
    }
  }, [soundEnabled]);

  useEffect(() => {
    const fpsTimer = setInterval(() => {
      latestFpsRef.current = frameCounterRef.current;
      setFpsCount(frameCounterRef.current);
      frameCounterRef.current = 0;
    }, 1000);
    return () => clearInterval(fpsTimer);
  }, []);

  // Tải danh sách xe & thiết bị thật thuộc đúng doanh nghiệp đang đăng nhập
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

        if (options.length > 0) {
          const qpPlate = (searchParams.get('plate') || '').trim().toUpperCase();
          const matched =
            (qpPlate && options.find((o) => o.plate === qpPlate)) ||
            options.find((o) => Boolean(o.deviceCode)) ||
            options[0];
          if (matched) {
            setPlate((prev) => prev || matched.plate);
            if (matched.deviceCode) {
              setDeviceCode((prev) => prev || matched.deviceCode);
            }
          }
        }
      })
      .finally(() => {
        if (mounted) setIsLoadingFleet(false);
      });

    return () => {
      mounted = false;
    };
  }, [searchParams]);

  // Vẽ HUD + Smart Face Box đồng bộ 100% với cửa sổ DriveLinker Edge AI (main.py)
  const drawOverlay = (result: CloudAiFrameResult) => {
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

    // 1. Score & State (góc trên trái y hệt main.py)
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

    // 2. Dòng đếm vi phạm chuẩn localhost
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

    // 3. Dòng EAR | MAR | Pitch | FPS màu cyan chuẩn localhost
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

    // 4. Dòng đồng hồ ngày/giờ chuẩn DD/MM/YYYY HH:MM:SS
    drawOutlinedText(
      ctx,
      formatDateTimeVN(result.timestamp),
      16,
      yCursor,
      '#f8fafc',
      '500 13px "Consolas", monospace',
      3
    );

    // 5. Banner cảnh báo mất khuôn mặt (Unknown) khi >= 2.0s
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

    // 6. Khung mặt góc chữ L + nhãn tiếng Việt có dấu
    if (result.faceBox && result.faceBox.length === 4) {
      drawSmartFaceBox(ctx, result.faceBox, statusColor, result.boxLabel || result.reason || 'Tỉnh táo');
    }
  };

  const stopGeolocation = () => {
    if (geoWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    setGpsStatus('idle');
  };

  const startGeolocation = () => {
    if (!('geolocation' in navigator)) return;
    stopGeolocation();
    try {
      geoWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          setGpsStatus('active');
          const now = Date.now();
          if (now - lastGpsPushAtRef.current < 2000) return;
          lastGpsPushAtRef.current = now;
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN) {
            const speedKmh =
              typeof pos.coords.speed === 'number' && !Number.isNaN(pos.coords.speed) && pos.coords.speed >= 0
                ? Number((pos.coords.speed * 3.6).toFixed(1))
                : 0;
            ws.send(
              JSON.stringify({
                type: 'gps',
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                speed: speedKmh,
              })
            );
          }
        },
        () => {
          setGpsStatus('denied');
        },
        { enableHighAccuracy: false, maximumAge: 5000, timeout: 10000 }
      );
    } catch {
      setGpsStatus('denied');
    }
  };

  const stopCamera = (isManual = true) => {
    manualStopRef.current = isManual;
    stopAllAudio();
    stopGeolocation();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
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
    setWsConnected(false);
    setIsConnecting(false);
    setIsRunning(false);
    setFpsCount(0);
  };

  const handleResetSession = () => {
    stopAllAudio();
    setEvidenceFeed([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'reset' }));
    }
  };

  const startCamera = async (overrideFacing?: 'user' | 'environment') => {
    const cleanPlate = plate.trim().toUpperCase();
    const cleanDeviceCode = deviceCode.trim().toUpperCase();
    if (!cleanPlate || !cleanDeviceCode) {
      setErrorMsg('Vui lòng chọn hoặc nhập đầy đủ Biển số xe và Mã thiết bị thuộc doanh nghiệp trước khi bật Camera.');
      return;
    }

    unlockAudioOnUserGesture();
    stopCamera(true);
    manualStopRef.current = false;
    setErrorMsg(null);
    setEvidenceFeed([]);
    setIsConnecting(true);

    const targetFacing = overrideFacing || facingMode;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: FRAME_WIDTH },
          height: { ideal: FRAME_HEIGHT },
          facingMode: targetFacing,
        },
        audio: false,
      });
      streamRef.current = stream;
      setIsRunning(true);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const sessionId = `cabin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const wsUrl = resolveWsEndpoint(cleanPlate, cleanDeviceCode, sessionId);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnecting(false);
        setWsConnected(true);
        startGeolocation();

        if (!captureCanvasRef.current) {
          const c = document.createElement('canvas');
          c.width = FRAME_WIDTH;
          c.height = FRAME_HEIGHT;
          captureCanvasRef.current = c;
        }

        timerRef.current = setInterval(() => {
          const video = videoRef.current;
          const cap = captureCanvasRef.current;
          if (!video || !cap || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          if (video.readyState < 2 || awaitingReplyRef.current) return;

          const ctx = cap.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(video, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
          awaitingReplyRef.current = true;

          cap.toBlob(
            (blob) => {
              if (blob && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                wsRef.current.send(blob);
              } else {
                awaitingReplyRef.current = false;
              }
            },
            'image/jpeg',
            0.78
          );
        }, SEND_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        awaitingReplyRef.current = false;
        try {
          const data: CloudAiFrameResult & { error?: string } = JSON.parse(event.data);
          if (data.status === 'error') {
            setErrorMsg(`Lỗi xử lý khung hình AI: ${data.error || 'Không rõ nguyên nhân'}`);
            return;
          }
          if (data.status === 'ok') {
            setErrorMsg(null);
            frameCounterRef.current += 1;
            setLastResult(data);
            drawOverlay(data);

            // Đồng bộ máy trạng thái 3 file âm thanh thật giống hệt localhost main.py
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
              setEvidenceFeed((prev) =>
                [{ ...captured, capturedAt }, ...prev].slice(0, 6)
              );
            }
          }
        } catch {
          // Bỏ qua gói không phải JSON
        }
      };

      ws.onerror = () => {
        setErrorMsg(
          'Không kết nối được Hugging Face AI Server. Hãy kiểm tra Space đang ở trạng thái Running.'
        );
        stopCamera(false);
      };

      ws.onclose = (ev) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          const wasManual = manualStopRef.current;
          stopCamera(false);
          if (!wasManual) {
            setErrorMsg(
              `Kết nối AI WebSocket bị ngắt đột ngột (mã ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}). Vui lòng kiểm tra trạng thái Hugging Face Space rồi bấm Bắt đầu lại.`
            );
          }
        }
      };
    } catch (err: unknown) {
      stopCamera();
      setErrorMsg(getErrorMessage(err, 'Không thể mở Webcam (hãy cấp quyền truy cập Camera cho trình duyệt).'));
    }
  };

  const handleFlipCamera = () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (isRunning) {
      void startCamera(nextFacing);
    }
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const alertLevel = lastResult?.alertLevel || 'NORMAL';
  const behaviors = lastResult?.behaviors;
  const yellowCount = behaviors?.yellowCount ?? 0;
  const yellowThreshold = behaviors?.yellowThreshold ?? 5;
  const yellowPercent = Math.min(100, Math.round((yellowCount / Math.max(1, yellowThreshold)) * 100));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Thanh tiêu đề thiết bị Camera Cabin độc lập */}
      <header className="px-4 sm:px-6 py-3 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
            <Video className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-white tracking-wide">
              DriveLinker Edge AI — Cabin Camera
            </h1>
            <p className="text-[11px] text-slate-400">
              Đồng bộ 100% engine Localhost · YOLO + MediaPipe FaceLandmarker + Peak Frame Evidence
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-full border ${
              wsConnected
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : isConnecting
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            {wsConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>
              {wsConnected
                ? `AI ONLINE · ${fpsCount} FPS`
                : isConnecting
                  ? 'ĐANG KẾT NỐI...'
                  : 'OFFLINE'}
            </span>
          </span>

          {gpsStatus === 'active' && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2.5 py-1 rounded-full border bg-sky-500/10 border-sky-500/30 text-sky-300">
              <MapPin className="w-3 h-3" />
              <span>GPS LIVE</span>
            </span>
          )}

          {wsConnected && (
            <button
              type="button"
              onClick={handleResetSession}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              title="Reset điểm mệt mỏi & bộ đếm vi phạm phiên hiện tại"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleFlipCamera}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 cursor-pointer"
            title="Đổi camera trước / sau"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 cursor-pointer"
            title={soundEnabled ? 'Tắt âm thanh cảnh báo' : 'Bật âm thanh cảnh báo'}
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-500" />
            )}
          </button>
        </div>
      </header>

      {/* Nội dung chính */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 flex flex-col gap-4">
        {/* Thanh cấu hình Biển số & Mã thiết bị */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {vehicleOptions.length > 0 ? (
              <label className="flex items-center gap-2 text-xs text-slate-400">
                <Car className="w-4 h-4 text-sky-400" />
                <span>Xe giám sát:</span>
                <select
                  value={plate}
                  onChange={(e) => {
                    const selectedPlate = e.target.value;
                    setPlate(selectedPlate);
                    const opt = vehicleOptions.find((o) => o.plate === selectedPlate);
                    if (opt?.deviceCode) setDeviceCode(opt.deviceCode);
                  }}
                  disabled={isRunning}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono text-xs font-bold focus:border-sky-500 outline-none disabled:opacity-60"
                >
                  <option value="">-- Chọn xe --</option>
                  {vehicleOptions.map((opt) => (
                    <option key={opt.plate} value={opt.plate}>
                      {opt.plate}
                      {opt.model ? ` (${opt.model})` : ''}
                      {opt.deviceCode ? ` · ${opt.deviceCode}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="flex items-center gap-2 text-xs text-slate-400">
                <Car className="w-4 h-4 text-sky-400" />
                <span>Biển số xe:</span>
                <input
                  type="text"
                  value={plate}
                  onChange={(e) => setPlate(e.target.value.toUpperCase())}
                  disabled={isRunning || isLoadingFleet}
                  placeholder="Nhập biển số xe"
                  className="w-36 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono text-xs font-bold focus:border-sky-500 outline-none disabled:opacity-60"
                />
              </label>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-400">
              <Cpu className="w-4 h-4 text-emerald-400" />
              <span>Mã thiết bị:</span>
              <input
                type="text"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value.toUpperCase())}
                disabled={isRunning}
                placeholder="Nhập mã thiết bị"
                className="w-32 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono text-xs font-bold focus:border-sky-500 outline-none disabled:opacity-60"
              />
            </label>
          </div>

          {!isRunning ? (
            <button
              type="button"
              onClick={() => void startCamera()}
              disabled={isConnecting}
              className="px-5 py-2 bg-sky-500 hover:bg-sky-600 disabled:opacity-60 text-white text-xs font-bold rounded-lg inline-flex items-center gap-2 shadow-lg shadow-sky-500/20 cursor-pointer"
            >
              <Video className="w-4 h-4" />
              <span>{isConnecting ? 'Đang khởi động...' : 'Bắt đầu Giám sát AI'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => stopCamera(true)}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <VideoOff className="w-4 h-4" />
              <span>Dừng Camera</span>
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Khung Camera HUD chuẩn Localhost + Bảng thông số thời gian thực */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start flex-1">
          <div className="lg:col-span-8 relative rounded-2xl overflow-hidden bg-black border border-slate-800 aspect-[4/3] w-full flex items-center justify-center shadow-2xl">
            <video
              ref={videoRef}
              muted
              playsInline
              className={`w-full h-full object-contain ${isRunning ? 'block' : 'hidden'}`}
            />
            <canvas
              ref={overlayCanvasRef}
              width={FRAME_WIDTH}
              height={FRAME_HEIGHT}
              className={`absolute inset-0 w-full h-full object-contain pointer-events-none ${isRunning ? 'block' : 'hidden'}`}
            />

            {!isRunning && (
              <div className="text-center p-8 space-y-3 max-w-sm">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-sky-400">
                  <Video className="w-7 h-7" />
                </div>
                <h2 className="text-sm font-bold text-white">Camera Cabin sẵn sàng</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Hiển thị đầy đủ HUD, khung mặt góc L tiếng Việt, 3 giọng/còi cảnh báo thật và tự động đẩy bằng chứng Peak Frame lên trung tâm quản trị.
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 flex flex-col gap-3">
            {/* Thẻ trạng thái cảnh báo 4 mức + Unknown */}
            <div
              className={`p-4 rounded-2xl border ${
                alertLevel === 'RED'
                  ? 'bg-rose-500/15 border-rose-500/50 text-rose-200'
                  : alertLevel === 'ORANGE'
                    ? 'bg-orange-500/15 border-orange-500/50 text-orange-200'
                    : alertLevel === 'YELLOW'
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                      : alertLevel === 'UNKNOWN'
                        ? 'bg-fuchsia-500/15 border-fuchsia-500/50 text-fuchsia-200'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                  Trạng thái Cabin · {lastResult?.state || 'Normal'}
                </span>
                <span className="text-[11px] font-mono opacity-85">
                  {getSoundBadgeText(lastResult?.soundType)}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-sm font-bold">
                {alertLevel === 'RED' ? (
                  <Flame className="w-5 h-5 text-rose-400 shrink-0" />
                ) : alertLevel === 'UNKNOWN' ? (
                  <UserX className="w-5 h-5 text-fuchsia-400 shrink-0" />
                ) : alertLevel === 'ORANGE' || alertLevel === 'YELLOW' ? (
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                ) : (
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
                <span className="truncate">{lastResult?.reason || 'Chờ khởi động Camera'}</span>
              </div>
            </div>

            {/* 4 chỉ số sinh trắc học: EAR / MAR / Pitch / Score */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase text-slate-500">EAR (Mắt)</div>
                <div className="mt-1 text-lg font-mono font-bold text-cyan-300">
                  {lastResult && lastResult.ear !== null ? lastResult.ear.toFixed(2) : '--'}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase text-slate-500">MAR (Miệng)</div>
                <div className="mt-1 text-lg font-mono font-bold text-cyan-300">
                  {lastResult && lastResult.mar !== null ? lastResult.mar.toFixed(2) : '--'}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase text-slate-500">Pitch (Đầu)</div>
                <div className="mt-1 text-lg font-mono font-bold text-cyan-300">
                  {lastResult && typeof lastResult.pitch === 'number'
                    ? `${lastResult.pitch.toFixed(1)}°`
                    : '--'}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase text-slate-500">Điểm mệt mỏi</div>
                <div className="mt-1 text-lg font-mono font-bold text-sky-400">
                  {lastResult ? `${lastResult.score}/100` : '--'}
                </div>
              </div>
            </div>

            {/* Bộ đếm vi phạm 100% giống Localhost */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200">Đếm vi phạm phiên hiện tại</span>
                <span className="text-[11px] font-mono text-amber-300">
                  Vàng: {yellowCount}/{yellowThreshold}
                </span>
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-400 to-orange-500 transition-all duration-300"
                  style={{ width: `${yellowPercent}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Ngủ gật</span>
                  <span className="font-mono font-bold text-rose-400">{behaviors?.microsleepCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Ngáp</span>
                  <span className="font-mono font-bold text-amber-300">{behaviors?.yawnCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Chớp mắt chậm</span>
                  <span className="font-mono font-bold text-yellow-300">{behaviors?.slowBlinkCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800">
                  <span className="text-slate-400">Gục đầu</span>
                  <span className="font-mono font-bold text-orange-400">{behaviors?.headDropCount ?? 0}</span>
                </div>
              </div>
            </div>

            {/* Nhật ký ảnh bằng chứng Peak Frame vừa đồng bộ lên Backend */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 inline-flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-sky-400" />
                  <span>Bằng chứng đã đồng bộ</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  {evidenceFeed.length} ảnh phiên này
                </span>
              </div>

              {evidenceFeed.length === 0 ? (
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Khi phát hiện hành vi mệt mỏi hoặc mất khuôn mặt, hệ thống sẽ tự chọn Peak Frame, vẽ nhãn tiếng Việt và đồng bộ ngay về trang{' '}
                  <strong className="text-sky-400">Theo dõi &amp; AI</strong>.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {evidenceFeed.map((item, idx) => (
                    <li
                      key={`${item.fileName}-${idx}`}
                      className="text-[11px] bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-slate-200 font-medium truncate">{item.reason}</div>
                        <div className="text-[10px] font-mono text-slate-500">{item.capturedAt}</div>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded border ${getFolderBadgeStyle(
                          item.folder
                        )}`}
                      >
                        {item.folder}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
