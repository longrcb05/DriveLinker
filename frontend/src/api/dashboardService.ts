import axiosClient from './axiosClient';

export interface JourneyPoint {
  latitude: number;
  longitude: number;
  speed: number | null;
  recordedAt: string;
  location?: string | null;
}

export type JourneyRangeParam = '1h' | '4h' | '8h' | '24h' | 'custom';

export interface JourneySummary {
  vehicleId: number;
  licensePlate: string;
  range: JourneyRangeParam;
  from: string;
  to: string;
  pointCount: number;
  totalDistanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  durationMinutes: number;
  startLocation: string | null;
  endLocation: string | null;
}

export const dashboardService = {
  getSummary: async () => {
    const res = await axiosClient.get('/dashboard/summary');
    return res.data;
  },

  getVehicleJourney: async (
    vehicleId: number | string,
    from: string,
    to: string,
    options?: { range?: JourneyRangeParam; includeAddress?: boolean; detailed?: boolean }
  ) => {
    const params = new URLSearchParams();
    if (options?.range && options.range !== 'custom') {
      params.set('range', options.range);
    } else {
      params.set('range', 'custom');
      params.set('from', from);
      params.set('to', to);
    }
    if (options?.includeAddress) params.set('includeAddress', 'true');
    if (options?.detailed) params.set('detailed', '1');
    const res = await axiosClient.get(`/dashboard/vehicles/${vehicleId}/journey?${params.toString()}`);
    return res.data;
  },

  reverseGeocode: async (lat: number, lng: number) => {
    const query = new URLSearchParams({ lat: String(lat), lng: String(lng) }).toString();
    const res = await axiosClient.get(`/tracking/reverse-geocode?${query}`);
    return res.data;
  }
};

export const alertService = {
  getAlerts: async (status?: string) => {
    const url = status ? `/alerts?status=${status}` : '/alerts';
    const res = await axiosClient.get(url);
    return res.data;
  },

  resolveAlert: async (id: number | string, action: string, note?: string) => {
    const res = await axiosClient.post(`/alerts/${id}/resolve`, { action, note });
    return res.data;
  },

  recordAction: async (id: number | string, action: string, note?: string) => {
    const res = await axiosClient.post(`/alerts/${id}/action`, { action, note });
    return res.data;
  }
};

export default { dashboardService, alertService };

