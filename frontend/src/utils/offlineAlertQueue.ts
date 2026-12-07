export interface OfflineCameraAlertPayload {
  eventId: string;
  alertType: string;
  severityLevel: string;
  drowsinessScore?: number;
  reason?: string;
  folder?: string;
  ear?: number;
  mar?: number;
  vehiclePlate?: string;
  latitude?: number;
  longitude?: number;
  isDriving?: boolean;
  movementStatus?: 'MOVING' | 'STOPPED' | 'PARKED';
  occurredAt: string;
}

export interface OfflineCameraEvidencePayload {
  imageBase64: string;
  fileName: string;
  alertEventId?: string;
  folder?: string;
  reason?: string;
  duration?: string;
  ear?: number;
  mar?: number;
  drowsinessScore?: number;
  vehiclePlate?: string;
  deviceCode?: string;
  latitude?: number;
  longitude?: number;
  locationAddress?: string;
  occurredAt: string;
}

export type OfflineSyncKind = 'ALERT' | 'EVIDENCE';

export interface QueuedOfflineSyncItem {
  id: string;
  kind: OfflineSyncKind;
  clientTimestampMs: number;
  seq: number;
  alertPayload?: OfflineCameraAlertPayload;
  evidencePayload?: OfflineCameraEvidencePayload;
}

export interface OfflineSyncCounts {
  totalItems: number;
  alertCount: number;
  evidenceCount: number;
}

export interface OfflineFlushResult {
  syncedAlerts: number;
  syncedEvidences: number;
  remainingAlerts: number;
  remainingEvidences: number;
  syncedAlertItems: QueuedOfflineSyncItem[];
}

const DB_NAME = 'drivelinker_offline_sync_db';
const DB_VERSION = 1;
const STORE_NAME = 'pending_events';
const LEGACY_LOCALSTORAGE_KEY = 'dl_offline_camera_alerts_v1';
const MAX_CACHED_ITEMS = 400;
const FLUSH_LOCK_MAX_MS = 35000;

let localSeqCounter = 0;
let isFlushingQueue = false;
let flushStartedAtMs = 0;
let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryFallbackStore = new Map<string, QueuedOfflineSyncItem>();

function parseClientTimestampMs(occurredAt?: string, fallbackMs?: number): number {
  if (typeof fallbackMs === 'number' && Number.isFinite(fallbackMs) && fallbackMs > 0) {
    return Math.round(fallbackMs);
  }
  if (occurredAt) {
    const parsed = Date.parse(occurredAt);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return Date.now();
}

function sortChronologically(items: QueuedOfflineSyncItem[]): QueuedOfflineSyncItem[] {
  return [...items].sort((a, b) => {
    if (a.clientTimestampMs !== b.clientTimestampMs) {
      return a.clientTimestampMs - b.clientTimestampMs;
    }
    // Cùng 1 mốc thời gian: đồng bộ ALERT trước để DB có bản ghi Alert rồi mới gắn EVIDENCE
    const kindOrderA = a.kind === 'ALERT' ? 0 : 1;
    const kindOrderB = b.kind === 'ALERT' ? 0 : 1;
    if (kindOrderA !== kindOrderB) {
      return kindOrderA - kindOrderB;
    }
    return a.seq - b.seq;
  });
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

async function migrateLegacyLocalStorage(db: IDBDatabase | null): Promise<void> {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      for (const entry of parsed) {
        if (entry && typeof entry === 'object' && 'payload' in entry) {
          const rec = entry as {
            clientTimestampMs?: number;
            seq?: number;
            payload?: OfflineCameraAlertPayload;
          };
          if (rec.payload?.eventId) {
            const item: QueuedOfflineSyncItem = {
              id: `alert:${rec.payload.eventId}`,
              kind: 'ALERT',
              clientTimestampMs: parseClientTimestampMs(rec.payload.occurredAt, rec.clientTimestampMs),
              seq: typeof rec.seq === 'number' ? rec.seq : ++localSeqCounter,
              alertPayload: rec.payload,
            };
            await putRecord(db, item);
          }
        }
      }
    }
    window.localStorage.removeItem(LEGACY_LOCALSTORAGE_KEY);
  } catch {
    // Bỏ qua nếu dữ liệu cũ không hợp lệ
  }
}

function putRecord(db: IDBDatabase | null, item: QueuedOfflineSyncItem): Promise<void> {
  if (!db) {
    memoryFallbackStore.set(item.id, item);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        memoryFallbackStore.set(item.id, item);
        resolve();
      };
    } catch {
      memoryFallbackStore.set(item.id, item);
      resolve();
    }
  });
}

function deleteRecord(db: IDBDatabase | null, id: string): Promise<void> {
  memoryFallbackStore.delete(id);
  if (!db) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function getAllRecords(db: IDBDatabase | null): Promise<QueuedOfflineSyncItem[]> {
  if (!db) {
    return Promise.resolve(sortChronologically(Array.from(memoryFallbackStore.values())));
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as QueuedOfflineSyncItem[]) : [];
        const merged = new Map<string, QueuedOfflineSyncItem>();
        for (const r of rows) merged.set(r.id, r);
        for (const [k, v] of memoryFallbackStore.entries()) merged.set(k, v);
        resolve(sortChronologically(Array.from(merged.values())));
      };
      req.onerror = () => {
        resolve(sortChronologically(Array.from(memoryFallbackStore.values())));
      };
    } catch {
      resolve(sortChronologically(Array.from(memoryFallbackStore.values())));
    }
  });
}

function computeCounts(items: QueuedOfflineSyncItem[]): OfflineSyncCounts {
  let alertCount = 0;
  let evidenceCount = 0;
  for (const it of items) {
    if (it.kind === 'ALERT') alertCount += 1;
    else if (it.kind === 'EVIDENCE') evidenceCount += 1;
  }
  return {
    totalItems: items.length,
    alertCount,
    evidenceCount,
  };
}

export async function getOfflineSyncCounts(): Promise<OfflineSyncCounts> {
  const db = await openOfflineDb();
  await migrateLegacyLocalStorage(db);
  const all = await getAllRecords(db);
  return computeCounts(all);
}

export async function enqueueOfflineAlert(
  alertPayload: OfflineCameraAlertPayload,
  clientTimestampMs?: number
): Promise<OfflineSyncCounts> {
  return enqueueOfflineViolation(alertPayload, undefined, clientTimestampMs);
}

/**
 * Lưu bền vững cả Cảnh báo lẫn Ảnh bằng chứng JPEG (nếu có) vào IndexedDB
 * kèm đúng dấu thời gian phía client (`clientTimestampMs` & `occurredAt`) để không mất dữ liệu khi ngoại tuyến.
 */
export async function enqueueOfflineViolation(
  alertPayload?: OfflineCameraAlertPayload,
  evidencePayload?: OfflineCameraEvidencePayload,
  clientTimestampMs?: number
): Promise<OfflineSyncCounts> {
  const db = await openOfflineDb();
  await migrateLegacyLocalStorage(db);

  const tsMs = parseClientTimestampMs(
    alertPayload?.occurredAt || evidencePayload?.occurredAt,
    clientTimestampMs
  );
  const isoTs = alertPayload?.occurredAt || evidencePayload?.occurredAt || new Date(tsMs).toISOString();

  if (alertPayload && alertPayload.eventId) {
    localSeqCounter += 1;
    await putRecord(db, {
      id: `alert:${alertPayload.eventId}`,
      kind: 'ALERT',
      clientTimestampMs: tsMs,
      seq: localSeqCounter,
      alertPayload: {
        ...alertPayload,
        occurredAt: isoTs,
      },
    });
  }

  if (evidencePayload && evidencePayload.imageBase64) {
    localSeqCounter += 1;
    const evIdKey = evidencePayload.alertEventId || evidencePayload.fileName || String(tsMs);
    await putRecord(db, {
      id: `evidence:${evIdKey}:${evidencePayload.fileName || tsMs}`,
      kind: 'EVIDENCE',
      clientTimestampMs: tsMs,
      seq: localSeqCounter,
      evidencePayload: {
        ...evidencePayload,
        occurredAt: isoTs,
      },
    });
  }

  // Giới hạn tối đa MAX_CACHED_ITEMS (xóa bản ghi cũ nhất nếu vượt trần)
  let all = await getAllRecords(db);
  if (all.length > MAX_CACHED_ITEMS) {
    const overflow = all.slice(0, all.length - MAX_CACHED_ITEMS);
    for (const old of overflow) {
      await deleteRecord(db, old.id);
    }
    all = all.slice(all.length - MAX_CACHED_ITEMS);
  }
  return computeCounts(all);
}

function getHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const maybe = err as { response?: { status?: number } };
  return typeof maybe.response?.status === 'number' ? maybe.response.status : null;
}

/**
 * Chỉ coi lỗi 400 / 413 / 422 là payload hỏng không thể khôi phục;
 * MỌI lỗi mạng, 401/403/404/408/429/5xx đều phải GIỮ NGUYÊN bản ghi trong IndexedDB để đồng bộ lại.
 */
function isUnrecoverablePayloadError(err: unknown): boolean {
  const status = getHttpStatus(err);
  return status === 400 || status === 413 || status === 422;
}

export function isRetryableOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  return !isUnrecoverablePayloadError(err);
}

/**
 * Đồng bộ tuần tự toàn bộ Cảnh báo & Ảnh bằng chứng ngoại tuyến theo ĐÚNG thứ tự dấu thời gian phía client tăng dần:
 *   Alert(t1) -> Evidence(t1) -> Alert(t2) -> Evidence(t2) -> Alert(t3) -> Evidence(t3)
 * - Single-flight có bảo vệ chống treo khóa (timeout 35s).
 * - Tuyệt đối không xóa ảnh vi phạm khi gặp lỗi mạng / 401 / 404 / 5xx.
 */
export async function flushOfflineSyncQueue(handlers: {
  sendAlert: (payload: OfflineCameraAlertPayload) => Promise<void>;
  sendEvidence: (payload: OfflineCameraEvidencePayload) => Promise<void>;
  onProgress?: (counts: OfflineSyncCounts) => void;
}): Promise<OfflineFlushResult> {
  const db = await openOfflineDb();
  await migrateLegacyLocalStorage(db);

  // Tự giải phóng khóa nếu 1 request trước đó bị treo mạng quá 35s
  if (isFlushingQueue && Date.now() - flushStartedAtMs > FLUSH_LOCK_MAX_MS) {
    isFlushingQueue = false;
  }

  if (isFlushingQueue || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    const cur = computeCounts(await getAllRecords(db));
    return {
      syncedAlerts: 0,
      syncedEvidences: 0,
      remainingAlerts: cur.alertCount,
      remainingEvidences: cur.evidenceCount,
      syncedAlertItems: [],
    };
  }

  isFlushingQueue = true;
  flushStartedAtMs = Date.now();
  let syncedAlerts = 0;
  let syncedEvidences = 0;
  const syncedAlertItems: QueuedOfflineSyncItem[] = [];

  try {
    while (true) {
      // Gia hạn mốc khóa theo từng phần tử để các lô nhiều ảnh (20-100 ảnh) không bị vỡ khóa giữa chừng
      flushStartedAtMs = Date.now();

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const cur = computeCounts(await getAllRecords(db));
        return {
          syncedAlerts,
          syncedEvidences,
          remainingAlerts: cur.alertCount,
          remainingEvidences: cur.evidenceCount,
          syncedAlertItems,
        };
      }

      const snapshot = await getAllRecords(db);
      if (snapshot.length === 0) {
        handlers.onProgress?.({ totalItems: 0, alertCount: 0, evidenceCount: 0 });
        return {
          syncedAlerts,
          syncedEvidences,
          remainingAlerts: 0,
          remainingEvidences: 0,
          syncedAlertItems,
        };
      }

      const next = snapshot[0];
      try {
        if (next.kind === 'ALERT' && next.alertPayload) {
          await handlers.sendAlert(next.alertPayload);
          syncedAlerts += 1;
          syncedAlertItems.push(next);
        } else if (next.kind === 'EVIDENCE' && next.evidencePayload) {
          await handlers.sendEvidence(next.evidencePayload);
          syncedEvidences += 1;
        }
        await deleteRecord(db, next.id);
        const remainingCounts = computeCounts(snapshot.slice(1));
        handlers.onProgress?.(remainingCounts);
      } catch (err: unknown) {
        if (!isUnrecoverablePayloadError(err)) {
          // Lỗi mạng / server tạm thời / 404 / 401 -> dừng ngay tại đây & GIỮ NGUYÊN toàn bộ ảnh chờ tự đồng bộ lại
          const cur = computeCounts(await getAllRecords(db));
          return {
            syncedAlerts,
            syncedEvidences,
            remainingAlerts: cur.alertCount,
            remainingEvidences: cur.evidenceCount,
            syncedAlertItems,
          };
        }
        // Payload hỏng 400/413/422 -> loại bỏ đúng bản ghi lỗi để không chặn các bản ghi hợp lệ phía sau
        await deleteRecord(db, next.id);
        const remainingCounts = computeCounts(snapshot.slice(1));
        handlers.onProgress?.(remainingCounts);
      }
    }
  } finally {
    isFlushingQueue = false;
  }
}
