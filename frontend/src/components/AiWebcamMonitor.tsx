import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';

export interface CloudAiFrameResult {
  status: string;
  alertLevel: 'NORMAL' | 'YELLOW' | 'ORANGE' | 'RED';
  score: number;
  ear: number;
  mar: number;
  pitch?: number;
  faceDetected?: boolean;
  faceBox: [number, number, number, number] | null;
  reason: string;
  playSound: boolean;
  timestamp: number;
}

interface AiWebcamMonitorProps {
  plate: string;
  defaultDeviceCode?: string;
  onLiveResult?: (result: CloudAiFrameResult) => void;
  onConnectionChange?: (connected: boolean) => void;
}

const FRAME_WIDTH = 480;
const FRAME_HEIGHT = 360;
const SEND_INTERVAL_MS = 160; // ~6 FPS để mượt và không nghẽn mạng

function resolveWsEndpoint(plate: string, deviceCode: string, sessionId: string): string {
  const rawWs = (import.meta.env.VITE_AI_WS_URL || '').trim();
  const rawHttp = (import.meta.env.VITE_AI_HTTP_URL || 'https://longrcb05-drivelinker-ai.hf.space').trim();

  let base = rawWs || rawHttp.replace(/^https?:\/\//i, (m: string) => (m.toLowerCase().startsWith('https') ? 'wss://' : 'ws://'));
  base = base.replace(/\/+$/, '');
  if (!base.endsWith('/ws/detect')) {
    base = `${base}/ws/detect`;
  }

  const params = new URLSearchParams({
    plate: plate || '51A-112.34',
    deviceCode: deviceCode || 'PI-001',
    sessionId,
  });
  return `${base}?${params.toString()}`;
}

export default function AiWebcamMonitor({
  plate,
  defaultDeviceCode = 'PI-001',
  onLiveResult,
  onConnectionChange,
}: AiWebcamMonitorProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [deviceCode, setDeviceCode] = useState(defaultDeviceCode);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<CloudAiFrameResult | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const awaitingReplyRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastBeepAtRef = useRef(0);
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const playAlertBeep = (level: 'ORANGE' | 'RED') => {
    if (!soundEnabledRef.current) return;
    const now = Date.now();
    if (now - lastBeepAtRef.current < (level === 'RED' ? 900 : 2000)) return;
    lastBeepAtRef.current = now;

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
        ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = level === 'RED' ? 'sawtooth' : 'sine';
      osc.frequency.value = level === 'RED' ? 920 : 620;
      gain.gain.value = level === 'RED' ? 0.16 : 0.10;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (level === 'RED' ? 0.25 : 0.18));
    } catch {
      // Bỏ qua nếu trình duyệt chặn autoplay audio
    }
  };

  const drawOverlay = (result: CloudAiFrameResult) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const colorMap: Record<string, string> = {
      RED: '#e11d48',
      ORANGE: '#ea580c',
      YELLOW: '#eab308',
      NORMAL: '#10b981',
    };
    const strokeColor = colorMap[result.alertLevel] || '#10b981';

    if (result.faceBox && result.faceBox.length === 4) {
      const [x, y, w, h] = result.faceBox;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      ctx.fillStyle = strokeColor;
      const label = `${result.alertLevel} · ${result.score}/100`;
      ctx.font = 'bold 13px monospace';
      const textW = ctx.measureText(label).width + 14;
      ctx.fillRect(x, Math.max(0, y - 24), textW, 22);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, x + 7, Math.max(15, y - 9));
    }
  };

  const stopCamera = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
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
    setIsRunning(false);
    onConnectionChange?.(false);
  };

  const startCamera = async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: FRAME_WIDTH }, height: { ideal: FRAME_HEIGHT }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const sessionId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const wsUrl = resolveWsEndpoint(plate, deviceCode.trim() || 'PI-001', sessionId);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setIsRunning(true);
        onConnectionChange?.(true);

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
            0.72
          );
        }, SEND_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        awaitingReplyRef.current = false;
        try {
          const data: CloudAiFrameResult = JSON.parse(event.data);
          if (data.status === 'ok') {
            setLastResult(data);
            drawOverlay(data);
            onLiveResult?.(data);
            if (data.playSound && (data.alertLevel === 'RED' || data.alertLevel === 'ORANGE')) {
              playAlertBeep(data.alertLevel);
            }
          }
        } catch {
          // Bỏ qua gói không phải JSON
        }
      };

      ws.onerror = () => {
        setErrorMsg('Không kết nối được Hugging Face AI WebSocket. Kiểm tra lại Space đang Running và biến VITE_AI_WS_URL.');
        stopCamera();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          stopCamera();
        }
      };
    } catch (err: unknown) {
      stopCamera();
      setErrorMsg(getErrorMessage(err, 'Không thể mở Webcam (hãy cấp quyền Camera cho trình duyệt).'));
    }
  };

  // Tự động tắt cam khi đổi xe hoặc rời trang
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [plate]);

  const alertLevel = lastResult?.alertLevel || 'NORMAL';

  return (
    <section className="bg-white rounded-xl border border-slate-200/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <Video className="w-4 h-4 text-sky-600" />
          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
            Webcam AI Trực Tiếp (Hugging Face Cloud) · {plate}
          </h4>
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full ${
              wsConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {wsConnected ? 'WS CONNECTED' : 'DISCONNECTED'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={deviceCode}
            onChange={(e) => setDeviceCode(e.target.value)}
            disabled={isRunning}
            placeholder="Mã thiết bị (vd: PI-001)"
            className="w-28 px-2.5 py-1 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700 disabled:opacity-60"
            title="Device Code trong bảng devices (mặc định PI-001)"
          />

          <button
            type="button"
            onClick={() => setSoundEnabled((v) => !v)}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
            title={soundEnabled ? 'Tắt âm thanh cảnh báo' : 'Bật âm thanh cảnh báo'}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-600" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
          </button>

          {!isRunning ? (
            <button
              type="button"
              onClick={startCamera}
              className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Bật Webcam AI</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <VideoOff className="w-3.5 h-3.5" />
              <span>Tắt Webcam</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
        <div className="lg:col-span-7 relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] max-h-[300px] mx-auto w-full flex items-center justify-center">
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
            <div className="text-center p-6 text-slate-400 space-y-1.5">
              <Video className="w-8 h-8 mx-auto text-slate-500" />
              <p className="text-xs font-medium text-slate-300">Bấm "Bật Webcam AI" để giám sát tài xế trực tiếp</p>
              <p className="text-[11px] text-slate-500">
                Khi phát hiện nhắm mắt / ngáp, AI sẽ tự chụp ảnh bằng chứng gửi về Render & hiển thị ngay bên dưới.
              </p>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-2">
          <div
            className={`p-3 rounded-xl border ${
              alertLevel === 'RED'
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : alertLevel === 'ORANGE'
                  ? 'bg-orange-50 border-orange-300 text-orange-800'
                  : alertLevel === 'YELLOW'
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-bold">
              {alertLevel === 'NORMAL' ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{lastResult?.reason || 'Chưa chạy phân tích'}</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] font-mono">
              <div className="bg-white/80 rounded-lg px-2 py-1">
                EAR: <strong>{lastResult ? lastResult.ear.toFixed(2) : '--'}</strong>
              </div>
              <div className="bg-white/80 rounded-lg px-2 py-1">
                MAR: <strong>{lastResult ? lastResult.mar.toFixed(2) : '--'}</strong>
              </div>
              <div className="bg-white/80 rounded-lg px-2 py-1">
                Điểm: <strong>{lastResult ? `${lastResult.score}` : '--'}</strong>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Mẹo test: Bật cam → nhắm mắt liên tục <strong>~2 giây</strong> (Cảnh báo Đỏ) hoặc há miệng ngáp <strong>~2 giây</strong> (Cảnh báo Vàng/Cam) để kích hoạt chụp ảnh bằng chứng.
          </p>
        </div>
      </div>
    </section>
  );
}