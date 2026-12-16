import {
  FaceLandmarker,
  FilesetResolver,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type {
  CloudAiFrameResult,
  CloudBehaviorCounts,
  CloudEvidenceCapture,
  CloudSoundType,
} from '../render/DriverCamera';
import type {
  OfflineCameraAlertPayload,
  OfflineCameraEvidencePayload,
} from './offlineAlertQueue';

export interface LocalCapturedViolation {
  clientTimestampMs: number;
  uiCapture: CloudEvidenceCapture;
  alertPayload: OfflineCameraAlertPayload;
  evidencePayload: OfflineCameraEvidencePayload;
}

export interface LocalFrameProcessOutput {
  frameResult: CloudAiFrameResult;
  capturedViolations: LocalCapturedViolation[];
}

interface CompletedViolation {
  warningLevel: 'Warning' | 'Orange' | 'Danger';
  reason: string;
  category: 'eye' | 'mouth' | 'head' | 'orange_threshold';
  duration: number;
  timestampSec: number;
}

// Hằng số chuẩn 1:1 từ DriverLinkerAI/config.py
const CFG = {
  MIN_FACE_CONFIDENCE: 0.7,
  MIN_LANDMARK_CONFIDENCE: 0.7,
  FACE_MISSING_TIME: 2.0,
  FACE_MISSING_EVIDENCE_COOLDOWN: 5.0,
  EAR_CLOSED: 0.25,
  NORMAL_BLINK_MIN_TIME: 0.08,
  NORMAL_BLINK_MAX_TIME: 0.3,
  SLOW_BLINK_TIME: 0.32,
  MICROSLEEP_TIME: 1.5,
  MAR_LIGHT_YAWN: 0.7,
  MAR_DEEP_YAWN: 0.85,
  LIGHT_YAWN_MIN_TIME: 1.5,
  DEEP_YAWN_TIME: 3.0,
  HEAD_DROP_ANGLE: 15.0,
  HEAD_EYES_CLOSED_TIME: 0.7,
  SCORE_LIGHT_YAWN: 60,
  SCORE_DEEP_YAWN: 80,
  SCORE_SLOW_BLINK: 60,
  SCORE_ORANGE: 80,
  YELLOW_WARNING_WINDOW: 600.0,
  YELLOW_TO_ORANGE_COUNT: 5,
  ORANGE_VOICE_DURATION: 4.5,
  ALERT_MAX_DURATION: 3.0,
  ALERT_COOLDOWN: 1.0,
  YAWN_ALERT_DURATION: 1.5,
  SMOOTH_ALPHA: 0.35,
  EVIDENCE_WIDTH: 640,
  EVIDENCE_HEIGHT: 480,
} as const;

let cachedLandmarker: FaceLandmarker | null = null;
let landmarkerInitPromise: Promise<FaceLandmarker> | null = null;

/**
 * Nạp trước MediaPipe FaceLandmarker từ tài nguyên cục bộ (/ai-offline/wasm & /ai-offline/face_landmarker.task).
 * Khi đã nạp sẵn vào RAM lúc còn mạng (hoặc đọc từ localhost), quá trình nhận diện khi mất mạng
 * không cần bất kỳ kết nối Internet nào và chạy mượt ngay lập tức.
 */
export async function preloadOfflineFaceLandmarker(): Promise<FaceLandmarker> {
  if (cachedLandmarker) return cachedLandmarker;
  if (landmarkerInitPromise) return landmarkerInitPromise;

  landmarkerInitPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/ai-offline/wasm');
    // Ưu tiên delegate CPU (FP32) để khớp 100% độ chính xác nhận diện MediaPipe Python trên localhost main.py
    // (tránh sai lệch float16 WebGL trên một số GPU Windows khi thiếu sáng hoặc đeo kính).
    try {
      const cpuLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ai-offline/face_landmarker.task',
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        numFaces: 1,
        minFaceDetectionConfidence: CFG.MIN_FACE_CONFIDENCE,
        minFacePresenceConfidence: CFG.MIN_FACE_CONFIDENCE,
        minTrackingConfidence: CFG.MIN_LANDMARK_CONFIDENCE,
      });
      cachedLandmarker = cpuLandmarker;
      return cpuLandmarker;
    } catch {
      const gpuLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/ai-offline/face_landmarker.task',
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        numFaces: 1,
        minFaceDetectionConfidence: CFG.MIN_FACE_CONFIDENCE,
        minFacePresenceConfidence: CFG.MIN_FACE_CONFIDENCE,
        minTrackingConfidence: CFG.MIN_LANDMARK_CONFIDENCE,
      });
      cachedLandmarker = gpuLandmarker;
      return gpuLandmarker;
    }
  })().catch((err) => {
    landmarkerInitPromise = null;
    throw err;
  });

  return landmarkerInitPromise;
}

export function isOfflineLandmarkerReady(): boolean {
  return cachedLandmarker !== null;
}

function dist2D(p1: NormalizedLandmark, p2: NormalizedLandmark): number {
  return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

function calculateEar(lm: NormalizedLandmark[]): [number, number, number] {
  const leftH = dist2D(lm[33], lm[133]);
  const leftV = (dist2D(lm[159], lm[145]) + dist2D(lm[158], lm[153])) / 2.0;
  const rightH = dist2D(lm[362], lm[263]);
  const rightV = (dist2D(lm[386], lm[374]) + dist2D(lm[385], lm[380])) / 2.0;
  const earLeft = leftH > 0 ? leftV / leftH : 0;
  const earRight = rightH > 0 ? rightV / rightH : 0;
  return [earLeft, earRight, (earLeft + earRight) / 2.0];
}

function calculateMar(lm: NormalizedLandmark[]): number {
  const mouthH = dist2D(lm[78], lm[308]);
  const mouthV = dist2D(lm[13], lm[14]);
  return mouthH > 0 ? mouthV / mouthH : 0;
}

function calculateHeadPitch(lm: NormalizedLandmark[]): number {
  const topHead = lm[10];
  const chin = lm[152];
  const dy = chin.y - topHead.y;
  const dz = chin.z - topHead.z;
  return (Math.atan2(dz, dy) * 180) / Math.PI;
}

function formatVietnameseLabel(textOrReason: string, status?: string): string {
  let raw = (textOrReason || '').trim();
  if (raw.includes(':')) raw = raw.split(':', 2)[1].trim();
  const r = raw.toUpperCase();
  if (r.includes('KHONG_THAY_KHUON_MAT') || r.includes('KHONG THAY KHUON MAT') || r.includes('NO_FACE')) {
    return 'Không thấy khuôn mặt';
  }
  if (r.includes('NGU GAT') || r.includes('MICROSLEEP')) return 'Ngủ gật';
  if (r.includes('NGAP SAU')) return 'Ngáp sâu';
  if (r.includes('NGAP NHE') || r.includes('NGAP') || r.includes('YAWN')) return 'Ngáp';
  if (r.includes('CHOP MAT') || r.includes('CHOP')) return 'Chớp mắt chậm';
  if (r.includes('GUC DAU')) return 'Gục đầu';
  if (r.includes('CUI DAU')) return 'Cúi đầu';
  if (r.includes('NHAM MAT')) return 'Nhắm mắt';
  if (r.includes('ALERT') || r.includes('TINH TAO') || r === 'NORMAL') return 'Tỉnh táo';
  if (status === 'Danger') return 'Ngủ gật';
  if (status === 'Orange') return 'Buồn ngủ';
  if (status === 'Warning') return 'Mệt mỏi';
  if (status === 'Unknown') return 'Mất tập trung';
  if (status === 'Normal') return 'Tỉnh táo';
  return raw || 'Tỉnh táo';
}

function classifyAlertType(reasonText: string, warningLevel: string): string {
  const r = (reasonText || '').toUpperCase();
  const lvl = (warningLevel || '').trim().toLowerCase();
  if (
    lvl === 'unknown' ||
    r.includes('KHONG_THAY_KHUON_MAT') ||
    r.includes('KHONG THAY KHUON MAT') ||
    r.includes('KHÔNG THẤY KHUÔN MẶT') ||
    r.includes('NO_FACE')
  ) {
    return 'NO_FACE';
  }
  if (r.includes('CHOP MAT') || r.includes('CHOP_MAT') || r.includes('SLOW_BLINK')) {
    return 'SLOW_BLINK';
  }
  if (r.includes('NGAP') || r.includes('YAWN')) {
    return 'YAWN';
  }
  if (
    (r.includes('GUC DAU') || r.includes('GUC_DAU') || r.includes('CUI DAU') || r.includes('HEAD_DROP')) &&
    !r.includes('NHAM MAT') &&
    !r.includes('NGU GAT')
  ) {
    return 'HEAD_DROP';
  }
  return 'DROWSINESS';
}

function formatVnParts(tsMs: number): { displayTime: string; fileTs: string } {
  const vn = new Date(tsMs + 7 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = pad(vn.getUTCDate());
  const mo = pad(vn.getUTCMonth() + 1);
  const y = vn.getUTCFullYear();
  const h = pad(vn.getUTCHours());
  const mi = pad(vn.getUTCMinutes());
  const s = pad(vn.getUTCSeconds());
  return {
    displayTime: `${d}/${mo}/${y} ${h}:${mi}:${s}`,
    fileTs: `${y}${mo}${d}_${h}${mi}${s}`,
  };
}

function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = src.width;
  copy.height = src.height;
  const ctx = copy.getContext('2d');
  if (ctx) {
    ctx.drawImage(src, 0, 0);
  }
  return copy;
}

function renderEvidenceJpegDataUrl(params: {
  sourceCanvas: HTMLCanvasElement;
  reasonText: string;
  warningLevel: 'Warning' | 'Orange' | 'Danger' | 'Unknown';
  displayTime: string;
  fileTs: string;
  plate: string;
  locationText: string;
  faceBox: [number, number, number, number] | null;
}): { dataUrl: string; folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown'; fileName: string } {
  const { sourceCanvas, reasonText, warningLevel, displayTime, fileTs, plate, locationText, faceBox } = params;

  const folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown' =
    warningLevel === 'Danger'
      ? 'CanhBaoDo'
      : warningLevel === 'Orange'
        ? 'CanhBaoCam'
        : warningLevel === 'Unknown'
          ? 'Unknown'
          : 'CanhBaoVang';

  const levelLbl =
    warningLevel === 'Danger'
      ? 'DO'
      : warningLevel === 'Orange'
        ? 'CAM'
        : warningLevel === 'Unknown'
          ? 'UNKNOWN'
          : 'VANG';

  const accentHex =
    warningLevel === 'Danger'
      ? '#ef4444'
      : warningLevel === 'Orange'
        ? '#f97316'
        : warningLevel === 'Unknown'
          ? '#d8b4fe'
          : '#facc15';

  const outCanvas = document.createElement('canvas');
  outCanvas.width = CFG.EVIDENCE_WIDTH;
  outCanvas.height = CFG.EVIDENCE_HEIGHT;
  const ctx = outCanvas.getContext('2d');

  if (ctx) {
    ctx.drawImage(sourceCanvas, 0, 0, CFG.EVIDENCE_WIDTH, CFG.EVIDENCE_HEIGHT);

    // Vẽ khung nhận diện khuôn mặt 4 góc chữ L giống 1:1 api_server.py
    if (faceBox && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
      const sx = CFG.EVIDENCE_WIDTH / sourceCanvas.width;
      const sy = CFG.EVIDENCE_HEIGHT / sourceCanvas.height;
      const x1 = Math.round(faceBox[0] * sx);
      const y1 = Math.round(faceBox[1] * sy);
      const x2 = Math.round(faceBox[2] * sx);
      const y2 = Math.round(faceBox[3] * sy);
      const w = x2 - x1;
      const h = y2 - y1;

      if (w > 10 && h > 10) {
        ctx.save();
        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 1;
        ctx.strokeRect(x1, y1, w, h);

        const cl = Math.min(18, Math.max(6, Math.floor(w / 4)), Math.max(6, Math.floor(h / 4)));
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x1, y1 + cl);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x1 + cl, y1);
        ctx.moveTo(x2 - cl, y1);
        ctx.lineTo(x2, y1);
        ctx.lineTo(x2, y1 + cl);
        ctx.moveTo(x1, y2 - cl);
        ctx.lineTo(x1, y2);
        ctx.lineTo(x1 + cl, y2);
        ctx.moveTo(x2 - cl, y2);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2, y2 - cl);
        ctx.stroke();

        const label = formatVietnameseLabel(reasonText, warningLevel);
        ctx.font = '600 14px system-ui, -apple-system, Segoe UI, sans-serif';
        const tw = ctx.measureText(label).width;
        const badgeW = Math.min(CFG.EVIDENCE_WIDTH - x1, tw + 16);
        const badgeH = 24;
        const badgeY = Math.max(0, y1 - badgeH);
        ctx.fillStyle = 'rgba(20, 20, 20, 0.85)';
        ctx.fillRect(x1, badgeY, badgeW, badgeH);
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x1, badgeY, badgeW, badgeH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, x1 + 8, badgeY + 17);
        ctx.restore();
      }
    }

    // Vẽ 5 dòng metadata chuẩn góc trên-trái
    const lines = [
      `MUC CANH BAO : ${levelLbl}`,
      `VI PHAM      : ${reasonText}`,
      `THOI GIAN    : ${displayTime}`,
      `BIEN SO XE   : ${plate || 'CHUA_GAN_XE'}`,
      `DINH VI      : ${locationText || 'Ngoai tuyen (Offline)'}`,
    ];
    ctx.save();
    ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    for (let i = 0; i < lines.length; i += 1) {
      const y = 22 + i * 21;
      ctx.strokeText(lines[i], 10, y);
      ctx.fillStyle = i === 0 ? accentHex : '#ffffff';
      ctx.fillText(lines[i], 10, y);
    }
    ctx.restore();
  }

  const safeName = reasonText
    .replace(/[\s/|()]+/g, '_')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 80);
  const fileName = `${levelLbl}_${safeName || 'VI_PHAM'}_${fileTs}.jpg`;
  const dataUrl = outCanvas.toDataURL('image/jpeg', 0.82);
  return { dataUrl, folder, fileName };
}

/**
 * Bộ xử lý Edge AI cục bộ trên trình duyệt — đồng bộ 1:1 logic FatigueManager, Peak Frame Buffer,
 * state machine âm thanh và chụp ảnh bằng chứng JPEG của DriverLinkerAI/main.py & api_server.py.
 */
export class LocalOfflineAiEngine {
  private score = 0;
  private violationReason = '';
  private eyeClosedTime = 0;
  private isEyeClosed = false;
  private slowBlinkCount = 0;
  private isSleeping = false;
  private sleepWarningLogged = false;

  private yawnCandidateStart = 0;
  private isYawning = false;
  private isDeepYawn = false;
  private yawnMaxMar = 0;
  private yawnWarningLogged = false;
  private deepYawnWarningLogged = false;
  private redAlertFaceLost = false;

  private eyeReason = '';
  private mouthReason = '';
  private headReason = '';
  private orangeReason = '';

  private microsleepCount = 0;
  private lightYawnCount = 0;
  private deepYawnCount = 0;
  private headDropCount = 0;
  private distractionCount = 0;

  private headDropStartTime = 0;
  private headOpenStartTime: number | null = null;
  private headClosedStartTime: number | null = null;
  private isHeadDropped = false;
  private isActiveHeadDrop = false;
  private headDropWarningLogged = false;

  private yellowWarningTimestamps: number[] = [];
  private isOrangeAlert = false;
  private orangeAlertStartTime = 0;
  private slowBlinkUntil = 0;
  private completedViolations: CompletedViolation[] = [];

  // Audio state machine & timers (giống main.py / api_server.py)
  private isAlerting = false;
  private alertStartTime = 0;
  private alertReasonType: CloudSoundType | null = null;
  private lastAlertStopTime = 0;
  private lastEvidenceTime = 0;
  private prevStatus = 'Normal';

  private lastFaceSeenTime = Date.now() / 1000;
  private isFaceMissingAlerting = false;
  private lastFaceMissingEvidenceTime = 0;
  private faceWasLost = false;
  private smoothedBox: [number, number, number, number] | null = null;

  // Peak Frame Buffer — lưu kèm đúng cặp (EAR, MAR) thật đo được tại khung hình đỉnh điểm
  private bestEyeCanvas: HTMLCanvasElement | null = null;
  private bestEyeBox: [number, number, number, number] | null = null;
  private minEarVal = 999;
  private bestEyeEar: number | null = null;
  private bestEyeMar: number | null = null;

  private bestMouthCanvas: HTMLCanvasElement | null = null;
  private bestMouthBox: [number, number, number, number] | null = null;
  private maxMarVal = -1;
  private bestMouthEar: number | null = null;
  private bestMouthMar: number | null = null;

  private bestHeadCanvas: HTMLCanvasElement | null = null;
  private bestHeadBox: [number, number, number, number] | null = null;
  private maxPitchVal = -999;
  private bestHeadEar: number | null = null;
  private bestHeadMar: number | null = null;

  private lastEventMs = 0;

  public reset(): void {
    const nowSec = Date.now() / 1000;
    this.score = 0;
    this.violationReason = '';
    this.eyeClosedTime = 0;
    this.isEyeClosed = false;
    this.slowBlinkCount = 0;
    this.isSleeping = false;
    this.sleepWarningLogged = false;
    this.yawnCandidateStart = 0;
    this.isYawning = false;
    this.isDeepYawn = false;
    this.yawnMaxMar = 0;
    this.yawnWarningLogged = false;
    this.deepYawnWarningLogged = false;
    this.redAlertFaceLost = false;
    this.eyeReason = '';
    this.mouthReason = '';
    this.headReason = '';
    this.orangeReason = '';
    this.microsleepCount = 0;
    this.lightYawnCount = 0;
    this.deepYawnCount = 0;
    this.headDropCount = 0;
    this.distractionCount = 0;
    this.headDropStartTime = 0;
    this.headOpenStartTime = null;
    this.headClosedStartTime = null;
    this.isHeadDropped = false;
    this.isActiveHeadDrop = false;
    this.headDropWarningLogged = false;
    this.yellowWarningTimestamps = [];
    this.isOrangeAlert = false;
    this.orangeAlertStartTime = 0;
    this.slowBlinkUntil = 0;
    this.completedViolations = [];
    this.isAlerting = false;
    this.alertStartTime = 0;
    this.alertReasonType = null;
    this.lastAlertStopTime = 0;
    this.lastEvidenceTime = 0;
    this.prevStatus = 'Normal';
    this.lastFaceSeenTime = nowSec;
    this.isFaceMissingAlerting = false;
    this.lastFaceMissingEvidenceTime = 0;
    this.faceWasLost = false;
    this.smoothedBox = null;
    this.clearPeakBuffers();
  }

  private clearPeakBuffers(): void {
    this.bestEyeCanvas = null;
    this.bestEyeBox = null;
    this.minEarVal = 999;
    this.bestEyeEar = null;
    this.bestEyeMar = null;
    this.bestMouthCanvas = null;
    this.bestMouthBox = null;
    this.maxMarVal = -1;
    this.bestMouthEar = null;
    this.bestMouthMar = null;
    this.bestHeadCanvas = null;
    this.bestHeadBox = null;
    this.maxPitchVal = -999;
    this.bestHeadEar = null;
    this.bestHeadMar = null;
  }

  private get isActiveHazard(): boolean {
    return this.isSleeping || this.isActiveHeadDrop;
  }

  private facePresent = true;
  private lastProcessTimeSec = 0;

  public resetTransientTimers(nowSec?: number): void {
    const ts = nowSec ?? Date.now() / 1000;
    this.eyeClosedTime = 0;
    this.isEyeClosed = false;
    this.isSleeping = false;
    this.sleepWarningLogged = false;
    this.yawnCandidateStart = 0;
    this.yawnMaxMar = 0;
    this.isYawning = false;
    this.isDeepYawn = false;
    this.yawnWarningLogged = false;
    this.deepYawnWarningLogged = false;
    this.headDropStartTime = 0;
    this.headOpenStartTime = null;
    this.headClosedStartTime = null;
    this.isHeadDropped = false;
    this.isActiveHeadDrop = false;
    this.headDropWarningLogged = false;
    this.lastFaceSeenTime = ts;
    this.lastProcessTimeSec = ts;
  }

  private get isDriverAlert(): boolean {
    return (
      this.facePresent &&
      !this.isEyeClosed &&
      !this.isSleeping &&
      !this.isYawning &&
      this.yawnCandidateStart === 0 &&
      !this.isHeadDropped &&
      !this.isActiveHeadDrop &&
      !this.isOrangeAlert
    );
  }

  private countYellowInWindow(nowSec: number): number {
    this.yellowWarningTimestamps = this.yellowWarningTimestamps.filter(
      (ts) => nowSec - ts <= CFG.YELLOW_WARNING_WINDOW
    );
    return this.yellowWarningTimestamps.length;
  }

  private checkYellowToOrange(nowSec: number): void {
    const count = this.countYellowInWindow(nowSec);
    if (count >= CFG.YELLOW_TO_ORANGE_COUNT) {
      this.isOrangeAlert = true;
      this.orangeAlertStartTime = nowSec;
      this.score = CFG.SCORE_ORANGE;
      this.orangeReason = `CANH BAO CAM (DAT ${count} LAN VANG/10P)`;
      this.violationReason = this.orangeReason;
      this.completedViolations.push({
        warningLevel: 'Orange',
        reason: this.orangeReason,
        category: 'orange_threshold',
        duration: 0,
        timestampSec: nowSec,
      });
      this.yellowWarningTimestamps = [];
    }
  }

  private resetAllPenalties(): void {
    this.score = 0;
    this.violationReason = '';
    this.eyeReason = '';
    this.mouthReason = '';
    this.headReason = '';
    this.orangeReason = '';
    this.isOrangeAlert = false;
    this.orangeAlertStartTime = 0;
    this.slowBlinkUntil = 0;
    this.isYawning = false;
    this.isDeepYawn = false;
    this.yawnCandidateStart = 0;
    this.yawnMaxMar = 0;
    this.yawnWarningLogged = false;
    this.deepYawnWarningLogged = false;
    this.redAlertFaceLost = false;
    this.yellowWarningTimestamps = [];
  }

  private resetScoreIfAlert(): void {
    if (this.isDriverAlert) {
      this.score = 0;
      if (this.redAlertFaceLost) {
        this.redAlertFaceLost = false;
        this.resetAllPenalties();
      }
    }
  }

  private updateAggregatedReasonAndScore(nowSec: number): void {
    const dangerReasons: string[] = [];
    if (this.isSleeping || this.eyeReason.includes('NGU GAT')) {
      if (this.eyeReason) dangerReasons.push(this.eyeReason);
    }
    if (this.isActiveHeadDrop || this.headReason.includes('GUC DAU')) {
      if (this.headReason) dangerReasons.push(this.headReason);
    }

    const orangeReasons: string[] = [];
    if (this.isOrangeAlert && this.orangeReason) orangeReasons.push(this.orangeReason);
    if (this.isDeepYawn || this.mouthReason.includes('NGAP SAU')) {
      if (this.mouthReason) orangeReasons.push(this.mouthReason);
    }

    const warningReasons: string[] = [];
    if (
      this.mouthReason &&
      (this.mouthReason.includes('NGAP NHE') || this.isYawning) &&
      !orangeReasons.includes(this.mouthReason)
    ) {
      warningReasons.push(this.mouthReason);
    }
    if (this.eyeReason.includes('CHOP MAT CHAM')) {
      warningReasons.push(this.eyeReason);
    }

    const trackingReasons: string[] = [];
    if (this.eyeReason && !dangerReasons.includes(this.eyeReason) && !warningReasons.includes(this.eyeReason)) {
      trackingReasons.push(this.eyeReason);
    }
    if (this.mouthReason && !orangeReasons.includes(this.mouthReason) && !warningReasons.includes(this.mouthReason)) {
      trackingReasons.push(this.mouthReason);
    }
    if (this.headReason && !dangerReasons.includes(this.headReason)) {
      trackingReasons.push(this.headReason);
    }

    const ordered = Array.from(
      new Set([...dangerReasons, ...orangeReasons, ...warningReasons, ...trackingReasons].filter(Boolean))
    );
    if (ordered.length > 0) {
      this.violationReason = ordered.join(' | ');
    } else if (!this.redAlertFaceLost) {
      this.violationReason = '';
    }

    if (this.isActiveHazard || dangerReasons.length > 0) {
      this.score = 100;
    } else if (this.isOrangeAlert || orangeReasons.length > 0) {
      this.score = Math.max(this.score, 80);
    } else if (warningReasons.length > 0) {
      this.score = Math.max(this.score, 60);
    } else if (this.isDriverAlert && nowSec >= this.slowBlinkUntil) {
      this.score = 0;
    }
  }

  private updateEyes(earTuple: [number, number, number], nowSec: number): void {
    const [earLeft, earRight] = earTuple;
    const bothClosed = earLeft < CFG.EAR_CLOSED && earRight < CFG.EAR_CLOSED;

    if (bothClosed) {
      if (!this.isEyeClosed) {
        this.isEyeClosed = true;
        this.eyeClosedTime = nowSec;
        this.eyeReason = 'NHAM MAT (0.0s)';
      } else {
        const dur = nowSec - this.eyeClosedTime;
        if (dur < CFG.MICROSLEEP_TIME) {
          this.eyeReason = `NHAM MAT (${dur.toFixed(1)}s)`;
        } else {
          this.isSleeping = true;
          this.score = 100;
          this.eyeReason = `NGU GAT (${dur.toFixed(1)}s)`;
          if (!this.sleepWarningLogged) {
            this.sleepWarningLogged = true;
            this.microsleepCount += 1;
          }
        }
      }
    } else if (this.isEyeClosed) {
      const blinkDur = nowSec - this.eyeClosedTime;
      const wasSleeping = this.isSleeping;
      const wasActiveHeadDrop = this.isActiveHeadDrop;
      this.isEyeClosed = false;
      this.eyeClosedTime = 0;
      this.sleepWarningLogged = false;

      if (wasSleeping || wasActiveHeadDrop) {
        this.isSleeping = false;
        this.isActiveHeadDrop = false;
        this.isOrangeAlert = false;
        this.eyeReason = 'DA MO MAT';
        if (wasSleeping) {
          this.completedViolations.push({
            warningLevel: 'Danger',
            reason: `NGU GAT (${blinkDur.toFixed(1)}s)`,
            category: 'eye',
            duration: blinkDur,
            timestampSec: nowSec,
          });
        }
        if (wasActiveHeadDrop) {
          this.headDropWarningLogged = false;
          this.completedViolations.push({
            warningLevel: 'Danger',
            reason: `GUC DAU NHAM MAT (${blinkDur.toFixed(1)}s)`,
            category: 'head',
            duration: blinkDur,
            timestampSec: nowSec,
          });
        }
        if (!this.isYawning) this.score = 0;
        this.resetScoreIfAlert();
      } else if (blinkDur >= CFG.NORMAL_BLINK_MIN_TIME && blinkDur <= CFG.NORMAL_BLINK_MAX_TIME) {
        this.slowBlinkUntil = 0;
        this.eyeReason = '';
        this.resetScoreIfAlert();
      } else if (blinkDur >= CFG.SLOW_BLINK_TIME && blinkDur < CFG.MICROSLEEP_TIME) {
        this.score = Math.max(this.score, CFG.SCORE_SLOW_BLINK);
        this.slowBlinkCount += 1;
        this.slowBlinkUntil = nowSec + 2.0;
        this.eyeReason = `CHOP MAT CHAM (${blinkDur.toFixed(2)}s)`;
        this.yellowWarningTimestamps.push(nowSec);
        this.completedViolations.push({
          warningLevel: 'Warning',
          reason: this.eyeReason,
          category: 'eye',
          duration: blinkDur,
          timestampSec: nowSec,
        });
        this.checkYellowToOrange(nowSec);
      } else {
        // Lọc vùng chết (< 0.08s hoặc 0.30s–0.32s) để không kẹt lý do "NHAM MAT"
        this.eyeReason = '';
        this.resetScoreIfAlert();
      }
    } else if (nowSec >= this.slowBlinkUntil) {
      if (this.eyeReason.startsWith('CHOP MAT CHAM') || this.eyeReason === 'DA MO MAT') {
        this.eyeReason = '';
      }
      this.resetScoreIfAlert();
    }

    this.updateAggregatedReasonAndScore(nowSec);
  }

  private updateMouth(mar: number, nowSec: number): void {
    if (mar >= CFG.MAR_LIGHT_YAWN) {
      if (this.yawnCandidateStart === 0) {
        this.yawnCandidateStart = nowSec;
        this.yawnMaxMar = mar;
      } else {
        this.yawnMaxMar = Math.max(this.yawnMaxMar, mar);
      }

      const elapsed = nowSec - this.yawnCandidateStart;
      if (elapsed < CFG.LIGHT_YAWN_MIN_TIME) {
        this.mouthReason = `DANG NGAP (${elapsed.toFixed(1)}s)`;
      } else {
        this.isYawning = true;
        const isDeep =
          (elapsed >= CFG.DEEP_YAWN_TIME && (mar >= CFG.MAR_DEEP_YAWN || this.yawnMaxMar >= CFG.MAR_DEEP_YAWN)) ||
          this.isDeepYawn;

        if (isDeep) {
          this.isDeepYawn = true;
          this.isOrangeAlert = true;
          if (this.orangeAlertStartTime === 0) this.orangeAlertStartTime = nowSec;
          this.score = Math.max(this.score, CFG.SCORE_DEEP_YAWN);
          this.mouthReason = `NGAP SAU (${elapsed.toFixed(1)}s)`;
          if (!this.deepYawnWarningLogged) {
            this.deepYawnWarningLogged = true;
            this.yawnWarningLogged = true;
            this.deepYawnCount += 1;
          }
        } else {
          this.score = Math.max(this.score, CFG.SCORE_LIGHT_YAWN);
          this.mouthReason = `NGAP NHE (${elapsed.toFixed(1)}s)`;
          if (!this.yawnWarningLogged) {
            this.yawnWarningLogged = true;
            this.lightYawnCount += 1;
            this.yellowWarningTimestamps.push(nowSec);
            this.checkYellowToOrange(nowSec);
          }
        }
      }
    } else {
      const wasYawningEvent = this.isYawning || this.yawnCandidateStart > 0;
      if (this.yawnCandidateStart > 0) {
        const yawnDur = nowSec - this.yawnCandidateStart;
        if (this.isDeepYawn || (this.yawnMaxMar >= CFG.MAR_DEEP_YAWN && yawnDur >= CFG.DEEP_YAWN_TIME)) {
          this.completedViolations.push({
            warningLevel: 'Orange',
            reason: `NGAP SAU (${yawnDur.toFixed(1)}s)`,
            category: 'mouth',
            duration: yawnDur,
            timestampSec: nowSec,
          });
        } else if (this.isYawning || yawnDur >= CFG.LIGHT_YAWN_MIN_TIME) {
          this.completedViolations.push({
            warningLevel: 'Warning',
            reason: `NGAP NHE (${yawnDur.toFixed(1)}s)`,
            category: 'mouth',
            duration: yawnDur,
            timestampSec: nowSec,
          });
        }
      }

      this.isYawning = false;
      this.isDeepYawn = false;
      this.yawnCandidateStart = 0;
      this.yawnMaxMar = 0;
      this.yawnWarningLogged = false;
      this.deepYawnWarningLogged = false;
      this.mouthReason = '';
      if (wasYawningEvent && !this.isOrangeAlert) {
        this.resetScoreIfAlert();
      }
    }

    this.updateAggregatedReasonAndScore(nowSec);
  }

  private updateHead(pitchAngle: number, nowSec: number): void {
    if (pitchAngle > CFG.HEAD_DROP_ANGLE) {
      if (!this.isHeadDropped) {
        this.isHeadDropped = true;
        this.headDropStartTime = nowSec;
      }
      if (this.isEyeClosed) {
        if (this.headClosedStartTime === null) this.headClosedStartTime = nowSec;
        this.headOpenStartTime = null;
        const elapsed = nowSec - this.headClosedStartTime;
        if (elapsed >= CFG.HEAD_EYES_CLOSED_TIME) {
          this.isActiveHeadDrop = true;
          this.score = 100;
          this.headReason = `GUC DAU (NHAM MAT) (${elapsed.toFixed(1)}s)`;
          if (!this.headDropWarningLogged) {
            this.headDropWarningLogged = true;
            this.headDropCount += 1;
          }
        } else {
          this.isActiveHeadDrop = false;
          this.headReason = `CUI DAU - NHAM MAT (${elapsed.toFixed(1)}s)`;
        }
      } else {
        if (this.headOpenStartTime === null) this.headOpenStartTime = nowSec;
        this.headClosedStartTime = null;
        this.isActiveHeadDrop = false;
        this.headDropWarningLogged = false;
        const elapsed = nowSec - this.headOpenStartTime;
        this.headReason = `CUI DAU - MAT MO (${elapsed.toFixed(1)}s)`;
        if (!this.isSleeping && !this.isYawning && !this.isOrangeAlert && nowSec >= this.slowBlinkUntil) {
          this.score = Math.min(this.score, 30);
        }
      }
    } else {
      const wasHeadDropped = this.isHeadDropped || this.isActiveHeadDrop;
      const headStart = this.headDropStartTime;
      const hadLogged = this.headDropWarningLogged;
      this.headDropStartTime = 0;
      this.headOpenStartTime = null;
      this.headClosedStartTime = null;
      this.isHeadDropped = false;
      this.isActiveHeadDrop = false;
      this.headReason = '';

      if (wasHeadDropped) {
        if (hadLogged && headStart > 0) {
          const dropDur = nowSec - headStart;
          this.completedViolations.push({
            warningLevel: 'Danger',
            reason: `GUC DAU NHAM MAT (${dropDur.toFixed(1)}s)`,
            category: 'head',
            duration: dropDur,
            timestampSec: nowSec,
          });
        }
        this.headDropWarningLogged = false;
        if (!this.isSleeping && !this.isYawning && !this.isOrangeAlert && nowSec >= this.slowBlinkUntil) {
          this.score = 0;
        }
        this.resetScoreIfAlert();
      }
    }

    this.updateAggregatedReasonAndScore(nowSec);
  }

  private onFaceLost(missingDuration: number): void {
    this.facePresent = false;
    if (this.redAlertFaceLost || this.isActiveHazard || this.score >= 100 || this.isSleeping || this.isActiveHeadDrop) {
      this.redAlertFaceLost = true;
    }
    this.eyeClosedTime = 0;
    this.isEyeClosed = false;
    this.isSleeping = false;
    this.sleepWarningLogged = false;
    this.headDropWarningLogged = false;
    this.yawnCandidateStart = 0;
    this.yawnMaxMar = 0;
    this.isYawning = false;
    this.isDeepYawn = false;
    this.yawnWarningLogged = false;
    this.deepYawnWarningLogged = false;
    if (missingDuration >= CFG.FACE_MISSING_TIME) {
      this.slowBlinkUntil = 0;
    }
    this.headDropStartTime = 0;
    this.headOpenStartTime = null;
    this.headClosedStartTime = null;
    this.isHeadDropped = false;
    this.isActiveHeadDrop = false;
    this.eyeReason = '';
    this.mouthReason = '';
    this.headReason = '';
    if (this.isOrangeAlert) {
      this.violationReason = this.orangeReason || this.violationReason;
    } else if (!this.redAlertFaceLost) {
      this.violationReason = '';
    }
  }

  private smoothFaceBox(rawBox: [number, number, number, number] | null): [number, number, number, number] | null {
    if (!rawBox) {
      this.smoothedBox = null;
      return null;
    }
    if (!this.smoothedBox) {
      this.smoothedBox = [...rawBox];
      return [...rawBox];
    }
    const a = CFG.SMOOTH_ALPHA;
    this.smoothedBox = [
      Math.round(a * rawBox[0] + (1 - a) * this.smoothedBox[0]),
      Math.round(a * rawBox[1] + (1 - a) * this.smoothedBox[1]),
      Math.round(a * rawBox[2] + (1 - a) * this.smoothedBox[2]),
      Math.round(a * rawBox[3] + (1 - a) * this.smoothedBox[3]),
    ];
    return [...this.smoothedBox];
  }

  private nextMonotonicTsMs(): number {
    const now = Date.now();
    const ts = now > this.lastEventMs ? now : this.lastEventMs + 1;
    this.lastEventMs = ts;
    return ts;
  }

  private buildViolationRecord(params: {
    canvas: HTMLCanvasElement;
    faceBox: [number, number, number, number] | null;
    warningLevel: 'Warning' | 'Orange' | 'Danger' | 'Unknown';
    reason: string;
    durationSec: number;
    ear: number | null;
    mar: number | null;
    score: number;
    plate: string;
    deviceCode: string;
    coords: { lat: number; lng: number } | null;
    locationAddress: string;
  }): LocalCapturedViolation {
    const clientTsMs = this.nextMonotonicTsMs();
    const occurredIso = new Date(clientTsMs).toISOString();
    const { displayTime, fileTs } = formatVnParts(clientTsMs);

    const rendered = renderEvidenceJpegDataUrl({
      sourceCanvas: params.canvas,
      reasonText: params.reason,
      warningLevel: params.warningLevel,
      displayTime,
      fileTs,
      plate: params.plate,
      locationText:
        params.locationAddress ||
        (params.coords ? `${params.coords.lat.toFixed(5)}, ${params.coords.lng.toFixed(5)}` : 'Ngoai tuyen (Offline)'),
      faceBox: params.faceBox,
    });

    const alertType = classifyAlertType(params.reason, params.warningLevel);
    const severityLevel =
      params.warningLevel === 'Danger'
        ? 'CRITICAL'
        : params.warningLevel === 'Orange'
          ? 'DANGER'
          : 'WARNING';
    const eventId = `OFFLINE-${params.warningLevel.toUpperCase()}-${clientTsMs}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
    const durationStr = `${Math.max(0.1, params.durationSec || 1.0).toFixed(1)}s`;

    const alertPayload: OfflineCameraAlertPayload = {
      eventId,
      alertType,
      severityLevel,
      drowsinessScore: Math.max(0, Math.min(100, Math.round(params.score))),
      reason: params.reason.slice(0, 200),
      folder: rendered.folder,
      ear: params.ear !== null ? Number(params.ear.toFixed(2)) : undefined,
      mar: params.mar !== null ? Number(params.mar.toFixed(2)) : undefined,
      vehiclePlate: params.plate || undefined,
      latitude: params.coords?.lat,
      longitude: params.coords?.lng,
      isDriving: true,
      movementStatus: 'MOVING',
      occurredAt: occurredIso,
    };

    const evidencePayload: OfflineCameraEvidencePayload = {
      imageBase64: rendered.dataUrl,
      fileName: rendered.fileName,
      alertEventId: eventId,
      folder: rendered.folder,
      reason: params.reason.slice(0, 255),
      duration: durationStr,
      ear: params.ear !== null ? Number(params.ear.toFixed(2)) : undefined,
      mar: params.mar !== null ? Number(params.mar.toFixed(2)) : undefined,
      drowsinessScore: Math.max(0, Math.min(100, Math.round(params.score))),
      vehiclePlate: params.plate || undefined,
      deviceCode: params.deviceCode || undefined,
      latitude: params.coords?.lat,
      longitude: params.coords?.lng,
      locationAddress: params.locationAddress || undefined,
      occurredAt: occurredIso,
    };

    const uiCapture: CloudEvidenceCapture = {
      folder: rendered.folder,
      reason: params.reason,
      fileName: rendered.fileName,
      alertEventId: eventId,
      alertType,
      severityLevel,
      drowsinessScore: Math.round(params.score),
      ear: params.ear !== null ? Number(params.ear.toFixed(2)) : null,
      mar: params.mar !== null ? Number(params.mar.toFixed(2)) : null,
      duration: durationStr,
    };

    return {
      clientTimestampMs: clientTsMs,
      uiCapture,
      alertPayload,
      evidencePayload,
    };
  }

  /**
   * Phân tích 1 khung hình trực tiếp trên trình duyệt bằng MediaPipe FaceLandmarker cục bộ (100% Offline).
   */
  public processFrame(
    landmarker: FaceLandmarker,
    frameCanvas: HTMLCanvasElement,
    ctxInfo: {
      plate: string;
      deviceCode: string;
      coords: { lat: number; lng: number } | null;
      locationAddress: string;
      fps: number;
    }
  ): LocalFrameProcessOutput {
    const nowMs = Date.now();
    const nowSec = nowMs / 1000;
    if (this.lastProcessTimeSec > 0 && nowSec - this.lastProcessTimeSec > 1.5) {
      this.resetTransientTimers(nowSec);
    }
    this.lastProcessTimeSec = nowSec;
    const fw = frameCanvas.width;
    const fh = frameCanvas.height;

    const det = landmarker.detect(frameCanvas);
    const landmarks = det.faceLandmarks && det.faceLandmarks.length > 0 ? det.faceLandmarks[0] : null;

    let earAvg: number | null = null;
    let marVal: number | null = null;
    let pitchVal: number | null = null;
    let faceDetected = false;
    let faceMissing = false;
    let missingDuration = 0;
    let smoothedBox: [number, number, number, number] | null;
    const capturedViolations: LocalCapturedViolation[] = [];

    if (landmarks && landmarks.length >= 400) {
      faceDetected = true;
      this.lastFaceSeenTime = nowSec;
      this.isFaceMissingAlerting = false;

      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const lm of landmarks) {
        if (lm.x < minX) minX = lm.x;
        if (lm.x > maxX) maxX = lm.x;
        if (lm.y < minY) minY = lm.y;
        if (lm.y > maxY) maxY = lm.y;
      }
      const faceW = (maxX - minX) * fw;
      const faceH = (maxY - minY) * fh;
      const fx1 = Math.max(0, Math.round(minX * fw - faceW * 0.12));
      const fy1 = Math.max(0, Math.round(minY * fh - faceH * 0.2));
      const fx2 = Math.min(fw, Math.round(maxX * fw + faceW * 0.12));
      const fy2 = Math.min(fh, Math.round(maxY * fh + faceH * 0.08));
      smoothedBox = this.smoothFaceBox([fx1, fy1, fx2, fy2]);

      // Tính đồng thời cả EAR, MAR, Pitch trước khi chụp Peak Frame Buffer để giữ đúng cặp (EAR, MAR) của khung ảnh
      const earTuple = calculateEar(landmarks);
      earAvg = earTuple[2];
      marVal = calculateMar(landmarks);
      pitchVal = calculateHeadPitch(landmarks);

      if (earAvg <= CFG.EAR_CLOSED && (!this.bestEyeCanvas || earAvg < this.minEarVal)) {
        this.minEarVal = earAvg;
        this.bestEyeCanvas = cloneCanvas(frameCanvas);
        this.bestEyeBox = smoothedBox ? [...smoothedBox] : null;
        this.bestEyeEar = earAvg;
        this.bestEyeMar = marVal;
      }
      this.updateEyes(earTuple, nowSec);

      if (marVal >= CFG.MAR_LIGHT_YAWN && (!this.bestMouthCanvas || marVal > this.maxMarVal)) {
        this.maxMarVal = marVal;
        this.bestMouthCanvas = cloneCanvas(frameCanvas);
        this.bestMouthBox = smoothedBox ? [...smoothedBox] : null;
        this.bestMouthEar = earAvg;
        this.bestMouthMar = marVal;
      }
      this.updateMouth(marVal, nowSec);

      if (pitchVal > CFG.HEAD_DROP_ANGLE && (!this.bestHeadCanvas || pitchVal > this.maxPitchVal)) {
        this.maxPitchVal = pitchVal;
        this.bestHeadCanvas = cloneCanvas(frameCanvas);
        this.bestHeadBox = smoothedBox ? [...smoothedBox] : null;
        this.bestHeadEar = earAvg;
        this.bestHeadMar = marVal;
      }
      this.updateHead(pitchVal, nowSec);

      // Decay & phục hồi nhanh sau khi thấy lại mặt
      if (this.isDriverAlert && nowSec >= this.slowBlinkUntil) {
        this.score = 0;
        if (this.redAlertFaceLost) {
          this.redAlertFaceLost = false;
          this.resetAllPenalties();
        } else if (this.violationReason.startsWith('DA ') || this.violationReason.startsWith('CHOP MAT CHAM')) {
          this.violationReason = '';
          this.eyeReason = '';
        }
      }
      this.updateAggregatedReasonAndScore(nowSec);

      if (this.faceWasLost) {
        if (this.isDriverAlert) {
          const isSpeaking =
            this.alertReasonType === 'ORANGE_VOICE' || this.alertReasonType === 'POST_RED_VOICE';
          if (!isSpeaking && (this.redAlertFaceLost || this.isAlerting)) {
            this.isAlerting = false;
            this.alertReasonType = null;
            this.lastAlertStopTime = nowSec;
            this.resetAllPenalties();
          }
        }
        this.facePresent = true;
        this.faceWasLost = false;
      }
    } else {
      this.facePresent = false;
      this.faceWasLost = true;
      smoothedBox = this.smoothFaceBox(null);
      missingDuration = Math.max(0, nowSec - this.lastFaceSeenTime);
      this.onFaceLost(missingDuration);

      if (missingDuration >= CFG.FACE_MISSING_TIME) {
        faceMissing = true;
        this.isFaceMissingAlerting = true;
        if (nowSec - this.lastFaceMissingEvidenceTime >= CFG.FACE_MISSING_EVIDENCE_COOLDOWN) {
          this.lastFaceMissingEvidenceTime = nowSec;
          this.distractionCount += 1;
          const reasonVn = `Camera không thấy khuôn mặt (${missingDuration.toFixed(1)}s)`;
          capturedViolations.push(
            this.buildViolationRecord({
              canvas: frameCanvas,
              faceBox: null,
              warningLevel: 'Unknown',
              reason: reasonVn,
              durationSec: missingDuration,
              ear: 0,
              mar: 0,
              score: 0,
              plate: ctxInfo.plate,
              deviceCode: ctxInfo.deviceCode,
              coords: ctxInfo.coords,
              locationAddress: ctxInfo.locationAddress,
            })
          );
        }
      }
    }

    // Xác định trạng thái 4 cấp độ
    if (this.redAlertFaceLost && this.isDriverAlert) {
      this.resetAllPenalties();
    }
    if (this.isOrangeAlert && nowSec - this.orangeAlertStartTime >= CFG.ORANGE_VOICE_DURATION) {
      if (!this.isActiveHazard) {
        this.resetAllPenalties();
      }
    }
    this.score = Math.max(0, Math.min(100, this.score));

    let status: 'Normal' | 'Warning' | 'Orange' | 'Danger' = 'Normal';
    let shouldAlert = false;
    if (this.isActiveHazard || this.score >= 100) {
      status = 'Danger';
      shouldAlert = true;
    } else if (this.isOrangeAlert || this.score >= 80) {
      status = 'Orange';
      shouldAlert = true;
    } else if (this.score >= 60) {
      status = 'Warning';
      shouldAlert = false;
    }

    // State machine âm thanh cabin (giống main.py / api_server.py)
    if (this.isAlerting) {
      const alertElapsed = nowSec - this.alertStartTime;
      if (this.isActiveHazard && this.alertReasonType !== 'EMERGENCY') {
        this.alertReasonType = 'EMERGENCY';
        this.alertStartTime = nowSec;
      }

      let dismiss = false;
      if (this.alertReasonType === 'YAWN') {
        if (!this.isYawning || alertElapsed >= CFG.YAWN_ALERT_DURATION) dismiss = true;
      } else if (this.alertReasonType === 'ORANGE_VOICE') {
        if (alertElapsed >= CFG.ORANGE_VOICE_DURATION) {
          dismiss = true;
          this.resetAllPenalties();
        }
      } else if (this.alertReasonType === 'POST_RED_VOICE') {
        if (this.isActiveHazard) {
          this.alertReasonType = 'EMERGENCY';
          this.alertStartTime = nowSec;
        } else if (alertElapsed >= CFG.ORANGE_VOICE_DURATION) {
          dismiss = true;
          this.resetAllPenalties();
        }
      } else if (this.alertReasonType === 'EMERGENCY') {
        const isRedStillMissing = !faceDetected && this.redAlertFaceLost;
        const sirenDismiss =
          (!this.isActiveHazard && !this.isYawning && status !== 'Danger' && !isRedStillMissing) ||
          (alertElapsed >= CFG.ALERT_MAX_DURATION && !this.isActiveHazard && !isRedStillMissing);
        if (sirenDismiss) {
          if (faceDetected && (this.redAlertFaceLost || this.faceWasLost) && this.isDriverAlert) {
            dismiss = true;
            this.resetAllPenalties();
          } else if (!this.isActiveHazard) {
            this.alertReasonType = 'POST_RED_VOICE';
            this.alertStartTime = nowSec;
          }
        }
      } else if (!shouldAlert) {
        dismiss = true;
      }

      if (dismiss) {
        this.isAlerting = false;
        this.alertReasonType = null;
        this.lastAlertStopTime = nowSec;
      }
    } else {
      const isEmergencyEvent = this.isActiveHazard || status === 'Danger' || status === 'Orange';
      const canAlert = isEmergencyEvent || nowSec - this.lastAlertStopTime >= CFG.ALERT_COOLDOWN;
      if (shouldAlert && canAlert) {
        this.isAlerting = true;
        this.alertStartTime = nowSec;
        if (status === 'Orange' || this.isOrangeAlert) {
          this.alertReasonType = 'ORANGE_VOICE';
        } else if (this.isActiveHazard || status === 'Danger') {
          this.alertReasonType = 'EMERGENCY';
        } else if (this.isYawning) {
          this.alertReasonType = 'YAWN';
        } else {
          this.alertReasonType = 'GENERAL';
        }
      }
    }

    // Chụp ảnh bằng chứng cho các vi phạm vừa hoàn tất (Peak Frame Buffer + đúng cặp EAR/MAR của ảnh đỉnh điểm)
    const completed = this.completedViolations.splice(0, this.completedViolations.length);
    for (const cv of completed) {
      let targetCanvas: HTMLCanvasElement | null = null;
      let targetBox: [number, number, number, number] | null = null;
      let peakEar: number | null = null;
      let peakMar: number | null = null;
      if (cv.category === 'eye' && this.bestEyeCanvas) {
        targetCanvas = this.bestEyeCanvas;
        targetBox = this.bestEyeBox || smoothedBox;
        peakEar = this.bestEyeEar;
        peakMar = this.bestEyeMar;
      } else if (cv.category === 'mouth' && this.bestMouthCanvas) {
        targetCanvas = this.bestMouthCanvas;
        targetBox = this.bestMouthBox || smoothedBox;
        peakEar = this.bestMouthEar;
        peakMar = this.bestMouthMar;
      } else if (cv.category === 'head' && this.bestHeadCanvas) {
        targetCanvas = this.bestHeadCanvas;
        targetBox = this.bestHeadBox || smoothedBox;
        peakEar = this.bestHeadEar;
        peakMar = this.bestHeadMar;
      } else if (cv.category === 'orange_threshold') {
        if (this.bestEyeCanvas) {
          targetCanvas = this.bestEyeCanvas;
          targetBox = this.bestEyeBox || smoothedBox;
          peakEar = this.bestEyeEar;
          peakMar = this.bestEyeMar;
        } else if (this.bestMouthCanvas) {
          targetCanvas = this.bestMouthCanvas;
          targetBox = this.bestMouthBox || smoothedBox;
          peakEar = this.bestMouthEar;
          peakMar = this.bestMouthMar;
        } else if (this.bestHeadCanvas) {
          targetCanvas = this.bestHeadCanvas;
          targetBox = this.bestHeadBox || smoothedBox;
          peakEar = this.bestHeadEar;
          peakMar = this.bestHeadMar;
        } else {
          targetCanvas = frameCanvas;
          targetBox = smoothedBox;
        }
      }

      capturedViolations.push(
        this.buildViolationRecord({
          canvas: targetCanvas || frameCanvas,
          faceBox: targetBox || smoothedBox,
          warningLevel: cv.warningLevel,
          reason: cv.reason,
          durationSec: cv.duration,
          ear: peakEar ?? earAvg,
          mar: peakMar ?? marVal,
          score: cv.warningLevel === 'Danger' ? 100 : cv.warningLevel === 'Orange' ? 80 : 60,
          plate: ctxInfo.plate,
          deviceCode: ctxInfo.deviceCode,
          coords: ctxInfo.coords,
          locationAddress: ctxInfo.locationAddress,
        })
      );
      this.lastEvidenceTime = nowSec;
    }

    // Dự phòng khẩn cấp: vừa chuyển cấp lên Danger (ngủ gật >= 1.5s / gục đầu >= 0.7s) -> chụp ngay 1 ảnh bằng chứng tức thì
    if (
      status === 'Danger' &&
      this.prevStatus !== 'Danger' &&
      this.violationReason &&
      nowSec - this.lastEvidenceTime > 2.0
    ) {
      const isHeadDropDanger = this.violationReason.toUpperCase().includes('GUC DAU');
      const useHeadPeak = isHeadDropDanger && this.bestHeadCanvas !== null;
      const dangerCanvas = useHeadPeak ? this.bestHeadCanvas! : this.bestEyeCanvas || frameCanvas;
      const dangerBox = useHeadPeak ? this.bestHeadBox || smoothedBox : this.bestEyeBox || smoothedBox;
      const dangerEar = useHeadPeak
        ? this.bestHeadEar ?? earAvg
        : (this.bestEyeCanvas ? this.bestEyeEar : null) ?? earAvg;
      const dangerMar = useHeadPeak
        ? this.bestHeadMar ?? marVal
        : (this.bestEyeCanvas ? this.bestEyeMar : null) ?? marVal;
      capturedViolations.push(
        this.buildViolationRecord({
          canvas: dangerCanvas,
          faceBox: dangerBox,
          warningLevel: 'Danger',
          reason: this.violationReason,
          durationSec: isHeadDropDanger ? CFG.HEAD_EYES_CLOSED_TIME : CFG.MICROSLEEP_TIME,
          ear: dangerEar,
          mar: dangerMar,
          score: 100,
          plate: ctxInfo.plate,
          deviceCode: ctxInfo.deviceCode,
          coords: ctxInfo.coords,
          locationAddress: ctxInfo.locationAddress,
        })
      );
      this.lastEvidenceTime = nowSec;
    }

    // Dọn Peak Frame Buffer khi hành vi kết thúc
    if (!this.isEyeClosed) {
      this.bestEyeCanvas = null;
      this.bestEyeBox = null;
      this.minEarVal = 999;
      this.bestEyeEar = null;
      this.bestEyeMar = null;
    }
    if (this.yawnCandidateStart === 0) {
      this.bestMouthCanvas = null;
      this.bestMouthBox = null;
      this.maxMarVal = -1;
      this.bestMouthEar = null;
      this.bestMouthMar = null;
    }
    if (!this.isHeadDropped) {
      this.bestHeadCanvas = null;
      this.bestHeadBox = null;
      this.maxPitchVal = -999;
      this.bestHeadEar = null;
      this.bestHeadMar = null;
    }
    this.prevStatus = status;

    let soundType: CloudSoundType = 'NONE';
    if (this.isAlerting && this.alertReasonType) {
      soundType = this.alertReasonType;
    } else if (this.isFaceMissingAlerting) {
      soundType = 'FACE_MISSING';
    }

    const alertLevel: CloudAiFrameResult['alertLevel'] =
      status === 'Danger'
        ? 'RED'
        : status === 'Orange'
          ? 'ORANGE'
          : status === 'Warning'
            ? 'YELLOW'
            : faceMissing
              ? 'UNKNOWN'
              : 'NORMAL';

    const displayReason = faceMissing
      ? `KHONG THAY KHUON MAT (${missingDuration.toFixed(1)}s)`
      : this.violationReason || 'Tỉnh táo';

    const hudFaceBox: [number, number, number, number] | null = smoothedBox
      ? [
          smoothedBox[0],
          smoothedBox[1],
          Math.max(0, smoothedBox[2] - smoothedBox[0]),
          Math.max(0, smoothedBox[3] - smoothedBox[1]),
        ]
      : null;

    const behaviors: CloudBehaviorCounts = {
      microsleepCount: this.microsleepCount,
      lightYawnCount: this.lightYawnCount,
      deepYawnCount: this.deepYawnCount,
      yawnCount: this.lightYawnCount + this.deepYawnCount,
      slowBlinkCount: this.slowBlinkCount,
      headDropCount: this.headDropCount,
      distractionCount: this.distractionCount,
      yellowCount: this.countYellowInWindow(nowSec),
      yellowThreshold: CFG.YELLOW_TO_ORANGE_COUNT,
    };

    const { displayTime } = formatVnParts(nowMs);
    const frameResult: CloudAiFrameResult = {
      status: 'ok',
      state: status,
      alertLevel,
      score: Math.round(this.score),
      ear: earAvg !== null ? Number(earAvg.toFixed(3)) : null,
      mar: marVal !== null ? Number(marVal.toFixed(3)) : null,
      pitch: pitchVal !== null ? Number(pitchVal.toFixed(1)) : null,
      fps: ctxInfo.fps,
      faceDetected,
      faceMissing,
      missingDuration: Number(missingDuration.toFixed(1)),
      faceBox: hudFaceBox,
      boxLabel: formatVietnameseLabel(this.violationReason || status, status),
      reason: displayReason,
      soundType,
      playSound: soundType !== 'NONE',
      behaviors,
      evidenceCaptured: capturedViolations.length > 0 ? capturedViolations[capturedViolations.length - 1].uiCapture : null,
      plate: ctxInfo.plate,
      deviceCode: ctxInfo.deviceCode,
      locationAddress: ctxInfo.locationAddress || null,
      lat: ctxInfo.coords?.lat ?? null,
      lng: ctxInfo.coords?.lng ?? null,
      displayTimeVN: displayTime,
      timestamp: nowMs,
    };

    return { frameResult, capturedViolations };
  }
}
