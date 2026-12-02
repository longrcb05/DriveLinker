import axiosClient from './axiosClient';

export interface LoginParams {
  companyCode: string;
  username: string;
  password: string;
}

export interface SwitchTenantParams {
  companyCode?: string;
  organizationId?: number;
}

export interface AuthData {
  token: string;
  username: string;
  role: string;
  organizationId: number;
  accessibleTenants?: Array<{
    id: string;
    code: string;
    name: string;
    role: string;
    organizationId?: number;
  }>;
}

export const TENANT_SESSION_KEYS = [
  'token',
  'userRole',
  'username',
  'tenantId',
  'tenantCode',
  'tenantName',
  'organizationId',
  'accessibleTenants',
  'isAdminImpersonating',
] as const;

export const CORE_SESSION_KEYS = [
  'sys_core_token',
  'sys_core_role',
  'sys_core_admin_name',
  'sys_core_username',
] as const;

/**
 * Xóa sạch toàn bộ khóa phiên làm việc của người dùng Doanh nghiệp (Tenant) trong localStorage.
 */
export function clearTenantSession(): void {
  TENANT_SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
}

/**
 * Xóa sạch toàn bộ khóa phiên làm việc của Core Admin trong sessionStorage.
 */
export function clearCoreAdminSession(): void {
  CORE_SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

export const authService = {
  login: async (params: LoginParams) => {
    const res = await axiosClient.post('/auth/login', params);
    return res.data;
  },

  getMe: async () => {
    const res = await axiosClient.get('/auth/me');
    return res.data;
  },

  switchTenant: async (params: SwitchTenantParams) => {
    const res = await axiosClient.post('/auth/switch-tenant', params);
    return res.data;
  },

  logout: (onRedirect?: () => void) => {
    clearTenantSession();
    if (onRedirect) {
      onRedirect();
    } else if (typeof window !== 'undefined') {
      window.location.href = '/portal/login';
    }
  },
};

export default authService;
