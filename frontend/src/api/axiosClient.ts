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

    if (isCoreRequest) {
      // 1. Phân luồng Core Admin
      const coreToken = sessionStorage.getItem('sys_core_token');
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
      if (token) {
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
    if (error.response && error.response.status === 401) {
      const url = error.config?.url || '';
      const isCoreRequest = url.includes('/core/') || url.startsWith('core/') || url.startsWith('/core');

      if (isCoreRequest) {
        sessionStorage.removeItem('sys_core_token');
        sessionStorage.removeItem('sys_core_role');
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/overview/admin/login')) {
          console.warn('[HTTP 401] Phiên Core Admin hết hạn, điều hướng đăng nhập.');
          window.location.href = '/overview/admin/login';
        }
      } else {
        localStorage.removeItem('token');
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
