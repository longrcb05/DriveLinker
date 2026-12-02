/**
 * backend-next/src/ai/service/AiLiveStateManager.ts
 * 
 * Quản lý bộ nhớ đệm trạng thái thời gian thực (In-Memory State Cache) cho hệ thống thị giác máy tính Edge AI.
 * 
 * NGUYÊN TẮC THIẾT KẾ & VAI TRÒ:
 * 1. Phản hồi siêu tốc (Zero DB latency): Cung cấp trạng thái AI thời gian thực (điểm mệt mỏi, mắt, đầu, cảnh báo mới nhất)
 *    cho giao diện LiveTracking mà không bắt buộc phải truy vấn liên tục vào cơ sở dữ liệu quan hệ.
 * 2. Khả năng tự phục hồi (Fault-tolerant): Nếu cơ sở dữ liệu tạm thời ngoại tuyến hoặc chưa kết nối,
 *    bộ nhớ đệm này vẫn tiếp nhận và duy trì kết quả từ DriverLinkerAI để hiển thị trực tiếp lên bảng điều khiển.
 * 3. Tự động phục hồi trạng thái gần nhất (Hydration from Disk): Khi server khởi động lại, hệ thống có thể
 *    đọc file ảnh bằng chứng mới nhất từ thư mục `bang_chung` để khôi phục cảnh báo gần nhất của xe.
 * 4. Singleton Pattern: Được gắn vào globalThis để duy trì trạng thái xuyên suốt quá trình Hot-Reload của Next.js dev.
 */

import path from 'path';
import fs from 'fs/promises';
import prisma from '@/lib/prisma';

export type AiAlertLevel = 'SAFE' | 'YELLOW' | 'ORANGE' | 'RED';

export interface AiTelemetryState {
  drowsinessScore: number;
  eyeStatus: 'OPEN' | 'CLOSED';
  headPoseStatus: 'NORMAL' | 'DROPPED';
  alertLevel: AiAlertLevel;
  ear?: number;
  mar?: number;
  fps?: number;
  occurredAt: string;
  updatedAt: number;
}

export interface AiAlertState {
  eventId: string;
  alertType: string;
  severityLevel: 'WARNING' | 'DANGER' | 'CRITICAL';
  alertLevel: 'YELLOW' | 'ORANGE' | 'RED';
  reason: string;
  folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo';
  drowsinessScore?: number;
  ear?: number;
  mar?: number;
  duration?: string;
  occurredAt: string;
  updatedAt: number;
}

export interface AiLiveFullState {
  online: boolean;
  pid: number | null;
  serviceName: string;
  deviceCode: string;
  vehiclePlate: string;
  liveAlertLevel: AiAlertLevel;
  latestTelemetry: AiTelemetryState | null;
  latestAlert: AiAlertState | null;
  latestEvidenceUrl: string | null;
  lastSyncTime: string;
}

class AiLiveStateManagerClass {
  private deviceCode: string = process.env.DEFAULT_DEVICE_CODE || 'PI-001';
  private vehiclePlate: string = '';
  private latestTelemetry: AiTelemetryState | null = null;
  private latestAlert: AiAlertState | null = null;
  private latestEvidenceUrl: string | null = null;
  private lastUpdateTime: number = Date.now();
  private isHydrated: boolean = false;

  public setVehiclePlate(plate?: string | null): void {
    const cleaned = String(plate || '').trim();
    if (cleaned) {
      this.vehiclePlate = cleaned.slice(0, 30);
    }
  }

  public getVehiclePlate(): string {
    return this.vehiclePlate;
  }

  /**
   * Cập nhật thông số đo đạc thời gian thực (Telemetry) nhận từ DriverLinkerAI qua /api/iot/ai-results.
   * 
   * @param payload - Dữ liệu đo đạc gồm điểm số buồn ngủ (0-100), trạng thái mắt, đầu, EAR, MAR
   */
  public updateTelemetry(payload: {
    drowsinessScore?: number;
    eyeStatus?: string;
    headPoseStatus?: string;
    ear?: number;
    mar?: number;
    fps?: number;
    alertLevel?: string;
    vehiclePlate?: string;
    occurredAt?: string;
  }): void {
    if (payload.vehiclePlate) {
      this.setVehiclePlate(payload.vehiclePlate);
    }
    const score = Math.max(0, Math.min(100, Math.round(payload.drowsinessScore ?? 0)));
    const eye = (payload.eyeStatus || '').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
    const head = (payload.headPoseStatus || '').toUpperCase() === 'DROPPED' ? 'DROPPED' : 'NORMAL';

    const rawLevel = (payload.alertLevel || '').toUpperCase();
    let normalizedLevel: AiAlertLevel;
    if (rawLevel === 'RED' || rawLevel === 'DANGER' || rawLevel === 'CRITICAL') {
      normalizedLevel = 'RED';
    } else if (rawLevel === 'ORANGE') {
      normalizedLevel = 'ORANGE';
    } else if (rawLevel === 'YELLOW' || rawLevel === 'WARNING') {
      normalizedLevel = 'YELLOW';
    } else if (rawLevel === 'SAFE' || rawLevel === 'NORMAL') {
      normalizedLevel = 'SAFE';
    } else {
      // Suy luận tự động nếu phiên bản AI cũ không gửi tường minh alertLevel
      if (score >= 85 || head === 'DROPPED') normalizedLevel = 'RED';
      else if (score >= 60) normalizedLevel = 'ORANGE';
      else if (score >= 20 || eye === 'CLOSED') normalizedLevel = 'YELLOW';
      else normalizedLevel = 'SAFE';
    }

    this.latestTelemetry = {
      drowsinessScore: score,
      eyeStatus: eye,
      headPoseStatus: head,
      alertLevel: normalizedLevel,
      ear: typeof payload.ear === 'number' ? Number(payload.ear.toFixed(2)) : undefined,
      mar: typeof payload.mar === 'number' ? Number(payload.mar.toFixed(2)) : undefined,
      fps: typeof payload.fps === 'number' ? Math.round(payload.fps) : undefined,
      occurredAt: payload.occurredAt || new Date().toISOString(),
      updatedAt: Date.now(),
    };
    this.lastUpdateTime = Date.now();
    void this.persistToDb();
  }

  /**
   * Cập nhật sự kiện cảnh báo vi phạm nhận từ DriverLinkerAI qua /api/iot/alerts.
   * 
   * @param payload - Dữ liệu cảnh báo gồm loại cảnh báo, mức độ nghiêm trọng, lý do và thư mục ảnh
   */
  public updateAlert(payload: {
    eventId: string;
    alertType: string;
    severityLevel: string;
    drowsinessScore?: number;
    reason?: string;
    folder?: string;
    ear?: number;
    mar?: number;
    duration?: string;
    occurredAt?: string;
  }): void {
    const sevUpper = (payload.severityLevel || '').toUpperCase();
    let sev: 'WARNING' | 'DANGER' | 'CRITICAL' = 'WARNING';
    let level: 'YELLOW' | 'ORANGE' | 'RED' = 'YELLOW';
    let folderName: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' = 'CanhBaoVang';

    if (sevUpper === 'CRITICAL' || (sevUpper === 'DANGER' && payload.alertType === 'DROWSINESS')) {
      sev = 'CRITICAL';
      level = 'RED';
      folderName = 'CanhBaoDo';
    } else if (sevUpper === 'DANGER' || payload.reason?.includes('5 LẦN') || payload.reason?.includes('CAM')) {
      sev = 'DANGER';
      level = 'ORANGE';
      folderName = 'CanhBaoCam';
    } else {
      sev = 'WARNING';
      level = 'YELLOW';
      folderName = 'CanhBaoVang';
    }

    if (payload.folder === 'CanhBaoDo') {
      level = 'RED';
      folderName = 'CanhBaoDo';
    } else if (payload.folder === 'CanhBaoCam') {
      level = 'ORANGE';
      folderName = 'CanhBaoCam';
    }

    // Tự động tính toán các thông số EAR, MAR và Điểm buồn ngủ tương ứng với loại vi phạm
    const reasonUpper = (payload.reason || '').toUpperCase();
    let derivedEar = payload.ear;
    let derivedMar = payload.mar;
    let derivedScore = payload.drowsinessScore;

    if (reasonUpper.includes('CHOP_MAT') || reasonUpper.includes('CHOP MAT')) {
      derivedEar = derivedEar ?? 0.20;
      derivedMar = derivedMar ?? 0.05;
      derivedScore = derivedScore ?? 60;
    } else if (reasonUpper.includes('NGAP')) {
      derivedEar = derivedEar ?? 0.30;
      derivedMar = derivedMar ?? 0.95;
      derivedScore = derivedScore ?? 60;
    } else if (reasonUpper.includes('GUC_DAU') || reasonUpper.includes('GUC DAU')) {
      derivedEar = derivedEar ?? 0.16;
      derivedMar = derivedMar ?? 0.06;
      derivedScore = derivedScore ?? 100;
    } else if (reasonUpper.includes('NGU_GAT') || reasonUpper.includes('NGU GAT')) {
      derivedEar = derivedEar ?? 0.12;
      derivedMar = derivedMar ?? 0.05;
      derivedScore = derivedScore ?? 100;
    } else if (level === 'RED') {
      derivedEar = derivedEar ?? 0.14;
      derivedMar = derivedMar ?? 0.05;
      derivedScore = derivedScore ?? 100;
    } else if (level === 'ORANGE') {
      derivedEar = derivedEar ?? 0.22;
      derivedMar = derivedMar ?? 0.85;
      derivedScore = derivedScore ?? 80;
    }

    this.latestAlert = {
      eventId: payload.eventId,
      alertType: payload.alertType,
      severityLevel: sev,
      alertLevel: level,
      reason: payload.reason || (level === 'RED' ? 'Ngủ gật / Gục đầu khẩn cấp' : (level === 'ORANGE' ? 'Mệt mỏi tích lũy (Cảnh báo Cam)' : 'Chớp mắt chậm / Lờ đờ')),
      folder: folderName,
      drowsinessScore: derivedScore,
      ear: derivedEar,
      mar: derivedMar,
      duration: payload.duration,
      occurredAt: payload.occurredAt || new Date().toISOString(),
      updatedAt: Date.now(),
    };
    this.lastUpdateTime = Date.now();
    void this.persistToDb();
  }

  /**
   * Cập nhật URL ảnh bằng chứng mới nhất khi AI gửi ảnh lên qua /api/iot/evidence.
   */
  public updateEvidence(url: string): void {
    if (url) {
      this.latestEvidenceUrl = url;
      this.lastUpdateTime = Date.now();
      void this.persistToDb();
    }
  }

  private computeCurrentLevel(): AiAlertLevel {
    const now = Date.now();
    const severityRank: Record<AiAlertLevel, number> = { SAFE: 0, YELLOW: 1, ORANGE: 2, RED: 3 };
    const isRecentTelemetry = this.latestTelemetry !== null && (now - this.latestTelemetry.updatedAt) < 20000;
    if (isRecentTelemetry && this.latestTelemetry) {
      let level: AiAlertLevel = this.latestTelemetry.alertLevel;
      if (
        this.latestAlert &&
        (now - this.latestAlert.updatedAt) < 5000 &&
        severityRank[this.latestAlert.alertLevel] > severityRank[level]
      ) {
        level = this.latestAlert.alertLevel;
      }
      return level;
    }
    return this.latestAlert ? this.latestAlert.alertLevel : 'SAFE';
  }

  /**
   * Lưu đồng bộ trạng thái live xuống Cloud PostgreSQL (bắt buộc cho Vercel Serverless nhiều instance).
   * Tự động bỏ qua nhẹ nhàng nếu PostgreSQL offline khi chạy local dev.
   */
  public async persistToDb(): Promise<void> {
    try {
      const liveLevel = this.computeCurrentLevel();
      await prisma.aiLiveState.upsert({
        where: { deviceCode: this.deviceCode },
        create: {
          deviceCode: this.deviceCode,
          vehiclePlate: this.vehiclePlate,
          liveAlertLevel: liveLevel,
          telemetryJson: this.latestTelemetry ? JSON.stringify(this.latestTelemetry) : null,
          latestAlertJson: this.latestAlert ? JSON.stringify(this.latestAlert) : null,
          latestEvidenceUrl: this.latestEvidenceUrl,
        },
        update: {
          vehiclePlate: this.vehiclePlate,
          liveAlertLevel: liveLevel,
          ...(this.latestTelemetry ? { telemetryJson: JSON.stringify(this.latestTelemetry) } : {}),
          ...(this.latestAlert ? { latestAlertJson: JSON.stringify(this.latestAlert) } : {}),
          ...(this.latestEvidenceUrl ? { latestEvidenceUrl: this.latestEvidenceUrl } : {}),
        },
      });
    } catch {
      // Bỏ qua khi DB chưa chạy hoặc chưa push schema ở môi trường local
    }
  }

  /**
   * Đọc trạng thái mới nhất từ Cloud PostgreSQL nếu có (giúp đồng bộ liên tục trên Vercel Serverless).
   */
  private async hydrateFromDbIfAvailable(): Promise<void> {
    try {
      const row = await prisma.aiLiveState.findUnique({
        where: { deviceCode: this.deviceCode },
      });
      if (!row) return;

      const dbUpdatedMs = row.updatedAt.getTime();
      if (row.vehiclePlate) this.vehiclePlate = row.vehiclePlate;

      if (row.telemetryJson) {
        try {
          const parsed = JSON.parse(row.telemetryJson) as AiTelemetryState;
          if (!this.latestTelemetry || (parsed.updatedAt || dbUpdatedMs) >= this.latestTelemetry.updatedAt) {
            this.latestTelemetry = parsed;
          }
        } catch {}
      }

      if (row.latestAlertJson) {
        try {
          const parsed = JSON.parse(row.latestAlertJson) as AiAlertState;
          if (!this.latestAlert || (parsed.updatedAt || dbUpdatedMs) >= this.latestAlert.updatedAt) {
            this.latestAlert = parsed;
          }
        } catch {}
      }

      if (row.latestEvidenceUrl && (!this.latestEvidenceUrl || dbUpdatedMs >= this.lastUpdateTime)) {
        this.latestEvidenceUrl = row.latestEvidenceUrl;
      }

      if (dbUpdatedMs > this.lastUpdateTime) {
        this.lastUpdateTime = dbUpdatedMs;
      }
    } catch {
      // Bỏ qua khi DB offline
    }
  }

  /**
   * Khôi phục trạng thái vi phạm gần nhất từ đĩa cứng thư mục bang_chung nếu bộ nhớ đệm RAM đang rỗng.
   * Đảm bảo sau khi restart Next.js server, hệ thống vẫn hiển thị đúng ảnh và trạng thái gần nhất.
   */
  public async hydrateFromDiskIfNeeded(): Promise<void> {
    if (this.isHydrated && this.latestAlert) return;

    try {
      const candidatePaths = [
        process.env.AI_EVIDENCE_DIR ? path.resolve(process.env.AI_EVIDENCE_DIR) : '',
        path.resolve(process.cwd(), '../DriverLinkerAI/bang_chung'),
        path.resolve(process.cwd(), 'DriverLinkerAI/bang_chung'),
      ].filter(Boolean);

      let basePath = '';
      for (const p of candidatePaths) {
        try {
          const s = await fs.stat(p);
          if (s.isDirectory()) {
            basePath = p;
            break;
          }
        } catch {}
      }

      if (!basePath) return;

      const folders: Array<{ name: 'CanhBaoDo' | 'CanhBaoCam' | 'CanhBaoVang'; level: 'RED' | 'ORANGE' | 'YELLOW'; sev: 'CRITICAL' | 'DANGER' | 'WARNING' }> = [
        { name: 'CanhBaoDo', level: 'RED', sev: 'CRITICAL' },
        { name: 'CanhBaoCam', level: 'ORANGE', sev: 'DANGER' },
        { name: 'CanhBaoVang', level: 'YELLOW', sev: 'WARNING' },
      ];

      let latestFile: { folder: string; fileName: string; mtime: Date; level: 'RED' | 'ORANGE' | 'YELLOW'; sev: 'CRITICAL' | 'DANGER' | 'WARNING' } | null = null;

      for (const f of folders) {
        const dir = path.join(basePath, f.name);
        try {
          const files = await fs.readdir(dir);
          for (const file of files) {
            if (!/\.(jpg|jpeg|png)$/i.test(file)) continue;
            const st = await fs.stat(path.join(dir, file));
            if (!latestFile || st.mtime > latestFile.mtime) {
              latestFile = {
                folder: f.name,
                fileName: file,
                mtime: st.mtime,
                level: f.level,
                sev: f.sev,
              };
            }
          }
        } catch {}
      }

      if (latestFile) {
        const baseName = latestFile.fileName.replace(/\.[^/.]+$/, '');
        const durMatch = baseName.match(/_(\d+\.?\d*)s_/);
        const duration = durMatch ? `${durMatch[1]}s` : '1.0s';
        const upper = baseName.toUpperCase();

        let derivedEar = 0.31;
        let derivedMar = 0.05;
        let derivedScore = 60;
        let reasonStr = 'Cảnh báo mệt mỏi';

        if (upper.includes('CHOP_MAT')) {
          derivedEar = 0.20;
          derivedMar = 0.05;
          derivedScore = 60;
          reasonStr = `Chớp mắt chậm (${duration}) - Mắt lờ đờ`;
        } else if (upper.includes('NGAP')) {
          derivedEar = 0.30;
          derivedMar = 0.95;
          derivedScore = 60;
          reasonStr = `Ngáp sâu (${duration}) - Mệt mỏi`;
        } else if (upper.includes('GUC_DAU')) {
          derivedEar = 0.16;
          derivedMar = 0.06;
          derivedScore = 100;
          reasonStr = `Gục đầu nguy hiểm (${duration})`;
        } else if (upper.includes('NGU_GAT')) {
          derivedEar = 0.12;
          derivedMar = 0.05;
          derivedScore = 100;
          reasonStr = `Ngủ gật nguy hiểm (${duration})`;
        } else if (upper.includes('5_LAN_VANG')) {
          derivedEar = 0.21;
          derivedMar = 0.08;
          derivedScore = 80;
          reasonStr = 'Tích lũy 5 lần cảnh báo vàng trong 10 phút';
        }

        this.latestAlert = {
          eventId: `RESTORED-${baseName}`,
          alertType: latestFile.level === 'RED' ? 'DROWSINESS' : (latestFile.level === 'ORANGE' ? 'REPEATED_WARNING' : 'SLOW_BLINK'),
          severityLevel: latestFile.sev,
          alertLevel: latestFile.level,
          reason: reasonStr,
          folder: latestFile.folder as any,
          drowsinessScore: derivedScore,
          ear: derivedEar,
          mar: derivedMar,
          duration: duration,
          occurredAt: latestFile.mtime.toISOString(),
          updatedAt: latestFile.mtime.getTime(),
        };
        this.latestEvidenceUrl = `/api/tracking/ai-evidence/file?folder=${latestFile.folder}&file=${encodeURIComponent(latestFile.fileName)}`;
      }
      this.isHydrated = true;
    } catch (err: any) {
      console.warn('[AiLiveStateManager] Lỗi khi nạp dữ liệu đĩa:', err.message);
    }
  }

  public isTelemetryFresh(): boolean {
    return this.latestTelemetry !== null && (Date.now() - this.lastUpdateTime) < 15000;
  }

  /**
   * Đánh dấu Camera vừa được tắt thủ công để trạng thái chuyển CAMERA OFFLINE ngay lập tức
   * (không phải chờ hết 15-20s timeout telemetry), vẫn giữ lại ảnh bằng chứng gần nhất.
   */
  public markOffline(): void {
    this.latestTelemetry = null;
    this.lastUpdateTime = 0;
    this.lastDbHydrateTime = Date.now();
  }

  /**
   * Truy xuất toàn bộ bức tranh trạng thái thời gian thực của AI.
   * 
   * @param osOnline - Trạng thái tiến trình python.exe có đang chạy trên máy hay không
   * @param osPid - PID của tiến trình
   */
  private lastDbHydrateTime = 0;

  public async getLiveState(osOnline: boolean, osPid: number | null): Promise<AiLiveFullState> {
    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    const nowBefore = Date.now();
    // Local: khi RAM đang nhận dữ liệu trực tiếp từ AI thì trả về ngay lập tức (0ms), không chặn chờ Supabase DB.
    // Cloud: chỉ đồng bộ DB tối đa mỗi 1000ms để vừa nhanh vừa tránh nghẽn kết nối.
    const shouldHydrateDb = isCloudEnv
      ? (nowBefore - this.lastDbHydrateTime >= 1000)
      : (!this.isTelemetryFresh() && nowBefore - this.lastDbHydrateTime >= 4000);

    if (shouldHydrateDb) {
      this.lastDbHydrateTime = nowBefore;
      await this.hydrateFromDbIfAvailable();
    }
    if (!isCloudEnv) {
      await this.hydrateFromDiskIfNeeded();
    }

    // AI được xác định là đang hoạt động (Online) nếu:
    // 1. Hệ điều hành ghi nhận tiến trình python đang chạy (local), HOẶC
    // 2. Hệ thống vừa nhận được dữ liệu Telemetry/Alert từ AI trong vòng 20 giây gần nhất (local & Vercel Cloud)
    const now = Date.now();
    const isRecentTelemetry = this.latestTelemetry !== null && (now - this.latestTelemetry.updatedAt) < 20000;
    const isActuallyOnline = Boolean(osOnline || isRecentTelemetry);

    // Xác định trạng thái 4 mức thời gian thực (SAFE / YELLOW / ORANGE / RED)
    const liveAlertLevel = this.computeCurrentLevel();

    return {
      online: isActuallyOnline,
      pid: osPid,
      serviceName: 'DriverLinkerAI - Edge Vision DMS',
      deviceCode: this.deviceCode,
      vehiclePlate: this.vehiclePlate,
      liveAlertLevel,
      latestTelemetry: this.latestTelemetry,
      latestAlert: this.latestAlert,
      latestEvidenceUrl: this.latestEvidenceUrl,
      lastSyncTime: new Date(this.lastUpdateTime).toISOString(),
    };
  }
}

// Gắn singleton vào globalThis để tránh mất dữ liệu khi Next.js hot-reload
const globalForAiState = globalThis as unknown as { aiLiveStateManager: AiLiveStateManagerClass };

if (globalForAiState.aiLiveStateManager) {
  // Cập nhật prototype sau khi Next.js hot-reload để các method mới (như markOffline) luôn khả dụng
  Object.setPrototypeOf(globalForAiState.aiLiveStateManager, AiLiveStateManagerClass.prototype);
}

export const AiLiveStateManager = globalForAiState.aiLiveStateManager || new AiLiveStateManagerClass();

if (process.env.NODE_ENV !== 'production') {
  globalForAiState.aiLiveStateManager = AiLiveStateManager;
}

export default AiLiveStateManager;
