import axiosClient from './axiosClient';

export interface VehicleParams {
  page?: number;
  limit?: number;
  search?: string;
  cluster?: string;
}

export const vehicleService = {
  getFleetList: (params?: VehicleParams) => {
    return axiosClient.get('/vehicles', { params });
  },
  
  getVehicleById: (id: string | number) => {
    return axiosClient.get(`/vehicles/${id}`);
  },

  addVehicle: (data: { licensePlate: string; vehicleType?: string; brand?: string; model?: string }) => {
    return axiosClient.post('/vehicles', data);
  },

  deleteVehicle: (id: string | number) => {
    return axiosClient.delete(`/vehicles/${id}`);
  }
};

export default vehicleService;
