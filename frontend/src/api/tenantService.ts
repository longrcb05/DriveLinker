import axiosClient, { hasRealTenantToken } from './axiosClient';

export interface AccessDevice {
  id: number;
  deviceName: string;
  deviceType: string;
  os?: string;
  browser?: string;
  ipAddress: string;
  status: string;
  lastLoginAt: string;
  user?: {
    id: number;
    fullName: string;
    username: string;
    roleName: string;
  };
}

export interface AuditLogItem {
  id: number;
  userId?: number | null;
  userFullName?: string | null;
  username?: string | null;
  userRole?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  metadata?: string | Record<string, unknown> | null;
  createdAt: string;
}

export interface AppModuleMeta {
  moduleKey: string;
  moduleLabelVi: string;
  moduleLabelEn: string;
  path: string;
}

export const APP_MODULES: AppModuleMeta[] = [
  { moduleKey: 'OVERVIEW', moduleLabelVi: 'Tổng quan', moduleLabelEn: 'Overview', path: '/overview' },
  { moduleKey: 'FLEET', moduleLabelVi: 'Quản lý Đội xe', moduleLabelEn: 'Fleet Management', path: '/fleet' },
  { moduleKey: 'TRACKING', moduleLabelVi: 'Theo dõi & AI', moduleLabelEn: 'Live Tracking & AI', path: '/tracking' },
  { moduleKey: 'CAMERA', moduleLabelVi: 'Camera AI giả lập', moduleLabelEn: 'AI Cabin Camera', path: '/camera' },
  { moduleKey: 'ANALYTICS', moduleLabelVi: 'Phân tích & Báo cáo', moduleLabelEn: 'Analytics & Reports', path: '/analytics' },
  { moduleKey: 'CONTRACTS', moduleLabelVi: 'Đối tác & Hợp đồng', moduleLabelEn: 'Partners & Contracts', path: '/partners' },
  { moduleKey: 'CREATE_CONTRACT', moduleLabelVi: 'Soạn thảo Hợp đồng', moduleLabelEn: 'Contract Editor', path: '/create-contract' },
  { moduleKey: 'APPROVALS', moduleLabelVi: 'Duyệt đơn giá', moduleLabelEn: 'Price Approvals', path: '/approvals' },
  { moduleKey: 'SETTINGS', moduleLabelVi: 'Cài đặt Hệ thống', moduleLabelEn: 'System Settings', path: '/settings' },
];

export function resolveAppModuleMeta(pathname: string): AppModuleMeta | null {
  const clean = (pathname || '').split('?')[0].replace(/\/+$/, '') || '/';
  const exact = APP_MODULES.find((m) => m.path === clean);
  if (exact) return exact;
  const prefix = APP_MODULES.find((m) => clean.startsWith(`${m.path}/`));
  return prefix || null;
}

let lastTrackedAccess: { path: string; at: number } | null = null;
export const MODULE_ACCESS_LOCAL_STORAGE_KEY = 'dl_module_access_logs_v1';

export interface LocalModuleAccessLog {
  id: string;
  tenantId: string;
  user: string;
  userRole: string;
  moduleKey: string;
  moduleLabel: string;
  path: string;
  timestamp: number;
  timeStr: string;
}

export function readLocalModuleAccessLogs(tenantId: string): LocalModuleAccessLog[] {
  try {
    const raw = localStorage.getItem(MODULE_ACCESS_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as LocalModuleAccessLog[]).filter((item) => item && item.tenantId === tenantId);
  } catch {
    return [];
  }
}

function appendLocalModuleAccessLog(meta: AppModuleMeta, now: number): void {
  try {
    const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
    const actor = localStorage.getItem('username') || 'Quản trị viên';
    const userRole = localStorage.getItem('userRole') || '';
    const raw = localStorage.getItem(MODULE_ACCESS_LOCAL_STORAGE_KEY);
    const list: LocalModuleAccessLog[] = raw ? JSON.parse(raw) : [];
    const safeList = Array.isArray(list) ? list : [];

    // Chống trùng lặp trong 15s
    const dup = safeList.find(
      (item) =>
        item.tenantId === tenantId &&
        item.path === meta.path &&
        Math.abs(now - item.timestamp) < 15000
    );
    if (dup) return;

    const entry: LocalModuleAccessLog = {
      id: `MOD_${now}_${Math.random().toString(36).slice(2, 6)}`,
      tenantId,
      user: actor,
      userRole,
      moduleKey: meta.moduleKey,
      moduleLabel: meta.moduleLabelVi,
      path: meta.path,
      timestamp: now,
      timeStr: new Date(now).toLocaleString('vi-VN'),
    };
    localStorage.setItem(MODULE_ACCESS_LOCAL_STORAGE_KEY, JSON.stringify([entry, ...safeList].slice(0, 120)));
  } catch {
    // ignore localStorage errors
  }
}

export const tenantService = {
  updateCompanyCode: async (newCode: string) => {
    const res = await axiosClient.put('/tenant/security/code', { newCode });
    return res.data;
  },

  getAccessDevices: async () => {
    const res = await axiosClient.get('/tenant/devices');
    return res.data;
  },

  updateDeviceStatus: async (deviceId: number, status: 'APPROVED' | 'LOCKED' | 'PENDING') => {
    const res = await axiosClient.put(`/tenant/devices/${deviceId}/status`, { status });
    return res.data;
  },

  getAuditLogs: async () => {
    const res = await axiosClient.get('/tenant/logs');
    return res.data;
  },

  /**
   * Tự động ghi nhận lịch sử khi người dùng truy cập một hạng mục trong ứng dụng.
   * Luôn lưu bản đệm cục bộ tức thì và đồng bộ lên Backend POST /api/tenant/logs khi có JWT thật.
   */
  recordModuleAccess: async (pathname: string, detail?: string): Promise<void> => {
    const meta = resolveAppModuleMeta(pathname);
    if (!meta) return;

    const now = Date.now();
    if (lastTrackedAccess && lastTrackedAccess.path === meta.path && now - lastTrackedAccess.at < 15000) {
      return;
    }
    lastTrackedAccess = { path: meta.path, at: now };

    appendLocalModuleAccessLog(meta, now);

    if (hasRealTenantToken()) {
      try {
        await axiosClient.post('/tenant/logs', {
          action: 'ACCESS_MODULE',
          moduleKey: meta.moduleKey,
          moduleLabel: meta.moduleLabelVi,
          path: meta.path,
          detail,
        });
      } catch {
        // Đã có bản lưu cục bộ ở trên để hiển thị ngay kể cả khi BE chưa deploy/mạng chập chờn
      }
    }
  },
};

export default tenantService;

