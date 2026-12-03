/**
 * @file cameraTabSync.ts
 * @description Kênh đồng bộ thời gian thực giữa tab Hệ thống chính (/tracking) và tab Camera giả lập (/camera)
 * bằng BroadcastChannel (kèm fallback localStorage storage event cho trình duyệt cũ).
 * - Không tạo kết nối trùng lặp, hỗ trợ điều khiển Bật/Tắt từ xa và đồng bộ tức thì (<10ms) giữa 2 tab.
 */

export const CAMERA_SYNC_CHANNEL = 'drivelinker_camera_sync';
export const CAMERA_WINDOW_NAME = 'drivelinker_camera_sim_tab';
const FALLBACK_STORAGE_KEY = 'dl_camera_sync_event';

export type CameraSyncMessage =
  | {
      type: 'CAMERA_STARTED';
      sessionId: string;
      plate: string;
      deviceCode: string;
      sentAt: number;
    }
  | {
      type: 'CAMERA_FRAME';
      sessionId: string;
      plate: string;
      deviceCode: string;
      alertLevel: 'NORMAL' | 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN';
      score: number;
      ear: number | null;
      mar: number | null;
      pitch: number | null;
      reason: string;
      fps: number;
      locationAddress?: string | null;
      lat?: number | null;
      lng?: number | null;
      displayTimeVN?: string;
      timestamp: number;
    }
  | {
      type: 'CAMERA_STOPPED';
      sessionId: string;
      plate: string;
      deviceCode: string;
      sentAt: number;
    }
  | {
      type: 'COMMAND_STOP_CAMERA';
      plate?: string;
      sentAt: number;
    }
  | {
      type: 'COMMAND_PING_CAMERA';
      sentAt: number;
    }
  | {
      type: 'COMMAND_CABIN_ALARM';
      alarmId: string;
      plate: string;
      deviceCode: string;
      durationMs: number;
      sentAt: number;
    }
  | {
      type: 'CAMERA_ALERT_SAVED';
      eventId: string;
      plate: string;
      alertType: string;
      severityLevel: string;
      sentAt: number;
    };

export function broadcastCameraSync(message: CameraSyncMessage): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CAMERA_SYNC_CHANNEL);
      ch.postMessage(message);
      ch.close();
    }
  } catch {
    // Fallback xuống localStorage bên dưới
  }

  try {
    localStorage.setItem(
      FALLBACK_STORAGE_KEY,
      JSON.stringify({ nonce: `${Date.now()}-${Math.random()}`, payload: message })
    );
  } catch {
    // Bỏ qua nếu private mode giới hạn storage
  }
}

export function subscribeCameraSync(handler: (message: CameraSyncMessage) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  let bc: BroadcastChannel | null = null;
  let lastHandledKey = '';

  const dispatchOnce = (msg: CameraSyncMessage, dedupeKey: string) => {
    if (dedupeKey === lastHandledKey) return;
    lastHandledKey = dedupeKey;
    handler(msg);
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(CAMERA_SYNC_CHANNEL);
      bc.onmessage = (event: MessageEvent<CameraSyncMessage>) => {
        if (!event.data || typeof event.data !== 'object' || !('type' in event.data)) return;
        const ts = 'timestamp' in event.data ? event.data.timestamp : event.data.sentAt;
        dispatchOnce(event.data, `${event.data.type}:${ts}`);
      };
    } catch {
      bc = null;
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== FALLBACK_STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as { nonce?: string; payload?: CameraSyncMessage };
      if (parsed?.payload && typeof parsed.payload === 'object' && 'type' in parsed.payload) {
        const ts = 'timestamp' in parsed.payload ? parsed.payload.timestamp : parsed.payload.sentAt;
        dispatchOnce(parsed.payload, `${parsed.payload.type}:${ts}`);
      }
    } catch {
      // Bỏ qua JSON không hợp lệ
    }
  };

  window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener('storage', onStorage);
    if (bc) {
      try {
        bc.close();
      } catch {
        // Bỏ qua
      }
    }
  };
}
