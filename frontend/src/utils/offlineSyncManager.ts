import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { broadcastCameraSync } from './cameraTabSync';
import {
  enqueueOfflineGps,
  enqueueOfflineViolation,
  flushOfflineSyncQueue,
  getOfflineSyncCounts,
  isRetryableOfflineError,
  type OfflineCameraAlertPayload,
  type OfflineCameraEvidencePayload,
  type OfflineCameraGpsPayload,
  type OfflineSyncCounts,
} from './offlineAlertQueue';

export interface GlobalOfflineSyncState {
  isOnline: boolean;
  isSyncing: boolean;
  counts: OfflineSyncCounts;
  lastSyncNotice: string | null;
}

type SyncListener = (state: GlobalOfflineSyncState) => void;

const SYNC_CHANNEL_NAME = 'drivelinker_offline_sync_ch_v1';
const WEB_LOCK_NAME = 'drivelinker_offline_sync_lock_v1';
const RETRY_BACKOFF_STEPS_MS = [1200, 2500, 4000, 6000];

let currentState: GlobalOfflineSyncState = {
  isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  isSyncing: false,
  counts: { totalItems: 0, alertCount: 0, evidenceCount: 0, gpsCount: 0 },
  lastSyncNotice: null,
};

const listeners = new Set<SyncListener>();
let noticeClearTimer: ReturnType<typeof setTimeout> | null = null;
let monitorStarted = false;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let autoRetryTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveFailures = 0;
let activeSyncPromise: Promise<{ syncedAlerts: number; syncedEvidences: number; remaining: number }> | null = null;
let syncRequestedWhileActive = false;
let syncChannel: BroadcastChannel | null = null;

function emitState(patch: Partial<GlobalOfflineSyncState>): void {
  currentState = {
    ...currentState,
    ...patch,
    counts: patch.counts ? { ...patch.counts } : currentState.counts,
  };
  const snapshot = currentState;
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // Bỏ qua lỗi listener
    }
  });
}

function broadcastCrossTab(msg: {
  type: 'QUEUE_UPDATED' | 'SYNC_PROGRESS' | 'SYNC_COMPLETED';
  counts?: OfflineSyncCounts;
  isSyncing?: boolean;
  notice?: string;
}): void {
  try {
    if (syncChannel) {
      syncChannel.postMessage(msg);
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

function setSyncNoticeWithAutoClear(message: string): void {
  if (noticeClearTimer) {
    clearTimeout(noticeClearTimer);
  }
  emitState({ lastSyncNotice: message });
  noticeClearTimer = setTimeout(() => {
    noticeClearTimer = null;
    emitState({ lastSyncNotice: null });
  }, 7000);
}

function clearAutoRetryTimer(): void {
  if (autoRetryTimer) {
    clearTimeout(autoRetryTimer);
    autoRetryTimer = null;
  }
}

function scheduleAutoRetry(): void {
  clearAutoRetryTimer();
  const delayMs =
    RETRY_BACKOFF_STEPS_MS[Math.min(consecutiveFailures, RETRY_BACKOFF_STEPS_MS.length - 1)];
  autoRetryTimer = setTimeout(() => {
    autoRetryTimer = null;
    void syncOfflineQueueGlobally();
  }, delayMs);
}

/**
 * Kiểm tra kết nối thực tế tới Backend (`GET /health`) với timeout ngắn 3.5s
 * để tránh trường hợp `navigator.onLine === true` nhưng DNS/Wi-Fi vừa kết nối chưa thông mạng.
 */
async function probeBackendReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await axiosClient.get('/health', {
      timeout: 3500,
      params: { _t: Date.now() },
    });
    return true;
  } catch (err: unknown) {
    // Chỉ coi là sẵn sàng đồng bộ nếu server trả HTTP < 500 (tránh xả ảnh khi server/DB đang trả 502/503/504)
    if (err && typeof err === 'object' && 'response' in err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      if (typeof status === 'number' && status > 0 && status < 500) {
        return true;
      }
    }
    return false;
  }
}

async function runWithCrossTabLock<T>(task: () => Promise<T>, fallbackValue: T): Promise<T> {
  try {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & {
      locks?: {
        request: <R>(
          name: string,
          options: { ifAvailable?: boolean },
          cb: (lock: unknown) => Promise<R>
        ) => Promise<R>;
      };
    }).locks : undefined;

    if (locks && typeof locks.request === 'function') {
      return await locks.request(WEB_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          // Tab khác đang thực hiện đồng bộ IndexedDB -> không chạy trùng
          return fallbackValue;
        }
        return await task();
      });
    }
  } catch {
    // Fallback chạy trực tiếp nếu trình duyệt không hỗ trợ Web Locks API
  }
  return await task();
}

export function getOfflineSyncSnapshot(): GlobalOfflineSyncState {
  return currentState;
}

export function subscribeOfflineSyncState(listener: SyncListener): () => void {
  listeners.add(listener);
  listener(currentState);
  void refreshOfflineSyncCounts();
  return () => {
    listeners.delete(listener);
  };
}

export async function refreshOfflineSyncCounts(): Promise<OfflineSyncCounts> {
  const counts = await getOfflineSyncCounts();
  emitState({ counts });
  return counts;
}

/**
 * Tự động đồng bộ toàn bộ hàng đợi ngoại tuyến (cả Cảnh báo lẫn Ảnh vi phạm JPEG) lên Backend
 * theo ĐÚNG thứ tự dấu thời gian client tăng dần mà KHÔNG cần người dùng ấn nút thủ công.
 * - Single-flight an toàn cả trong cùng tab lẫn đa tab (/camera & /tracking).
 * - Kiểm tra kết nối thực tới Backend trước khi xả hàng đợi.
 * - Tự lên lịch thử lại nhanh (1.2s -> 2.5s -> 4s -> 6s) nếu mạng vừa hồi phục còn chập chờn.
 */
export async function syncOfflineQueueGlobally(): Promise<{
  syncedAlerts: number;
  syncedEvidences: number;
  remaining: number;
}> {
  if (activeSyncPromise) {
    syncRequestedWhileActive = true;
    return activeSyncPromise;
  }

  const runSync = async (): Promise<{
    syncedAlerts: number;
    syncedEvidences: number;
    remaining: number;
  }> => {
    const counts = await getOfflineSyncCounts();
    const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    emitState({ counts, isOnline: browserOnline });

    if (counts.totalItems === 0 || !hasRealTenantToken()) {
      clearAutoRetryTimer();
      consecutiveFailures = 0;
      return { syncedAlerts: 0, syncedEvidences: 0, remaining: counts.totalItems };
    }

    if (!browserOnline) {
      return { syncedAlerts: 0, syncedEvidences: 0, remaining: counts.totalItems };
    }

    // Xác nhận đường truyền tới Backend đã thực sự thông (tránh treo 15s khi Wi-Fi vừa bật lại)
    const reachable = await probeBackendReachable();
    if (!reachable) {
      consecutiveFailures += 1;
      emitState({ isOnline: false, isSyncing: false });
      scheduleAutoRetry();
      return { syncedAlerts: 0, syncedEvidences: 0, remaining: counts.totalItems };
    }

    emitState({ isOnline: true, isSyncing: true });
    broadcastCrossTab({ type: 'SYNC_PROGRESS', counts, isSyncing: true });

    try {
      const result = await runWithCrossTabLock(
        async () =>
          flushOfflineSyncQueue({
            sendAlert: async (alertPayload) => {
              await axiosClient.post('/alerts/camera-event', alertPayload, { timeout: 12000 });
            },
            sendEvidence: async (evidencePayload) => {
              await axiosClient.post('/alerts/camera-evidence', evidencePayload, { timeout: 20000 });
            },
            sendGps: async (gpsPayload) => {
              await axiosClient.post('/tracking/camera-gps', gpsPayload, { timeout: 10000 });
            },
            onProgress: (remainingCounts) => {
              emitState({ counts: remainingCounts, isOnline: true, isSyncing: remainingCounts.totalItems > 0 });
              broadcastCrossTab({
                type: 'SYNC_PROGRESS',
                counts: remainingCounts,
                isSyncing: remainingCounts.totalItems > 0,
              });
            },
          }),
        {
          syncedAlerts: 0,
          syncedEvidences: 0,
          syncedGps: 0,
          remainingAlerts: counts.alertCount,
          remainingEvidences: counts.evidenceCount,
          remainingGps: counts.gpsCount,
          syncedAlertItems: [],
        }
      );

      const latestCounts = await getOfflineSyncCounts();
      emitState({ counts: latestCounts, isOnline: true, isSyncing: false });

      if (result.syncedAlerts > 0 || result.syncedEvidences > 0 || result.syncedGps > 0) {
        consecutiveFailures = 0;
        for (const item of result.syncedAlertItems) {
          if (item.alertPayload) {
            broadcastCameraSync({
              type: 'CAMERA_ALERT_SAVED',
              eventId: item.alertPayload.eventId,
              plate: item.alertPayload.vehiclePlate || '',
              alertType: item.alertPayload.alertType,
              severityLevel: item.alertPayload.severityLevel,
              sentAt: item.clientTimestampMs,
            });
          }
        }
        const parts: string[] = [];
        if (result.syncedAlerts > 0) parts.push(`${result.syncedAlerts} cảnh báo`);
        if (result.syncedEvidences > 0) parts.push(`${result.syncedEvidences} ảnh vi phạm`);
        if (result.syncedGps > 0) parts.push(`${result.syncedGps} điểm GPS`);
        const noticeText = `Đã tự động đồng bộ ${parts.join(', ')} ngoại tuyến lên hệ thống.`;

        setSyncNoticeWithAutoClear(noticeText);
        broadcastCrossTab({
          type: 'SYNC_COMPLETED',
          counts: latestCounts,
          isSyncing: false,
          notice: noticeText,
        });

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('dl_vehicles_updated'));
          window.dispatchEvent(new Event('dl_fleet_alerts_updated'));
          window.dispatchEvent(
            new CustomEvent('dl_offline_sync_completed', {
              detail: {
                syncedAlerts: result.syncedAlerts,
                syncedEvidences: result.syncedEvidences,
                remaining: latestCounts.totalItems,
              },
            })
          );
        }
      }

      if (latestCounts.totalItems > 0) {
        consecutiveFailures += 1;
        scheduleAutoRetry();
      } else {
        consecutiveFailures = 0;
        clearAutoRetryTimer();
      }

      return {
        syncedAlerts: result.syncedAlerts,
        syncedEvidences: result.syncedEvidences,
        remaining: latestCounts.totalItems,
      };
    } finally {
      if (currentState.isSyncing) {
        emitState({ isSyncing: false });
      }
    }
  };

  activeSyncPromise = runSync().finally(() => {
    activeSyncPromise = null;
    if (syncRequestedWhileActive) {
      syncRequestedWhileActive = false;
      void syncOfflineQueueGlobally();
    }
  });

  return activeSyncPromise;
}

export async function dispatchOrQueueOfflineGps(params: {
  gpsPayload: OfflineCameraGpsPayload;
  clientTimestampMs: number;
}): Promise<void> {
  const { gpsPayload, clientTimestampMs } = params;
  if (!hasRealTenantToken() || !gpsPayload.vehiclePlate) return;

  const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const existingCounts = await refreshOfflineSyncCounts();

  if (!onlineNow || existingCounts.gpsCount > 0) {
    const updated = await enqueueOfflineGps(gpsPayload, clientTimestampMs);
    emitState({ counts: updated, isOnline: onlineNow });
    broadcastCrossTab({ type: 'QUEUE_UPDATED', counts: updated });
    if (onlineNow) {
      void syncOfflineQueueGlobally();
    } else {
      scheduleAutoRetry();
    }
    return;
  }

  try {
    await axiosClient.post('/tracking/camera-gps', gpsPayload, { timeout: 10000 });
  } catch (err: unknown) {
    if (isRetryableOfflineError(err)) {
      const updated = await enqueueOfflineGps(gpsPayload, clientTimestampMs);
      emitState({
        counts: updated,
        isOnline: typeof navigator === 'undefined' ? false : navigator.onLine !== false,
      });
      broadcastCrossTab({ type: 'QUEUE_UPDATED', counts: updated });
      scheduleAutoRetry();
    }
  }
}

export async function dispatchOrQueueOfflineViolation(params: {
  alertPayload: OfflineCameraAlertPayload;
  evidencePayload?: OfflineCameraEvidencePayload;
  clientTimestampMs: number;
  defaultPlate?: string;
}): Promise<void> {
  const { alertPayload, evidencePayload, clientTimestampMs, defaultPlate } = params;

  const notifyAnalytics = () => {
    broadcastCameraSync({
      type: 'CAMERA_ALERT_SAVED',
      eventId: alertPayload.eventId,
      plate: alertPayload.vehiclePlate || defaultPlate || '',
      alertType: alertPayload.alertType,
      severityLevel: alertPayload.severityLevel,
      sentAt: clientTimestampMs,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('dl_vehicles_updated'));
      window.dispatchEvent(new Event('dl_fleet_alerts_updated'));
    }
  };

  if (!hasRealTenantToken()) {
    notifyAnalytics();
    return;
  }

  const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const existingCounts = await refreshOfflineSyncCounts();

  // Nếu đang mất mạng hoặc đã có bản ghi cũ hơn đang chờ -> lưu vào IndexedDB theo clientTimestampMs
  if (!onlineNow || existingCounts.totalItems > 0) {
    const updated = await enqueueOfflineViolation(
      alertPayload,
      evidencePayload,
      clientTimestampMs
    );
    emitState({ counts: updated, isOnline: onlineNow });
    broadcastCrossTab({ type: 'QUEUE_UPDATED', counts: updated });
    if (onlineNow) {
      void syncOfflineQueueGlobally();
    } else {
      scheduleAutoRetry();
    }
    return;
  }

  try {
    await axiosClient.post('/alerts/camera-event', alertPayload, { timeout: 12000 });
    if (evidencePayload) {
      try {
        await axiosClient.post('/alerts/camera-evidence', evidencePayload, { timeout: 20000 });
      } catch (evErr: unknown) {
        if (isRetryableOfflineError(evErr)) {
          const updated = await enqueueOfflineViolation(
            undefined,
            evidencePayload,
            clientTimestampMs
          );
          emitState({ counts: updated });
          broadcastCrossTab({ type: 'QUEUE_UPDATED', counts: updated });
          scheduleAutoRetry();
        }
      }
    }
    notifyAnalytics();
  } catch (err: unknown) {
    if (isRetryableOfflineError(err)) {
      const updated = await enqueueOfflineViolation(
        alertPayload,
        evidencePayload,
        clientTimestampMs
      );
      emitState({ counts: updated, isOnline: typeof navigator === 'undefined' ? false : navigator.onLine !== false });
      broadcastCrossTab({ type: 'QUEUE_UPDATED', counts: updated });
      scheduleAutoRetry();
    }
  }
}

/**
 * Khởi chạy bộ giám sát đồng bộ ngoại tuyến tự động toàn cục ở cấp App (chỉ khởi tạo 1 lần):
 * - Nghe sự kiện `online` / `offline` / `visibilitychange` / `focus` / `BroadcastChannel`.
 * - Ngay khi có mạng trở lại: kiểm tra `/health` và TỰ ĐỘNG xả sạch toàn bộ ảnh + cảnh báo đã lưu cục bộ.
 * - Tự động kiểm tra định kỳ mỗi 3 giây khi còn dữ liệu tồn đọng (kể cả khi `online` event của OS bị bỏ lỡ).
 */
export function startGlobalOfflineSyncMonitor(): () => void {
  if (typeof window === 'undefined' || monitorStarted) {
    return () => undefined;
  }
  monitorStarted = true;

  try {
    if ('BroadcastChannel' in window) {
      syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      syncChannel.onmessage = (event: MessageEvent) => {
        const msg = event.data as {
          type?: string;
          counts?: OfflineSyncCounts;
          isSyncing?: boolean;
          notice?: string;
        };
        if (!msg?.type) return;
        if (msg.type === 'QUEUE_UPDATED') {
          void refreshOfflineSyncCounts().then((counts) => {
            if (counts.totalItems > 0 && navigator.onLine !== false) {
              void syncOfflineQueueGlobally();
            }
          });
        } else if (msg.type === 'SYNC_PROGRESS' && msg.counts) {
          emitState({ counts: msg.counts, isSyncing: Boolean(msg.isSyncing), isOnline: true });
        } else if (msg.type === 'SYNC_COMPLETED') {
          void refreshOfflineSyncCounts();
          emitState({ isSyncing: false, isOnline: true });
          if (msg.notice) setSyncNoticeWithAutoClear(msg.notice);
          window.dispatchEvent(new Event('dl_vehicles_updated'));
          window.dispatchEvent(new Event('dl_fleet_alerts_updated'));
          window.dispatchEvent(new Event('dl_offline_sync_completed'));
        }
      };
    }
  } catch {
    syncChannel = null;
  }

  const handleOnline = () => {
    consecutiveFailures = 0;
    emitState({ isOnline: true });
    void syncOfflineQueueGlobally();
  };

  const handleOffline = () => {
    clearAutoRetryTimer();
    emitState({ isOnline: false, isSyncing: false });
  };

  const handleFocusOrVisible = () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      void refreshOfflineSyncCounts().then((counts) => {
        if (counts.totalItems > 0) {
          void syncOfflineQueueGlobally();
        }
      });
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('focus', handleFocusOrVisible);
  document.addEventListener('visibilitychange', handleFocusOrVisible);

  // Nạp trạng thái ban đầu và tự động đồng bộ ngay nếu có dữ liệu tồn đọng từ phiên trước
  void refreshOfflineSyncCounts().then((counts) => {
    if (counts.totalItems > 0 && navigator.onLine !== false) {
      void syncOfflineQueueGlobally();
    }
  });

  // Kiểm tra định kỳ mỗi 3 giây: tự động đồng bộ ngay khi có mạng lại kể cả khi OS không bắn sự kiện 'online'
  periodicTimer = setInterval(() => {
    const browserOnline = navigator.onLine !== false;
    void getOfflineSyncCounts().then((counts) => {
      if (counts.totalItems > 0) {
        if (browserOnline) {
          void syncOfflineQueueGlobally();
        } else if (
          currentState.counts.totalItems !== counts.totalItems ||
          currentState.isOnline
        ) {
          emitState({ counts, isOnline: false });
        }
      } else if (currentState.counts.totalItems !== 0 || currentState.isOnline !== browserOnline) {
        emitState({ counts, isOnline: browserOnline });
      }
    });
  }, 3000);

  return () => {
    monitorStarted = false;
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    window.removeEventListener('focus', handleFocusOrVisible);
    document.removeEventListener('visibilitychange', handleFocusOrVisible);
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    clearAutoRetryTimer();
    if (syncChannel) {
      try {
        syncChannel.close();
      } catch {
        // ignore
      }
      syncChannel = null;
    }
  };
}
