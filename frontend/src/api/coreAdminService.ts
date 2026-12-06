import axiosClient from './axiosClient';

export const coreAdminService = {
  login: async (username: string, password: string) => {
    const res = await axiosClient.post('/core/auth/login', { username, password });
    return res.data;
  },

  getTenants: async () => {
    const res = await axiosClient.get('/core/tenants');
    return res.data;
  },

  createTenant: async (data: Record<string, unknown>) => {
    const res = await axiosClient.post('/core/tenants', data);
    return res.data;
  },

  updateTenant: async (tenantId: number | string, data: Record<string, unknown>) => {
    const res = await axiosClient.patch(`/core/tenants/${tenantId}`, data);
    return res.data;
  },

  deleteTenant: async (tenantId: number | string) => {
    const res = await axiosClient.delete(`/core/tenants/${tenantId}`);
    return res.data;
  },

  impersonate: async (tenantId: number) => {
    const res = await axiosClient.post(`/core/tenants/${tenantId}/impersonate`, {});
    return res.data;
  },

  getPatches: async () => {
    const res = await axiosClient.get('/core/patches');
    return res.data;
  },

  syncProduction: async (data: Record<string, unknown>) => {
    const res = await axiosClient.post('/core/sync-production', data);
    return res.data;
  },

  // ===== ACCOUNTS API =====
  getAccounts: async () => {
    const res = await axiosClient.get('/core/accounts');
    return res.data;
  },

  createAccount: async (data: { username: string; password: string; fullName: string; email: string; role?: string }) => {
    const res = await axiosClient.post('/core/accounts', data);
    return res.data;
  },

  toggleAccountLock: async (id: number | string, status?: 'ACTIVE' | 'LOCKED') => {
    const res = await axiosClient.put(`/core/accounts/${id}/lock`, status ? { status } : {});
    return res.data;
  },

  updateAccount: async (
    id: number | string,
    data: { status?: 'ACTIVE' | 'LOCKED'; role?: string; currentPassword?: string; newPassword?: string }
  ) => {
    const res = await axiosClient.patch(`/core/accounts/${id}/status`, data);
    return res.data;
  },

  // ===== INVENTORY DEVICES API =====
  getDevices: async () => {
    const res = await axiosClient.get('/core/devices');
    return res.data;
  },

  createDevice: async (data: {
    deviceCode?: string;
    imei: string;
    serial?: string;
    serialNumber?: string;
    type?: string;
    deviceType?: string;
    received?: string;
    status?: string;
    inventoryStatus?: string;
    tenantId?: string;
    vehicle?: string;
  }) => {
    const res = await axiosClient.post('/core/devices', {
      deviceCode: data.deviceCode || data.imei,
      deviceType: data.deviceType || data.type || 'CAMERA',
      imei: data.imei,
      serialNumber: data.serialNumber || data.serial,
      inventoryStatus: data.inventoryStatus || data.status || 'IN_STOCK',
    });
    return res.data;
  },

  updateDevice: async (id: number | string, data: Record<string, unknown>) => {
    const res = await axiosClient.put(`/core/devices/${id}`, data);
    return res.data;
  },

  assignDevice: async (
    id: number | string,
    data: {
      vehicleId?: number | null;
      organizationId?: number | null;
      companyCode?: string | null;
      licensePlate?: string | null;
      note?: string;
    }
  ) => {
    const res = await axiosClient.post(`/core/devices/${id}/assign`, data);
    return res.data;
  },

  // ===== BILLING & INVOICES API =====
  getBillingInvoices: async () => {
    const res = await axiosClient.get('/core/billing/invoices');
    return res.data;
  },

  createBillingInvoice: async (data: {
    organizationId?: number;
    companyCode?: string;
    invoiceCode?: string;
    plan?: string;
    tier?: string;
    duration?: number;
    amount: number;
    paidAmount?: number;
    status?: string;
    billingPeriod: string;
    startDate?: string;
    endDate?: string;
    dueDate: string;
    remainingDueDate?: string;
    paymentMethod?: string;
    proofImage?: string;
    note?: string;
  }) => {
    const res = await axiosClient.post('/core/billing/invoices', data);
    return res.data;
  },

  deleteBillingInvoice: async (invoiceId: number | string) => {
    const res = await axiosClient.delete(`/core/billing/invoices/${invoiceId}`);
    return res.data;
  },

  settleInvoice: async (data: {
    invoiceId?: string | number;
    invoiceCode?: string;
    amount: number;
    remainingDueDate?: string;
    paymentNote?: string;
  }) => {
    const res = await axiosClient.post('/core/billing/settle', data);
    return res.data;
  },

  // ===== SYSTEM AUDIT LOGS =====
  getAuditLogs: async (params?: { organizationId?: number; action?: string; limit?: number }) => {
    const res = await axiosClient.get('/core/audit-logs', { params });
    return res.data;
  },
};

export default coreAdminService;