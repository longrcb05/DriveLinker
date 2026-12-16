import { vi } from '../../locales/vi';
import { en } from '../../locales/en';
import coreAdminService from '../../api/coreAdminService';
import { hasRealCoreToken } from '../../api/axiosClient';

// ==========================================
// 1. SHARED TYPES & CONSTANTS (DÙNG CHUNG CHO CÁC TRANG)
// ==========================================

export type AdminLang = 'vi' | 'en';
export const ADMIN_LANG_STORAGE_KEY = 'sys_admin_lang_v1';
export const ADMIN_LANG_CHANGE_EVENT = 'drivelinker:admin-lang-change';

export const readAdminLang = (): AdminLang => {
  try {
    const primary = localStorage.getItem('dl_language');
    if (primary === 'en' || primary === 'vi') return primary;
    return localStorage.getItem(ADMIN_LANG_STORAGE_KEY) === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
};

export const toggleAdminLang = (): AdminLang => {
  const next: AdminLang = readAdminLang() === 'vi' ? 'en' : 'vi';
  try {
    localStorage.setItem('dl_language', next);
    localStorage.setItem(ADMIN_LANG_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(ADMIN_LANG_CHANGE_EVENT, { detail: next }));
  return next;
};

export const translateFromViEn = (
  lang: AdminLang,
  key: string,
  params?: Record<string, string | number>
): string => {
  const dict: unknown = lang === 'en' ? en : vi;
  const parts = key.split('.');
  let cur: unknown = dict;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') {
      cur = undefined;
      break;
    }
    cur = (cur as Record<string, unknown>)[p];
  }
  let text = typeof cur === 'string' ? cur : key;
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  return text;
};

export type PackageDuration = 6 | 12;
export type ServiceTier = 'BASIC' | 'PRO' | 'ENTERPRISE';
export type TenantLifecycleStatus =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'PARTIAL_PAID'
  | 'SUSPENDED';

export type RenewalChannel = 'QR_TRANSFER' | 'COUNTER_CONTRACT';

export interface ServiceTierOption {
  key: ServiceTier;
  label: string;
  description: string;
  maxVehicles: number | null;
  maxUsers: number | null;
  quotaLabel: string;
  quotaLabelEn: string;
  prices: Record<PackageDuration, number>;
}

export interface RentalPackageOption {
  id: 'pkg-6m' | 'pkg-12m';
  planKey: 'PKG_6M' | 'PKG_12M';
  duration: PackageDuration;
  name: string;
  price: number;
  description: string;
}

export interface ContractEvidenceItem {
  id: string;
  type: 'INITIAL' | 'RENEWAL' | 'BILLING';
  title: string;
  tierLabel: string;
  packageName: string;
  amount: number;
  startDate: string;
  endDate: string;
  imageUrl: string;
  uploadedAt: string;
  note?: string;
}

export interface BillingInvoice {
  id: string;
  invoiceCode: string;
  tenantId: string;
  tenantName: string;
  tenantCode: string;
  tier: ServiceTier;
  tierName: string;
  packageId: 'pkg-6m' | 'pkg-12m';
  packageName: string;
  duration: PackageDuration;
  totalAmount: number;
  paidAmount: number;
  remainingDueDate?: string;
  isAdvanceForNextCycle?: boolean;
  startDate: string;
  endDate: string;
  dueDate: string;
  paymentMethod: 'BANK_TRANSFER' | 'INVOICE';
  proofImage?: string;
  note?: string;
  updatedAt: string;
}

export interface UnifiedTenantRecord {
  id: string;
  name: string;
  code: string;
  ownerName: string;
  phone: string;
  email?: string;
  address: string;
  status: 'ACTIVE' | 'SUSPENDED';
  lifecycleStatus?: TenantLifecycleStatus;
  isPartialPayment?: boolean;
  paidAmount?: number;
  remainingAmount?: number;
  remainingDueDate?: string;
  advanceNextCycleAmount?: number;
  advanceNextCycleDueDate?: string;
  daysUntilExpiry?: number;
  tier: ServiceTier;
  plan: 'PKG_6M' | 'PKG_12M';
  packagePrice: number;
  monthlyFee: number;
  activatedAt: string;
  expiresAt: string;
  evidenceHistory?: ContractEvidenceItem[];
  notes?: string;
  updatedAt?: string;
}

export interface ExecuteRenewalParams {
  tenantId: string;
  tenantName: string;
  tenantCode: string;
  sourceInvoiceCode?: string;
  tier: ServiceTier;
  duration: PackageDuration;
  startDate: string;
  dueDate?: string;
  paymentMethod: 'BANK_TRANSFER' | 'INVOICE';
  paidAmount: number;
  remainingDueDate?: string;
  proofImage: string;
  note?: string;
}

export interface UnifiedPlatformMetrics {
  totalTenants: number;
  activeCount: number;
  suspendedCount: number;
  expiringSoonCount: number;
  partialCount: number;
  newTenantsList: UnifiedTenantRecord[];
  newTenantsCount: number;
  totalVehicles: number;
  totalPackageValue: number;
  monthlyPackageRevenue: number;
  arpu: number;
  activeTenants: UnifiedTenantRecord[];
  currentCycleDebtInvoices: BillingInvoice[];
  overdueInvoices: BillingInvoice[];
  currentPartialInvoices: BillingInvoice[];
  advanceNextCycleInvoices: BillingInvoice[];
  totalOverdueDebt: number;
  totalCurrentPartialRemaining: number;
  totalRemainingAll: number;
  totalAdvancePaidNextCycle: number;
  totalAdvanceRemainingNextCycle: number;
  totalCommittedInvoices: number;
  totalCollected: number;
  count6M: number;
  count12M: number;
  totalDevices: number;
  inUseDevices: number;
  inStockDevices: number;
  issueDevices: number;
  cameraCount: number;
  gpsCount: number;
}

export const SERVICE_TIERS: Record<ServiceTier, ServiceTierOption> = {
  BASIC: {
    key: 'BASIC',
    label: 'Cơ bản',
    description: 'Giám sát GPS, lộ trình & quản lý đội xe tiêu chuẩn',
    maxVehicles: 20,
    maxUsers: 5,
    quotaLabel: 'Tối đa 20 xe · 5 tài khoản · GPS Tracking',
    quotaLabelEn: 'Up to 20 vehicles · 5 accounts · GPS Tracking',
    prices: {
      6: 9000000,
      12: 16200000,
    },
  },
  PRO: {
    key: 'PRO',
    label: 'Chuyên nghiệp',
    description: 'Đầy đủ giám sát AI Camera, cảnh báo & báo cáo nâng cao',
    maxVehicles: 100,
    maxUsers: 20,
    quotaLabel: 'Tối đa 100 xe · 20 tài khoản · Full AI DMS + GPS',
    quotaLabelEn: 'Up to 100 vehicles · 20 accounts · Full AI DMS + GPS',
    prices: {
      6: 15000000,
      12: 27000000,
    },
  },
  ENTERPRISE: {
    key: 'ENTERPRISE',
    label: 'Cao cấp',
    description: 'Vận hành quy mô lớn, API mở rộng & ưu tiên hỗ trợ suốt ngày đêm',
    maxVehicles: null,
    maxUsers: null,
    quotaLabel: 'Không giới hạn xe · Không giới hạn tài khoản · API 24/7',
    quotaLabelEn: 'Unlimited vehicles · Unlimited accounts · 24/7 API',
    prices: {
      6: 24000000,
      12: 43200000,
    },
  },
};

export const ALLOWED_PROOF_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_PROOF_FILE_BYTES = 5 * 1024 * 1024;

export const validateProofImageFile = (file: File, lang: AdminLang = 'vi'): string | null => {
  const lowerName = String(file.name || '').toLowerCase();
  const hasValidExt = /\.(png|jpe?g|webp)$/i.test(lowerName);
  const hasValidMime = ALLOWED_PROOF_MIME_TYPES.includes(file.type);
  if (!hasValidMime || !hasValidExt) {
    return lang === 'en'
      ? `Invalid file "${file.name}". Only PNG, JPG, JPEG, or WEBP images are accepted.`
      : `Tệp "${file.name}" không hợp lệ. Chỉ chấp nhận hình ảnh định dạng PNG, JPG, JPEG hoặc WEBP.`;
  }
  if (file.size > MAX_PROOF_FILE_BYTES) {
    return lang === 'en'
      ? `File "${file.name}" exceeds the 5MB size limit.`
      : `Tệp "${file.name}" vượt quá dung lượng tối đa 5MB.`;
  }
  return null;
};

export const getPackagePrice = (
  tier: ServiceTier = 'PRO',
  duration: PackageDuration = 6
): number => {
  const tierConfig = SERVICE_TIERS[tier] || SERVICE_TIERS.PRO;
  return tierConfig.prices[duration] ?? SERVICE_TIERS.PRO.prices[6];
};

export const RENTAL_PACKAGES: RentalPackageOption[] = [
  {
    id: 'pkg-6m',
    planKey: 'PKG_6M',
    duration: 6,
    name: 'Gói 6 tháng',
    price: SERVICE_TIERS.PRO.prices[6],
    description: 'Sử dụng trọn gói hệ thống quản lý & giám sát trong 6 tháng',
  },
  {
    id: 'pkg-12m',
    planKey: 'PKG_12M',
    duration: 12,
    name: 'Gói 12 tháng',
    price: SERVICE_TIERS.PRO.prices[12],
    description: 'Sử dụng trọn gói trong 12 tháng (tiết kiệm 10% so với gói 6 tháng)',
  },
];

export const BILLING_STORAGE_KEY = 'sys_platform_billing';
export const TENANTS_STORAGE_KEY = 'sys_tenants';
export const PLATFORM_SYNC_EVENT = 'drivelinker:platform-sync';
export const LEGACY_PLATFORM_SYNC_EVENT = 'sys_platform_sync_v1';
export const EXPIRING_SOON_DAYS = 7;
export const MAX_PARTIAL_SETTLE_DAYS = 30;

const emitPlatformSyncEvents = (): void => {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PLATFORM_SYNC_EVENT));
      window.dispatchEvent(new Event(LEGACY_PLATFORM_SYNC_EVENT));
    }
  } catch {
    // ignore window event errors
  }
};

// ==========================================
// 2. SHARED HELPERS & REAL-TIME SYNC ENGINE
// ==========================================

export const compressImageToDataURL = (
  file: File,
  maxWidth = 1100,
  quality = 0.75
): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(typeof reader.result === 'string' ? reader.result : '');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.readAsDataURL(file);
  });

export const formatLocalDateISO = (date: Date): string => {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const parseISODateLocal = (isoDateStr: string): Date => {
  const normalized = String(isoDateStr || '').trim().slice(0, 10);
  const parts = normalized.split('-');
  if (parts.length === 3) {
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const day = Number(parts[2]);
    if (Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(day) && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
      const d = new Date(y, m - 1, day);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  const fallback = new Date(isoDateStr);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
};

export const calculateExactEndDate = (
  startDateStr: string,
  months: PackageDuration
): string => {
  if (!startDateStr) return '';
  const start = parseISODateLocal(startDateStr);
  const targetYear = start.getFullYear();
  const targetMonthIndex = start.getMonth() + months;
  const candidate = new Date(targetYear, targetMonthIndex, start.getDate());
  if (candidate.getMonth() !== ((targetMonthIndex % 12) + 12) % 12) {
    return formatLocalDateISO(new Date(targetYear, targetMonthIndex + 1, 0));
  }
  return formatLocalDateISO(candidate);
};

export const addDays = (dateStr: string, days: number): string => {
  const date = parseISODateLocal(dateStr || formatLocalDateISO(new Date()));
  date.setDate(date.getDate() + days);
  return formatLocalDateISO(date);
};

export const getLatestInvoiceEndForTenant = (
  invoices: BillingInvoice[],
  tenantId: string,
  tenantCode: string
): string => {
  const cleanCode = (tenantCode || '').trim().toUpperCase();
  let maxEnd = '';
  invoices.forEach((inv) => {
    const match =
      (tenantId && inv.tenantId === tenantId) ||
      (cleanCode && inv.tenantCode.toUpperCase() === cleanCode);
    if (!match) return;
    const exactEnd = calculateExactEndDate(inv.startDate, inv.duration);
    if (exactEnd && exactEnd > maxEnd) {
      maxEnd = exactEnd;
    }
  });
  return maxEnd;
};

export const resolveRenewalStartDate = (params: {
  invoices: BillingInvoice[];
  tenantId: string;
  tenantCode: string;
  fallbackEndDate?: string;
  preferredStartDate?: string;
  referenceDate?: string;
}): string => {
  const todayStr = params.referenceDate || formatLocalDateISO(new Date());
  const latestFromInvoices = getLatestInvoiceEndForTenant(
    params.invoices,
    params.tenantId,
    params.tenantCode
  );
  const effectiveCurrentEnd = latestFromInvoices || params.fallbackEndDate || '';

  if (effectiveCurrentEnd && effectiveCurrentEnd > todayStr) {
    if (params.preferredStartDate && params.preferredStartDate >= effectiveCurrentEnd) {
      return params.preferredStartDate;
    }
    return effectiveCurrentEnd;
  }

  if (params.preferredStartDate && params.preferredStartDate >= todayStr) {
    return params.preferredStartDate;
  }
  return todayStr;
};

const getDaysRemainingISO = (targetDateStr?: string): number => {
  if (!targetDateStr) return 999;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = parseISODateLocal(targetDateStr);
  target.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
};

export const validatePartialDueDate = (
  dueDateStr: string,
  maxEndDateStr?: string,
  baseDateStr?: string
): string | null => {
  const todayStr = baseDateStr || formatLocalDateISO(new Date());
  if (!dueDateStr) {
    return 'Vui lòng chọn ngày hẹn trả đủ phần còn lại.';
  }
  if (dueDateStr < todayStr) {
    return 'Ngày hẹn trả đủ không được nằm trong quá khứ.';
  }
  const maxAllowedByPolicy = addDays(todayStr, MAX_PARTIAL_SETTLE_DAYS);
  const ceilingDate =
    maxEndDateStr && maxEndDateStr < maxAllowedByPolicy
      ? maxEndDateStr
      : maxAllowedByPolicy;

  if (dueDateStr > ceilingDate) {
    return `Thời hạn trả đủ tối đa ${MAX_PARTIAL_SETTLE_DAYS} ngày (không vượt quá ${formatDateVN(ceilingDate)}).`;
  }
  return null;
};

export const formatVND = (amount: number): string =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(
    Math.max(0, amount || 0)
  );

export const formatDateVN = (isoDate?: string): string => {
  if (!isoDate) return '--/--/----';
  const normalized = String(isoDate).trim().slice(0, 10);
  const parts = normalized.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const normalizeTier = (rawTier: unknown): ServiceTier => {
  if (rawTier === 'BASIC' || rawTier === 'PRO' || rawTier === 'ENTERPRISE') {
    return rawTier;
  }
  return 'PRO';
};

export type InvoicePaymentState =
  | 'PAID'
  | 'PARTIAL'
  | 'EXPIRING_SOON'
  | 'PENDING'
  | 'OVERDUE';

export const getInvoicePaymentState = (
  inv: BillingInvoice,
  todayStr?: string
): InvoicePaymentState => {
  const refToday = todayStr || formatLocalDateISO(new Date());
  const total = inv.totalAmount || 0;
  const paid = Math.max(0, inv.paidAmount || 0);
  const remaining = Math.max(0, total - paid);
  const exactEnd = calculateExactEndDate(inv.startDate, inv.duration) || inv.endDate;

  const daysToEnd = getDaysRemainingISO(exactEnd);
  const effectiveDue = inv.remainingDueDate || inv.dueDate;
  const isDueOverdue = Boolean(effectiveDue && effectiveDue < refToday && remaining > 0);
  const isContractExpired = daysToEnd < 0;

  if (isContractExpired || isDueOverdue) {
    return 'OVERDUE';
  }

  if (paid > 0 && remaining > 0) {
    return 'PARTIAL';
  }

  const daysToDue = effectiveDue ? getDaysRemainingISO(effectiveDue) : 999;
  if (
    daysToEnd <= EXPIRING_SOON_DAYS ||
    (remaining > 0 && daysToDue <= EXPIRING_SOON_DAYS)
  ) {
    return 'EXPIRING_SOON';
  }

  if (remaining === 0 && total > 0) {
    return 'PAID';
  }

  return 'PENDING';
};

export const getOverdueAmountForInvoice = (inv: BillingInvoice): number => {
  const pkgPrice =
    typeof inv.totalAmount === 'number' && inv.totalAmount > 0
      ? inv.totalAmount
      : getPackagePrice(inv.tier || 'PRO', inv.duration || 6);
  const paid = Math.max(0, Number(inv.paidAmount) || 0);
  const remaining = Math.max(0, pkgPrice - paid);
  return remaining > 0 ? remaining : pkgPrice;
};

export const getReceivableAmountForInvoice = (
  inv: BillingInvoice,
  todayStr?: string
): number => {
  const state = getInvoicePaymentState(inv, todayStr);
  const pkgPrice =
    typeof inv.totalAmount === 'number' && inv.totalAmount > 0
      ? inv.totalAmount
      : getPackagePrice(inv.tier || 'PRO', inv.duration || 6);
  const paid = Math.max(0, Number(inv.paidAmount) || 0);
  const remaining = Math.max(0, pkgPrice - paid);

  if (state === 'OVERDUE') {
    return getOverdueAmountForInvoice(inv);
  }
  return remaining;
};

export const evaluateTenantLifecycle = (params: {
  rawStatus?: 'ACTIVE' | 'SUSPENDED';
  expiresAt: string;
  totalAmount: number;
  paidAmount: number;
  remainingDueDate?: string;
  isAdvanceForNextCycle?: boolean;
}): {
  status: 'ACTIVE' | 'SUSPENDED';
  lifecycleStatus: TenantLifecycleStatus;
  isPartialPayment: boolean;
  remainingAmount: number;
  daysUntilExpiry: number;
} => {
  const todayStr = formatLocalDateISO(new Date());
  const daysUntilExpiry = getDaysRemainingISO(params.expiresAt);
  const remainingAmount = Math.max(0, (params.totalAmount || 0) - (params.paidAmount || 0));
  const isPartialPayment =
    !params.isAdvanceForNextCycle &&
    (params.paidAmount || 0) > 0 &&
    remainingAmount > 0;
  const isExpired = daysUntilExpiry < 0;
  const isPartialOverdue =
    isPartialPayment &&
    Boolean(params.remainingDueDate && params.remainingDueDate < todayStr);
  const isUnpaidAtDue =
    !params.isAdvanceForNextCycle &&
    remainingAmount > 0 &&
    !isPartialPayment &&
    daysUntilExpiry <= 0;

  if (params.rawStatus === 'SUSPENDED' || isExpired || isPartialOverdue || isUnpaidAtDue) {
    return {
      status: 'SUSPENDED',
      lifecycleStatus: 'SUSPENDED',
      isPartialPayment,
      remainingAmount,
      daysUntilExpiry,
    };
  }

  if (isPartialPayment) {
    return {
      status: 'ACTIVE',
      lifecycleStatus: 'PARTIAL_PAID',
      isPartialPayment: true,
      remainingAmount,
      daysUntilExpiry,
    };
  }

  if (daysUntilExpiry <= EXPIRING_SOON_DAYS) {
    return {
      status: 'ACTIVE',
      lifecycleStatus: 'EXPIRING_SOON',
      isPartialPayment: false,
      remainingAmount,
      daysUntilExpiry,
    };
  }

  return {
    status: 'ACTIVE',
    lifecycleStatus: 'ACTIVE',
    isPartialPayment: false,
    remainingAmount,
    daysUntilExpiry,
  };
};

export const pickLatestInvoice = (
  currentBest: BillingInvoice | undefined,
  candidate: BillingInvoice
): BillingInvoice => {
  if (!currentBest) return candidate;
  const bestEnd =
    calculateExactEndDate(currentBest.startDate, currentBest.duration) ||
    currentBest.endDate ||
    '';
  const candEnd =
    calculateExactEndDate(candidate.startDate, candidate.duration) ||
    candidate.endDate ||
    '';
  const bestKey = `${bestEnd}__${currentBest.startDate || ''}__${currentBest.updatedAt || ''}`;
  const candKey = `${candEnd}__${candidate.startDate || ''}__${candidate.updatedAt || ''}`;
  return candKey >= bestKey ? candidate : currentBest;
};

const buildDefaultUnifiedData = (): {
  tenants: UnifiedTenantRecord[];
  invoices: BillingInvoice[];
} => {
  const today = formatLocalDateISO(new Date());
  const nowIso = new Date().toISOString();
  const pkg6 = RENTAL_PACKAGES[0];
  const proPrice6 = getPackagePrice('PRO', 6);
  const basicPrice6 = getPackagePrice('BASIC', 6);

  const companyAStart = addDays(today, -175);
  const companyAEnd = calculateExactEndDate(companyAStart, 6);

  const companyBStart = addDays(today, -185);
  const companyBEnd = calculateExactEndDate(companyBStart, 6);

  const companyCStart = addDays(today, -30);
  const companyCEnd = calculateExactEndDate(companyCStart, 6);
  const companyCRemainingDue = addDays(today, 14);

  const rawTenants: UnifiedTenantRecord[] = [
    {
      id: 'COMPANY_A',
      name: 'Demo CTY A',
      code: 'CTA2026',
      ownerName: 'Trần Văn A',
      phone: '0901234567',
      email: 'vanhanh@ctya-rental.vn',
      address: '123 Nguyễn Văn Linh, Đà Nẵng',
      status: 'ACTIVE',
      tier: 'PRO',
      plan: 'PKG_6M',
      packagePrice: proPrice6,
      monthlyFee: Math.round(proPrice6 / 6),
      activatedAt: companyAStart,
      expiresAt: companyAEnd,
      evidenceHistory: [],
      notes: 'Gói 6 tháng chuẩn',
      updatedAt: nowIso,
    },
    {
      id: 'COMPANY_B',
      name: 'Demo CTY B',
      code: 'CTB2026',
      ownerName: 'Lê Thị B',
      phone: '0912345678',
      email: 'contact@ctyb-fleet.vn',
      address: '456 Lê Duẩn, Hà Nội',
      status: 'SUSPENDED',
      tier: 'BASIC',
      plan: 'PKG_6M',
      packagePrice: basicPrice6,
      monthlyFee: Math.round(basicPrice6 / 6),
      activatedAt: companyBStart,
      expiresAt: companyBEnd,
      evidenceHistory: [],
      notes: 'Hết hạn gói 6 tháng và chưa gia hạn -> Tạm dừng',
      updatedAt: nowIso,
    },
    {
      id: 'COMPANY_C',
      name: 'Demo CTY C',
      code: 'CTC2026',
      ownerName: 'Phạm Văn C',
      phone: '0987654321',
      email: 'admin@ctyc-car.vn',
      address: '789 Nguyễn Huệ, TP. HCM',
      status: 'ACTIVE',
      tier: 'PRO',
      plan: 'PKG_6M',
      packagePrice: proPrice6,
      monthlyFee: Math.round(proPrice6 / 6),
      activatedAt: companyCStart,
      expiresAt: companyCEnd,
      evidenceHistory: [],
      notes: 'Thanh toán trước 1 phần cho gói 6 tháng, hẹn trả đủ trong 14 ngày',
      updatedAt: nowIso,
    },
  ];

  const rawInvoices: BillingInvoice[] = [
    {
      id: 'inv-001',
      invoiceCode: 'INV-2026-001',
      tenantId: 'COMPANY_A',
      tenantName: 'Demo CTY A',
      tenantCode: 'CTA2026',
      tier: 'PRO',
      tierName: SERVICE_TIERS.PRO.label,
      packageId: pkg6.id,
      packageName: pkg6.name,
      duration: 6,
      totalAmount: proPrice6,
      paidAmount: proPrice6,
      startDate: companyAStart,
      endDate: companyAEnd,
      dueDate: addDays(companyAStart, 7),
      paymentMethod: 'BANK_TRANSFER',
      note: 'Gói 6 tháng',
      updatedAt: nowIso,
    },
    {
      id: 'inv-002',
      invoiceCode: 'INV-2026-002',
      tenantId: 'COMPANY_B',
      tenantName: 'Demo CTY B',
      tenantCode: 'CTB2026',
      tier: 'BASIC',
      tierName: SERVICE_TIERS.BASIC.label,
      packageId: pkg6.id,
      packageName: pkg6.name,
      duration: 6,
      totalAmount: basicPrice6,
      paidAmount: 0,
      startDate: companyBStart,
      endDate: companyBEnd,
      dueDate: companyBEnd,
      paymentMethod: 'BANK_TRANSFER',
      note: 'Hết hạn chưa gia hạn -> Tạm dừng',
      updatedAt: nowIso,
    },
    {
      id: 'inv-003',
      invoiceCode: 'INV-2026-003',
      tenantId: 'COMPANY_C',
      tenantName: 'Demo CTY C',
      tenantCode: 'CTC2026',
      tier: 'PRO',
      tierName: SERVICE_TIERS.PRO.label,
      packageId: pkg6.id,
      packageName: pkg6.name,
      duration: 6,
      totalAmount: proPrice6,
      paidAmount: 8000000,
      remainingDueDate: companyCRemainingDue,
      isAdvanceForNextCycle: false,
      startDate: companyCStart,
      endDate: companyCEnd,
      dueDate: addDays(companyCStart, 7),
      paymentMethod: 'BANK_TRANSFER',
      note: 'Thanh toán trước 8.000.000 ₫, hẹn trả đủ trong 14 ngày',
      updatedAt: nowIso,
    },
  ];

  return { tenants: rawTenants, invoices: rawInvoices };
};

interface RawInvoiceInput {
  id?: string | number;
  invoiceCode?: string;
  tenantId?: string;
  tenantName?: string;
  organizationName?: string;
  tenantCode?: string;
  companyCode?: string;
  tier?: unknown;
  plan?: unknown;
  tierName?: string;
  packageName?: string;
  duration?: number;
  durationMonths?: number;
  planKey?: string;
  billingPeriod?: string;
  totalAmount?: number;
  amount?: number | string;
  paidAmount?: number;
  status?: string;
  remainingDueDate?: string;
  isAdvanceForNextCycle?: boolean;
  startDate?: string;
  endDate?: string;
  dueDate?: string;
  paymentMethod?: string;
  proofImage?: string;
  note?: string;
  updatedAt?: string;
  paidAt?: string;
  createdAt?: string;
}

interface RawTenantInput {
  id?: string | number;
  code?: string;
  name?: string;
  ownerName?: string;
  phone?: string;
  email?: string;
  address?: string;
  status?: string;
  tier?: unknown;
  plan?: string;
  packagePrice?: number;
  paidAmount?: number;
  remainingDueDate?: string;
  activatedAt?: string;
  evidenceHistory?: ContractEvidenceItem[];
  notes?: string;
  updatedAt?: string;
}

export const syncUnifiedPlatformData = (): {
  tenants: UnifiedTenantRecord[];
  invoices: BillingInvoice[];
} => {
  try {
    const today = formatLocalDateISO(new Date());
    const fallbackIso = '2026-01-01T00:00:00.000Z';
    const rawTenants = JSON.parse(localStorage.getItem(TENANTS_STORAGE_KEY) || '[]');
    const rawInvoices = JSON.parse(localStorage.getItem(BILLING_STORAGE_KEY) || '[]');

    const hasTenants = Array.isArray(rawTenants) && rawTenants.length > 0;
    const hasInvoices = Array.isArray(rawInvoices) && rawInvoices.length > 0;

    if (!hasTenants && !hasInvoices) {
      const seeded = buildDefaultUnifiedData();
      localStorage.setItem(TENANTS_STORAGE_KEY, JSON.stringify(seeded.tenants));
      localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(seeded.invoices));
      return syncUnifiedPlatformData();
    }

    const normalizedInvoices: BillingInvoice[] = [];
    const latestCurrentInvoiceByCode = new Map<string, BillingInvoice>();
    const latestCurrentInvoiceById = new Map<string, BillingInvoice>();
    const latestAnyInvoiceByCode = new Map<string, BillingInvoice>();
    const latestAnyInvoiceById = new Map<string, BillingInvoice>();

    if (hasInvoices) {
      (rawInvoices as RawInvoiceInput[]).forEach((item, idx: number) => {
        const duration: PackageDuration =
          item.duration === 12 ||
          item.durationMonths === 12 ||
          item.planKey === 'PKG_12M' ||
          String(item.billingPeriod || '').includes('12')
            ? 12
            : 6;
        const pkg = duration === 12 ? RENTAL_PACKAGES[1] : RENTAL_PACKAGES[0];
        const tier = normalizeTier(item.tier || item.plan);
        const rawAmount = typeof item.totalAmount === 'number' ? item.totalAmount : Number(item.amount);
        const totalAmount =
          Number.isFinite(rawAmount) && rawAmount > 0
            ? rawAmount
            : getPackagePrice(tier, duration);
        const rawPaid =
          typeof item.paidAmount === 'number'
            ? Number(item.paidAmount)
            : item.status === 'PAID'
              ? totalAmount
              : 0;
        const paidAmount = Math.min(totalAmount, Math.max(0, rawPaid));
        const start =
          item.startDate ||
          (typeof item.createdAt === 'string' ? item.createdAt.slice(0, 10) : addDays(today, -30));
        const end =
          typeof item.endDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.endDate)
            ? item.endDate.slice(0, 10)
            : calculateExactEndDate(start, duration);
        const rawCode = String(item.tenantCode || item.companyCode || `DN${idx + 1}`).toUpperCase();
        const code =
          rawCode === 'CTYA26'
            ? 'CTA2026'
            : rawCode === 'CTYB26'
              ? 'CTB2026'
              : rawCode === 'CTYC26'
                ? 'CTC2026'
                : rawCode;
        const resolvedTenantId =
          item.tenantId ||
          (code === 'CTA2026' ? 'COMPANY_A' : code === 'CTB2026' ? 'COMPANY_B' : code === 'CTC2026' ? 'COMPANY_C' : undefined);
        const tid = String(resolvedTenantId || code);
        const isAdvanceForNextCycle = Boolean(item.isAdvanceForNextCycle);

        const normalizedInv: BillingInvoice = {
          id: String(item.id || `inv-${idx + 1}`),
          invoiceCode: item.invoiceCode || `INV-2026-${String(idx + 1).padStart(3, '0')}`,
          tenantId: tid,
          tenantName: item.tenantName || item.organizationName || `Doanh nghiệp ${code}`,
          tenantCode: code,
          tier,
          tierName: item.tierName || SERVICE_TIERS[tier].label,
          packageId: pkg.id,
          packageName: item.packageName || pkg.name,
          duration,
          totalAmount,
          paidAmount,
          remainingDueDate:
            paidAmount > 0 && paidAmount < totalAmount
              ? item.remainingDueDate || addDays(today, 14)
              : undefined,
          isAdvanceForNextCycle,
          startDate: start,
          endDate: end,
          dueDate:
            (typeof item.dueDate === 'string' ? item.dueDate.slice(0, 10) : '') || addDays(start, 7),
          paymentMethod: item.paymentMethod === 'INVOICE' ? 'INVOICE' : 'BANK_TRANSFER',
          proofImage: item.proofImage || undefined,
          note: item.note,
          updatedAt: item.updatedAt || item.paidAt || item.createdAt || fallbackIso,
        };

        normalizedInvoices.push(normalizedInv);

        latestAnyInvoiceByCode.set(
          code,
          pickLatestInvoice(latestAnyInvoiceByCode.get(code), normalizedInv)
        );
        latestAnyInvoiceById.set(
          tid,
          pickLatestInvoice(latestAnyInvoiceById.get(tid), normalizedInv)
        );

        if (!isAdvanceForNextCycle) {
          latestCurrentInvoiceByCode.set(
            code,
            pickLatestInvoice(latestCurrentInvoiceByCode.get(code), normalizedInv)
          );
          latestCurrentInvoiceById.set(
            tid,
            pickLatestInvoice(latestCurrentInvoiceById.get(tid), normalizedInv)
          );
        }
      });
    }

    const unifiedTenants: UnifiedTenantRecord[] = [];
    const sourceTenants = hasTenants ? rawTenants : [];

    (sourceTenants as RawTenantInput[]).forEach((t, idx: number) => {
      const rawTenantCode = String(t.code || `CTY${260 + idx}`).toUpperCase();
      const code =
        rawTenantCode === 'CTYA26'
          ? 'CTA2026'
          : rawTenantCode === 'CTYB26'
            ? 'CTB2026'
            : rawTenantCode === 'CTYC26'
              ? 'CTC2026'
              : rawTenantCode;
      const id = String(t.id || `COMPANY_${idx + 1}`);

      const latestAnyInv =
        latestAnyInvoiceById.get(id) || latestAnyInvoiceByCode.get(code);
      const currentCycleInv =
        latestCurrentInvoiceById.get(id) ||
        latestCurrentInvoiceByCode.get(code) ||
        latestAnyInv;

      const activeRefInv = latestAnyInv || currentCycleInv;

      const planKey: 'PKG_6M' | 'PKG_12M' = activeRefInv
        ? activeRefInv.duration === 12
          ? 'PKG_12M'
          : 'PKG_6M'
        : t.plan === 'PKG_12M' || t.plan === 'ENTERPRISE'
          ? 'PKG_12M'
          : 'PKG_6M';

      const tier = normalizeTier(activeRefInv?.tier || t.tier);
      const duration: PackageDuration = planKey === 'PKG_12M' ? 12 : 6;
      const totalAmount =
        activeRefInv?.totalAmount && activeRefInv.totalAmount > 0
          ? activeRefInv.totalAmount
          : typeof t.packagePrice === 'number' && t.packagePrice > 0
            ? t.packagePrice
            : getPackagePrice(tier, duration);

      const activatedAt =
        activeRefInv?.startDate || t.activatedAt || addDays(today, -30);

      const canonicalEndDate =
        activeRefInv?.endDate || calculateExactEndDate(activatedAt, duration);

      const advanceInv = normalizedInvoices.find(
        (inv) =>
          (inv.tenantId === id || inv.tenantCode.toUpperCase() === code) &&
          Boolean(inv.isAdvanceForNextCycle)
      );
      const advanceNextCycleAmount = advanceInv ? advanceInv.paidAmount : 0;
      const advanceNextCycleDueDate = advanceInv?.remainingDueDate || undefined;

      const rawPaidAmount = activeRefInv
        ? activeRefInv.paidAmount
        : typeof t.paidAmount === 'number'
          ? t.paidAmount
          : t.status === 'SUSPENDED'
            ? 0
            : totalAmount;
      const paidAmount = Math.min(totalAmount, Math.max(0, rawPaidAmount));
      const remainingDueDate =
        paidAmount > 0 && paidAmount < totalAmount
          ? activeRefInv?.remainingDueDate || t.remainingDueDate || addDays(today, 14)
          : undefined;

      const rawStatus: 'ACTIVE' | 'SUSPENDED' =
        t.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';

      const lifecycle = evaluateTenantLifecycle({
        rawStatus,
        expiresAt: canonicalEndDate,
        totalAmount,
        paidAmount,
        remainingDueDate,
        isAdvanceForNextCycle: false,
      });

      const existingHistory: ContractEvidenceItem[] = Array.isArray(t.evidenceHistory)
        ? t.evidenceHistory
        : [];
      const tenantDisplayName =
        activeRefInv?.tenantName || t.name || `Doanh nghiệp #${idx + 1}`;

      unifiedTenants.push({
        id,
        name: tenantDisplayName,
        code,
        ownerName: t.ownerName || 'Chưa cập nhật',
        phone: t.phone || '',
        email: t.email || '',
        address: t.address || 'Chưa cập nhật',
        status: lifecycle.status,
        lifecycleStatus: lifecycle.lifecycleStatus,
        isPartialPayment: lifecycle.isPartialPayment,
        paidAmount,
        remainingAmount: lifecycle.remainingAmount,
        remainingDueDate,
        advanceNextCycleAmount,
        advanceNextCycleDueDate,
        daysUntilExpiry: lifecycle.daysUntilExpiry,
        tier,
        plan: planKey,
        packagePrice: totalAmount,
        monthlyFee: Math.round(totalAmount / duration),
        activatedAt,
        expiresAt: canonicalEndDate,
        evidenceHistory: existingHistory,
        notes: t.notes || '',
        updatedAt: activeRefInv?.updatedAt || t.updatedAt || fallbackIso,
      });
    });

    const finalInvoices =
      normalizedInvoices.length > 0
        ? normalizedInvoices
        : unifiedTenants.map((t, idx) => {
          const dur: PackageDuration = t.plan === 'PKG_12M' ? 12 : 6;
          return {
            id: `inv-sync-${t.id}`,
            invoiceCode: `INV-2026-${String(idx + 1).padStart(3, '0')}`,
            tenantId: t.id,
            tenantName: t.name,
            tenantCode: t.code,
            tier: t.tier,
            tierName: SERVICE_TIERS[t.tier].label,
            packageId: t.plan === 'PKG_12M' ? ('pkg-12m' as const) : ('pkg-6m' as const),
            packageName:
              t.plan === 'PKG_12M' ? RENTAL_PACKAGES[1].name : RENTAL_PACKAGES[0].name,
            duration: dur,
            totalAmount: t.packagePrice,
            paidAmount: t.paidAmount ?? t.packagePrice,
            remainingDueDate: t.remainingDueDate,
            isAdvanceForNextCycle: Boolean(t.advanceNextCycleAmount),
            startDate: t.activatedAt,
            endDate: calculateExactEndDate(t.activatedAt, dur),
            dueDate: addDays(t.activatedAt, 7),
            paymentMethod: 'BANK_TRANSFER' as const,
            proofImage:
              t.evidenceHistory && t.evidenceHistory.length > 0
                ? t.evidenceHistory[0].imageUrl
                : undefined,
            note: 'Đồng bộ từ danh sách doanh nghiệp',
            updatedAt: t.updatedAt || fallbackIso,
          };
        });

    localStorage.setItem(TENANTS_STORAGE_KEY, JSON.stringify(unifiedTenants));
    localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(finalInvoices));

    return { tenants: unifiedTenants, invoices: finalInvoices };
  } catch {
    return buildDefaultUnifiedData();
  }
};

export const computeUnifiedPlatformMetrics = (
  tenants: UnifiedTenantRecord[],
  invoices: BillingInvoice[],
  vehicleCountMap: Record<string, number> = {},
  devices: { id: string; type: string; status: string; tenantId?: string }[] = []
): UnifiedPlatformMetrics => {
  const todayStr = formatLocalDateISO(new Date());
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoStr = formatLocalDateISO(thirtyDaysAgo);

  const totalTenants = tenants.length;
  const activeTenants = tenants.filter((t) => t.status === 'ACTIVE');
  const suspendedTenants = tenants.filter((t) => t.status === 'SUSPENDED');
  const expiringSoonTenants = activeTenants.filter((t) => {
    const d = getDaysRemainingISO(t.expiresAt);
    return d >= 0 && d <= EXPIRING_SOON_DAYS;
  });
  const partialTenants = tenants.filter((t) => {
    if (t.status === 'SUSPENDED') return false;
    if (t.lifecycleStatus) return t.lifecycleStatus === 'PARTIAL_PAID';
    return (
      !t.advanceNextCycleAmount &&
      (t.paidAmount ?? 0) > 0 &&
      (t.remainingAmount ?? 0) > 0
    );
  });

  const newTenantsList = tenants.filter(
    (t) => t.activatedAt && t.activatedAt >= thirtyDaysAgoStr
  );

  const totalVehicles = tenants.reduce(
    (sum, t) => sum + (vehicleCountMap[t.id] || 0),
    0
  );

  const totalPackageValue =
    invoices.length > 0
      ? invoices.reduce((sum, inv) => sum + (inv.totalAmount || 0), 0)
      : tenants.reduce((sum, t) => sum + (t.packagePrice || 0), 0);

  const monthlyPackageRevenue = activeTenants.reduce((sum, t) => {
    const months: PackageDuration = t.plan === 'PKG_12M' ? 12 : 6;
    const pkgVal =
      typeof t.packagePrice === 'number' && t.packagePrice > 0
        ? t.packagePrice
        : getPackagePrice(t.tier || 'PRO', months);
    return sum + Math.round(pkgVal / months);
  }, 0);

  const arpu =
    activeTenants.length > 0 ? Math.round(totalPackageValue / activeTenants.length) : 0;

  const activeTenantIds = new Set(activeTenants.map((t) => t.id));
  const activeTenantCodes = new Set(
    activeTenants.map((t) => t.code.toUpperCase())
  );

  const currentCycleInvoices = invoices.filter((inv) => !inv.isAdvanceForNextCycle);
  const advanceNextCycleInvoices = invoices.filter((inv) =>
    Boolean(inv.isAdvanceForNextCycle)
  );

  const overdueInvoices = currentCycleInvoices.filter(
    (inv) => getInvoicePaymentState(inv, todayStr) === 'OVERDUE'
  );

  const currentPartialInvoices = currentCycleInvoices.filter(
    (inv) => getInvoicePaymentState(inv, todayStr) === 'PARTIAL'
  );

  const currentCycleDebtInvoices = currentCycleInvoices.filter((inv) => {
    const st = getInvoicePaymentState(inv, todayStr);
    return st === 'OVERDUE' || st === 'PARTIAL';
  });

  const totalOverdueDebt = overdueInvoices.reduce(
    (sum, inv) => sum + getOverdueAmountForInvoice(inv),
    0
  );

  const totalCurrentPartialRemaining = currentPartialInvoices.reduce(
    (sum, inv) => sum + Math.max(0, (inv.totalAmount || 0) - (inv.paidAmount || 0)),
    0
  );

  const totalRemainingAll = currentCycleInvoices.reduce(
    (sum, inv) => sum + getReceivableAmountForInvoice(inv, todayStr),
    0
  );

  const totalAdvancePaidNextCycle = advanceNextCycleInvoices.reduce(
    (sum, inv) => sum + Math.max(0, inv.paidAmount || 0),
    0
  );

  const totalAdvanceRemainingNextCycle = advanceNextCycleInvoices.reduce(
    (sum, inv) => sum + Math.max(0, (inv.totalAmount || 0) - (inv.paidAmount || 0)),
    0
  );

  const activeInvoices = invoices.filter(
    (inv) =>
      activeTenantIds.has(inv.tenantId) ||
      activeTenantCodes.has(inv.tenantCode.toUpperCase())
  );

  const totalCommittedInvoices = activeInvoices.reduce(
    (sum, inv) => sum + (inv.totalAmount || 0),
    0
  );

  const totalCollected = activeInvoices.reduce(
    (sum, inv) => sum + (inv.paidAmount || 0),
    0
  );

  const count6M = invoices.filter((item) => item.duration === 6).length;
  const count12M = invoices.filter((item) => item.duration === 12).length;

  const totalDevices = devices.length;
  const inUseDevices = devices.filter((d) => d.status === 'Đang sử dụng').length;
  const inStockDevices = devices.filter((d) => d.status === 'Tồn kho').length;
  const issueDevices = devices.filter((d) =>
    ['Lỗi', 'Bảo hành', 'Lỗi/Bảo hành'].includes(d.status)
  ).length;
  const cameraCount = devices.filter((d) => d.type === 'Camera').length;
  const gpsCount = devices.filter((d) => d.type !== 'Camera').length;

  return {
    totalTenants,
    activeCount: activeTenants.length,
    suspendedCount: suspendedTenants.length,
    expiringSoonCount: expiringSoonTenants.length,
    partialCount: partialTenants.length,
    newTenantsList,
    newTenantsCount: newTenantsList.length,
    totalVehicles,
    totalPackageValue,
    monthlyPackageRevenue,
    arpu,
    activeTenants,
    currentCycleDebtInvoices,
    overdueInvoices,
    currentPartialInvoices,
    advanceNextCycleInvoices,
    totalOverdueDebt,
    totalCurrentPartialRemaining,
    totalRemainingAll,
    totalAdvancePaidNextCycle,
    totalAdvanceRemainingNextCycle,
    totalCommittedInvoices,
    totalCollected,
    count6M,
    count12M,
    totalDevices,
    inUseDevices,
    inStockDevices,
    issueDevices,
    cameraCount,
    gpsCount
  };
};

export const commitUnifiedPlatformData = (
  nextTenants: UnifiedTenantRecord[],
  nextInvoices: BillingInvoice[]
): {
  tenants: UnifiedTenantRecord[];
  invoices: BillingInvoice[];
} => {
  localStorage.setItem(TENANTS_STORAGE_KEY, JSON.stringify(nextTenants));
  localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(nextInvoices));
  const synced = syncUnifiedPlatformData();
  localStorage.setItem(TENANTS_STORAGE_KEY, JSON.stringify(synced.tenants));
  localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(synced.invoices));
  emitPlatformSyncEvents();
  window.dispatchEvent(new Event('storage'));
  return synced;
};

export const settleTenantRemainingBalance = async (tenantId: string): Promise<boolean> => {
  try {
    const synced = syncUnifiedPlatformData();
    const targetTenant = synced.tenants.find((t) => t.id === tenantId);
    if (!targetTenant) return false;

    const nowIso = new Date().toISOString();
    const tenantInvoices = synced.invoices.filter(
      (inv) =>
        inv.tenantId === targetTenant.id ||
        inv.tenantCode.toUpperCase() === targetTenant.code.toUpperCase()
    );
    const latestInv = tenantInvoices.reduce<BillingInvoice | undefined>(
      (acc, cur) => pickLatestInvoice(acc, cur),
      undefined
    );

    if (hasRealCoreToken() && latestInv) {
      await coreAdminService.settleInvoice({
        invoiceId: /^\d+$/.test(String(latestInv.id)) ? latestInv.id : undefined,
        invoiceCode: latestInv.invoiceCode,
        amount: Math.max(1, (latestInv.totalAmount || 0) - (latestInv.paidAmount || 0)),
        paymentNote: `Quyết toán công nợ cho doanh nghiệp ${targetTenant.name}`
      });
    }

    const nextTenants = synced.tenants.map((t) => {
      if (t.id !== targetTenant.id) return t;
      const lifecycle = evaluateTenantLifecycle({
        rawStatus: 'ACTIVE',
        expiresAt: t.expiresAt,
        totalAmount: t.packagePrice,
        paidAmount: t.packagePrice,
        remainingDueDate: undefined,
        isAdvanceForNextCycle: false,
      });
      return {
        ...t,
        status: lifecycle.status,
        lifecycleStatus: lifecycle.lifecycleStatus,
        isPartialPayment: false,
        paidAmount: t.packagePrice,
        remainingAmount: 0,
        remainingDueDate: undefined,
        advanceNextCycleAmount: 0,
        advanceNextCycleDueDate: undefined,
        daysUntilExpiry: lifecycle.daysUntilExpiry,
        updatedAt: nowIso,
      };
    });

    const nextInvoices = synced.invoices.map((inv) => {
      if (!latestInv || inv.id !== latestInv.id) return inv;
      return {
        ...inv,
        paidAmount: inv.totalAmount,
        remainingDueDate: undefined,
        isAdvanceForNextCycle: false,
        updatedAt: nowIso,
      };
    });

    commitUnifiedPlatformData(nextTenants, nextInvoices);
    return true;
  } catch (err) {
    console.error('Lỗi quyết toán công nợ:', err);
    throw err;
  }
};

export const applyRenewalCycleShared = (params: ExecuteRenewalParams): {
  tenants: UnifiedTenantRecord[];
  invoices: BillingInvoice[];
  newInvoice: BillingInvoice;
} => {
  const synced = syncUnifiedPlatformData();
  const nowIso = new Date().toISOString();
  const cleanCode = params.tenantCode.trim().toUpperCase();

  const matchedTenant = synced.tenants.find(
    (t) => t.id === params.tenantId || t.code.toUpperCase() === cleanCode
  );

  const effectiveStartDate = resolveRenewalStartDate({
    invoices: synced.invoices,
    tenantId: params.tenantId,
    tenantCode: cleanCode,
    fallbackEndDate: matchedTenant?.expiresAt,
    preferredStartDate: params.startDate,
  });

  const computedEndDate = calculateExactEndDate(effectiveStartDate, params.duration);
  const totalAmount = getPackagePrice(params.tier, params.duration);
  const paidAmount = Math.min(totalAmount, Math.max(0, params.paidAmount));
  const remainingAmount = Math.max(0, totalAmount - paidAmount);
  const isAdvanceForNextCycle = paidAmount > 0 && remainingAmount > 0;
  const remainingDueDate = isAdvanceForNextCycle ? params.remainingDueDate : undefined;
  const tierOpt = SERVICE_TIERS[params.tier];
  const pkg = params.duration === 12 ? RENTAL_PACKAGES[1] : RENTAL_PACKAGES[0];

  const newInvoice: BillingInvoice = {
    id: `inv-${Date.now()}`,
    invoiceCode: `INV-2026-${String(synced.invoices.length + 1).padStart(3, '0')}`,
    tenantId: params.tenantId,
    tenantName: params.tenantName.trim(),
    tenantCode: cleanCode,
    tier: params.tier,
    tierName: tierOpt.label,
    packageId: pkg.id,
    packageName: pkg.name,
    duration: params.duration,
    totalAmount,
    paidAmount,
    remainingDueDate,
    isAdvanceForNextCycle,
    startDate: effectiveStartDate,
    endDate: computedEndDate,
    dueDate: params.dueDate || addDays(effectiveStartDate, 7),
    paymentMethod: params.paymentMethod,
    proofImage: params.proofImage,
    note:
      params.note?.trim() ||
      `Gia hạn kỳ mới ${pkg.name} (${formatDateVN(effectiveStartDate)} → ${formatDateVN(computedEndDate)})`,
    updatedAt: nowIso,
  };

  const nextInvoices = [newInvoice, ...synced.invoices];

  const renewalEvidence: ContractEvidenceItem = {
    id: `ev-${Date.now()}`,
    type: 'RENEWAL',
    title: `Minh chứng gia hạn (${newInvoice.invoiceCode})`,
    tierLabel: tierOpt.label,
    packageName: pkg.name,
    amount: totalAmount,
    startDate: effectiveStartDate,
    endDate: computedEndDate,
    imageUrl: params.proofImage,
    uploadedAt: nowIso,
    note: params.note?.trim() || undefined,
  };

  const nextTenants = synced.tenants.map((t) => {
    const isMatch =
      t.id === params.tenantId || t.code.toUpperCase() === cleanCode;
    if (!isMatch) return t;

    const nextExpiresAt = computedEndDate;
    const nextLifecycle = evaluateTenantLifecycle({
      rawStatus: 'ACTIVE',
      expiresAt: nextExpiresAt,
      totalAmount,
      paidAmount,
      remainingDueDate,
      isAdvanceForNextCycle,
    });

    return {
      ...t,
      tier: params.tier,
      plan: pkg.planKey,
      packagePrice: totalAmount,
      monthlyFee: Math.round(totalAmount / params.duration),
      activatedAt: effectiveStartDate,
      expiresAt: nextExpiresAt,
      status: nextLifecycle.status,
      lifecycleStatus: nextLifecycle.lifecycleStatus,
      isPartialPayment: nextLifecycle.isPartialPayment,
      paidAmount: isAdvanceForNextCycle ? t.paidAmount : paidAmount,
      remainingAmount: isAdvanceForNextCycle ? 0 : remainingAmount,
      remainingDueDate: isAdvanceForNextCycle ? undefined : remainingDueDate,
      advanceNextCycleAmount: isAdvanceForNextCycle ? paidAmount : 0,
      advanceNextCycleDueDate: isAdvanceForNextCycle ? remainingDueDate : undefined,
      daysUntilExpiry: nextLifecycle.daysUntilExpiry,
      evidenceHistory: [renewalEvidence, ...(t.evidenceHistory || [])],
      updatedAt: nowIso,
    };
  });

  const committed = commitUnifiedPlatformData(nextTenants, nextInvoices);
  return {
    tenants: committed.tenants,
    invoices: committed.invoices,
    newInvoice,
  };
};
