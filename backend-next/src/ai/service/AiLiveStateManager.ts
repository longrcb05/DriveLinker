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

export type AiAlertLevel = 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED';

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
  alertLevel: 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED';
  reason: string;
  folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown';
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

export interface AiDeviceContextOptions {
  deviceCode?: string;
  vehiclePlate?: string;
  organizationId?: number;
  skipAutoPersist?: boolean;
}

export interface CabinAlarmCommand {
  alarmId: string;
  organizationId: number;
  deviceCode: string;
  vehiclePlate: string;
  triggeredBy: string;
  durationMs: number;
  triggeredAt: number;
  expiresAt: number;
}

interface DeviceLiveState {
  organizationId?: number;
  deviceCode: string;
  vehiclePlate: string;
  latestTelemetry: AiTelemetryState | null;
  latestAlert: AiAlertState | null;
  latestEvidenceUrl: string | null;
  lastUpdateTime: number;
  lastDbHydrateTime: number;
  isHydrated: boolean;
}

class AiLiveStateManagerClass {
  private static readonly DEFAULT_DEVICE_CODE = process.env.DEFAULT_DEVICE_CODE || 'PI-001';
  private static readonly MAX_TRACKED_DEVICES = 500;
  private static readonly CABIN_ALARM_TTL_MS = 15_000;
  private states = new Map<string, DeviceLiveState>();
  private cabinAlarms = new Map<string, CabinAlarmCommand>();

  private getCabinAlarmStore(): Map<string, CabinAlarmCommand> {
    if (!this.cabinAlarms) {
      this.cabinAlarms = new Map<string, CabinAlarmCommand>();
    }
    return this.cabinAlarms;
  }

  private normalizeAlarmKeyPart(raw?: string | null): string {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  /**
   * Ghi nhận lệnh phát còi cabin khẩn cấp từ trung tâm điều hành (cô lập theo organizationId).
   * Cho phép tab giả lập /camera (kể cả trên máy hoặc điện thoại khác) nhận lệnh và phát còi tức thì.
   */
  public triggerCabinAlarm(params: {
    alarmId?: string;
    organizationId: number;
    deviceCode?: string;
    vehiclePlate?: string;
    triggeredBy?: string;
    durationMs?: number;
  }): CabinAlarmCommand {
    const store = this.getCabinAlarmStore();
    const now = Date.now();

    // Dọn các lệnh đã hết hạn TTL
    store.forEach((cmd, k) => {
      if (cmd.expiresAt <= now) {
        store.delete(k);
      }
    });

    const cleanDevice = String(params.deviceCode || '').trim().toUpperCase();
    const cleanPlate = String(params.vehiclePlate || '').trim().toUpperCase();
    const durationMs = Math.max(2000, Math.min(15000, Math.round(params.durationMs ?? 5000)));
    const alarmId =
      params.alarmId && params.alarmId.trim()
        ? params.alarmId.trim().slice(0, 64)
        : `ALM-${now}-${Math.random().toString(36).slice(2, 7)}`;

    const command: CabinAlarmCommand = {
      alarmId,
      organizationId: params.organizationId,
      deviceCode: cleanDevice,
      vehiclePlate: cleanPlate,
      triggeredBy: (params.triggeredBy || 'Trung tâm điều hành').slice(0, 80),
      durationMs,
      triggeredAt: now,
      expiresAt: now + AiLiveStateManagerClass.CABIN_ALARM_TTL_MS,
    };

    const devKey = this.normalizeAlarmKeyPart(cleanDevice);
    const plateKey = this.normalizeAlarmKeyPart(cleanPlate);
    if (devKey) {
      store.set(`${params.organizationId}:DEV:${devKey}`, command);
    }
    if (plateKey) {
      store.set(`${params.organizationId}:PLATE:${plateKey}`, command);
    }
    return command;
  }

  /**
   * Truy vấn lệnh phát còi cabin đang hiệu lực cho thiết bị/xe thuộc đúng organizationId.
   */
  public getActiveCabinAlarm(
    organizationId: number,
    options: { deviceCode?: string; vehiclePlate?: string; afterTimestamp?: number }
  ): CabinAlarmCommand | null {
    const store = this.getCabinAlarmStore();
    const now = Date.now();
    const afterTs = Number.isFinite(options.afterTimestamp) ? Number(options.afterTimestamp) : 0;

    const devKey = this.normalizeAlarmKeyPart(options.deviceCode);
    const plateKey = this.normalizeAlarmKeyPart(options.vehiclePlate);

    const candidates: CabinAlarmCommand[] = [];
    if (devKey) {
      const found = store.get(`${organizationId}:DEV:${devKey}`);
      if (found && found.expiresAt > now && found.triggeredAt > afterTs) {
        candidates.push(found);
      }
    }
    if (plateKey) {
      const found = store.get(`${organizationId}:PLATE:${plateKey}`);
      if (found && found.expiresAt > now && found.triggeredAt > afterTs) {
        candidates.push(found);
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.triggeredAt - a.triggeredAt);
    return candidates[0];
  }

  private getOrCreateState(ctx?: AiDeviceContextOptions): DeviceLiveState {
    const deviceCode = (ctx?.deviceCode || AiLiveStateManagerClass.DEFAULT_DEVICE_CODE).trim();
    let state = this.states.get(deviceCode);
    if (!state) {
      if (this.states.size >= AiLiveStateManagerClass.MAX_TRACKED_DEVICES) {
        const oldestKey = this.states.keys().next().value;
        if (oldestKey) this.states.delete(oldestKey);
      }
      state = {
        organizationId: ctx?.organizationId,
        deviceCode,
        vehiclePlate: ctx?.vehiclePlate || '',
        latestTelemetry: null,
        latestAlert: null,
        latestEvidenceUrl: null,
        lastUpdateTime: 0,
        lastDbHydrateTime: 0,
        isHydrated: false,
      };
      this.states.set(deviceCode, state);
    } else {
      if (ctx?.organizationId !== undefined) state.organizationId = ctx.organizationId;
      if (ctx?.vehiclePlate) state.vehiclePlate = ctx.vehiclePlate.slice(0, 30);
    }
    return state;
  }

  public setVehiclePlate(plate?: string | null, deviceCode?: string): void {
    const cleaned = String(plate || '').trim();
    if (cleaned) {
      const state = this.getOrCreateState({ deviceCode });
      state.vehiclePlate = cleaned.slice(0, 30);
    }
  }

  public getVehiclePlate(deviceCode?: string): string {
    const code = (deviceCode || AiLiveStateManagerClass.DEFAULT_DEVICE_CODE).trim();
    return this.states.get(code)?.vehiclePlate || '';
  }

  /**
   * Cập nhật thông số đo đạc thời gian thực (Telemetry) nhận từ DriverLinkerAI qua /api/iot/ai-results.
   *
   * @param payload - Dữ liệu đo đạc gồm điểm số buồn ngủ (0-100), trạng thái mắt, đầu, EAR, MAR
   */
  public updateTelemetry(
    payload: {
      drowsinessScore?: number;
      eyeStatus?: string;
      headPoseStatus?: string;
      ear?: number;
      mar?: number;
      fps?: number;
      alertLevel?: string;
      vehiclePlate?: string;
      occurredAt?: string;
    },
    ctx?: AiDeviceContextOptions
  ): void {
    const state = this.getOrCreateState({
      ...ctx,
      vehiclePlate: ctx?.vehiclePlate || payload.vehiclePlate,
    });
    const score = Math.max(0, Math.min(100, Math.round(payload.drowsinessScore ?? 0)));
    const eye = (payload.eyeStatus || '').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
    const head = (payload.headPoseStatus || '').toUpperCase() === 'DROPPED' ? 'DROPPED' : 'NORMAL';

    const rawLevel = (payload.alertLevel || '').toUpperCase();
    const rawHead = (payload.headPoseStatus || '').toUpperCase();
    let normalizedLevel: AiAlertLevel;
    if (rawLevel === 'RED' || rawLevel === 'DANGER' || rawLevel === 'CRITICAL') {
      normalizedLevel = 'RED';
    } else if (rawLevel === 'ORANGE') {
      normalizedLevel = 'ORANGE';
    } else if (rawLevel === 'YELLOW' || rawLevel === 'WARNING') {
      normalizedLevel = 'YELLOW';
    } else if (rawLevel === 'UNKNOWN' || rawLevel === 'NO_FACE' || rawHead === 'NO_FACE') {
      normalizedLevel = 'UNKNOWN';
    } else if (rawLevel === 'SAFE' || rawLevel === 'NORMAL') {
      normalizedLevel = 'SAFE';
    } else {
      // Suy luận tự động nếu phiên bản AI cũ không gửi tường minh alertLevel
      if (score >= 85 || head === 'DROPPED') normalizedLevel = 'RED';
      else if (score >= 60) normalizedLevel = 'ORANGE';
      else if (score >= 20 || eye === 'CLOSED') normalizedLevel = 'YELLOW';
      else normalizedLevel = 'SAFE';
    }

    state.latestTelemetry = {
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
    state.lastUpdateTime = Date.now();
    if (!ctx?.skipAutoPersist) {
      void this.persistToDb(state.deviceCode);
    }
  }

  /**
   * Cập nhật sự kiện cảnh báo vi phạm nhận từ DriverLinkerAI qua /api/iot/alerts.
   * 
   * @param payload - Dữ liệu cảnh báo gồm loại cảnh báo, mức độ nghiêm trọng, lý do và thư mục ảnh
   */
  public updateAlert(
    payload: {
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
    },
    ctx?: AiDeviceContextOptions
  ): void {
    const state = this.getOrCreateState(ctx);
    const sevUpper = (payload.severityLevel || '').toUpperCase();
    const typeUpper = (payload.alertType || '').toUpperCase();
    const folderLower = (payload.folder || '').trim().toLowerCase();
    let sev: 'WARNING' | 'DANGER' | 'CRITICAL' = 'WARNING';
    let level: 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED' = 'YELLOW';
    let folderName: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown' = 'CanhBaoVang';

    if (folderLower === 'unknown' || typeUpper === 'NO_FACE' || typeUpper === 'UNKNOWN') {
      sev = 'WARNING';
      level = 'UNKNOWN';
      folderName = 'Unknown';
    } else if (payload.folder === 'CanhBaoCam' || sevUpper === 'ORANGE') {
      sev = 'DANGER';
      level = 'ORANGE';
      folderName = 'CanhBaoCam';
    } else if (sevUpper === 'CRITICAL' || (sevUpper === 'DANGER' && payload.alertType === 'DROWSINESS')) {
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
    } else if (folderLower === 'unknown') {
      level = 'UNKNOWN';
      folderName = 'Unknown';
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

    const incomingOccurredIso = payload.occurredAt || new Date().toISOString();
    const incomingMs = Date.parse(incomingOccurredIso);
    const existingMs = state.latestAlert?.occurredAt ? Date.parse(state.latestAlert.occurredAt) : NaN;
    // Chỉ cập nhật latestAlert nếu sự kiện mới hơn hoặc bằng thời gian client đã ghi nhận (tránh ghi lùi khi replay lịch sử)
    if (!Number.isNaN(existingMs) && !Number.isNaN(incomingMs) && incomingMs < existingMs) {
      return;
    }

    state.latestAlert = {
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
      occurredAt: incomingOccurredIso,
      updatedAt: Date.now(),
    };
    state.lastUpdateTime = Date.now();
    if (!ctx?.skipAutoPersist) {
      void this.persistToDb(state.deviceCode);
    }
  }

  /**
   * Cập nhật URL ảnh bằng chứng mới nhất khi AI gửi ảnh lên qua /api/iot/evidence.
   */
  public updateEvidence(url: string, ctx?: AiDeviceContextOptions): void {
    if (url) {
      const state = this.getOrCreateState(ctx);
      state.latestEvidenceUrl = url;
      state.lastUpdateTime = Date.now();
      if (!ctx?.skipAutoPersist) {
        void this.persistToDb(state.deviceCode);
      }
    }
  }

  private computeCurrentLevel(state: DeviceLiveState): AiAlertLevel {
    const now = Date.now();
    const severityRank: Record<AiAlertLevel, number> = {
      SAFE: 0,
      UNKNOWN: 1,
      YELLOW: 2,
      ORANGE: 3,
      RED: 4,
    };
    const isRecentTelemetry = state.latestTelemetry !== null && (now - state.latestTelemetry.updatedAt) < 20000;
    if (isRecentTelemetry && state.latestTelemetry) {
      let level: AiAlertLevel = state.latestTelemetry.alertLevel;
      if (
        state.latestAlert &&
        (now - state.latestAlert.updatedAt) < 15000 &&
        severityRank[state.latestAlert.alertLevel] > severityRank[level]
      ) {
        level = state.latestAlert.alertLevel;
      }
      return level;
    }
    return state.latestAlert ? state.latestAlert.alertLevel : 'SAFE';
  }

  /**
   * Lưu đồng bộ trạng thái live xuống Cloud PostgreSQL (bắt buộc cho Vercel Serverless nhiều instance).
   */
  public async persistToDb(deviceCode?: string): Promise<void> {
    const code = (deviceCode || AiLiveStateManagerClass.DEFAULT_DEVICE_CODE).trim();
    const state = this.states.get(code);
    if (!state) return;

    try {
      const liveLevel = this.computeCurrentLevel(state);
      await prisma.aiLiveState.upsert({
        where: { deviceCode: state.deviceCode },
        create: {
          deviceCode: state.deviceCode,
          vehiclePlate: state.vehiclePlate,
          liveAlertLevel: liveLevel,
          telemetryJson: state.latestTelemetry ? JSON.stringify(state.latestTelemetry) : null,
          latestAlertJson: state.latestAlert ? JSON.stringify(state.latestAlert) : null,
          latestEvidenceUrl: state.latestEvidenceUrl,
        },
        update: {
          vehiclePlate: state.vehiclePlate,
          liveAlertLevel: liveLevel,
          ...(state.latestTelemetry ? { telemetryJson: JSON.stringify(state.latestTelemetry) } : {}),
          ...(state.latestAlert ? { latestAlertJson: JSON.stringify(state.latestAlert) } : {}),
          ...(state.latestEvidenceUrl ? { latestEvidenceUrl: state.latestEvidenceUrl } : {}),
        },
      });
    } catch (err: any) {
      console.warn(`[AiLiveStateManager] Không thể persist AiLiveState cho ${code}:`, err?.message);
    }
  }

  /**
   * Đọc trạng thái mới nhất từ Cloud PostgreSQL nếu có (giúp đồng bộ liên tục trên Vercel Serverless).
   */
  private async hydrateFromDbIfAvailable(state: DeviceLiveState): Promise<void> {
    try {
      const row = await prisma.aiLiveState.findUnique({
        where: { deviceCode: state.deviceCode },
      });
      if (!row) return;

      const dbUpdatedMs = row.updatedAt.getTime();
      if (row.vehiclePlate) state.vehiclePlate = row.vehiclePlate;

      if (row.telemetryJson) {
        try {
          const parsed = JSON.parse(row.telemetryJson) as AiTelemetryState;
          if (!state.latestTelemetry || (parsed.updatedAt || dbUpdatedMs) >= state.latestTelemetry.updatedAt) {
            state.latestTelemetry = parsed;
          }
        } catch {}
      } else if (dbUpdatedMs >= state.lastUpdateTime) {
        // Khi thiết bị đã markOffline() ghi telemetryJson = null xuống DB -> phản ánh OFFLINE ngay trên mọi instance
        state.latestTelemetry = null;
      }

      if (row.latestAlertJson) {
        try {
          const parsed = JSON.parse(row.latestAlertJson) as AiAlertState;
          if (!state.latestAlert || (parsed.updatedAt || dbUpdatedMs) >= state.latestAlert.updatedAt) {
            state.latestAlert = parsed;
          }
        } catch {}
      }

      if (row.latestEvidenceUrl && (!state.latestEvidenceUrl || dbUpdatedMs >= state.lastUpdateTime)) {
        state.latestEvidenceUrl = row.latestEvidenceUrl;
      }

      if (dbUpdatedMs > state.lastUpdateTime) {
        state.lastUpdateTime = dbUpdatedMs;
      }
    } catch (err: any) {
      console.warn(`[AiLiveStateManager] Lỗi đọc AiLiveState từ DB cho ${state.deviceCode}:`, err?.message);
    }
  }

  /**
   * Khôi phục trạng thái vi phạm gần nhất từ đĩa cứng thư mục bang_chung nếu bộ nhớ đệm RAM đang rỗng.
   */
  public async hydrateFromDiskIfNeeded(deviceCode?: string): Promise<void> {
    const state = this.getOrCreateState({ deviceCode });
    if (state.isHydrated && state.latestAlert) return;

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

        state.latestAlert = {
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
        state.latestEvidenceUrl = `/api/tracking/ai-evidence/file?folder=${latestFile.folder}&file=${encodeURIComponent(latestFile.fileName)}`;
      }
      state.isHydrated = true;
    } catch (err: any) {
      console.warn('[AiLiveStateManager] Lỗi khi nạp dữ liệu đĩa:', err.message);
    }
  }

  public isTelemetryFresh(deviceCode?: string): boolean {
    const code = (deviceCode || AiLiveStateManagerClass.DEFAULT_DEVICE_CODE).trim();
    const state = this.states.get(code);
    if (!state) return false;
    return state.latestTelemetry !== null && (Date.now() - state.lastUpdateTime) < 15000;
  }

  /**
   * Đánh dấu Camera vừa được tắt thủ công để trạng thái chuyển CAMERA OFFLINE ngay lập tức
   * (không phải chờ hết 15-20s timeout telemetry), vẫn giữ lại ảnh bằng chứng gần nhất.
   * Đồng thời xóa telemetryJson trong DB để instance cloud không tự hồi sinh trạng thái online cũ.
   */
  public markOffline(deviceCode?: string): void {
    const code = (deviceCode || AiLiveStateManagerClass.DEFAULT_DEVICE_CODE).trim();
    const state = this.states.get(code);
    const now = Date.now();
    if (state) {
      state.latestTelemetry = null;
      state.lastUpdateTime = now;
      state.lastDbHydrateTime = now;
    }
    void prisma.aiLiveState
      .updateMany({
        where: { deviceCode: code },
        data: { telemetryJson: null },
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[AiLiveStateManager] Không thể cập nhật trạng thái offline vào DB cho ${code}: ${msg}`);
      });
  }

  /**
   * Truy xuất toàn bộ bức tranh trạng thái thời gian thực của AI (cô lập theo thiết bị / doanh nghiệp).
   */
  public async getLiveState(
    osOnline: boolean,
    osPid: number | null,
    options?: { deviceCode?: string; vehiclePlate?: string; organizationId?: number; allowDiskHydrate?: boolean }
  ): Promise<AiLiveFullState> {
    if (!options?.deviceCode) {
      return {
        online: false,
        pid: null,
        serviceName: 'DriverLinkerAI - Edge Vision DMS',
        deviceCode: '',
        vehiclePlate: options?.vehiclePlate || '',
        liveAlertLevel: 'SAFE',
        latestTelemetry: null,
        latestAlert: null,
        latestEvidenceUrl: null,
        lastSyncTime: new Date(0).toISOString(),
      };
    }

    const state = this.getOrCreateState({
      deviceCode: options.deviceCode,
      vehiclePlate: options.vehiclePlate,
      organizationId: options.organizationId,
    });

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);
    const nowBefore = Date.now();
    const shouldHydrateDb = isCloudEnv
      ? (nowBefore - state.lastDbHydrateTime >= 1000)
      : (!this.isTelemetryFresh(state.deviceCode) && nowBefore - state.lastDbHydrateTime >= 4000);

    if (shouldHydrateDb) {
      state.lastDbHydrateTime = nowBefore;
      await this.hydrateFromDbIfAvailable(state);
    }
    if (!isCloudEnv && options.allowDiskHydrate) {
      await this.hydrateFromDiskIfNeeded(state.deviceCode);
    }

    const now = Date.now();
    const isRecentTelemetry = state.latestTelemetry !== null && (now - state.latestTelemetry.updatedAt) < 20000;
    const isActuallyOnline = Boolean(osOnline || isRecentTelemetry);
    const liveAlertLevel = this.computeCurrentLevel(state);

    return {
      online: isActuallyOnline,
      pid: osPid,
      serviceName: 'DriverLinkerAI - Edge Vision DMS',
      deviceCode: state.deviceCode,
      vehiclePlate: state.vehiclePlate || options.vehiclePlate || '',
      liveAlertLevel,
      latestTelemetry: state.latestTelemetry,
      latestAlert: state.latestAlert,
      latestEvidenceUrl: state.latestEvidenceUrl,
      lastSyncTime: state.lastUpdateTime > 0 ? new Date(state.lastUpdateTime).toISOString() : new Date().toISOString(),
    };
  }
}

// Gắn singleton vào globalThis vô điều kiện (kể cả production) để mọi route handler dùng chung 1 state
const globalForAiState = globalThis as unknown as { aiLiveStateManager: AiLiveStateManagerClass };

if (globalForAiState.aiLiveStateManager) {
  // Cập nhật prototype sau khi Next.js hot-reload để các method mới (như markOffline) luôn khả dụng
  Object.setPrototypeOf(globalForAiState.aiLiveStateManager, AiLiveStateManagerClass.prototype);
}

export const AiLiveStateManager = globalForAiState.aiLiveStateManager || new AiLiveStateManagerClass();
globalForAiState.aiLiveStateManager = AiLiveStateManager;

export default AiLiveStateManager;
