import axiosClient from './axiosClient';

export interface AnalyticsEvent {
  id: number;
  eventId: string;
  vehicleId: number;
  plateNumber: string;
  vehicleModel: string;
  alertType: string;
  severity: string;
  status: string;
  drowsinessScore?: number;
  latitude?: number;
  longitude?: number;
  timestamp: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
}

export interface AnalyticsKpi {
  safetyScore: number;
  totalViolations: number;
  resolvedCount: number;
  pendingCount: number;
  resolutionRate: number;
  severityBreakdown: {
    critical: number;
    danger: number;
    warning: number;
    low: number;
  };
  typeBreakdown: Record<string, number>;
}

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

export const analyticsService = {
  getEvents: async (params?: {
    date?: string;
    startDate?: string;
    endDate?: string;
    status?: string;
    severity?: string;
    limit?: number;
  }) => {
    const res = await axiosClient.get('/analytics/events', { params });
    return res.data;
  },

  getKpis: async (params?: string | { date?: string; startDate?: string; endDate?: string }) => {
    const query = typeof params === 'string' ? { date: params } : params;
    const res = await axiosClient.get('/analytics/kpis', { params: query });
    return res.data;
  },

  getExportCsvUrl: (params?: string | { date?: string; startDate?: string; endDate?: string }) => {
    const base = axiosClient.defaults.baseURL || API_BASE_URL;
    const search = new URLSearchParams();
    if (typeof params === 'string' && params) {
      search.set('date', params);
    } else if (params && typeof params === 'object') {
      if (params.startDate) search.set('startDate', params.startDate);
      if (params.endDate) search.set('endDate', params.endDate);
      if (!params.startDate && !params.endDate && params.date) search.set('date', params.date);
    }
    const qs = search.toString();
    return `${base}/analytics/export${qs ? `?${qs}` : ''}`;
  },
};

export default analyticsService;