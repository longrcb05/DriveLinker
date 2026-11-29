import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';
const CORE_API_BASE = `${API_BASE_URL}/core`;

const getAuthHeaders = () => {
  const token = sessionStorage.getItem('sys_core_token') || localStorage.getItem('token');
  return {
    headers: { Authorization: `Bearer ${token}` }
  };
};

export const coreAdminService = {
  login: async (username: string, password: string) => {
    const res = await axios.post(`${CORE_API_BASE}/auth/login`, { username, password });
    return res.data;
  },

  getTenants: async () => {
    const res = await axios.get(`${CORE_API_BASE}/tenants`, getAuthHeaders());
    return res.data;
  },

  createTenant: async (data: any) => {
    const res = await axios.post(`${CORE_API_BASE}/tenants`, data, getAuthHeaders());
    return res.data;
  },

  impersonate: async (tenantId: number) => {
    const res = await axios.post(`${CORE_API_BASE}/tenants/${tenantId}/impersonate`, {}, getAuthHeaders());
    return res.data;
  },

  getPatches: async () => {
    const res = await axios.get(`${CORE_API_BASE}/patches`, getAuthHeaders());
    return res.data;
  },

  syncProduction: async (data: any) => {
    const res = await axios.post(`${CORE_API_BASE}/sync-production`, data, getAuthHeaders());
    return res.data;
  },

  // ===== ACCOUNTS API =====
  getAccounts: async () => {
    const res = await axios.get(`${CORE_API_BASE}/accounts`, getAuthHeaders());
    return res.data;
  },

  createAccount: async (data: { username: string; password: string; fullName: string; email: string; role?: string }) => {
    const res = await axios.post(`${CORE_API_BASE}/accounts`, data, getAuthHeaders());
    return res.data;
  },

  toggleAccountLock: async (id: number | string) => {
    const res = await axios.put(`${CORE_API_BASE}/accounts/${id}/lock`, {}, getAuthHeaders());
    return res.data;
  },

  // ===== INVENTORY DEVICES API =====
  getDevices: async () => {
    const res = await axios.get(`${CORE_API_BASE}/devices`, getAuthHeaders());
    return res.data;
  },

  createDevice: async (data: {
    imei: string;
    serial: string;
    type: string;
    received?: string;
    status: string;
    tenantId?: string;
    vehicle?: string;
  }) => {
    const res = await axios.post(`${CORE_API_BASE}/devices`, data, getAuthHeaders());
    return res.data;
  },

  updateDevice: async (id: number | string, data: any) => {
    const res = await axios.put(`${CORE_API_BASE}/devices/${id}`, data, getAuthHeaders());
    return res.data;
  },

  // ===== BILLING & INVOICES API =====
  getBillingInvoices: async () => {
    const res = await axios.get(`${CORE_API_BASE}/billing/invoices`, getAuthHeaders());
    return res.data;
  },

  settleInvoice: async (data: { invoiceId: string; amount: number; paymentNote?: string }) => {
    const res = await axios.post(`${CORE_API_BASE}/billing/settle`, data, getAuthHeaders());
    return res.data;
  }
};

export default coreAdminService;