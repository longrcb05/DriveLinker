import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Car,
  Truck,
  LogOut,
  ArrowRight,
  Plus,
  X,
  History,
  Search,
  Edit3,
  Trash2,
  CheckCircle2,
  Ban,
  AlertCircle,
  AlertTriangle,
  Upload,
  Users,
  Video,
  Image as ImageIcon,
  Eye,
  Clock,
  Wallet,
  LayoutGrid,
  Receipt,
  BarChart3,
  Globe,
  Info,
  TrendingUp,
  Menu,
  ChevronRight
} from 'lucide-react';
import coreAdminService from '../../api/coreAdminService';
import { clearCoreAdminSession, clearTenantSession } from '../../api/authService';
import { hasRealCoreToken } from '../../api/axiosClient';
import {
  readAdminAuditLogs,
  recordAdminAction,
  formatAuditTime,
  auditDate
} from './adminAudit';
import type { AdminAuditLog } from './adminAudit';
import { getAdminAccounts, cleanAdminDisplayName } from './adminAccounts';
import type { AdminRole } from './adminAccounts';
import AdminBillingManagement from './AdminBillingManagement';
import LogoutConfirmModal from '../../components/LogoutConfirmModal';
import {
  syncUnifiedPlatformData,
  syncPlatformDataFromBackend,
  commitUnifiedPlatformData,
  computeUnifiedPlatformMetrics,
  settleTenantRemainingBalance,
  validatePartialDueDate,
  formatLocalDateISO,
  formatPackageDurationLabel,
  getRentalPackageByDuration,
  planKeyToDuration,
  getPackagePrice,
  readAdminLang,
  toggleAdminLang,
  translateFromViEn,
  ADMIN_LANG_CHANGE_EVENT,
  PLATFORM_SYNC_EVENT,
  LEGACY_PLATFORM_SYNC_EVENT,
  emitPlatformSyncEvents,
  EXPIRING_SOON_DAYS,
  MAX_PARTIAL_SETTLE_DAYS,
  SERVICE_TIERS,
  compressImageToDataURL
} from './adminBillingShared';
import type {
  AdminLang,
  UnifiedTenantRecord,
  TenantLifecycleStatus,
  ServiceTier,
  ContractEvidenceItem,
  BillingInvoice
} from './adminBillingShared';
import { getErrorMessage } from '../../utils/errorUtils';
import AdminDashboard from './AdminDashboard';
import AdminAccountList from './AdminAccountList';
import AdminDevices from './AdminDevices';

export type TenantStatus = 'ACTIVE' | 'SUSPENDED';
export type SubscriptionPlan = 'PKG_6M' | 'PKG_12M';
export type TenantRecord = UnifiedTenantRecord;

export interface LinkedInventoryDevice {
  id: string;
  imei: string;
  serial: string;
  type: string;
  received: string;
  status: string;
  tenantId: string;
  vehicle: string;
  history: { time: string; detail: string }[];
}

interface PackageConfig {
  key: SubscriptionPlan;
  packageId: 'pkg-6m' | 'pkg-12m';
  label: string;
  shortLabel: string;
  durationMonths: 6 | 12;
  price: number;
  description: string;
}

const INVENTORY_STORAGE_KEY = 'sys_admin_inventory_demo_v1';

const DEFAULT_DEMO_DEVICES: LinkedInventoryDevice[] = [
  {
    id: 'demo-1',
    imei: '356938035643809',
    serial: 'CAM-DL-001',
    type: 'Camera',
    received: '2026-10-15',
    status: 'Đang sử dụng',
    tenantId: 'COMPANY_A',
    vehicle: '29A-111.11',
    history: [
      {
        time: '2026-10-16T09:00:00',
        detail: 'Đã liên kết với Demo CTY A · xe 29A-111.11'
      }
    ]
  },
  {
    id: 'demo-2',
    imei: '356938035643817',
    serial: 'GPS-DL-002',
    type: 'Định vị GPS',
    received: '2026-11-01',
    status: 'Tồn kho',
    tenantId: '',
    vehicle: '',
    history: [{ time: '2026-11-01T09:00:00', detail: 'Nhập thiết bị vào kho' }]
  },
  {
    id: 'demo-3',
    imei: '356938035643825',
    serial: 'CAM-DL-003',
    type: 'Camera',
    received: '2026-11-05',
    status: 'Bảo hành',
    tenantId: 'COMPANY_B',
    vehicle: '43A-112.22',
    history: [
      { time: '2026-11-10T09:00:00', detail: 'Chuyển thiết bị sang bảo hành' }
    ]
  }
];

const generateTimestampToken = (): number => new Date().getTime();

const readInventoryDevices = (): LinkedInventoryDevice[] => {
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(DEFAULT_DEMO_DEVICES));
      return DEFAULT_DEMO_DEVICES;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as Array<Record<string, unknown>>).map((d) => {
      const rawType = String(d.type ?? 'Camera');
      const rawStatus = String(d.status ?? 'Tồn kho');
      return {
        id: String(d.id ?? ''),
        imei: String(d.imei ?? ''),
        serial: String(d.serial ?? ''),
        type:
          rawType === 'AI Camera'
            ? 'Camera'
            : rawType === 'GPS Tracker' || rawType === 'DL GPS'
              ? 'Định vị GPS'
              : rawType,
        received: String(d.received ?? ''),
        status: rawStatus === 'Trong kho' ? 'Tồn kho' : rawStatus,
        tenantId: String(d.tenantId ?? ''),
        vehicle: String(d.vehicle ?? ''),
        history: Array.isArray(d.history) ? (d.history as LinkedInventoryDevice['history']) : [],
      };
    });
  } catch {
    return [];
  }
};

const ROLE_LABELS_VI: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Quản trị hệ thống',
  SUPPORT_ADMIN: 'Hỗ trợ kỹ thuật',
  BILLING_ADMIN: 'Quản lý thanh toán'
};

const ROLE_LABELS_EN: Record<AdminRole, string> = {
  SUPER_ADMIN: 'System Admin',
  SUPPORT_ADMIN: 'Support Admin',
  BILLING_ADMIN: 'Billing Admin'
};

const PKG_6M_OPT = getRentalPackageByDuration(6);
const PKG_12M_OPT = getRentalPackageByDuration(12);

const PACKAGE_CONFIGS: Record<SubscriptionPlan, PackageConfig> = {
  PKG_6M: {
    key: 'PKG_6M',
    packageId: PKG_6M_OPT.id,
    label: PKG_6M_OPT.name,
    shortLabel: PKG_6M_OPT.name,
    durationMonths: 6,
    price: PKG_6M_OPT.price,
    description: PKG_6M_OPT.description
  },
  PKG_12M: {
    key: 'PKG_12M',
    packageId: PKG_12M_OPT.id,
    label: PKG_12M_OPT.name,
    shortLabel: PKG_12M_OPT.name,
    durationMonths: 12,
    price: PKG_12M_OPT.price,
    description: PKG_12M_OPT.description
  }
};

const getTierPlanPrice = (tier: ServiceTier, plan: SubscriptionPlan): number =>
  getPackagePrice(tier, planKeyToDuration(plan));

const PHONE_REGEX = /^0\d{9}$/;
const CODE_REGEX = /^[A-Z0-9]{4,12}$/;

const addDaysISO = (baseDateStr: string, days: number): string => {
  const base = baseDateStr ? new Date(baseDateStr) : new Date();
  if (Number.isNaN(base.getTime())) return new Date().toISOString().split('T')[0];
  base.setDate(base.getDate() + days);
  return base.toISOString().split('T')[0];
};

const addMonthsISO = (baseDateStr: string, months: 6 | 12): string => {
  const normalized = String(baseDateStr || '').trim().slice(0, 10);
  const parts = normalized.split('-');
  const start =
    parts.length === 3
      ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
      : new Date();
  if (Number.isNaN(start.getTime())) {
    const now = new Date();
    const targetMonth = now.getMonth() + months;
    const d = new Date(now.getFullYear(), targetMonth, now.getDate());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const targetYear = start.getFullYear();
  const targetMonthIndex = start.getMonth() + months;
  const candidate = new Date(targetYear, targetMonthIndex, start.getDate());
  const finalDate =
    candidate.getMonth() !== ((targetMonthIndex % 12) + 12) % 12
      ? new Date(targetYear, targetMonthIndex + 1, 0)
      : candidate;
  return `${finalDate.getFullYear()}-${String(finalDate.getMonth() + 1).padStart(2, '0')}-${String(finalDate.getDate()).padStart(2, '0')}`;
};

const formatDateVN = (isoDate?: string): string => {
  if (!isoDate) return '--/--/----';
  const normalized = String(isoDate).trim().slice(0, 10);
  const parts = normalized.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const getRemainingDays = (expiresAt?: string): number => {
  if (!expiresAt) return 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(expiresAt);
  exp.setHours(0, 0, 0, 0);
  return Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

const getEffectiveLifecycle = (
  tenant: TenantRecord
): TenantLifecycleStatus => {
  if (tenant.status === 'SUSPENDED') return 'SUSPENDED';
  if (tenant.lifecycleStatus) return tenant.lifecycleStatus;
  const rem = tenant.remainingAmount ?? 0;
  if (!tenant.advanceNextCycleAmount && (tenant.paidAmount ?? 0) > 0 && rem > 0) {
    return 'PARTIAL_PAID';
  }
  const days = getRemainingDays(tenant.expiresAt);
  if (days < 0) return 'SUSPENDED';
  if (days <= EXPIRING_SOON_DAYS) return 'EXPIRING_SOON';
  return 'ACTIVE';
};

const isLoginAction = (action?: string): boolean => {
  const act = (action || '').trim().toUpperCase();
  return act.includes('ĐĂNG NHẬP') || act.includes('LOGIN');
};

const isLogoutAction = (action?: string): boolean => {
  const act = (action || '').trim().toUpperCase();
  return act.includes('ĐĂNG XUẤT') || act.includes('LOGOUT');
};

const broadcastPlatformSync = () => {
  emitPlatformSyncEvents();
};

export default function AdminTenantList() {
  const navigate = useNavigate();

  const [adminLang, setAdminLang] = useState<AdminLang>(() => readAdminLang());
  const tr = (key: string, params?: Record<string, string | number>) =>
    translateFromViEn(adminLang, key, params);

  useEffect(() => {
    const onLang = () => setAdminLang(readAdminLang());
    window.addEventListener(ADMIN_LANG_CHANGE_EVENT, onLang);
    window.addEventListener('storage', onLang);
    return () => {
      window.removeEventListener(ADMIN_LANG_CHANGE_EVENT, onLang);
      window.removeEventListener('storage', onLang);
    };
  }, []);

  const [activeSection, setActiveSection] = useState<
    'overview' | 'tenants' | 'billing' | 'dashboard' | 'accounts' | 'devices'
  >('overview');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [vehicleCountMap, setVehicleCountMap] = useState<Record<string, number>>({});
  const [devices, setDevices] = useState<LinkedInventoryDevice[]>([]);
  const [adminAccountsVersion, setAdminAccountsVersion] = useState(0);

  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [expandedSessionId, setExpandedSessionId] = useState<string | number | null>(null);
  const [auditAdminFilter, setAuditAdminFilter] = useState('ALL');
  const [auditDateFilter, setAuditDateFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');
  const [selectedTenant, setSelectedTenant] = useState<TenantRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [lightboxImage, setLightboxImage] = useState<{
    title: string;
    subtitle: string;
    imageUrl: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'EXPIRING' | 'PARTIAL' | 'SUSPENDED'
  >('ALL');
  const [planFilter, setPlanFilter] = useState<'ALL' | SubscriptionPlan>('ALL');

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<TenantRecord | null>(null);
  const [formError, setFormError] = useState('');
  const [backendTenantMap, setBackendTenantMap] = useState<Record<string, { id: number; totalVehicles: number }>>({});

  const [formValues, setFormValues] = useState<{
    name: string;
    code: string;
    ownerName: string;
    phone: string;
    email: string;
    address: string;
    tier: ServiceTier;
    plan: SubscriptionPlan;
    activatedAt: string;
    expiresAt: string;
    paidAmount: string;
    remainingDueDate: string;
    contractImage: string;
    notes: string;
    adminGmail: string;
    adminUsername: string;
    adminPassword: string;
  }>({
    name: '',
    code: '',
    ownerName: '',
    phone: '',
    email: '',
    address: '',
    tier: 'ENTERPRISE',
    plan: 'PKG_6M',
    activatedAt: new Date().toISOString().split('T')[0],
    expiresAt: addMonthsISO(new Date().toISOString().split('T')[0], 6),
    paidAmount: String(getTierPlanPrice('ENTERPRISE', 'PKG_6M')),
    remainingDueDate: addDaysISO(new Date().toISOString().split('T')[0], 14),
    contractImage: '',
    notes: '',
    adminGmail: '',
    adminUsername: '',
    adminPassword: ''
  });

  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const adminName =
    cleanAdminDisplayName(sessionStorage.getItem('sys_core_admin_name') || '') ||
    'Nguyễn Nhật Long';
  const adminUsername = sessionStorage.getItem('sys_core_username') || '';
  const rawSessionRole = sessionStorage.getItem('sys_core_role') as AdminRole | null;
  const roleMap = adminLang === 'en' ? ROLE_LABELS_EN : ROLE_LABELS_VI;
  const roleBadgeText =
    rawSessionRole && roleMap[rawSessionRole]
      ? roleMap[rawSessionRole]
      : roleMap.SUPER_ADMIN;

  const todayStr = useMemo(() => formatLocalDateISO(new Date()), []);
  const currentMonthKey = useMemo(() => todayStr.slice(0, 7), [todayStr]);
  const [overviewRevenueScope, setOverviewRevenueScope] = useState<'ALL' | 'MONTH'>('ALL');

  const getTierDisplayName = (tier: ServiceTier) =>
    tier === 'BASIC' ? tr('admin.tierBasic') : tr('admin.tierEnterprise');

  const getPlanDisplayName = (plan: SubscriptionPlan) =>
    formatPackageDurationLabel(planKeyToDuration(plan), adminLang);

  const logAction = (action: string, details: string) => {
    recordAdminAction(
      action,
      details,
      adminUsername ? { username: adminUsername, fullName: adminName } : undefined
    );
    setAuditLogs(readAdminAuditLogs());
    broadcastPlatformSync();
  };

  const loadData = () => {
    const synced = syncUnifiedPlatformData();
    const devList = readInventoryDevices();
    setTenants(synced.tenants);
    setInvoices(synced.invoices);
    setDevices(devList);

    setSelectedTenant((prev) =>
      prev ? synced.tenants.find((t) => t.id === prev.id) || null : null
    );

    const linkedDeviceCountByTenant: Record<string, number> = {};
    devList.forEach((dev) => {
      if (!dev.tenantId) return;
      linkedDeviceCountByTenant[dev.tenantId] =
        (linkedDeviceCountByTenant[dev.tenantId] || 0) + 1;
    });

    const counts: Record<string, number> = {};
    synced.tenants.forEach((tenant) => {
      const tenantVehiclesRaw = localStorage.getItem(`sys_vehicles_${tenant.id}`);
      if (tenantVehiclesRaw) {
        try {
          const vList = JSON.parse(tenantVehiclesRaw);
          counts[tenant.id] = Array.isArray(vList) ? vList.length : 0;
        } catch {
          counts[tenant.id] = 0;
        }
      } else {
        const fallbackCount = hasRealCoreToken()
          ? 0
          : tenant.id === 'COMPANY_A'
            ? 5
            : tenant.id === 'COMPANY_B'
              ? 2
              : tenant.id === 'COMPANY_C'
                ? 1
                : 0;
        counts[tenant.id] = Math.max(
          fallbackCount,
          linkedDeviceCountByTenant[tenant.id] || 0
        );
      }
    });
    setVehicleCountMap(counts);
    setAuditLogs(readAdminAuditLogs());
    setAdminAccountsVersion((v) => v + 1);
  };

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      loadData();
    }, 0);
    const fetchBackendTenants = async () => {
      if (!hasRealCoreToken()) return;
      try {
        const snapshot = await syncPlatformDataFromBackend();
        if (snapshot) {
          setTenants(snapshot.tenants);
          setInvoices(snapshot.invoices);
          setBackendTenantMap(snapshot.backendTenantMap);
          setVehicleCountMap(snapshot.vehicleCountMap);
        }
      } catch {
        // fallback giữ nguyên dữ liệu local
      }
    };
    fetchBackendTenants();

    const handleSync = () => loadData();
    window.addEventListener(PLATFORM_SYNC_EVENT, handleSync);
    window.addEventListener(LEGACY_PLATFORM_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleSync);
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener(PLATFORM_SYNC_EVENT, handleSync);
      window.removeEventListener(LEGACY_PLATFORM_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, [activeSection]);

  const devicesByTenant = useMemo(() => {
    const map: Record<string, LinkedInventoryDevice[]> = {};
    devices.forEach((d) => {
      if (!d.tenantId) return;
      if (!map[d.tenantId]) map[d.tenantId] = [];
      map[d.tenantId].push(d);
    });
    return map;
  }, [devices]);

  const persistAll = (nextTenants: TenantRecord[], nextInvoices: BillingInvoice[]) => {
    const synced = commitUnifiedPlatformData(nextTenants, nextInvoices);
    setTenants(synced.tenants);
    setInvoices(synced.invoices);
    broadcastPlatformSync();
  };

  const handleImpersonate = async (tenantId: string, tenantName: string) => {
    const targetTenant = tenants.find((t) => t.id === tenantId);
    const tenantCode = (targetTenant?.code || '').toUpperCase();
    const mappedBackendId =
      (tenantCode && backendTenantMap[tenantCode]?.id) ||
      (/^\d+$/.test(tenantId) ? Number(tenantId) : 0);

    // Dọn sạch mọi phiên doanh nghiệp cũ trước khi mở phiên xem hộ (tránh dính accessibleTenants / token cũ)
    clearTenantSession();

    const isLocalDev =
      typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);

    if (hasRealCoreToken()) {
      if (!mappedBackendId) {
        alert(
          adminLang === 'en'
            ? `Cannot impersonate "${tenantName}": missing Backend organization ID.`
            : `Không thể vào chế độ xem hộ "${tenantName}": chưa đồng bộ ID doanh nghiệp từ Backend.`
        );
        return;
      }
      try {
        const beRes = await coreAdminService.impersonate(mappedBackendId);
        const data = beRes?.data || beRes;
        if (!data?.token) {
          throw new Error('Backend không trả về JWT xem hộ (SUPER_ADMIN_VIEW).');
        }
        localStorage.setItem('token', data.token);
        localStorage.setItem('organizationId', String(data?.tenant?.id || mappedBackendId));
        localStorage.setItem('tenantCode', data?.tenant?.companyCode || tenantCode);
        localStorage.setItem(
          'username',
          sessionStorage.getItem('sys_core_username') || `superadmin_view_${tenantCode}`
        );
      } catch (err: unknown) {
        const errMsg = getErrorMessage(
          err,
          adminLang === 'en'
            ? 'Failed to start impersonation session from Backend.'
            : 'Không thể khởi tạo phiên xem hộ từ Backend.'
        );
        alert(errMsg);
        return;
      }
    } else if (isLocalDev) {
      localStorage.setItem('token', `dl_impersonate_${tenantId}_${generateTimestampToken()}`);
      if (tenantCode) localStorage.setItem('tenantCode', tenantCode);
      localStorage.setItem('username', sessionStorage.getItem('sys_core_username') || 'superadmin');
    } else {
      alert(
        adminLang === 'en'
          ? 'Core Admin session is invalid. Please sign in again.'
          : 'Phiên Core Admin không hợp lệ. Vui lòng đăng nhập lại.'
      );
      navigate('/overview/admin/login', { replace: true });
      return;
    }

    logAction(
      adminLang === 'en' ? 'ACCESS' : 'TRUY CẬP',
      adminLang === 'en'
        ? `Impersonated enterprise portal: ${tenantName}`
        : `Nhập vai quản trị vào hệ thống: ${tenantName}`
    );

    localStorage.setItem('isAdminImpersonating', 'true');
    localStorage.setItem('tenantId', tenantId);
    localStorage.setItem('tenantName', tenantName);
    localStorage.setItem('userRole', 'SUPER_ADMIN_VIEW');
    localStorage.setItem('accessibleTenants', JSON.stringify([]));
    broadcastPlatformSync();
    navigate('/overview');
  };

  const handleLogout = () => {
    setIsLogoutModalOpen(true);
  };

  const handleConfirmLogout = () => {
    setIsLogoutModalOpen(false);
    logAction(
      adminLang === 'en' ? 'LOGOUT' : 'ĐĂNG XUẤT',
      adminLang === 'en' ? 'Signed out of admin session' : 'Kết thúc phiên làm việc'
    );
    clearCoreAdminSession();
    if (localStorage.getItem('isAdminImpersonating') === 'true') {
      clearTenantSession();
    }
    navigate('/overview/admin/login', { replace: true });
  };

  const metrics = useMemo(() => {
    const base = computeUnifiedPlatformMetrics(
      tenants,
      invoices,
      vehicleCountMap,
      devices
    );
    const expiring15Days = tenants.filter((t) => {
      const days = getRemainingDays(t.expiresAt);
      return t.status === 'ACTIVE' && days >= 0 && days <= 15;
    }).length;

    return {
      total: base.totalTenants,
      active: base.activeCount,
      suspended: base.suspendedCount,
      expiringSoon: base.expiringSoonCount,
      expiring15Days,
      partialCount: base.partialCount,
      totalRegisteredVehicles: base.totalVehicles,
      totalActivePackageRevenue: base.totalPackageValue,
      count6M: base.count6M,
      count12M: base.count12M,
      linkedDevicesCount: devices.filter((d) => Boolean(d.tenantId)).length,
      activeLinkedDevicesCount: base.inUseDevices
    };
  }, [tenants, invoices, vehicleCountMap, devices]);

  const currentMonthRevenueDetails = useMemo(() => {
    const allInvoiceItems =
      invoices.length > 0
        ? invoices
        : tenants.map((t) => {
          const safeTier: ServiceTier = t.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE';
          const total =
            t.packagePrice || getTierPlanPrice(safeTier, t.plan);
          const paid =
            typeof t.paidAmount === 'number'
              ? t.paidAmount
              : t.status === 'SUSPENDED'
                ? 0
                : total;
          return {
            id: `fallback-${t.id}`,
            invoiceCode: t.code,
            tenantId: t.id,
            tenantName: t.name,
            tenantCode: t.code,
            tier: safeTier,
            tierName: SERVICE_TIERS[safeTier].label,
            packageId: PACKAGE_CONFIGS[t.plan].packageId,
            packageName: PACKAGE_CONFIGS[t.plan].label,
            duration: PACKAGE_CONFIGS[t.plan].durationMonths,
            totalAmount: total,
            paidAmount: Math.min(total, Math.max(0, paid)),
            startDate: t.activatedAt || todayStr,
            endDate: t.expiresAt || todayStr,
            dueDate: t.expiresAt || todayStr,
            paymentMethod: 'BANK_TRANSFER' as const,
            updatedAt: t.updatedAt || todayStr
          };
        });

    const sourceList =
      overviewRevenueScope === 'MONTH'
        ? allInvoiceItems.filter((inv) => {
            const dateRef = inv.startDate || inv.updatedAt || '';
            return dateRef.startsWith(currentMonthKey);
          })
        : allInvoiceItems;

    const totalBooked = sourceList.reduce(
      (sum, item) => sum + Math.max(0, Number(item.totalAmount) || 0),
      0
    );
    const totalCollected = sourceList.reduce((sum, item) => {
      const total = Math.max(0, Number(item.totalAmount) || 0);
      const paid = Math.min(total, Math.max(0, Number(item.paidAmount) || 0));
      return sum + paid;
    }, 0);
    const totalPending = Math.max(0, totalBooked - totalCollected);

    return {
      monthLabel: `${currentMonthKey.split('-')[1]}/${currentMonthKey.split('-')[0]}`,
      items: sourceList,
      totalBooked,
      totalCollected,
      totalPending
    };
  }, [invoices, tenants, currentMonthKey, todayStr, overviewRevenueScope]);

  const filteredTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((t) => {
      const lifecycle = getEffectiveLifecycle(t);
      const days = getRemainingDays(t.expiresAt);

      if (statusFilter === 'EXPIRING') {
        if (!(t.status === 'ACTIVE' && days >= 0 && days <= EXPIRING_SOON_DAYS)) {
          return false;
        }
      } else if (statusFilter === 'PARTIAL') {
        if (lifecycle !== 'PARTIAL_PAID') return false;
      } else if (statusFilter === 'SUSPENDED') {
        if (t.status !== 'SUSPENDED') return false;
      } else if (statusFilter === 'ACTIVE') {
        if (t.status !== 'ACTIVE') return false;
      }

      if (planFilter !== 'ALL' && t.plan !== planFilter) {
        return false;
      }

      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.code.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.phone.includes(q) ||
        t.address.toLowerCase().includes(q)
      );
    });
  }, [tenants, searchQuery, statusFilter, planFilter]);

  const adminAccountsMap = useMemo(() => {
    try {
      const list = getAdminAccounts();
      const map: Record<
        string,
        { fullName: string; username: string; email: string; role: AdminRole }
      > = {};
      list.forEach((acc) => {
        map[acc.fullName.trim().toLowerCase()] = acc;
        map[acc.username.trim().toLowerCase()] = acc;
      });
      return map;
    } catch {
      return {};
    }
  }, [isHistoryModalOpen, adminAccountsVersion]);

  const formatAuditAdminLabel = (log: AdminAuditLog): string => {
    const rawAdmin = cleanAdminDisplayName(log.admin || adminName || '');
    if (!rawAdmin) return adminName;
    const matched = adminAccountsMap[rawAdmin.toLowerCase()];
    if (matched) {
      return cleanAdminDisplayName(matched.fullName) || matched.username;
    }
    return rawAdmin;
  };

  const uniqueAuditAdmins = useMemo(() => {
    const set = new Set<string>();
    try {
      getAdminAccounts().forEach((acc) => {
        const clean = cleanAdminDisplayName(acc.fullName) || acc.username;
        if (clean) set.add(clean);
      });
    } catch {
      // Giữ lại danh sách từ lịch sử nếu không đọc được tài khoản
    }
    auditLogs.forEach((log) => {
      const label = formatAuditAdminLabel(log);
      if (label) set.add(label);
    });
    return Array.from(set);
  }, [auditLogs, adminAccountsMap, isHistoryModalOpen, adminAccountsVersion]);

  // Bảng lịch sử chính chỉ hiển thị các lần đăng nhập và đăng xuất.
  const sessionLogs = auditLogs.filter(
    (log) => isLoginAction(log.action) || isLogoutAction(log.action)
  );
  const uniqueAuditActions = Array.from(
    new Set(sessionLogs.map((log) => log.action).filter(Boolean))
  );
  const filteredAuditLogs = sessionLogs.filter(
    (log) =>
      (auditAdminFilter === 'ALL' || formatAuditAdminLabel(log) === auditAdminFilter) &&
      (!auditDateFilter || auditDate(log) === auditDateFilter) &&
      (auditActionFilter === 'ALL' || log.action === auditActionFilter)
  );
  const accountActivity = (log: AdminAuditLog) =>
    auditLogs.filter((item) =>
      log.username && item.username
        ? item.username === log.username
        : Boolean(log.admin && item.admin === log.admin)
    );

  const openHistoryModal = () => {
    loadData();
    setAuditAdminFilter('ALL');
    setAuditDateFilter('');
    setAuditActionFilter('ALL');
    setExpandedSessionId(null);
    setIsHistoryModalOpen(true);
  };

  const openCreateModal = () => {
    setEditingTenant(null);
    setFormError('');
    setFormValues({
      name: '',
      code: `CTY${Math.floor(100 + Math.random() * 900)}`,
      ownerName: '',
      phone: '',
      email: '',
      address: '',
      tier: 'ENTERPRISE',
      plan: 'PKG_6M',
      activatedAt: todayStr,
      expiresAt: addMonthsISO(todayStr, 6),
      paidAmount: String(getTierPlanPrice('ENTERPRISE', 'PKG_6M')),
      remainingDueDate: addDaysISO(todayStr, 14),
      contractImage: '',
      notes: '',
      adminGmail: '',
      adminUsername: '',
      adminPassword: ''
    });
    setIsFormModalOpen(true);
  };

  const openEditModal = (tenant: TenantRecord) => {
    const currentTier: ServiceTier = tenant.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE';
    const currentPrice =
      tenant.packagePrice || getTierPlanPrice(currentTier, tenant.plan);
    const currentPaid =
      typeof tenant.paidAmount === 'number'
        ? Math.min(currentPrice, tenant.paidAmount)
        : tenant.status === 'SUSPENDED'
          ? 0
          : currentPrice;

    setEditingTenant(tenant);
    setFormError('');
    setFormValues({
      name: tenant.name,
      code: tenant.code,
      ownerName: tenant.ownerName,
      phone: tenant.phone,
      email: tenant.email || '',
      address: tenant.address,
      tier: currentTier,
      plan: tenant.plan,
      activatedAt: tenant.activatedAt,
      expiresAt: tenant.expiresAt,
      paidAmount: String(currentPaid),
      remainingDueDate: tenant.remainingDueDate || addDaysISO(todayStr, 14),
      contractImage: '',
      notes: tenant.notes || '',
      adminGmail: '',
      adminUsername: '',
      adminPassword: ''
    });
    setIsFormModalOpen(true);
  };

  const handleSelectPlanInForm = (newPlan: SubscriptionPlan) => {
    const cfg = PACKAGE_CONFIGS[newPlan];
    setFormValues((prev) => {
      const prevNum = Number(prev.paidAmount.replace(/[^0-9]/g, '')) || 0;
      const oldPrice = getTierPlanPrice(prev.tier, prev.plan);
      const nextPrice = getTierPlanPrice(prev.tier, newPlan);
      const nextPaid =
        prevNum === oldPrice || prevNum === 0 ? String(nextPrice) : prev.paidAmount;
      return {
        ...prev,
        plan: newPlan,
        expiresAt: addMonthsISO(prev.activatedAt, cfg.durationMonths),
        paidAmount: nextPaid
      };
    });
  };

  const handleSelectTierInForm = (newTier: ServiceTier) => {
    setFormValues((prev) => {
      const prevNum = Number(prev.paidAmount.replace(/[^0-9]/g, '')) || 0;
      const oldPrice = getTierPlanPrice(prev.tier, prev.plan);
      const nextPrice = getTierPlanPrice(newTier, prev.plan);
      const nextPaid =
        prevNum === oldPrice || prevNum === 0 ? String(nextPrice) : prev.paidAmount;
      return {
        ...prev,
        tier: newTier,
        paidAmount: nextPaid
      };
    });
  };

  const handleFormContractImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageToDataURL(file);
    setFormValues((prev) => ({ ...prev, contractImage: compressed }));
    if (formError) setFormError('');
  };

  const resolveBackendTenantId = (tenant: TenantRecord): number => {
    const codeU = (tenant.code || '').trim().toUpperCase();
    if (codeU && backendTenantMap[codeU]?.id) return backendTenantMap[codeU].id;
    const orgMatch = /^ORG_(\d+)$/.exec(tenant.id);
    if (orgMatch) return Number(orgMatch[1]);
    if (/^\d+$/.test(tenant.id)) return Number(tenant.id);
    return 0;
  };

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formValues.name.trim();
    const cleanCode = formValues.code.trim().toUpperCase();
    const cleanOwner = formValues.ownerName.trim();
    const cleanPhone = formValues.phone.replace(/\D/g, '');
    const cleanAddress = formValues.address.trim();
    const cleanAdminGmail = formValues.adminGmail.trim().toLowerCase();
    const cleanAdminUsername = formValues.adminUsername.trim().toLowerCase();
    const cleanAdminPassword = formValues.adminPassword;

    if (cleanName.length < 2) {
      setFormError(
        adminLang === 'en'
          ? 'Please enter an enterprise name (at least 2 characters).'
          : 'Vui lòng nhập tên doanh nghiệp, tối thiểu 2 ký tự.'
      );
      return;
    }
    if (!CODE_REGEX.test(cleanCode)) {
      setFormError(
        adminLang === 'en'
          ? 'Enterprise code must be 4–12 uppercase letters or numbers, e.g. CTYA26.'
          : 'Mã doanh nghiệp phải gồm 4–12 ký tự chữ in hoa hoặc số, ví dụ CTYA26.'
      );
      return;
    }
    const isDuplicateCode = tenants.some(
      (t) => t.code.toUpperCase() === cleanCode && t.id !== editingTenant?.id
    );
    if (isDuplicateCode) {
      setFormError(
        adminLang === 'en'
          ? `Enterprise code "${cleanCode}" already exists.`
          : `Mã doanh nghiệp "${cleanCode}" đã tồn tại trên hệ thống.`
      );
      return;
    }
    if (cleanOwner.length < 2) {
      setFormError(
        adminLang === 'en'
          ? 'Please enter the owner or legal representative name.'
          : 'Vui lòng nhập tên chủ doanh nghiệp / người đại diện.'
      );
      return;
    }
    if (cleanPhone && !PHONE_REGEX.test(cleanPhone)) {
      setFormError(
        adminLang === 'en'
          ? 'Phone number must be 10 digits starting with 0.'
          : 'Số điện thoại liên hệ phải gồm đúng 10 chữ số và bắt đầu bằng số 0.'
      );
      return;
    }
    if (
      formValues.activatedAt &&
      formValues.expiresAt &&
      formValues.expiresAt < formValues.activatedAt
    ) {
      setFormError(
        adminLang === 'en'
          ? 'Expiration date cannot be earlier than activation date.'
          : 'Ngày hết hạn gói dịch vụ không được trước ngày kích hoạt.'
      );
      return;
    }

    const pkgCfg = PACKAGE_CONFIGS[formValues.plan];
    const pkgPrice = getTierPlanPrice(formValues.tier, formValues.plan);
    const rawPaidNum = Number(formValues.paidAmount.replace(/[^0-9]/g, ''));
    if (Number.isNaN(rawPaidNum) || rawPaidNum < 0) {
      setFormError(
        adminLang === 'en' ? 'Invalid paid amount.' : 'Số tiền đã thu không hợp lệ.'
      );
      return;
    }
    if (rawPaidNum > pkgPrice) {
      setFormError(
        adminLang === 'en'
          ? `Paid amount cannot exceed plan total (${pkgPrice.toLocaleString('vi-VN')} ₫).`
          : `Số tiền đã thu không được vượt quá giá trọn gói (${pkgPrice.toLocaleString('vi-VN')} ₫).`
      );
      return;
    }

    const remainingAmount = Math.max(0, pkgPrice - rawPaidNum);
    const isPartial = rawPaidNum > 0 && remainingAmount > 0;
    if (isPartial) {
      const dueErr = validatePartialDueDate(
        formValues.remainingDueDate,
        formValues.expiresAt,
        todayStr,
        adminLang
      );
      if (dueErr) {
        setFormError(dueErr);
        return;
      }
    }

    if (!editingTenant && !formValues.contractImage) {
      setFormError(
        adminLang === 'en'
          ? 'Please upload a contract proof image for verification.'
          : 'Vui lòng tải lên ảnh minh chứng hợp đồng để lưu hồ sơ đối soát.'
      );
      return;
    }

    const tierOpt = SERVICE_TIERS[formValues.tier];
    const monthlyEquivalent = Math.round(pkgPrice / pkgCfg.durationMonths);
    const currentInvoices = syncUnifiedPlatformData().invoices;
    const nowIso = new Date().toISOString();
    const resolvedRemainingDue = isPartial ? formValues.remainingDueDate : undefined;

    if (editingTenant) {
      if (hasRealCoreToken()) {
        const beId = resolveBackendTenantId(editingTenant);
        if (beId) {
          try {
            const bePlan =
              formValues.tier === 'ENTERPRISE'
                ? 'ENTERPRISE'
                : formValues.tier === 'BASIC'
                  ? 'STARTER'
                  : 'PRO';
            await coreAdminService.updateTenant(beId, {
              name: cleanName,
              companyCode: cleanCode,
              contactEmail: formValues.email.trim() || undefined,
              contactPhone: cleanPhone || undefined,
              address: cleanAddress || undefined,
              plan: bePlan,
              planExpiresAt: formValues.expiresAt || undefined,
            });
            if (cleanCode !== editingTenant.code.toUpperCase()) {
              setBackendTenantMap((prev) => {
                const next = { ...prev };
                const prevEntry = next[editingTenant.code.toUpperCase()];
                delete next[editingTenant.code.toUpperCase()];
                next[cleanCode] = prevEntry || { id: beId, totalVehicles: 0 };
                return next;
              });
            }
          } catch (beErr: unknown) {
            setFormError(
              getErrorMessage(
                beErr,
                adminLang === 'en'
                  ? 'Failed to update enterprise on server.'
                  : 'Không thể cập nhật thông tin doanh nghiệp trên máy chủ.'
              )
            );
            return;
          }
        }
      }

      const nextHistory: ContractEvidenceItem[] = [
        ...(editingTenant.evidenceHistory || [])
      ];
      if (formValues.contractImage) {
        nextHistory.unshift({
          id: `ev-${generateTimestampToken()}`,
          type: 'INITIAL',
          title: 'Bổ sung minh chứng hợp đồng',
          tierLabel: tierOpt.label,
          packageName: pkgCfg.label,
          amount: pkgPrice,
          startDate: formValues.activatedAt,
          endDate: formValues.expiresAt,
          imageUrl: formValues.contractImage,
          uploadedAt: nowIso
        });
      }

      const updatedTenants = tenants.map((t) =>
        t.id === editingTenant.id
          ? {
            ...t,
            name: cleanName,
            code: cleanCode,
            ownerName: cleanOwner,
            phone: cleanPhone,
            email: formValues.email.trim(),
            address: cleanAddress || tr('admin.unassigned'),
            status: t.status,
            paidAmount: rawPaidNum,
            remainingAmount,
            remainingDueDate: resolvedRemainingDue,
            tier: formValues.tier,
            plan: formValues.plan,
            packagePrice: pkgPrice,
            monthlyFee: monthlyEquivalent,
            activatedAt: formValues.activatedAt,
            expiresAt: formValues.expiresAt,
            evidenceHistory: nextHistory,
            notes: formValues.notes.trim(),
            updatedAt: nowIso
          }
          : t
      );

      const matchingInvs = currentInvoices.filter(
        (inv) =>
          inv.tenantId === editingTenant.id ||
          inv.tenantCode.toUpperCase() === editingTenant.code.toUpperCase()
      );
      const latestInvId =
        matchingInvs.length > 0
          ? matchingInvs.reduce((a, b) =>
            `${b.endDate}__${b.updatedAt}` >= `${a.endDate}__${a.updatedAt}` ? b : a
          ).id
          : null;

      const updatedInvoices: BillingInvoice[] = currentInvoices.map((inv) => {
        if (inv.id !== latestInvId) return inv;
        return {
          ...inv,
          tenantName: cleanName,
          tenantCode: cleanCode,
          tier: formValues.tier,
          tierName: tierOpt.label,
          packageId: pkgCfg.packageId,
          packageName: pkgCfg.label,
          duration: pkgCfg.durationMonths,
          totalAmount: pkgPrice,
          paidAmount: rawPaidNum,
          remainingDueDate: resolvedRemainingDue,
          startDate: formValues.activatedAt,
          endDate: formValues.expiresAt,
          proofImage: formValues.contractImage || inv.proofImage,
          updatedAt: nowIso
        };
      });

      persistAll(updatedTenants, updatedInvoices);
      logAction(
        adminLang === 'en' ? 'UPDATE' : 'CẬP NHẬT',
        `Cập nhật doanh nghiệp: ${cleanName} • Mã: ${cleanCode} • Hạng ${tierOpt.label} (${pkgCfg.label}) • Đã thu ${rawPaidNum.toLocaleString('vi-VN')} ₫ / ${pkgPrice.toLocaleString('vi-VN')} ₫`
      );
    } else {
      const hasAnyAdminInput = Boolean(
        cleanAdminGmail || cleanAdminUsername || cleanAdminPassword
      );
      if (hasAnyAdminInput) {
        if (!cleanAdminGmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanAdminGmail)) {
          setFormError(
            adminLang === 'en'
              ? 'Please enter a valid Gmail address for the company Admin account.'
              : 'Vui lòng nhập Gmail hợp lệ cho tài khoản Admin của công ty.'
          );
          return;
        }
        if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(cleanAdminUsername)) {
          setFormError(
            adminLang === 'en'
              ? 'Admin username must be 3–50 characters (letters, numbers, ., _, -).'
              : 'Tên đăng nhập Admin phải từ 3–50 ký tự (chữ, số, ., _, -).'
          );
          return;
        }
        if (!cleanAdminPassword || cleanAdminPassword.length < 6) {
          setFormError(
            adminLang === 'en'
              ? 'Admin password must be at least 6 characters.'
              : 'Mật khẩu tài khoản Admin phải có tối thiểu 6 ký tự.'
          );
          return;
        }
      }

      let createdBackendId: number | undefined;
      let newId = `COMPANY_${generateTimestampToken()}`;
      if (hasRealCoreToken()) {
        try {
          const bePlan = formValues.tier === 'BASIC' ? 'STARTER' : 'ENTERPRISE';
          const beCreated = await coreAdminService.createTenant({
            name: cleanName,
            companyCode: cleanCode,
            contactEmail: formValues.email.trim() || cleanAdminGmail || undefined,
            contactPhone: cleanPhone || undefined,
            address: cleanAddress || undefined,
            tier: formValues.tier,
            plan: bePlan,
            planExpiresAt: formValues.expiresAt,
            totalAmount: pkgPrice,
            paidAmount: rawPaidNum,
            ...(hasAnyAdminInput
              ? {
                  adminUsername: cleanAdminUsername,
                  adminPassword: cleanAdminPassword,
                  adminFullName: cleanOwner || cleanAdminUsername,
                }
              : {}),
          });
          const createdOrg = beCreated?.data || beCreated;
          if (createdOrg?.id) {
            createdBackendId = Number(createdOrg.id);
            newId = `ORG_${createdBackendId}`;
          }
        } catch (beErr: unknown) {
          setFormError(
            getErrorMessage(
              beErr,
              adminLang === 'en'
                ? 'Failed to create organization on server.'
                : 'Không thể khởi tạo doanh nghiệp trên máy chủ.'
            )
          );
          return;
        }
      }
      const initialEvidence: ContractEvidenceItem = {
        id: `ev-${generateTimestampToken()}`,
        type: 'INITIAL',
        title: 'Hợp đồng đăng ký mới',
        tierLabel: tierOpt.label,
        packageName: pkgCfg.label,
        amount: pkgPrice,
        startDate: formValues.activatedAt,
        endDate: formValues.expiresAt,
        imageUrl: formValues.contractImage,
        uploadedAt: nowIso
      };

      const newTenant: TenantRecord = {
        id: newId,
        name: cleanName,
        code: cleanCode,
        ownerName: cleanOwner || (hasRealCoreToken() ? 'Chưa khởi tạo' : ''),
        phone: cleanPhone,
        email: formValues.email.trim() || cleanAdminGmail,
        address: cleanAddress || tr('admin.unassigned'),
        status: 'ACTIVE',
        paidAmount: rawPaidNum,
        remainingAmount,
        remainingDueDate: resolvedRemainingDue,
        tier: formValues.tier,
        plan: formValues.plan,
        packagePrice: pkgPrice,
        monthlyFee: monthlyEquivalent,
        activatedAt: formValues.activatedAt,
        expiresAt: formValues.expiresAt,
        evidenceHistory: [initialEvidence],
        notes: formValues.notes.trim(),
        updatedAt: nowIso
      };

      const newInvoice: BillingInvoice = {
        id: `inv-${generateTimestampToken()}`,
        invoiceCode: `INV-2026-${String(currentInvoices.length + 1).padStart(3, '0')}`,
        tenantId: newId,
        tenantName: cleanName,
        tenantCode: cleanCode,
        tier: formValues.tier,
        tierName: tierOpt.label,
        packageId: pkgCfg.packageId,
        packageName: pkgCfg.label,
        duration: pkgCfg.durationMonths,
        totalAmount: pkgPrice,
        paidAmount: rawPaidNum,
        remainingDueDate: resolvedRemainingDue,
        startDate: formValues.activatedAt,
        endDate: formValues.expiresAt,
        dueDate: addDaysISO(formValues.activatedAt, 7),
        paymentMethod: 'BANK_TRANSFER',
        proofImage: formValues.contractImage,
        note: `Hợp đồng mới hạng ${tierOpt.label} (${pkgCfg.label})`,
        updatedAt: nowIso
      };

      // Chỉ lưu tạm tài khoản Admin cục bộ sys_accounts khi chạy chế độ offline và có nhập thông tin Admin
      if (!hasRealCoreToken() && hasAnyAdminInput) {
        try {
          const existingAccounts = JSON.parse(localStorage.getItem('sys_accounts') || '[]');
          const passwordHash = btoa(unescape(encodeURIComponent(cleanAdminPassword)));
          const adminAccount = {
            id: `ACC-${generateTimestampToken().toString().slice(-6)}`,
            tenantId: newId,
            username: cleanAdminUsername,
            fullName: cleanOwner || cleanAdminUsername,
            email: cleanAdminGmail,
            password: cleanAdminPassword,
            passwordHash,
            role: 'TENANT_ADMIN',
            status: 'ACTIVE',
            createdAt: new Date().toISOString().slice(0, 10)
          };
          localStorage.setItem('sys_accounts', JSON.stringify([adminAccount, ...existingAccounts]));
        } catch {
          // Bỏ qua lỗi parse localStorage nếu có
        }
      }

      persistAll([...tenants, newTenant], [newInvoice, ...currentInvoices]);
      if (createdBackendId) {
        setBackendTenantMap((prev) => ({
          ...prev,
          [cleanCode]: { id: createdBackendId!, totalVehicles: 0 },
        }));
      }
      setVehicleCountMap((prev) => ({ ...prev, [newId]: 0 }));
      logAction(
        adminLang === 'en' ? 'CREATE' : 'THÊM MỚI',
        `Tạo doanh nghiệp: ${cleanName} • Mã: ${cleanCode} • ${
          hasAnyAdminInput ? `Admin: ${cleanAdminUsername} (${cleanAdminGmail})` : 'Khởi tạo trắng (0 tài khoản)'
        } • Hạng ${tierOpt.label} (${pkgCfg.label}) • Đã thu ${rawPaidNum.toLocaleString('vi-VN')} ₫ / ${pkgPrice.toLocaleString('vi-VN')} ₫`
      );
    }

    setIsFormModalOpen(false);
  };

  const handleQuickStatusChange = async (
    tenant: TenantRecord,
    nextStatus: TenantStatus
  ) => {
    if (hasRealCoreToken()) {
      const beId = resolveBackendTenantId(tenant);
      if (beId) {
        try {
          await coreAdminService.updateTenant(beId, { status: nextStatus });
        } catch (beErr: unknown) {
          alert(getErrorMessage(beErr, 'Không thể cập nhật trạng thái doanh nghiệp trên máy chủ.'));
          return;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const updatedTenants = tenants.map((t) =>
      t.id === tenant.id ? { ...t, status: nextStatus, updatedAt: nowIso } : t
    );
    const currentInvoices = syncUnifiedPlatformData().invoices.map((inv) =>
      inv.tenantId === tenant.id ||
        inv.tenantCode.toUpperCase() === tenant.code.toUpperCase()
        ? { ...inv, updatedAt: nowIso }
        : inv
    );
    persistAll(updatedTenants, currentInvoices);
    logAction(
      adminLang === 'en' ? 'STATUS' : 'TRẠNG THÁI',
      `Chuyển ${tenant.name} • ${tenant.code} sang ${nextStatus === 'ACTIVE' ? tr('admin.statusActive') : tr('admin.statusSuspended')
      }`
    );
  };

  const handleSettleRemaining = async (tenant: TenantRecord) => {
    const remaining = Math.max(0, tenant.remainingAmount ?? 0);
    if (remaining <= 0) return;

    try {
      const ok = await settleTenantRemainingBalance(tenant.id);
      if (ok) {
        loadData();
        broadcastPlatformSync();
        logAction(
          adminLang === 'en' ? 'PAYMENT' : 'THU TIỀN',
          `Thu đủ phần còn lại ${remaining.toLocaleString('vi-VN')} ₫ cho ${tenant.name} • ${tenant.code}`
        );
      }
    } catch (beErr: unknown) {
      alert(getErrorMessage(beErr, 'Không thể quyết toán công nợ trên máy chủ.'));
    }
  };

  const handleDeleteTenant = async (tenant: TenantRecord) => {
    const linked = devicesByTenant[tenant.id] || [];
    const confirmMsg =
      adminLang === 'en'
        ? linked.length > 0
          ? `Enterprise "${tenant.name}" (${tenant.code}) has ${linked.length} linked device(s). Delete enterprise, related invoices, and release devices to stock?`
          : `Delete enterprise "${tenant.name}" (${tenant.code}) and related rental invoices?`
        : linked.length > 0
          ? `Doanh nghiệp "${tenant.name}" • Mã ${tenant.code} đang liên kết ${linked.length} thiết bị Camera/Định vị GPS. Xác nhận xóa doanh nghiệp, các phiếu công nợ liên quan và tháo liên kết các thiết bị về Tồn kho?`
          : `Xác nhận xóa doanh nghiệp "${tenant.name}" • Mã ${tenant.code} và các phiếu gói thuê liên quan khỏi hệ thống?`;

    if (!window.confirm(confirmMsg)) return;

    if (hasRealCoreToken()) {
      const beId = resolveBackendTenantId(tenant);
      if (beId) {
        try {
          await coreAdminService.deleteTenant(beId);
        } catch (beErr: unknown) {
          alert(getErrorMessage(beErr, 'Không thể xóa doanh nghiệp trên máy chủ.'));
          return;
        }
      }
    }

    if (linked.length > 0) {
      const currentInventory = readInventoryDevices();
      const updatedInventory = currentInventory.map((d) =>
        d.tenantId === tenant.id
          ? {
            ...d,
            tenantId: '',
            vehicle: '',
            status:
              d.status === 'Đang sử dụng' || d.status === 'Đang lắp đặt'
                ? 'Tồn kho'
                : d.status,
            history: [
              {
                time: new Date().toISOString(),
                detail: `Tự động tháo liên kết do xóa doanh nghiệp ${tenant.name}`
              },
              ...(Array.isArray(d.history) ? d.history : [])
            ]
          }
          : d
      );
      localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(updatedInventory));
      setDevices(updatedInventory);
    }

    const currentInvoices = syncUnifiedPlatformData().invoices;
    const nextInvoices = currentInvoices.filter(
      (i) =>
        i.tenantId !== tenant.id &&
        i.tenantCode.toUpperCase() !== tenant.code.toUpperCase()
    );
    const nextTenants = tenants.filter((t) => t.id !== tenant.id);

    persistAll(nextTenants, nextInvoices);
    logAction(
      adminLang === 'en' ? 'DELETE' : 'XÓA',
      `Xóa doanh nghiệp: ${tenant.name} • Mã: ${tenant.code}`
    );
  };

  const renderStatusBadge = (tenant: TenantRecord) => {
    const lifecycle = getEffectiveLifecycle(tenant);
    const remainingDebt = Math.max(0, tenant.remainingAmount ?? 0);
    const advanceNext = Math.max(0, tenant.advanceNextCycleAmount ?? 0);
    const days = getRemainingDays(tenant.expiresAt);
    const isExpiringSoon =
      tenant.status === 'ACTIVE' && days >= 0 && days <= EXPIRING_SOON_DAYS;

    const countdownLabel =
      days === 0
        ? tr('admin.statusToday')
        : tr('admin.statusDaysLeft', { days: Math.max(0, days) });

    if (lifecycle === 'SUSPENDED') {
      return (
        <div className="inline-flex flex-col items-start gap-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-800">
            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
            {tr('admin.statusSuspended')}
          </span>
          {advanceNext > 0 && (
            <span className="text-[10px] font-medium text-sky-700 tabular-nums">
              {adminLang === 'en' ? 'Paid ahead next cycle' : 'Đã trả trước kỳ sau'}:{' '}
              {advanceNext.toLocaleString('vi-VN')} ₫
            </span>
          )}
        </div>
      );
    }

    if (lifecycle === 'PARTIAL_PAID') {
      return (
        <div className="inline-flex flex-col items-start gap-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            {tr('admin.statusActive')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
            <Wallet className="w-3 h-3 text-amber-600" />
            {tr('admin.statusPartial')} · {remainingDebt.toLocaleString('vi-VN')} ₫
          </span>
          {isExpiringSoon && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800 tabular-nums">
              <Clock className="w-3 h-3 text-sky-600" />
              {countdownLabel}
            </span>
          )}
          {tenant.remainingDueDate && (
            <span className="text-[10px] font-medium text-amber-700 tabular-nums">
              {adminLang === 'en' ? 'Due full' : 'Hẹn trả đủ'}: {formatDateVN(tenant.remainingDueDate)}
            </span>
          )}
        </div>
      );
    }

    if (lifecycle === 'EXPIRING_SOON' || isExpiringSoon) {
      return (
        <div className="inline-flex flex-col items-start gap-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            {tr('admin.statusActive')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800 tabular-nums">
            <Clock className="w-3 h-3 text-sky-600" />
            {countdownLabel}
          </span>
          {advanceNext > 0 && (
            <span className="text-[10px] font-medium text-emerald-700 tabular-nums">
              {adminLang === 'en' ? 'Paid ahead next cycle' : 'Đã trả trước kỳ sau'}:{' '}
              {advanceNext.toLocaleString('vi-VN')} ₫
            </span>
          )}
        </div>
      );
    }

    return (
      <div className="inline-flex flex-col items-start gap-1">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          {tr('admin.statusActive')}
        </span>
        {advanceNext > 0 && (
          <span className="text-[10px] font-medium text-emerald-700 tabular-nums">
            {adminLang === 'en' ? 'Paid ahead next cycle' : 'Đã trả trước kỳ sau'}:{' '}
            {advanceNext.toLocaleString('vi-VN')} ₫
          </span>
        )}
      </div>
    );
  };

  const inputClass =
    'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 focus:outline-none transition-shadow';

  const currentPageTitle =
    activeSection === 'overview'
      ? tr('admin.overviewMenu')
      : activeSection === 'billing'
        ? tr('admin.tabBilling')
        : activeSection === 'dashboard'
          ? tr('admin.tabDashboard')
          : activeSection === 'accounts'
            ? tr('admin.accountsMenu')
            : activeSection === 'devices'
              ? tr('admin.devicesMenu')
              : tr('admin.tabTenants');

  const currentPageSubtitle =
    activeSection === 'overview'
      ? adminLang === 'en'
        ? 'Monitor enterprises, fleet scale, billing health and platform revenue in real time.'
        : 'Giám sát doanh nghiệp, quy mô đội xe, tình trạng gói thuê và doanh thu toàn hệ thống.'
      : activeSection === 'billing'
        ? adminLang === 'en'
          ? 'Manage 6-month / 12-month rental subscriptions, payment status and overdue receivables.'
          : 'Quản lý gói thuê 6 tháng / 12 tháng, đối soát công nợ và trạng thái thanh toán.'
        : activeSection === 'dashboard'
          ? adminLang === 'en'
            ? 'Analyze platform revenue trends, subscription tier mix and enterprise growth.'
            : 'Phân tích tăng trưởng doanh thu, cơ cấu gói dịch vụ và hiệu quả thu hồi công nợ.'
          : activeSection === 'accounts'
            ? adminLang === 'en'
              ? 'Manage system administrator and enterprise access accounts across DriveLinker Core.'
              : 'Quản trị tài khoản truy cập nền tảng và phân quyền người dùng doanh nghiệp.'
            : activeSection === 'devices'
              ? adminLang === 'en'
                ? 'Track AI DMS cameras, GPS trackers, stock inventory and tenant vehicle links.'
                : 'Theo dõi tồn kho thiết bị Camera AI, định vị GPS và liên kết phương tiện doanh nghiệp.'
              : adminLang === 'en'
                ? 'Manage registered transport enterprises, service plans and direct impersonation access.'
                : 'Quản lý danh sách doanh nghiệp vận tải, hạng gói dịch vụ và truy cập điều hành.';

  const adminNavItems = [
    {
      id: 'overview' as const,
      label: tr('admin.overviewMenu'),
      icon: LayoutGrid,
      hoverAnim: 'group-hover:rotate-12 group-hover:scale-110 group-hover:text-sky-400'
    },
    {
      id: 'tenants' as const,
      label: tr('admin.tabTenants'),
      icon: Building2,
      hoverAnim: 'group-hover:translate-x-0.5 group-hover:scale-110 group-hover:text-cyan-400'
    },
    {
      id: 'accounts' as const,
      label: tr('admin.accountsMenu'),
      icon: Users,
      hoverAnim: 'group-hover:-translate-y-0.5 group-hover:scale-110 group-hover:text-indigo-400'
    },
    {
      id: 'billing' as const,
      label: tr('admin.tabBilling'),
      icon: Receipt,
      hoverAnim: 'group-hover:scale-110 group-hover:rotate-6 group-hover:text-emerald-400'
    },
    {
      id: 'dashboard' as const,
      label: tr('admin.tabDashboard'),
      icon: BarChart3,
      hoverAnim: 'group-hover:scale-110 group-hover:text-amber-400'
    },
    {
      id: 'devices' as const,
      label: tr('admin.devicesMenu'),
      icon: Video,
      hoverAnim: 'group-hover:scale-110 group-hover:-rotate-6 group-hover:text-sky-400'
    }
  ];

  const adminInitials = adminName
    .trim()
    .split(/\s+/)
    .slice(-1)[0]?.[0]
    ?.toUpperCase() || 'A';

  return (
    <div className="flex h-dvh bg-[var(--dl-admin-page-bg)] text-slate-800 font-sans overflow-hidden relative">
      {/* Mobile Sidebar Drawer (< 1024px) */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-slate-900/60 backdrop-blur-[1px] flex"
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <aside
            className="w-72 max-w-[85vw] h-full bg-[var(--dl-admin-sidebar-bg)] text-[var(--dl-sidebar-text)] flex flex-col justify-between shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex-1 overflow-y-auto">
              <div className="h-16 flex items-center justify-between px-5 border-b border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('overview');
                    setIsMobileMenuOpen(false);
                  }}
                  className="flex items-center gap-2.5 cursor-pointer text-left"
                >
                  <div className="w-9 h-9 bg-gradient-to-tr from-[var(--dl-logo-from)] to-[var(--dl-logo-to)] rounded-xl flex items-center justify-center shadow-md shadow-sky-500/20 shrink-0">
                    <Truck className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <div className="text-white font-bold text-base leading-tight tracking-wide">
                      DriveLinker
                    </div>
                    <div className="text-[9px] text-slate-400 font-semibold tracking-widest uppercase">
                      Drive Safe - Arrive Alive
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  aria-label="Đóng menu"
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="py-5 px-3">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-3 px-3 flex items-center justify-between">
                  <span>MENU</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                </p>
                <nav className="space-y-1.5">
                  {adminNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={`mobile-nav-${item.id}`}
                        type="button"
                        onClick={() => {
                          setActiveSection(item.id);
                          setIsMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-medium transition-all relative overflow-hidden cursor-pointer ${
                          active
                            ? 'bg-gradient-to-r from-sky-500/20 via-sky-500/10 to-transparent text-sky-400 font-bold'
                            : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                        }`}
                      >
                        {active && (
                          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-6 bg-[#0EA5E9] rounded-r-full shadow-[0_0_10px_#0EA5E9]" />
                        )}
                        <span
                          className={`p-1.5 rounded-lg ${
                            active ? 'bg-sky-500/20 text-sky-400' : 'text-slate-400'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                        </span>
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>

            <div className="p-4 border-t border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  handleLogout();
                }}
                className="w-full flex items-center gap-3 px-4 py-3 text-slate-300 hover:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-colors font-medium text-sm cursor-pointer"
              >
                <LogOut className="w-5 h-5 shrink-0" />
                <span>{tr('nav.logout')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      <aside className="hidden lg:flex w-[var(--dl-sidebar-width,16.25rem)] bg-[var(--dl-admin-sidebar-bg)] text-[var(--dl-sidebar-text)] flex-col justify-between shrink-0 z-40">
        <div className="flex-1 overflow-auto overflow-x-hidden">
          <div className="h-16 flex items-center px-6 border-b border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSection('overview')}
              className="flex items-center gap-3 group cursor-pointer text-left"
            >
              <div className="w-9 h-9 bg-gradient-to-tr from-[var(--dl-logo-from)] to-[var(--dl-logo-to)] rounded-xl flex items-center justify-center shadow-md shadow-sky-500/20 transition-all duration-300 group-hover:scale-105 group-hover:shadow-sky-500/40 shrink-0">
                <Truck className="w-5 h-5 text-white transition-transform duration-300 group-hover:translate-x-0.5" />
              </div>
              {/* [SỬA NỘI DUNG THƯƠNG HIỆU & SLOGAN ADMIN] Đổi tên DriveLinker & slogan trên sidebar Admin */}
              <div className="min-w-0">
                <div className="text-white font-bold text-lg leading-tight tracking-wide truncate">
                  DriveLinker
                </div>
                <div className="text-[10px] text-slate-400 font-semibold tracking-widest uppercase truncate">
                  Drive Safe - Arrive Alive
                </div>
              </div>
            </button>
          </div>

          <div className="py-6 px-3">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-4 px-3 flex items-center justify-between">
              <span>MENU</span>
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            </p>

            <nav className="space-y-1.5">
              {adminNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={`group w-full flex items-center justify-between px-3.5 py-3 font-medium transition-all duration-300 rounded-xl relative overflow-hidden select-none cursor-pointer ${
                      active
                        ? 'bg-[var(--dl-menu-active-bg)] text-[var(--dl-menu-active-text)] font-bold shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-6 bg-[var(--dl-menu-active-bar)] rounded-r-full"
                        style={{ boxShadow: '0 0 10px var(--dl-menu-active-bar)' }}
                      />
                    )}
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`p-1.5 rounded-lg transition-all duration-300 shrink-0 ${
                          active
                            ? 'bg-[var(--dl-menu-active-bg)] text-[var(--dl-menu-active-text)]'
                            : 'text-slate-400 group-hover:text-white group-hover:bg-slate-800'
                        }`}
                      >
                        <Icon
                          className={`w-5 h-5 transition-transform duration-300 ease-out ${item.hoverAnim}`}
                        />
                      </div>
                      <span className="text-sm tracking-wide truncate">{item.label}</span>
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="p-4 flex flex-col gap-3 shrink-0 border-t border-slate-800/80">
          <button
            type="button"
            onClick={handleLogout}
            className="group w-full flex items-center gap-3 px-4 py-3 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-xl transition-all duration-300 font-medium text-sm border border-transparent hover:border-rose-500/20 cursor-pointer"
          >
            <div className="p-1 rounded-lg text-slate-400 group-hover:text-rose-400 transition-colors">
              <LogOut className="w-5 h-5 transition-transform duration-300 group-hover:-translate-x-1 group-hover:scale-110" />
            </div>
            <span>{tr('nav.logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Column: White Top Header + Scrollable #F8FAFC Workspace */}
      <div className="flex-1 flex flex-col h-dvh min-w-0 overflow-hidden relative">
        <header className="h-14 sm:h-16 bg-[var(--dl-admin-header-bg)] border-b border-[var(--dl-header-border)] flex items-center justify-between lg:justify-end gap-2 px-3 sm:px-6 shrink-0 z-30 shadow-sm">
          {/* Mobile menu button + compact brand */}
          <div className="flex lg:hidden items-center gap-2 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-transform"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('overview')}
              className="flex items-center gap-2 cursor-pointer shrink-0"
            >
              <div className="w-8 h-8 bg-gradient-to-tr from-[#0284C7] to-[#0EA5E9] rounded-lg flex items-center justify-center shrink-0 shadow-xs">
                <Truck className="w-4 h-4 text-white" />
              </div>
              <span className="hidden sm:inline font-bold text-sm text-slate-900 whitespace-nowrap">
                DriveLinker
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            {/* System Platform Context Pill */}
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50/70 text-xs font-semibold text-sky-900 shadow-2xs shrink-0">
              <Building2 className="w-3.5 h-3.5 text-sky-600 shrink-0" />
              <span className="truncate">{tr('admin.brandSub')}</span>
            </div>

            {/* Language Switcher */}
            <button
              type="button"
              onClick={() => setAdminLang(toggleAdminLang())}
              className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg border border-slate-200 hover:border-sky-300 hover:bg-sky-50/50 text-[11px] sm:text-xs font-bold text-slate-700 transition-all shadow-2xs shrink-0 cursor-pointer"
              title={adminLang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
            >
              <Globe className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>{adminLang === 'vi' ? 'VI' : 'EN'}</span>
            </button>

            {/* System Activity History */}
            <button
              type="button"
              onClick={openHistoryModal}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 hover:border-sky-300 hover:bg-sky-50/50 text-[11px] sm:text-xs font-semibold text-slate-700 transition-all shadow-2xs shrink-0 cursor-pointer"
              title={tr('admin.historyBtn')}
            >
              <History className="w-3.5 h-3.5 text-sky-600 shrink-0" />
              <span className="hidden md:inline">{tr('admin.historyBtn')}</span>
              <span className="px-1.5 py-0.2 rounded-full bg-sky-50 border border-sky-100 text-[10px] font-bold text-sky-700 tabular-nums">
                {sessionLogs.length}
              </span>
            </button>

            <div className="hidden sm:block w-px h-6 bg-slate-200 shrink-0" />

            {/* Admin Profile */}
            <div className="flex items-center gap-2.5 p-0.5 sm:p-1 rounded-lg shrink-0">
              <div className="w-8 h-8 rounded-full bg-sky-100 text-sky-600 border border-sky-200 flex items-center justify-center font-bold text-xs shrink-0">
                {adminInitials}
              </div>
              <div className="hidden md:block leading-none">
                <p className="text-xs font-bold text-slate-800">{adminName}</p>
                <p className="text-[10px] text-slate-500 mt-1 font-medium tracking-wide">
                  {adminLang === 'en' ? 'Core Portal' : 'Cổng quản trị'} •{' '}
                  <span className="text-sky-600 font-bold uppercase">{roleBadgeText}</span>
                </p>
              </div>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-auto bg-[var(--dl-admin-page-bg)] p-3.5 sm:p-6 pb-6 min-w-0">
          <div className="w-full max-w-[var(--dl-page-max-width,112rem)] mx-auto space-y-4 sm:space-y-5">
            {/* Breadcrumb & Page Title Bar — đồng bộ 100% với Overview */}
            <div className="flex flex-col sm:flex-row justify-between sm:items-end gap-3 sm:gap-4">
              <div className="min-w-0">
                <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
                  <span>MENU</span>
                  <ChevronRight className="w-3 h-3 mx-1.5 shrink-0" />
                  <span className="text-sky-600 truncate">{currentPageTitle}</span>
                </div>
                <h2 className="text-xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
                  {currentPageTitle}
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {currentPageSubtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto shrink-0">
                {activeSection === 'tenants' && (
                  <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-xs">
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                        viewMode === 'table'
                          ? 'bg-[#0F172A] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tr('admin.viewTable')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('cards')}
                      className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                        viewMode === 'cards'
                          ? 'bg-[#0F172A] text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tr('admin.viewCards')}
                    </button>
                  </div>
                )}

                {(activeSection === 'tenants' || activeSection === 'overview') && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="h-9 px-4 rounded-xl bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shadow-xs shadow-sky-500/20 active:scale-95"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{tr('admin.addNewBtn')}</span>
                  </button>
                )}
              </div>
            </div>

          {activeSection === 'dashboard' ? (
            <AdminDashboard onNavigateSection={(sec) => setActiveSection(sec)} />
          ) : activeSection === 'billing' ? (
            <AdminBillingManagement />
          ) : activeSection === 'accounts' ? (
            <AdminAccountList embedded />
          ) : activeSection === 'devices' ? (
            <AdminDevices embedded />
          ) : activeSection === 'overview' ? (
            <main className="space-y-4 sm:space-y-5">
              {/* HÀNG 1: 5 THẺ KPI ĐỒNG BỘ 100% PHONG CÁCH OVERVIEW */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setActiveSection('tenants')}
                  className="group bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 text-left hover:border-sky-300 hover:shadow-xs hover:-translate-y-0.5 transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[124px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {tr('admin.cardTotalTenants')}
                    </span>
                    <span className="p-2 rounded-xl bg-sky-50 text-sky-600 border border-sky-100/80 shrink-0 transition-transform duration-200 group-hover:scale-110">
                      <Building2 className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="mt-2">
                    <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums leading-none">
                      {metrics.total}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate">
                        {tr('admin.cardTenantsSub')}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-bold text-slate-600 shrink-0">
                        100%
                      </span>
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('tenants')}
                  className="group bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 text-left hover:border-emerald-300 hover:shadow-xs hover:-translate-y-0.5 transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[124px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {tr('admin.statusActive')}
                    </span>
                    <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100/80 shrink-0 transition-transform duration-200 group-hover:scale-110">
                      <CheckCircle2 className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="mt-2">
                    <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums leading-none">
                      {metrics.active}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate">
                        {metrics.partialCount} {tr('admin.statusPartial').toLowerCase()} · {metrics.suspended} {tr('admin.statusSuspended').toLowerCase()}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-[10px] font-bold text-emerald-700 shrink-0">
                        {tr('admin.statusActive')}
                      </span>
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('devices')}
                  className="group bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 text-left hover:border-indigo-300 hover:shadow-xs hover:-translate-y-0.5 transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[124px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {tr('admin.cardFleetScale')}
                    </span>
                    <span className="p-2 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100/80 shrink-0 transition-transform duration-200 group-hover:scale-110">
                      <Car className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="mt-2">
                    <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums leading-none">
                      {metrics.totalRegisteredVehicles}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate tabular-nums">
                        {adminLang === 'en'
                          ? `${metrics.linkedDevicesCount} linked (${metrics.activeLinkedDevicesCount} live)`
                          : `${metrics.linkedDevicesCount} TB (${metrics.activeLinkedDevicesCount} hoạt động)`}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-[10px] font-bold text-indigo-700 shrink-0">
                        {adminLang === 'en' ? 'Fleet' : 'Đội xe'}
                      </span>
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveSection('billing')}
                  className="group bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 text-left hover:border-amber-300 hover:shadow-xs hover:-translate-y-0.5 transition-all duration-200 cursor-pointer flex flex-col justify-between min-h-[124px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {tr('admin.cardExpiryWarn')}
                    </span>
                    <span className="p-2 rounded-xl bg-amber-50 text-amber-600 border border-amber-100/80 shrink-0 transition-transform duration-200 group-hover:scale-110">
                      <Clock className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="mt-2">
                    <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums leading-none">
                      {metrics.expiring15Days}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate">
                        {tr('admin.cardExpiryWarnSub')}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-[10px] font-bold text-amber-700 shrink-0">
                        {adminLang === 'en' ? '15d' : 'Gia hạn'}
                      </span>
                    </div>
                  </div>
                </button>

                {/* Thẻ Công nợ cần thu — đồng bộ style thẻ cảnh báo nổi bật bên phải của Overview */}
                <button
                  type="button"
                  onClick={() => setActiveSection('billing')}
                  className="col-span-2 lg:col-span-1 group p-4 sm:p-5 rounded-2xl border border-rose-100 bg-white hover:border-rose-300 hover:shadow-xs hover:-translate-y-0.5 text-left cursor-pointer transition-all duration-200 relative overflow-hidden flex flex-col justify-between min-h-[124px]"
                >
                  <div className="absolute top-0 right-0 w-24 h-24 lg:w-20 lg:h-20 bg-rose-500/10 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />
                  <div className="flex justify-between items-start relative z-10 gap-2">
                    <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">
                      {adminLang === 'en' ? 'PENDING RECEIVABLES' : 'CÔNG NỢ CẦN THU'}
                    </span>
                    <div className="p-2 bg-rose-100/80 text-rose-600 rounded-xl transition-transform duration-200 group-hover:scale-110 shadow-xs shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </div>
                  </div>
                  <div className="relative z-10 mt-2">
                    <div className="text-xl sm:text-2xl font-black text-rose-600 tracking-tight leading-none tabular-nums">
                      {currentMonthRevenueDetails.totalPending.toLocaleString('vi-VN')} ₫
                    </div>
                    <p className="text-[11px] font-semibold text-rose-600/90 mt-2 flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          currentMonthRevenueDetails.totalPending > 0
                            ? 'bg-rose-500 animate-pulse'
                            : 'bg-emerald-500'
                        }`}
                      />
                      <span className="truncate">
                        {currentMonthRevenueDetails.totalPending > 0
                          ? adminLang === 'en'
                            ? 'Requires settlement check'
                            : 'Cần đối soát công nợ'
                          : adminLang === 'en'
                            ? 'All invoices collected'
                            : 'Đã thu đủ 100%'}
                      </span>
                    </p>
                  </div>
                </button>
              </div>

              <section className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 border border-sky-100/80 flex items-center justify-center shrink-0">
                      <TrendingUp className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-extrabold text-slate-900">
                        {overviewRevenueScope === 'ALL'
                          ? adminLang === 'en'
                            ? 'Platform Revenue & Billing Summary (All Cycles)'
                            : 'Tổng hợp chi tiết doanh thu & công nợ gói thuê'
                          : adminLang === 'en'
                            ? `Monthly Revenue Details (${currentMonthRevenueDetails.monthLabel})`
                            : `Theo dõi chi tiết doanh thu tháng này (${currentMonthRevenueDetails.monthLabel})`}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {overviewRevenueScope === 'ALL'
                          ? adminLang === 'en'
                            ? 'Synchronized 1:1 with Rental Plans & Billing and Revenue Analytics'
                            : 'Đồng bộ khớp 100% số liệu với Quản lý gói thuê & thanh toán và Thống kê'
                          : adminLang === 'en'
                            ? 'Breakdown of booked contracts, collected cash, and pending balances in the current month'
                            : 'Chi tiết giá trị hợp đồng phát sinh, tiền đã thu và công nợ còn lại trong tháng hiện tại'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200/80 text-xs">
                      <button
                        type="button"
                        onClick={() => setOverviewRevenueScope('ALL')}
                        className={`px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer ${
                          overviewRevenueScope === 'ALL'
                            ? 'bg-white text-sky-600 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {adminLang === 'en' ? 'All Plans' : 'Toàn hệ thống'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOverviewRevenueScope('MONTH')}
                        className={`px-2.5 py-1 rounded-md font-bold transition-colors cursor-pointer ${
                          overviewRevenueScope === 'MONTH'
                            ? 'bg-white text-sky-600 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {adminLang === 'en'
                          ? `Month ${currentMonthRevenueDetails.monthLabel}`
                          : `Tháng ${currentMonthRevenueDetails.monthLabel}`}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveSection('billing')}
                      className="text-xs font-bold text-sky-600 hover:text-sky-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>
                        {adminLang === 'en' ? 'Billing & Debts' : 'Quản lý Công nợ & Thanh toán'}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="p-4 rounded-xl bg-slate-50/90 border border-slate-200/70">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {overviewRevenueScope === 'ALL'
                        ? adminLang === 'en'
                          ? 'Total Plan Value'
                          : 'Tổng giá trị các gói'
                        : adminLang === 'en'
                          ? 'Total Monthly Value'
                          : 'Tổng giá trị gói tháng'}
                    </div>
                    <div className="text-xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
                      {currentMonthRevenueDetails.totalBooked.toLocaleString('vi-VN')} ₫
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                      {currentMonthRevenueDetails.items.length}{' '}
                      {adminLang === 'en' ? 'invoice(s) / plan(s)' : 'phiếu / gói dịch vụ'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200/70">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      {overviewRevenueScope === 'ALL'
                        ? adminLang === 'en'
                          ? 'Collected'
                          : 'Đã thực thu'
                        : adminLang === 'en'
                          ? 'Collected This Month'
                          : 'Đã thu thực tế tháng này'}
                    </div>
                    <div className="text-xl font-extrabold text-emerald-700 mt-1.5 tabular-nums">
                      {currentMonthRevenueDetails.totalCollected.toLocaleString('vi-VN')} ₫
                    </div>
                    <div className="text-[11px] text-emerald-700/80 mt-1 tabular-nums">
                      {currentMonthRevenueDetails.totalBooked > 0
                        ? `${Math.round(
                          (currentMonthRevenueDetails.totalCollected /
                            currentMonthRevenueDetails.totalBooked) *
                          100
                        )}% ${adminLang === 'en' ? 'collected' : 'tỷ lệ đã thu'}`
                        : '0%'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200/70">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                      {adminLang === 'en' ? 'Uncollected Balance' : 'Chưa thu / Còn lại'}
                    </div>
                    <div className="text-xl font-extrabold text-amber-700 mt-1.5 tabular-nums">
                      {currentMonthRevenueDetails.totalPending.toLocaleString('vi-VN')} ₫
                    </div>
                    <div className="text-[11px] text-amber-700/80 mt-1">
                      {adminLang === 'en'
                        ? 'Tracked via billing ledger'
                        : 'Đối soát trực tiếp tại Công nợ & Thanh toán'}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200/80">
                  <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 px-4">
                          {adminLang === 'en' ? 'Enterprise' : 'Doanh nghiệp'}
                        </th>
                        <th className="py-2.5 px-4">
                          {adminLang === 'en' ? 'Tier & Package' : 'Hạng & Gói thuê'}
                        </th>
                        <th className="py-2.5 px-4 text-right">
                          {adminLang === 'en' ? 'Contract Total' : 'Giá trị gói'}
                        </th>
                        <th className="py-2.5 px-4 text-right">
                          {adminLang === 'en' ? 'Paid' : 'Đã thu'}
                        </th>
                        <th className="py-2.5 px-4 text-right">
                          {adminLang === 'en' ? 'Remaining' : 'Còn lại'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {currentMonthRevenueDetails.items.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-slate-400">
                            {tr('common.noData')}
                          </td>
                        </tr>
                      ) : (
                        currentMonthRevenueDetails.items.map((row) => {
                          const rem = Math.max(
                            0,
                            (row.totalAmount || 0) - (row.paidAmount || 0)
                          );
                          return (
                            <tr key={row.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4 font-semibold text-slate-900">
                                {row.tenantName}{' '}
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-600">
                                  {row.tenantCode}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-slate-700">
                                {getTierDisplayName(row.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE')} ·{' '}
                                {formatPackageDurationLabel(row.duration, adminLang)}
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums">
                                {(row.totalAmount || 0).toLocaleString('vi-VN')} ₫
                              </td>
                              <td className="py-3 px-4 text-right font-semibold text-emerald-700 tabular-nums">
                                {(row.paidAmount || 0).toLocaleString('vi-VN')} ₫
                              </td>
                              <td className="py-3 px-4 text-right font-semibold tabular-nums">
                                {rem > 0 ? (
                                  <span className="text-amber-700">
                                    {rem.toLocaleString('vi-VN')} ₫
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0 ₫</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </main>
          ) : (
            <main className="space-y-4 sm:space-y-5">
              <div className="bg-white p-4 rounded-2xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'ALL', label: tr('admin.filterAll'), count: metrics.total },
                      { key: 'ACTIVE', label: tr('admin.statusActive'), count: metrics.active },
                      { key: 'EXPIRING', label: tr('admin.statusExpiring'), count: metrics.expiringSoon },
                      { key: 'PARTIAL', label: tr('admin.statusPartial'), count: metrics.partialCount },
                      { key: 'SUSPENDED', label: tr('admin.statusSuspended'), count: metrics.suspended }
                    ] as const
                  ).map((tab) => {
                    const active = statusFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setStatusFilter(tab.key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0F172A] text-white shadow-2xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                        }`}
                      >
                        {tab.label} ({tab.count})
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 flex-1 sm:flex-initial justify-end">
                  <select
                    value={planFilter}
                    onChange={(e) => setPlanFilter(e.target.value as 'ALL' | SubscriptionPlan)}
                    className="h-9 px-3 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-700 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
                  >
                    <option value="ALL">{tr('admin.filterAllPlans')}</option>
                    <option value="PKG_6M">{tr('admin.pkg6m')}</option>
                    <option value="PKG_12M">{tr('admin.pkg12m')}</option>
                  </select>

                  <div className="relative min-w-[240px] flex-1 sm:flex-initial">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={tr('admin.searchTenantPlaceholder')}
                      className="h-9 w-full pl-9 pr-3 border border-slate-300 rounded-lg text-xs text-slate-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
                    />
                  </div>
                </div>
              </div>

              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredTenants.map((t, idx) => {
                    const registeredCount = vehicleCountMap[t.id] || 0;
                    const linkedCount = (devicesByTenant[t.id] || []).length;
                    const evidenceCount = (t.evidenceHistory || []).length;
                    const isPartial = getEffectiveLifecycle(t) === 'PARTIAL_PAID';

                    return (
                      <div
                        key={`adm-card-${t.id}-${idx}`}
                        className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden flex flex-col justify-between shadow-xs hover:border-sky-200 transition-colors"
                      >
                        <div className="p-5 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="font-bold text-slate-900 text-base">{t.name}</h3>
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-xs font-medium text-slate-600">
                                  {t.code}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 mt-1">{t.address}</p>
                            </div>
                            {renderStatusBadge(t)}
                          </div>

                          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                            <div>
                              <span className="text-slate-400 block">{tr('admin.colTierPlan')}</span>
                              <span className="font-semibold text-slate-800">
                                {getTierDisplayName(t.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE')} · {getPlanDisplayName(t.plan)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400 block">{tr('admin.colFleetDocs')}</span>
                              <span className="font-semibold text-slate-800 tabular-nums">
                                {registeredCount} {adminLang === 'en' ? 'veh' : 'xe'} · {linkedCount}{' '}
                                {adminLang === 'en' ? 'dev' : 'TB'} · {evidenceCount}{' '}
                                {adminLang === 'en' ? 'docs' : 'ảnh HĐ'}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-400 block">{tr('admin.expiresLabel')}</span>
                              <span className="font-semibold text-slate-800 tabular-nums">
                                {formatDateVN(t.expiresAt)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div
                          className={`border-t border-slate-100 bg-slate-50 grid ${
                            isPartial ? 'grid-cols-3' : 'grid-cols-2'
                          } divide-x divide-slate-200 text-xs font-semibold`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedTenant(t)}
                            className="py-2.5 text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            {tr('common.details')} ({evidenceCount})
                          </button>
                          {isPartial && (
                            <button
                              type="button"
                              onClick={() => handleSettleRemaining(t)}
                              className="py-2.5 text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                            >
                              {tr('admin.settleDebtBtn')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleImpersonate(t.id, t.name)}
                            className="py-2.5 text-sky-600 hover:bg-sky-50 inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                          >
                            <span>{tr('admin.accessBtn')}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[1060px] text-left text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          <th className="py-3.5 px-5">{tr('admin.colTenant')}</th>
                          <th className="py-3.5 px-4">{tr('admin.colOwner')}</th>
                          <th className="py-3.5 px-4">{tr('admin.colTierPlan')}</th>
                          <th className="py-3.5 px-4">{tr('admin.colFleetDocs')}</th>
                          <th className="py-3.5 px-4">{tr('common.status')}</th>
                          <th className="py-3.5 px-5 text-right">{tr('admin.colActions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredTenants.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-12 text-center text-slate-500 text-sm">
                              {tr('fleet.noVehiclesFiltered')}
                            </td>
                          </tr>
                        ) : (
                          filteredTenants.map((tenant, idx) => {
                            const displayPrice =
                              tenant.packagePrice ||
                              getTierPlanPrice(tenant.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE', tenant.plan);
                            const registeredCount = vehicleCountMap[tenant.id] || 0;
                            const linkedList = devicesByTenant[tenant.id] || [];
                            const evidenceList = tenant.evidenceHistory || [];
                            const remainingDays = getRemainingDays(tenant.expiresAt);
                            const isPartial = getEffectiveLifecycle(tenant) === 'PARTIAL_PAID';

                            return (
                              <tr
                                key={`adm-row-${tenant.id}-${idx}`}
                                className="hover:bg-slate-50/70 transition-colors align-middle"
                              >
                                <td className="py-4 px-5 max-w-[260px]">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-slate-900">
                                      {tenant.name}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[11px] font-medium text-slate-600">
                                      {tenant.code}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-500 mt-1 truncate">
                                    {tenant.address || tr('admin.unassigned')}
                                  </div>
                                </td>

                                <td className="py-4 px-4 whitespace-nowrap">
                                  <div className="font-medium text-slate-800">
                                    {tenant.ownerName}
                                  </div>
                                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                    {tenant.phone || tr('admin.unassigned')}
                                  </div>
                                </td>

                                <td className="py-4 px-4 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5 font-medium text-slate-900">
                                    <span className="px-2 py-0.5 rounded bg-[#0F172A] text-white text-[11px] font-semibold">
                                      {getTierDisplayName(tenant.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE')}
                                    </span>
                                    <span>{getPlanDisplayName(tenant.plan)}</span>
                                    <span className="text-xs font-normal text-slate-500 tabular-nums">
                                      · {displayPrice.toLocaleString('vi-VN')} ₫
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                                    {tr('admin.expiresLabel')}: {formatDateVN(tenant.expiresAt)}
                                    {remainingDays < 0 ? (
                                      <span className="ml-1.5 text-rose-600 font-semibold">
                                        · {tr('admin.overdueDays', { days: Math.abs(remainingDays) })}
                                      </span>
                                    ) : remainingDays === 0 ? (
                                      <span className="ml-1.5 text-amber-700 font-semibold">
                                        · {tr('admin.statusToday')}
                                      </span>
                                    ) : remainingDays <= EXPIRING_SOON_DAYS ? (
                                      <span className="ml-1.5 text-amber-700 font-semibold">
                                        · {tr('admin.daysRemainingShort', { days: remainingDays })}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>

                                <td className="py-4 px-4 whitespace-nowrap">
                                  <div className="text-xs font-medium text-slate-800 tabular-nums">
                                    {registeredCount} {adminLang === 'en' ? 'vehicles' : 'xe'} ·{' '}
                                    {linkedList.length}{' '}
                                    {adminLang === 'en' ? 'devices' : 'thiết bị'}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTenant(tenant)}
                                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:underline cursor-pointer"
                                  >
                                    <ImageIcon className="w-3 h-3" />
                                    <span>
                                      {evidenceList.length > 0
                                        ? tr('admin.contractImgCount', { count: evidenceList.length })
                                        : tr('admin.noContractImg')}
                                    </span>
                                  </button>
                                </td>

                                <td className="py-4 px-4 whitespace-nowrap">
                                  {renderStatusBadge(tenant)}
                                </td>

                                <td className="py-4 px-5 whitespace-nowrap text-right">
                                  <div className="inline-flex items-center justify-end gap-2">
                                    {isPartial && (
                                      <button
                                        type="button"
                                        onClick={() => handleSettleRemaining(tenant)}
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                                      >
                                        {tr('admin.settleDebtBtn')}
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleImpersonate(tenant.id, tenant.name)}
                                      className="px-3 py-1.5 rounded-lg bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                                    >
                                      <span>{tr('admin.accessBtn')}</span>
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => setSelectedTenant(tenant)}
                                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                      {tr('common.details')}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => openEditModal(tenant)}
                                      title={tr('common.edit')}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition-colors cursor-pointer"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>

                                    {tenant.status !== 'SUSPENDED' ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleQuickStatusChange(tenant, 'SUSPENDED')
                                        }
                                        title={tr('admin.statusSuspended')}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                      >
                                        <Ban className="w-4 h-4" />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleQuickStatusChange(tenant, 'ACTIVE')
                                        }
                                        title={tr('admin.statusActive')}
                                        className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 transition-colors cursor-pointer"
                                      >
                                        <CheckCircle2 className="w-4 h-4" />
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleDeleteTenant(tenant)}
                                      title={tr('common.delete')}
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </main>
          )}
          </div>
        </div>
      </div>

      {/* MODAL LỊCH SỬ THAO TÁC HỆ THỐNG */}
      {isHistoryModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4"
          onClick={() => {
            setIsHistoryModalOpen(false);
            setExpandedSessionId(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-5xl max-h-[88vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <Clock className="w-5 h-5 text-slate-600 shrink-0" />
                <h2 className="font-bold text-slate-900 text-base">
                  {adminLang === 'en'
                    ? 'System Activity History'
                    : 'Lịch sử Thao tác Hệ thống'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsHistoryModalOpen(false);
                  setExpandedSessionId(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200/80 grid grid-cols-1 sm:grid-cols-3 gap-4 shrink-0">
              <div>
                <label
                  htmlFor="audit-filter-admin"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  {adminLang === 'en' ? 'Admin' : 'Admin'}
                </label>
                <select
                  id="audit-filter-admin"
                  value={auditAdminFilter}
                  onChange={(e) => {
                    setAuditAdminFilter(e.target.value);
                    setExpandedSessionId(null);
                  }}
                  className="h-10 w-full px-3 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-sky-500"
                >
                  <option value="ALL">
                    {adminLang === 'en' ? 'All admins' : 'Tất cả admin'}
                  </option>
                  {uniqueAuditAdmins.map((adminLabel) => (
                    <option key={adminLabel} value={adminLabel}>
                      {adminLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="audit-filter-date"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  {adminLang === 'en' ? 'Date' : 'Ngày'}
                </label>
                <div className="relative">
                  <input
                    id="audit-filter-date"
                    type="date"
                    value={auditDateFilter}
                    onChange={(e) => {
                      setAuditDateFilter(e.target.value);
                      setExpandedSessionId(null);
                    }}
                    className="h-10 w-full px-3 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-sky-500"
                  />
                  <span aria-hidden="true" className={`pointer-events-none absolute inset-y-px left-px right-10 flex items-center rounded-l-xl bg-white pl-3 text-xs font-medium ${auditDateFilter ? 'text-slate-700' : 'text-slate-400'}`}>
                    {auditDateFilter ? auditDateFilter.split('-').reverse().join('/') : 'dd/mm/yyyy'}
                  </span>
                </div>
              </div>

              <div>
                <label
                  htmlFor="audit-filter-action"
                  className="block text-xs font-bold text-slate-700 mb-1.5"
                >
                  {adminLang === 'en' ? 'Activity Type' : 'Loại hoạt động'}
                </label>
                <select
                  id="audit-filter-action"
                  value={auditActionFilter}
                  onChange={(e) => {
                    setAuditActionFilter(e.target.value);
                    setExpandedSessionId(null);
                  }}
                  className="h-10 w-full px-3 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-sky-500"
                >
                  <option value="ALL">
                    {adminLang === 'en' ? 'All activities' : 'Tất cả hoạt động'}
                  </option>
                  {uniqueAuditActions.map((act) => (
                    <option key={act} value={act}>
                      {act}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[780px] text-left border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 text-xs font-bold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5">
                      {adminLang === 'en' ? 'Time' : 'Thời gian'}
                    </th>
                    <th className="px-5 py-3.5">
                      {adminLang === 'en' ? 'Admin' : 'Admin'}
                    </th>
                    <th className="px-5 py-3.5">
                      {adminLang === 'en' ? 'Action' : 'Hành động'}
                    </th>
                    <th className="px-6 py-3.5">
                      {tr('common.details')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.length === 0 ? (
                    <tr><td colSpan={4} className="px-6 py-12 text-center text-slate-500 text-xs">{tr('common.noData')}</td></tr>
                  ) : filteredAuditLogs.map((log, idx) => (
                    <React.Fragment key={`audit-${log.id}-${idx}`}>
                      <tr className="hover:bg-slate-50">
                        <td className="px-6 py-3.5 text-xs text-slate-500 whitespace-nowrap">{formatAuditTime(log)}</td>
                        <td className="px-5 py-3.5 text-xs font-bold text-slate-800">{formatAuditAdminLabel(log)}</td>
                        <td className="px-5 py-3.5 text-xs"><span className={`rounded-md px-2 py-1 font-bold ${isLogoutAction(log.action) ? 'bg-slate-100 text-slate-700' : 'bg-green-50 text-green-700'}`}>{log.action}</span></td>
                        <td className="px-6 py-3 text-xs text-slate-600"><div className="flex items-center gap-2"><span>{log.details}</span>{isLogoutAction(log.action) && <button type="button" onClick={() => setExpandedSessionId(expandedSessionId === log.id ? null : log.id)} aria-expanded={expandedSessionId === log.id} aria-label={`${expandedSessionId === log.id ? 'Ẩn' : 'Xem'} lịch sử của ${log.admin || 'tài khoản'}`} className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-100 text-emerald-500 hover:bg-sky-200"><Info className="h-4 w-4" aria-hidden="true" /></button>}</div></td>
                      </tr>
                      {isLogoutAction(log.action) && expandedSessionId === log.id && <tr><td colSpan={4} className="bg-slate-50 px-6 py-4"><h3 className="mb-3 text-sm font-bold">{adminLang === 'en' ? 'Account activity' : 'Hoạt động của tài khoản'}: {formatAuditAdminLabel(log)}</h3><ul className="space-y-2">{accountActivity(log).map(item => <li key={item.id} className="text-sm text-slate-700"><span className="text-slate-500">{formatAuditTime(item)}</span> · <strong>{item.action}</strong> · {item.details}</li>)}</ul></td></tr>}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-white shrink-0 flex items-center justify-between">
              <div className="text-xs text-slate-500">
                {(auditAdminFilter !== 'ALL' ||
                  auditDateFilter ||
                  auditActionFilter !== 'ALL') && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuditAdminFilter('ALL');
                        setAuditDateFilter('');
                        setAuditActionFilter('ALL');
                        setExpandedSessionId(null);
                      }}
                      className="text-sky-600 font-semibold hover:underline cursor-pointer"
                    >
                      {adminLang === 'en' ? 'Clear filters' : 'Xóa bộ lọc'}
                    </button>
                  )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsHistoryModalOpen(false);
                  setExpandedSessionId(null);
                }}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-800 text-xs font-bold rounded-xl hover:bg-slate-50 cursor-pointer"
              >
                {adminLang === 'en' ? 'Close History' : 'Đóng Lịch sử'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHI TIẾT DOANH NGHIỆP */}
      {selectedTenant && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-900 text-base">
                    {selectedTenant.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {adminLang === 'en' ? 'Code' : 'Mã doanh nghiệp'}: {selectedTenant.code} · ID:{' '}
                    {selectedTenant.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTenant(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-sm">
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <dt className="text-xs text-slate-500">{tr('common.status')}</dt>
                  <dd className="mt-1">{renderStatusBadge(selectedTenant)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">
                    {adminLang === 'en' ? 'Service Tier' : 'Hạng gói dịch vụ'}
                  </dt>
                  <dd className="mt-1 font-semibold text-slate-900">
                    {getTierDisplayName(selectedTenant.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">
                    {adminLang === 'en' ? 'Rental Plan' : 'Gói thuê trọn gói'}
                  </dt>
                  <dd className="mt-1 font-semibold text-sky-600 tabular-nums">
                    {getPlanDisplayName(selectedTenant.plan)} —{' '}
                    {(
                      selectedTenant.packagePrice ||
                      getTierPlanPrice(selectedTenant.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE', selectedTenant.plan)
                    ).toLocaleString('vi-VN')}{' '}
                    ₫
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{tr('admin.colOwner')}</dt>
                  <dd className="mt-1 font-medium text-slate-800">
                    {selectedTenant.ownerName || tr('admin.unassigned')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">
                    {adminLang === 'en' ? 'Phone' : 'Số điện thoại'}
                  </dt>
                  <dd className="mt-1 font-medium text-slate-800 tabular-nums">
                    {selectedTenant.phone || tr('admin.unassigned')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{tr('admin.expiresLabel')}</dt>
                  <dd className="mt-1 font-medium text-slate-800 tabular-nums">
                    {formatDateVN(selectedTenant.activatedAt)} →{' '}
                    {formatDateVN(selectedTenant.expiresAt)}
                  </dd>
                </div>
              </dl>

              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800">
                    {tr('admin.contractImgCount', {
                      count: (selectedTenant.evidenceHistory || []).length
                    })}
                  </span>
                </div>

                {(selectedTenant.evidenceHistory || []).length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                    {tr('admin.noContractImg')}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(selectedTenant.evidenceHistory || []).map((ev) => (
                      <div
                        key={ev.id}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              title: `${ev.title} · ${selectedTenant.name}`,
                              subtitle: `${ev.tierLabel} · ${ev.packageName}`,
                              imageUrl: ev.imageUrl
                            })
                          }
                          className="relative w-16 h-16 rounded-lg overflow-hidden border border-slate-300 bg-white shrink-0 group cursor-pointer"
                        >
                          <img
                            src={ev.imageUrl}
                            alt={ev.title}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                            <Eye className="w-4 h-4" />
                          </span>
                        </button>
                        <div className="min-w-0 flex-1 text-xs">
                          <div className="font-semibold text-slate-900 truncate">
                            {ev.tierLabel} · {ev.packageName}
                          </div>
                          <div className="text-slate-600 mt-1 tabular-nums">
                            {formatDateVN(ev.startDate)} → {formatDateVN(ev.endDate)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => {
                  const target = selectedTenant;
                  setSelectedTenant(null);
                  openEditModal(target);
                }}
                className="px-3.5 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                {tr('common.edit')}
              </button>
              <button
                type="button"
                onClick={() => handleImpersonate(selectedTenant.id, selectedTenant.name)}
                className="px-4 py-2 bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <span>{tr('admin.accessBtn')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL THÊM / SỬA DOANH NGHIỆP */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h2 className="font-bold text-slate-900 text-base">
                {editingTenant
                  ? `${tr('common.edit')} · ${editingTenant.code}`
                  : tr('admin.addNewBtn')}
              </h2>
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTenant} className="p-6 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Enterprise Name *' : 'Tên doanh nghiệp *'}
                  </label>
                  <input
                    required
                    type="text"
                    value={formValues.name}
                    onChange={(e) => {
                      setFormValues((prev) => ({ ...prev, name: e.target.value }));
                      if (formError) setFormError('');
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Enterprise Code *' : 'Mã doanh nghiệp *'}
                  </label>
                  <input
                    required
                    type="text"
                    maxLength={12}
                    value={formValues.code}
                    onChange={(e) => {
                      const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                      setFormValues((prev) => ({ ...prev, code: clean }));
                      if (formError) setFormError('');
                    }}
                    className={`${inputClass} uppercase font-semibold`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Representative *' : 'Người đại diện *'}
                  </label>
                  <input
                    required
                    type="text"
                    value={formValues.ownerName}
                    onChange={(e) => {
                      setFormValues((prev) => ({ ...prev, ownerName: e.target.value }));
                      if (formError) setFormError('');
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Phone' : 'Số điện thoại'}
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={formValues.phone}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setFormValues((prev) => ({ ...prev, phone: digits }));
                      if (formError) setFormError('');
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Email' : 'Thư điện tử'}
                  </label>
                  <input
                    type="email"
                    value={formValues.email}
                    onChange={(e) =>
                      setFormValues((prev) => ({ ...prev, email: e.target.value }))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {adminLang === 'en' ? 'Address' : 'Địa chỉ trụ sở'}
                </label>
                <input
                  type="text"
                  value={formValues.address}
                  onChange={(e) => {
                    setFormValues((prev) => ({ ...prev, address: e.target.value }));
                    if (formError) setFormError('');
                  }}
                  className={inputClass}
                />
              </div>

              {/* Khối tạo tài khoản Admin khởi tạo cho công ty mới */}
              {!editingTenant && (
                <div className="p-4 rounded-xl bg-purple-50/40 border border-purple-200/80 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800">
                        {adminLang === 'en'
                          ? 'Company Admin Account (Optional)'
                          : 'Tài khoản Admin của công ty (Tùy chọn)'}
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {adminLang === 'en'
                          ? 'Leave empty for a 100% blank company (System Admin can impersonate to create Admin/Manage/Staff later).'
                          : 'Để trống nếu muốn tạo công ty trắng 100% (Manage, Staff đều trống — System Admin có thể Impersonate vào tạo sau).'}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-700 text-[10px] font-bold border border-purple-200 shrink-0">
                      Admin
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Gmail
                      </label>
                      <input
                        type="email"
                        placeholder="admin@gmail.com"
                        value={formValues.adminGmail}
                        onChange={(e) => {
                          setFormValues((prev) => ({ ...prev, adminGmail: e.target.value }));
                          if (formError) setFormError('');
                        }}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en' ? 'Username' : 'Tên đăng nhập'}
                      </label>
                      <input
                        type="text"
                        placeholder={adminLang === 'en' ? 'e.g. admin.company' : 'vd: admin.cty'}
                        value={formValues.adminUsername}
                        onChange={(e) => {
                          setFormValues((prev) => ({ ...prev, adminUsername: e.target.value }));
                          if (formError) setFormError('');
                        }}
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en' ? 'Password' : 'Mật khẩu'}
                      </label>
                      <input
                        type="password"
                        minLength={6}
                        placeholder={adminLang === 'en' ? 'Min 6 chars' : 'Tối thiểu 6 ký tự'}
                        value={formValues.adminPassword}
                        onChange={(e) => {
                          setFormValues((prev) => ({ ...prev, adminPassword: e.target.value }));
                          if (formError) setFormError('');
                        }}
                        className={inputClass}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    {getTierDisplayName(formValues.tier)}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {Object.values(PACKAGE_CONFIGS).map((pkg) => {
                      const isSelected = formValues.plan === pkg.key;
                      const tierPkgPrice = getTierPlanPrice(formValues.tier, pkg.key);
                      return (
                        <button
                          key={pkg.key}
                          type="button"
                          onClick={() => handleSelectPlanInForm(pkg.key)}
                          className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${isSelected
                            ? 'border-sky-600 bg-sky-50/50 ring-1 ring-sky-600'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">
                              {getPlanDisplayName(pkg.key)}
                            </span>
                            <span className="text-xs font-bold text-sky-600 tabular-nums">
                              {tierPkgPrice.toLocaleString('vi-VN')} ₫
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            {adminLang === 'en'
                              ? pkg.key === 'PKG_12M'
                                ? 'Full platform management & monitoring for 12 months (10% off)'
                                : 'Full platform management & monitoring for 6 months'
                              : pkg.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {adminLang === 'en' ? 'Tier' : 'Hạng gói dịch vụ'}
                    </label>
                    <select
                      value={formValues.tier}
                      onChange={(e) =>
                        handleSelectTierInForm(e.target.value as ServiceTier)
                      }
                      className={inputClass}
                    >
                      {Object.values(SERVICE_TIERS).map((tierOpt) => (
                        <option key={tierOpt.key} value={tierOpt.key}>
                          {getTierDisplayName(tierOpt.key)} · {adminLang === 'en' ? tierOpt.quotaLabelEn : tierOpt.quotaLabel} (
                          {getTierPlanPrice(tierOpt.key, formValues.plan).toLocaleString('vi-VN')} ₫)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {adminLang === 'en' ? 'Start Date' : 'Ngày kích hoạt'}
                    </label>
                    <input
                      type="date"
                      value={formValues.activatedAt}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        const months = PACKAGE_CONFIGS[formValues.plan].durationMonths;
                        setFormValues((prev) => ({
                          ...prev,
                          activatedAt: nextStart,
                          expiresAt: addMonthsISO(nextStart, months)
                        }));
                      }}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      {adminLang === 'en' ? 'Expiry Date' : 'Ngày hết hạn'}
                    </label>
                    <input
                      type="date"
                      min={formValues.activatedAt}
                      value={formValues.expiresAt}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, expiresAt: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                </div>

                {(() => {
                  const pkgPrice = getTierPlanPrice(formValues.tier, formValues.plan);
                  const parsedPaid = Math.max(
                    0,
                    Number(formValues.paidAmount.replace(/[^0-9]/g, '')) || 0
                  );
                  const clampedPaid = Math.min(pkgPrice, parsedPaid);
                  const remaining = Math.max(0, pkgPrice - clampedPaid);
                  const maxDue =
                    formValues.expiresAt &&
                      formValues.expiresAt < addDaysISO(todayStr, MAX_PARTIAL_SETTLE_DAYS)
                      ? formValues.expiresAt
                      : addDaysISO(todayStr, MAX_PARTIAL_SETTLE_DAYS);

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200/80">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {adminLang === 'en' ? 'Paid Amount (VND)' : 'Số tiền đã thu (đồng)'}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={pkgPrice}
                          value={formValues.paidAmount}
                          onChange={(e) => {
                            setFormValues((prev) => ({
                              ...prev,
                              paidAmount: e.target.value
                            }));
                            if (formError) setFormError('');
                          }}
                          className={inputClass}
                        />
                        <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                          {remaining > 0 ? (
                            <span className="font-semibold text-amber-700">
                              {tr('admin.statusPartial')}: {remaining.toLocaleString('vi-VN')} ₫
                            </span>
                          ) : clampedPaid === 0 ? (
                            <span className="font-semibold text-rose-600">
                              {adminLang === 'en' ? 'Unpaid' : 'Chưa thu tiền'}
                            </span>
                          ) : (
                            <span className="font-semibold text-emerald-700">
                              {adminLang === 'en' ? 'Paid in full' : 'Đã thu đủ'}
                            </span>
                          )}
                        </p>
                      </div>

                      {remaining > 0 && (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {adminLang === 'en'
                              ? `Full Settlement Due (max ${MAX_PARTIAL_SETTLE_DAYS}d) *`
                              : `Ngày hẹn trả đủ (tối đa ${MAX_PARTIAL_SETTLE_DAYS} ngày) *`}
                          </label>
                          <input
                            type="date"
                            min={todayStr}
                            max={maxDue}
                            value={formValues.remainingDueDate}
                            onChange={(e) => {
                              setFormValues((prev) => ({
                                ...prev,
                                remainingDueDate: e.target.value
                              }));
                              if (formError) setFormError('');
                            }}
                            className={inputClass}
                          />
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {adminLang === 'en'
                      ? 'Contract Proof Image'
                      : 'Hình ảnh minh chứng hợp đồng'}{' '}
                    {editingTenant ? '' : '*'}
                  </label>
                  {formValues.contractImage ? (
                    <div className="p-3 rounded-xl border border-slate-200 bg-white flex items-center gap-3">
                      <img
                        src={formValues.contractImage}
                        alt="Contract"
                        className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setFormValues((prev) => ({ ...prev, contractImage: '' }))
                        }
                        className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                      >
                        {tr('common.delete')}
                      </button>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-sky-400 bg-white transition-colors cursor-pointer text-center">
                      <Upload className="w-5 h-5 text-slate-400 mb-1" />
                      <span className="text-xs font-semibold text-slate-700">
                        {adminLang === 'en'
                          ? 'Upload contract proof image'
                          : 'Tải lên hình ảnh hợp đồng thuê dịch vụ'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleFormContractImageUpload}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsFormModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {tr('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-semibold rounded-lg cursor-pointer shadow-2xs"
                >
                  {tr('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LIGHTBOX PHÓNG TO ẢNH */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-sky-600" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">{lightboxImage.title}</h4>
                  <p className="text-xs text-slate-500">{lightboxImage.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-100 flex items-center justify-center max-h-[78vh] overflow-auto">
              <img
                src={lightboxImage.imageUrl}
                alt={lightboxImage.title}
                className="max-w-full max-h-[72vh] rounded-lg object-contain shadow-sm"
              />
            </div>
          </div>
        </div>
      )}
      <LogoutConfirmModal
        isOpen={isLogoutModalOpen}
        language={adminLang}
        accountLabel={adminName}
        roleLabel={roleBadgeText}
        onCancel={() => setIsLogoutModalOpen(false)}
        onConfirm={handleConfirmLogout}
      />
    </div>
  );
}
