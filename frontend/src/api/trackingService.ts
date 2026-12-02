import axiosClient from './axiosClient';

export interface TrackingKpi {
  totalVehicles: number;
  rollingCount: number;
  stoppedCount: number;
  parkedCount: number;
  offlineCount: number;
  activeAlertsCount: number;
}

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

  /**
   * Tải danh sách hình ảnh bằng chứng AI được quét trực tiếp từ 3 thư mục gốc của DriverLinkerAI.
   * 
   * @param params - Các tham số lọc gồm vehicleId, plate (biển số xe), và folder ('YELLOW' | 'ORANGE' | 'RED' | 'ALL')
   */
  getAiEvidence: async (params?: { vehicleId?: number; plate?: string; folder?: string }) => {
    const query = new URLSearchParams();
    if (params?.vehicleId) query.append('vehicleId', String(params.vehicleId));
    if (params?.plate) query.append('plate', params.plate);
    if (params?.folder) query.append('folder', params.folder);
    
    const url = `/tracking/ai-evidence${query.toString() ? `?${query.toString()}` : ''}`;
    const res = await axiosClient.get(url);
    return res.data;
  },

  /**
   * Kiểm tra trạng thái hoạt động thực tế của tiến trình DriverLinkerAI (Online / Offline).
   */
  getAiStatus: async () => {
    const res = await axiosClient.get('/ai/status');
    return res.data;
  },

  /**
   * Bật hoặc tắt nhanh tiến trình Camera (DriverLinkerAI) phục vụ demo trực tiếp trên giao diện.
   */
  controlAiCamera: async (action: 'start' | 'stop') => {
    const res = await axiosClient.post('/ai/control', { action });
    return res.data;
  },
};

export default trackingService;

