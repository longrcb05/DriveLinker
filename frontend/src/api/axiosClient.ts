/**
 * @file axiosClient.ts
 * @module Frontend/API
 * @description HTTP Client tập trung xây dựng trên nền tảng Axios.
 *
 * TÍNH NĂNG CHÍNH:
 * 1. Base URL: Nhận diện VITE_API_BASE_URL hoặc fallback về http://localhost:3000/api (Next.js backend)
 * 2. Phân luồng Token & Multi-tenancy:
 *    - Route `/core/*`: Tiêm sys_core_token từ sessionStorage dành cho Core Admin
 *    - Route khách hàng: Tiêm JWT Token từ localStorage và Header X-Tenant-ID
 * 3. Tự động điều hướng khi 401 Unauthorized về đúng trang đăng nhập tương ứng
 */

import axios from 'axios';

const baseURL = (import.meta as any).env?.VITE_API_BASE_URL || 'http://localhost:3000/api';

export const isLocalFallbackToken = (token?: string | null): boolean =>
  Boolean(
    token &&
      (token.startsWith('sys_core_token_') ||
        token.startsWith('dl_token_') ||
        token.startsWith('dl_impersonate_'))
  );

export const hasRealTenantToken = (): boolean => {
  const token = localStorage.getItem('token');
  return Boolean(token && !isLocalFallbackToken(token));
};

export const hasRealCoreToken = (): boolean => {
  const token = sessionStorage.getItem('sys_core_token');
  return Boolean(token && !isLocalFallbackToken(token));
};

export const isKnownDemoTenant = (tenantId?: string | null): boolean => {
  const normalized = String(tenantId || '').trim().toUpperCase();
  return normalized === 'COMPANY_A' || normalized === 'COMPANY_B' || normalized === 'COMPANY_C';
};
const axiosClient = axios.create({
  baseURL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 60000,
});

// ============================================================================
// REQUEST INTERCEPTOR: Tiêm Header Định danh Đa doanh nghiệp và JWT Token
// ============================================================================
axiosClient.interceptors.request.use(
  (config) => {
    const url = config.url || '';
    const isCoreRequest = url.includes('/core/') || url.startsWith('core/') || url.startsWith('/core');
    const isLoginEndpoint = url.includes('/auth/login');

    if (isCoreRequest) {
      // 1. Phân luồng Core Admin
      const coreToken = sessionStorage.getItem('sys_core_token');
      if (!isLoginEndpoint && isLocalFallbackToken(coreToken)) {
        return Promise.reject(
          Object.assign(new Error('Phiên Core Admin cục bộ (offline fallback), bỏ qua gọi API.'), {
            isLocalFallback: true,
          })
        );
      }
      if (coreToken) {
        config.headers['Authorization'] = `Bearer ${coreToken}`;
      }
    } else {
      // 2. Phân luồng Khách hàng Doanh nghiệp (Tenant)
      const tenantId = localStorage.getItem('tenantId');
      if (tenantId) {
        config.headers['X-Tenant-ID'] = tenantId;
      }

      const token = localStorage.getItem('token');

      // Ngoại lệ đặc biệt: Cho phép các API theo dõi giám sát phương tiện (/tracking/*)
      // và trạng thái hệ thống thị giác máy tính (/ai/*) luôn được gửi về Backend Next.js
      // kể cả khi người dùng đang chạy phiên Demo cục bộ (dl_token_...) để đảm bảo đồng bộ ảnh thực tế.
      const isPublicLiveTrackingEndpoint =
        url.includes('/tracking/') ||
        url.startsWith('tracking/') ||
        url.includes('/ai/') ||
        url.startsWith('ai/');

      if (!isLoginEndpoint && !isPublicLiveTrackingEndpoint && isLocalFallbackToken(token)) {
        return Promise.reject(
          Object.assign(new Error('Phiên Tenant cục bộ (offline fallback), bỏ qua gọi API.'), {
            isLocalFallback: true,
          })
        );
      }

      // Chỉ gửi Header Authorization nếu là JWT token thật sự được cấp từ Backend
      if (token && !isLocalFallbackToken(token)) {
        config.headers['Authorization'] = `Bearer ${token}`;
      }
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// ============================================================================
// RESPONSE INTERCEPTOR: Xử lý tập trung phản hồi & mã lỗi phổ biến
// ============================================================================
axiosClient.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error?.isLocalFallback) {
      return Promise.reject(error);
    }

    if (error.response && error.response.status === 401) {
      const url = error.config?.url || '';
      const isCoreRequest = url.includes('/core/') || url.startsWith('core/') || url.startsWith('/core');
      const isLoginEndpoint = url.includes('/auth/login');

      if (isLoginEndpoint) {
        return Promise.reject(error);
      }

      if (isCoreRequest) {
        const coreToken = sessionStorage.getItem('sys_core_token');
        if (isLocalFallbackToken(coreToken)) {
          return Promise.reject(error);
        }
        ['sys_core_token', 'sys_core_role', 'sys_core_admin_name', 'sys_core_username'].forEach((k) =>
          sessionStorage.removeItem(k)
        );
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/overview/admin/login')) {
          console.warn('[HTTP 401] Phiên Core Admin hết hạn, điều hướng đăng nhập.');
          window.location.href = '/overview/admin/login';
        }
      } else {
        const token = localStorage.getItem('token');
        if (isLocalFallbackToken(token)) {
          return Promise.reject(error);
        }
        [
          'token',
          'userRole',
          'username',
          'tenantId',
          'tenantCode',
          'tenantName',
          'organizationId',
          'accessibleTenants',
          'isAdminImpersonating',
        ].forEach((k) => localStorage.removeItem(k));
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/portal/login')) {
          console.warn('[HTTP 401] Phiên làm việc hết hạn, điều hướng đăng nhập.');
          window.location.href = '/portal/login';
        }
      }
    }
    return Promise.reject(error);
  }
);

export default axiosClient;
