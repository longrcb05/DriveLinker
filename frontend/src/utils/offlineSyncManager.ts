import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { broadcastCameraSync } from './cameraTabSync';
import {
  enqueueOfflineViolation,
  flushOfflineSyncQueue,
  getOfflineSyncCounts,
  isRetryableOfflineError,
  type OfflineCameraAlertPayload,
  type OfflineCameraEvidencePayload,
  type OfflineSyncCounts,
} from './offlineAlertQueue';

export interface GlobalOfflineSyncState {
  isOnline: boolean;
  isSyncing: boolean;
  counts: OfflineSyncCounts;
  lastSyncNotice: string | null;
}

type SyncListener = (state: GlobalOfflineSyncState) => void;

let currentState: GlobalOfflineSyncState = {
  isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  isSyncing: false,
  counts: { totalItems: 0, alertCount: 0, evidenceCount: 0 },
  lastSyncNotice: null,
};

const listeners = new Set<SyncListener>();
let noticeClearTimer: ReturnType<typeof setTimeout> | null = null;
let monitorStarted = false;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let reconnectFollowupTimer: ReturnType<typeof setTimeout> | null = null;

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
 * Đồng bộ toàn bộ hàng đợi ngoại tuyến (cả Cảnh báo lẫn Ảnh vi phạm JPEG) lên Backend
 * theo ĐÚNG thứ tự dấu thời gian client tăng dần. Hoạt động xuyên suốt toàn ứng dụng
 * kể cả sau khi tài xế / người dùng rời khỏi trang /camera sang /tracking.
 */
export async function syncOfflineQueueGlobally(): Promise<{
  syncedAlerts: number;
  syncedEvidences: number;
  remaining: number;
}> {
  const counts = await getOfflineSyncCounts();
  const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  emitState({ counts, isOnline: onlineNow });

  if (counts.totalItems === 0 || !onlineNow || !hasRealTenantToken()) {
    return { syncedAlerts: 0, syncedEvidences: 0, remaining: counts.totalItems };
  }

  emitState({ isSyncing: true });
  try {
    const result = await flushOfflineSyncQueue({
      sendAlert: async (alertPayload) => {
        await axiosClient.post('/alerts/camera-event', alertPayload, { timeout: 15000 });
      },
      sendEvidence: async (evidencePayload) => {
        await axiosClient.post('/alerts/camera-evidence', evidencePayload, { timeout: 20000 });
      },
    });

    const nextCounts: OfflineSyncCounts = {
      totalItems: result.remainingAlerts + result.remainingEvidences,
      alertCount: result.remainingAlerts,
      evidenceCount: result.remainingEvidences,
    };
    emitState({ counts: nextCounts, isSyncing: false });

    if (result.syncedAlerts > 0 || result.syncedEvidences > 0) {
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
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('dl_vehicles_updated'));
        window.dispatchEvent(
          new CustomEvent('dl_offline_sync_completed', {
            detail: {
              syncedAlerts: result.syncedAlerts,
              syncedEvidences: result.syncedEvidences,
              remaining: nextCounts.totalItems,
            },
          })
        );
      }
      const parts: string[] = [];
      if (result.syncedAlerts > 0) parts.push(`${result.syncedAlerts} cảnh báo`);
      if (result.syncedEvidences > 0) parts.push(`${result.syncedEvidences} ảnh vi phạm`);
      setSyncNoticeWithAutoClear(
        `Đã đồng bộ ${parts.join(' và ')} ngoại tuyến lên hệ thống theo đúng thứ tự thời gian.`
      );
    }

    return {
      syncedAlerts: result.syncedAlerts,
      syncedEvidences: result.syncedEvidences,
      remaining: nextCounts.totalItems,
    };
  } finally {
    if (currentState.isSyncing) {
      emitState({ isSyncing: false });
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
    if (onlineNow) {
      void syncOfflineQueueGlobally();
    }
    return;
  }

  try {
    await axiosClient.post('/alerts/camera-event', alertPayload, { timeout: 15000 });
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
      emitState({ counts: updated });
    }
  }
}

/**
 * Khởi chạy bộ giám sát đồng bộ ngoại tuyến toàn cục ở cấp App (chỉ khởi tạo 1 lần):
 * - Nghe sự kiện `online` / `offline` / `visibilitychange`.
 * - Khi vừa có mạng lại: thử đồng bộ ngay + thử lại sau 2 giây (phòng DNS/Wi-Fi vừa kết nối còn trễ).
 * - Tự kiểm tra định kỳ mỗi 4 giây nếu còn ảnh/cảnh báo tồn đọng trong IndexedDB.
 */
export function startGlobalOfflineSyncMonitor(): () => void {
  if (typeof window === 'undefined' || monitorStarted) {
    return () => undefined;
  }
  monitorStarted = true;

  const handleOnline = () => {
    emitState({ isOnline: true });
    void syncOfflineQueueGlobally();
    if (reconnectFollowupTimer) {
      clearTimeout(reconnectFollowupTimer);
    }
    // Wi-Fi / 4G thường mất 1.5-2.5s sau sự kiện 'online' mới thông DNS/TCP -> bắn thêm lượt chốt
    reconnectFollowupTimer = setTimeout(() => {
      reconnectFollowupTimer = null;
      void syncOfflineQueueGlobally();
    }, 2000);
  };

  const handleOffline = () => {
    if (reconnectFollowupTimer) {
      clearTimeout(reconnectFollowupTimer);
      reconnectFollowupTimer = null;
    }
    emitState({ isOnline: false });
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      void syncOfflineQueueGlobally();
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibility);

  // Nạp trạng thái ban đầu và thử đồng bộ ngay nếu có dữ liệu tồn đọng từ phiên trước
  void refreshOfflineSyncCounts().then((counts) => {
    if (counts.totalItems > 0 && navigator.onLine !== false) {
      void syncOfflineQueueGlobally();
    }
  });

  periodicTimer = setInterval(() => {
    if (navigator.onLine !== false) {
      void getOfflineSyncCounts().then((counts) => {
        if (counts.totalItems > 0) {
          emitState({ counts, isOnline: true });
          void syncOfflineQueueGlobally();
        } else if (currentState.counts.totalItems !== 0) {
          emitState({ counts, isOnline: true });
        }
      });
    }
  }, 4000);

  return () => {
    monitorStarted = false;
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    document.removeEventListener('visibilitychange', handleVisibility);
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    if (reconnectFollowupTimer) {
      clearTimeout(reconnectFollowupTimer);
      reconnectFollowupTimer = null;
    }
  };
}
