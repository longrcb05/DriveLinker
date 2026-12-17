import axiosClient from './axiosClient';

export interface TrackingKpi {
  totalVehicles: number;
  rollingCount: number;
  stoppedCount: number;
  parkedCount: number;
  offlineCount: number;
  activeAlertsCount: number;
}

export type VehicleGpsStatus = 'VALID' | 'STALE' | 'NO_GPS' | 'INVALID';

export interface LiveVehiclePosition {
  id: number;
  plateNumber: string;
  model: string;
  make: string;
  year?: number;
  vin?: string;
  driverName?: string | null;
  driverPhone?: string | null;
  status: string;
  movementStatus: string;
  latitude: number | null;
  longitude: number | null;
  gpsStatus?: VehicleGpsStatus;
  gpsAgeSeconds?: number | null;
  speed: number;
  heading: number;
  lastSeenAt: string | null;
  device?: {
    id: number;
    serialNumber: string;
    status: string;
    model?: string;
  } | null;
  currentContract?: {
    contractId: number;
    contractNumber: string;
    customerName: string;
    customerPhone: string;
    startTime: string;
    endTime: string;
  } | null;
}

export const trackingService = {
  getKpi: async () => {
    const res = await axiosClient.get('/tracking/kpi');
    return res.data;
  },

  getPositions: async () => {
    const res = await axiosClient.get('/tracking/positions');
    return res.data;
  },

  updateCameraGps: async (payload: {
    vehiclePlate: string;
    latitude: number;
    longitude: number;
    movementStatus?: 'MOVING' | 'STOPPED' | 'PARKED';
    recordedAt?: string;
  }) => {
    const res = await axiosClient.post('/tracking/camera-gps', payload);
    return res.data;
  },

  /**
   * Tải danh sách hình ảnh bằng chứng AI được quét trực tiếp từ 3 thư mục gốc của DriverLinkerAI.
   * 
   * @param params - Các tham số lọc gồm vehicleId, plate (biển số xe), và folder ('YELLOW' | 'ORANGE' | 'RED' | 'ALL')
   */
  getAiEvidence: async (params?: {
    vehicleId?: number;
    plate?: string;
    folder?: string;
    from?: string;
    to?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.vehicleId) query.append('vehicleId', String(params.vehicleId));
    if (params?.plate) query.append('plate', params.plate);
    if (params?.folder) query.append('folder', params.folder);
    if (params?.from) query.append('from', params.from);
    if (params?.to) query.append('to', params.to);
    
    const url = `/tracking/ai-evidence${query.toString() ? `?${query.toString()}` : ''}`;
    const res = await axiosClient.get(url);
    return res.data;
  },

  /**
   * Kiểm tra trạng thái hoạt động thực tế của tiến trình DriverLinkerAI (Online / Offline).
   */
  getAiStatus: async (params?: { vehicleId?: number; deviceCode?: string; plate?: string }) => {
    const query = new URLSearchParams();
    if (params?.vehicleId) query.append('vehicleId', String(params.vehicleId));
    if (params?.deviceCode) query.append('deviceCode', params.deviceCode);
    if (params?.plate) query.append('plate', params.plate);
    const url = `/ai/status${query.toString() ? `?${query.toString()}` : ''}`;
    const res = await axiosClient.get(url);
    return res.data;
  },

  /**
   * Bật hoặc tắt nhanh tiến trình Camera (DriverLinkerAI) phục vụ demo trực tiếp trên giao diện.
   */
  controlAiCamera: async (action: 'start' | 'stop') => {
    const res = await axiosClient.post('/ai/control', { action });
    return res.data;
  },

  /**
   * Gửi lệnh phát còi cabin khẩn cấp từ trang Theo dõi & AI xuống Backend
   * để trang Camera giả lập (/camera) trên cùng máy hoặc thiết bị khác phát tiếng cảnh báo.
   */
  triggerCabinAlarm: async (payload: {
    plate?: string;
    deviceCode?: string;
    alarmId?: string;
    durationMs?: number;
  }) => {
    const res = await axiosClient.post('/ai/cabin-alarm', payload);
    return res.data;
  },

  /**
   * Kiểm tra lệnh phát còi cabin khẩn cấp đang hoạt động từ Backend (dành cho trang /camera).
   */
  pollCabinAlarm: async (params: { plate?: string; deviceCode?: string; after?: number }) => {
    const query = new URLSearchParams();
    if (params.plate) query.set('plate', params.plate);
    if (params.deviceCode) query.set('deviceCode', params.deviceCode);
    if (params.after && params.after > 0) query.set('after', String(params.after));
    const res = await axiosClient.get(`/ai/cabin-alarm?${query.toString()}`);
    return res.data;
  },
};

export default trackingService;

