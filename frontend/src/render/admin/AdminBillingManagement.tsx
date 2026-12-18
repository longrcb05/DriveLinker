import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Search,
  CheckCircle2,
  Clock,
  AlertCircle,
  Calendar,
  Building2,
  FileText,
  X,
  RefreshCw,
  Trash2,
  Upload,
  Image as ImageIcon,
  Eye,
  Wallet,
  ArrowRight,
  ArrowLeft,
  QrCode,
  Copy,
  Check,
  Printer,
  Store,
  CreditCard,
} from 'lucide-react';
import { recordAdminAction } from './adminAudit';
import coreAdminService from '../../api/coreAdminService';
import { hasRealCoreToken } from '../../api/axiosClient';
import { getErrorMessage } from '../../utils/errorUtils';
import {
  ADMIN_LANG_CHANGE_EVENT,
  readAdminLang,
  translateFromViEn,
  SERVICE_TIERS,
  getPackagePrice,
  RENTAL_PACKAGES,
  getRentalPackageByDuration,
  formatPackageDurationLabel,
  durationToPlanKey,
  PLATFORM_SYNC_EVENT,
  LEGACY_PLATFORM_SYNC_EVENT,
  MAX_PARTIAL_SETTLE_DAYS,
  compressImageToDataURL,
  validateProofImageFile,
  formatLocalDateISO,
  calculateExactEndDate,
  addDays,
  resolveRenewalStartDate,
  validatePartialDueDate,
  formatVND,
  formatDateVN,
  getInvoicePaymentState,
  getReceivableAmountForInvoice,
  evaluateTenantLifecycle,
  pickLatestInvoice,
  syncUnifiedPlatformData,
  syncPlatformDataFromBackend,
  computeUnifiedPlatformMetrics,
  commitUnifiedPlatformData,
  applyRenewalCycleShared,
} from './adminBillingShared';
import type {
  AdminLang,
  PackageDuration,
  ServiceTier,
  RenewalChannel,
  ContractEvidenceItem,
  BillingInvoice,
  UnifiedTenantRecord,
  InvoicePaymentState,
} from './adminBillingShared';

// ==========================================
// 3. SHARED RENEWAL MODAL
// ==========================================

// [SỬA NỘI DUNG TÀI KHOẢN NGÂN HÀNG VIETQR] Đổi mã ngân hàng, STK, tên chủ tài khoản & thời gian hết hạn QR (giây)
const VIETQR_BANK_ID = 'MB';
const VIETQR_BANK_NAME = 'MBBank';
const VIETQR_ACCOUNT_NO = '9777887777';
const VIETQR_ACCOUNT_NAME = 'NGUYEN NHAT LONG';
const QR_SESSION_TTL_SECONDS = 15 * 60;

const formatCountdownMMSS = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export interface SharedRenewalModalProps {
  isOpen: boolean;
  onClose: () => void;
  tenantId: string;
  tenantName: string;
  tenantCode: string;
  currentExpiresAt?: string;
  initialTier?: ServiceTier;
  initialDuration?: PackageDuration;
  sourceInvoiceCode?: string;
  onCompleted: (result: {
    tenants: UnifiedTenantRecord[];
    invoices: BillingInvoice[];
    newInvoice: BillingInvoice;
  }) => void;
}

export const SharedRenewalModal: React.FC<SharedRenewalModalProps> = ({
  isOpen,
  onClose,
  tenantId,
  tenantName,
  tenantCode,
  currentExpiresAt,
  initialTier = 'ENTERPRISE',
  initialDuration = 6,
  sourceInvoiceCode,
  onCompleted,
}) => {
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

  const todayStr = useMemo(() => formatLocalDateISO(new Date()), []);

  const computeRenewalStart = useMemo(() => {
    const synced = syncUnifiedPlatformData();
    const matchedTenant = synced.tenants.find(
      (t) =>
        (tenantId && t.id === tenantId) ||
        (tenantCode && t.code.toUpperCase() === tenantCode.toUpperCase())
    );
    return resolveRenewalStartDate({
      invoices: synced.invoices,
      tenantId,
      tenantCode,
      fallbackEndDate: matchedTenant?.expiresAt || currentExpiresAt,
      preferredStartDate: todayStr,
      referenceDate: todayStr,
    });
  }, [isOpen, tenantId, tenantCode, currentExpiresAt, todayStr]);

  const [step, setStep] = useState<'SELECT' | 'PORTAL'>('SELECT');
  const [channel, setChannel] = useState<RenewalChannel>('QR_TRANSFER');

  const [selectedTier, setSelectedTier] = useState<ServiceTier>(initialTier);
  const [selectedDuration, setSelectedDuration] =
    useState<PackageDuration>(initialDuration);
  const [startDate, setStartDate] = useState<string>(computeRenewalStart);
  const [paymentMode, setPaymentMode] = useState<'FULL' | 'PARTIAL' | 'UNPAID'>(
    'FULL'
  );
  const [partialPaidInput, setPartialPaidInput] = useState<string>('3000000');
  const [remainingDueDateInput, setRemainingDueDateInput] = useState<string>(() =>
    addDays(todayStr, 14)
  );

  const [portalRefCode, setPortalRefCode] = useState<string>('');
  const [contractNumber, setContractNumber] = useState<string>('');
  const [counterStaffName, setCounterStaffName] = useState<string>('');
  const [proofImage, setProofImage] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [copiedField, setCopiedField] = useState<
    'CODE' | 'CONTENT' | 'ACCOUNT' | 'AMOUNT' | null
  >(null);
  const [qrLoadFailed, setQrLoadFailed] = useState<boolean>(false);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(QR_SESSION_TTL_SECONDS);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      const end = calculateExactEndDate(computeRenewalStart, initialDuration);
      const max14 = addDays(todayStr, 14);
      const stamp = Date.now().toString().slice(-6);
      const cleanCode = (tenantCode || 'DN').toUpperCase();
      const adminSession =
        sessionStorage.getItem('sys_core_admin_name') || 'Nguyễn Nhật Long';

      setStep('SELECT');
      setChannel('QR_TRANSFER');
      setSelectedTier(initialTier);
      setSelectedDuration(initialDuration);
      setStartDate(computeRenewalStart);
      setPaymentMode('FULL');
      setPartialPaidInput('3000000');
      setRemainingDueDateInput(end && end < max14 ? end : max14);
      setPortalRefCode(`DLQR${stamp}`);
      setContractNumber(`HDGH-${cleanCode}-${stamp}`);
      setCounterStaffName(adminSession);
      setProofImage('');
      setNote(sourceInvoiceCode ? `Gia hạn kỳ mới (${sourceInvoiceCode})` : '');
      setFormError('');
      setCopiedField(null);
      setQrLoadFailed(false);
      setQrSecondsLeft(QR_SESSION_TTL_SECONDS);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    isOpen,
    computeRenewalStart,
    initialTier,
    initialDuration,
    sourceInvoiceCode,
    tenantCode,
    todayStr,
  ]);

  useEffect(() => {
    if (!isOpen || step !== 'PORTAL' || channel !== 'QR_TRANSFER') return;
    const interval = window.setInterval(() => {
      setQrSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isOpen, step, channel]);

  const activePackage = useMemo(() => {
    const basePkg = getRentalPackageByDuration(selectedDuration);
    return {
      ...basePkg,
      price: getPackagePrice(selectedTier, selectedDuration),
    };
  }, [selectedTier, selectedDuration]);

  const computedEndDate = useMemo(
    () => calculateExactEndDate(startDate, selectedDuration),
    [startDate, selectedDuration]
  );

  const maxAllowedPartialDate = useMemo(() => {
    const policyMax = addDays(todayStr, MAX_PARTIAL_SETTLE_DAYS);
    if (computedEndDate && computedEndDate < policyMax) {
      return computedEndDate;
    }
    return policyMax;
  }, [todayStr, computedEndDate]);

  const financialSummary = useMemo(() => {
    let paidAmount = activePackage.price;
    if (paymentMode === 'UNPAID') {
      paidAmount = 0;
    } else if (paymentMode === 'PARTIAL') {
      const parsed = Number(partialPaidInput.replace(/[^0-9]/g, '')) || 0;
      paidAmount = Math.max(0, parsed);
    }
    const remainingAmount = Math.max(0, activePackage.price - paidAmount);
    return {
      totalAmount: activePackage.price,
      paidAmount,
      remainingAmount,
    };
  }, [activePackage.price, paymentMode, partialPaidInput]);

  if (!isOpen) return null;

  const transferContent = `GIAHAN ${tenantCode} ${selectedDuration}T ${portalRefCode}`;
  const qrTransferAmount =
    paymentMode === 'UNPAID' ? financialSummary.totalAmount : financialSummary.paidAmount;
  const vietQrUrl = `https://img.vietqr.io/image/${VIETQR_BANK_ID}-${VIETQR_ACCOUNT_NO}-compact2.png?amount=${qrTransferAmount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(VIETQR_ACCOUNT_NAME)}`;

  const handleRefreshQrSession = () => {
    const stamp = Date.now().toString().slice(-6);
    setPortalRefCode(`DLQR${stamp}`);
    setQrLoadFailed(false);
    setQrSecondsLeft(QR_SESSION_TTL_SECONDS);
  };

  const handleCopyText = (
    text: string,
    field: 'CODE' | 'CONTENT' | 'ACCOUNT' | 'AMOUNT'
  ) => {
    navigator.clipboard?.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const validateSelectionStep = (): boolean => {
    if (!startDate) {
      setFormError(
        adminLang === 'en'
          ? 'Please select a start date.'
          : 'Vui lòng chọn ngày bắt đầu hiệu lực kỳ mới.'
      );
      return false;
    }
    if (paymentMode === 'PARTIAL') {
      if (
        financialSummary.paidAmount <= 0 ||
        financialSummary.paidAmount >= financialSummary.totalAmount
      ) {
        setFormError(
          adminLang === 'en'
            ? `Partial amount must be between 1 and ${formatVND(financialSummary.totalAmount)}.`
            : `Số tiền trả trước phải lớn hơn 0 và nhỏ hơn ${formatVND(financialSummary.totalAmount)}.`
        );
        return false;
      }
      const dueErr = validatePartialDueDate(
        remainingDueDateInput,
        computedEndDate,
        todayStr,
        adminLang
      );
      if (dueErr) {
        setFormError(dueErr);
        return false;
      }
    }
    setFormError('');
    return true;
  };

  const handleGoToPortal = () => {
    if (!validateSelectionStep()) return;
    setQrLoadFailed(false);
    setQrSecondsLeft(QR_SESSION_TTL_SECONDS);
    setStep('PORTAL');
  };

  const handleProofUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validationError = validateProofImageFile(file, adminLang);
    if (validationError) {
      setFormError(validationError);
      e.target.value = '';
      return;
    }
    const compressed = await compressImageToDataURL(file);
    setProofImage(compressed);
    if (formError) setFormError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateSelectionStep()) {
      setStep('SELECT');
      return;
    }

    if (channel === 'QR_TRANSFER' && !portalRefCode.trim()) {
      setFormError(
        adminLang === 'en'
          ? 'Please enter a payment reference code.'
          : 'Vui lòng nhập hoặc giữ mã thanh toán để đối soát.'
      );
      return;
    }

    if (channel === 'COUNTER_CONTRACT' && !contractNumber.trim()) {
      setFormError(
        adminLang === 'en'
          ? 'Please enter a counter contract number.'
          : 'Vui lòng nhập số hợp đồng / phụ lục gia hạn tại quầy.'
      );
      return;
    }

    if (!proofImage) {
      setFormError(
        adminLang === 'en'
          ? 'Please upload proof image.'
          : 'Vui lòng tải lên ảnh minh chứng.'
      );
      return;
    }

    const remainingDueDate =
      paymentMode === 'PARTIAL' && financialSummary.remainingAmount > 0
        ? remainingDueDateInput
        : undefined;

    const channelPrefix =
      channel === 'COUNTER_CONTRACT'
        ? `[Tại quầy · Hợp đồng: ${contractNumber.trim().toUpperCase()}${counterStaffName.trim() ? ` · Nhân viên: ${counterStaffName.trim()}` : ''
        }]`
        : `[Chuyển khoản · Mã thanh toán: ${portalRefCode.trim().toUpperCase()}]`;

    const combinedNote = `${channelPrefix} ${note.trim()}`.trim();

    const generatedCode = `INV-${tenantCode.trim().toUpperCase()}-${Date.now().toString().slice(-6)}`;
    if (hasRealCoreToken()) {
      try {
        const bePlan = selectedTier === 'BASIC' ? 'STARTER' : 'ENTERPRISE';
        const orgMatch = /^ORG_(\d+)$/.exec(tenantId);
        const beInvRes = await coreAdminService.createBillingInvoice({
          organizationId: orgMatch ? Number(orgMatch[1]) : undefined,
          companyCode: tenantCode.trim().toUpperCase(),
          invoiceCode: generatedCode,
          plan: bePlan,
          tier: selectedTier,
          duration: selectedDuration,
          amount: financialSummary.totalAmount,
          paidAmount: financialSummary.paidAmount,
          status:
            financialSummary.remainingAmount === 0
              ? 'PAID'
              : financialSummary.paidAmount > 0
                ? 'PARTIAL'
                : 'PENDING',
          billingPeriod: `${startDate.slice(0, 7)}-${selectedDuration}M`,
          startDate,
          endDate: computedEndDate,
          dueDate: addDays(startDate, 7),
          remainingDueDate,
          paymentMethod: channel === 'COUNTER_CONTRACT' ? 'INVOICE' : 'BANK_TRANSFER',
          proofImage,
          note: combinedNote,
        });
        const beInvData = beInvRes?.data || beInvRes;
        const resolvedOrgId = beInvData?.organizationId || (orgMatch ? Number(orgMatch[1]) : 0);
        if (resolvedOrgId) {
          await coreAdminService.updateTenant(resolvedOrgId, {
            plan: bePlan,
            planExpiresAt: computedEndDate,
            status: 'ACTIVE',
          });
        }
      } catch (apiErr: unknown) {
        setFormError(getErrorMessage(apiErr, 'Không thể đồng bộ gia hạn lên máy chủ.'));
        return;
      }
    }

    const result = applyRenewalCycleShared({
      tenantId,
      tenantName,
      tenantCode,
      sourceInvoiceCode,
      tier: selectedTier,
      duration: selectedDuration,
      startDate,
      dueDate: addDays(startDate, 7),
      paymentMethod: channel === 'COUNTER_CONTRACT' ? 'INVOICE' : 'BANK_TRANSFER',
      paidAmount: financialSummary.paidAmount,
      remainingDueDate,
      proofImage,
      note: combinedNote,
    });

    onCompleted(result);
    onClose();
  };

  const getTierTitle = (tier: ServiceTier) =>
    tier === 'BASIC' ? tr('admin.tierBasic') : tr('admin.tierEnterprise');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        className={`bg-white rounded-2xl border border-slate-200 w-full ${
          step === 'PORTAL' ? 'max-w-xl' : 'max-w-lg'
        } max-h-[92vh] flex flex-col overflow-hidden shadow-xl transition-all`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {step === 'SELECT'
                  ? adminLang === 'en'
                    ? 'Renew Rental Cycle'
                    : 'Gia hạn kỳ thuê mới'
                  : channel === 'COUNTER_CONTRACT'
                    ? adminLang === 'en'
                      ? 'Counter Renewal Contract Portal'
                      : 'Cổng tạo hợp đồng gia hạn tại quầy'
                    : adminLang === 'en'
                      ? 'Payment Reference Portal'
                      : 'Cổng mã thanh toán chuyển khoản'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {tenantName} ({tenantCode}) · {formatDateVN(startDate)} →{' '}
                {formatDateVN(computedEndDate)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
          {formError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {formError}
            </div>
          )}

          {step === 'SELECT' ? (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {adminLang === 'en' ? 'Service Tier' : 'Hạng gói dịch vụ'}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {Object.values(SERVICE_TIERS).map((tierOpt) => {
                    const isSelected = selectedTier === tierOpt.key;
                    return (
                      <button
                        key={tierOpt.key}
                        type="button"
                        onClick={() => setSelectedTier(tierOpt.key)}
                        className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${isSelected
                          ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-xs'
                          : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold">{getTierTitle(tierOpt.key)}</span>
                          <span
                            className={`text-xs font-bold tabular-nums ${isSelected ? 'text-sky-300' : 'text-sky-600'
                              }`}
                          >
                            {formatVND(tierOpt.prices[selectedDuration])}
                          </span>
                        </div>
                        <div
                          className={`text-xs font-medium mt-1.5 ${isSelected ? 'text-slate-200' : 'text-slate-500'
                            }`}
                        >
                          {adminLang === 'en' ? tierOpt.quotaLabelEn : tierOpt.quotaLabel}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  {adminLang === 'en' ? 'Rental Duration' : 'Chọn gói thời hạn'}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {RENTAL_PACKAGES.map((pkg) => {
                    const isSelected = pkg.duration === selectedDuration;
                    const tierPkgPrice = getPackagePrice(selectedTier, pkg.duration);
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => setSelectedDuration(pkg.duration)}
                        className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${isSelected
                          ? 'border-sky-600 bg-sky-50/50 ring-1 ring-sky-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                      >
                        <div className="text-sm font-bold text-slate-900">
                          {formatPackageDurationLabel(pkg.duration, adminLang)}
                        </div>
                        <div className="text-sm font-bold text-sky-600 mt-1 tabular-nums">
                          {formatVND(tierPkgPrice)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Start Date' : 'Ngày bắt đầu hiệu lực'}
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-sky-500"
                  />
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {adminLang === 'en' ? 'End date' : 'Kết thúc kỳ'}:{' '}
                    <strong className="text-slate-700">{formatDateVN(computedEndDate)}</strong>{' '}
                    ({selectedDuration} {adminLang === 'en' ? 'months' : 'tháng'})
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Channel' : 'Hình thức thực hiện'}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setChannel('QR_TRANSFER')}
                      className={`h-10 px-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${channel === 'QR_TRANSFER'
                        ? 'bg-[#0B1324] text-white border-[#0B1324]'
                        : 'bg-white text-slate-700 border-slate-300'
                        }`}
                    >
                      <CreditCard className="w-3.5 h-3.5 shrink-0" />
                      <span>{adminLang === 'en' ? 'Payment Code' : 'Mã thanh toán'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannel('COUNTER_CONTRACT')}
                      className={`h-10 px-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${channel === 'COUNTER_CONTRACT'
                        ? 'bg-[#0B1324] text-white border-[#0B1324]'
                        : 'bg-white text-slate-700 border-slate-300'
                        }`}
                    >
                      <Store className="w-3.5 h-3.5 shrink-0" />
                      <span>{adminLang === 'en' ? 'At Counter' : 'Tại quầy'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {adminLang === 'en' ? 'Payment Status' : 'Tình trạng thanh toán'}
                </label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('FULL')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'FULL'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Paid in Full' : 'Trả đủ trọn gói'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('PARTIAL')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'PARTIAL'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Partial Payment' : 'Trả trước 1 phần'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('UNPAID')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'UNPAID'
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Unpaid' : 'Chưa thanh toán'}
                  </button>
                </div>

                {paymentMode === 'PARTIAL' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en' ? 'Prepaid Amount *' : 'Số tiền trả trước *'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={activePackage.price - 1}
                        value={partialPaidInput}
                        onChange={(e) => {
                          setPartialPaidInput(e.target.value);
                          if (formError) setFormError('');
                        }}
                        className="h-10 w-full px-3 text-sm font-semibold border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en'
                          ? `Settlement Due (max ${MAX_PARTIAL_SETTLE_DAYS}d) *`
                          : `Ngày hẹn trả đủ (tối đa ${MAX_PARTIAL_SETTLE_DAYS} ngày) *`}
                      </label>
                      <input
                        type="date"
                        min={todayStr}
                        max={maxAllowedPartialDate}
                        value={remainingDueDateInput}
                        onChange={(e) => {
                          setRemainingDueDateInput(e.target.value);
                          if (formError) setFormError('');
                        }}
                        className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {tr('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={handleGoToPortal}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--dl-admin-primary)] text-white hover:bg-[var(--dl-admin-primary-hover)] inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <span>{tr('common.confirm')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormError('');
                    setStep('SELECT');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-sky-600 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{adminLang === 'en' ? 'Back' : 'Quay lại'}</span>
                </button>

                {channel === 'QR_TRANSFER' && (
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                        proofImage
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : qrSecondsLeft > 0
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          proofImage
                            ? 'bg-emerald-500'
                            : qrSecondsLeft > 0
                              ? 'bg-amber-500 animate-pulse'
                              : 'bg-rose-500'
                        }`}
                      />
                      <span>
                        {proofImage
                          ? adminLang === 'en'
                            ? 'Receipt attached'
                            : 'Đã đính kèm biên lai'
                          : qrSecondsLeft > 0
                            ? adminLang === 'en'
                              ? 'Awaiting receipt verification'
                              : 'Đang chờ đối soát biên lai'
                            : adminLang === 'en'
                              ? 'QR expired'
                              : 'Mã QR đã hết hạn'}
                      </span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold tabular-nums ${
                        qrSecondsLeft <= 120
                          ? 'bg-rose-50 border-rose-200 text-rose-600'
                          : 'bg-sky-50 border-sky-200 text-sky-700'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      <span>{formatCountdownMMSS(qrSecondsLeft)}</span>
                    </span>
                  </div>
                )}
              </div>

              {channel === 'QR_TRANSFER' ? (
                <div className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/90 space-y-3">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
                    <div className="flex flex-col items-center gap-1.5 shrink-0">
                      <div className="w-44 h-44 sm:w-40 sm:h-40 rounded-xl bg-white border border-slate-200 p-1.5 shadow-2xs flex items-center justify-center overflow-hidden relative">
                        {!qrLoadFailed ? (
                          <img
                            src={vietQrUrl}
                            alt={`VietQR ${VIETQR_BANK_NAME} ${VIETQR_ACCOUNT_NO}`}
                            onError={() => setQrLoadFailed(true)}
                            className={`w-full h-full object-contain transition-opacity ${
                              qrSecondsLeft === 0 ? 'opacity-30 grayscale' : ''
                            }`}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-center p-2">
                            <QrCode className="w-16 h-16 text-slate-800" />
                            <span className="text-[10px] text-slate-500 mt-1">
                              {adminLang === 'en' ? 'Offline QR fallback' : 'Chế độ QR dự phòng'}
                            </span>
                          </div>
                        )}
                        {qrSecondsLeft === 0 && (
                          <button
                            type="button"
                            onClick={handleRefreshQrSession}
                            className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 text-xs font-bold text-sky-700 hover:text-sky-800 cursor-pointer gap-1"
                          >
                            <RefreshCw className="w-5 h-5" />
                            <span>{adminLang === 'en' ? 'Generate New QR' : 'Tạo mã QR mới'}</span>
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleRefreshQrSession}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:text-sky-700 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{adminLang === 'en' ? 'Refresh QR' : 'Làm mới mã QR'}</span>
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 w-full space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-500">
                          {adminLang === 'en' ? 'Bank' : 'Ngân hàng'}
                        </span>
                        <span className="font-bold text-slate-900">{VIETQR_BANK_NAME}</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-500">
                          {adminLang === 'en' ? 'Account No.' : 'Số tài khoản'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <code className="font-bold text-slate-900 tabular-nums">
                            {VIETQR_ACCOUNT_NO}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopyText(VIETQR_ACCOUNT_NO, 'ACCOUNT')}
                            className="p-1 rounded border border-slate-200 bg-white hover:border-sky-300 text-slate-600 cursor-pointer"
                            title={adminLang === 'en' ? 'Copy account number' : 'Sao chép số tài khoản'}
                          >
                            {copiedField === 'ACCOUNT' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-500">
                          {adminLang === 'en' ? 'Beneficiary' : 'Chủ tài khoản'}
                        </span>
                        <span className="font-bold text-slate-900">{VIETQR_ACCOUNT_NAME}</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80">
                        <span className="text-slate-500">
                          {adminLang === 'en' ? 'Amount' : 'Số tiền chuyển'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-extrabold text-sky-600 tabular-nums">
                            {formatVND(qrTransferAmount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyText(String(qrTransferAmount), 'AMOUNT')}
                            className="p-1 rounded border border-slate-200 bg-white hover:border-sky-300 text-slate-600 cursor-pointer"
                            title={adminLang === 'en' ? 'Copy amount' : 'Sao chép số tiền'}
                          >
                            {copiedField === 'AMOUNT' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1 pt-0.5">
                        <span className="text-slate-500 block">
                          {adminLang === 'en' ? 'Transfer Content' : 'Nội dung chuyển khoản'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <code className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-[11px] text-slate-900 truncate">
                            {transferContent}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleCopyText(transferContent, 'CONTENT')}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:border-sky-300 text-slate-600 cursor-pointer shrink-0"
                            title={adminLang === 'en' ? 'Copy transfer content' : 'Sao chép nội dung CK'}
                          >
                            {copiedField === 'CONTENT' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      {contractNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{tr('contracts.printPdf')}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={contractNumber}
                      onChange={(e) => setContractNumber(e.target.value.toUpperCase())}
                      className="h-10 px-3 text-sm font-semibold uppercase border border-slate-300 rounded-lg bg-white"
                    />
                    <input
                      type="text"
                      value={counterStaffName}
                      onChange={(e) => setCounterStaffName(e.target.value)}
                      className="h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              <div>
                {proofImage ? (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                    <img
                      src={proofImage}
                      alt="Proof"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setProofImage('')}
                      className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      {tr('common.delete')}
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-sky-400 bg-slate-50/70 transition-colors cursor-pointer text-center">
                    <Upload className="w-5 h-5 text-slate-400 mb-1.5" />
                    <span className="text-xs font-semibold text-slate-700">
                      {adminLang === 'en'
                        ? 'Upload proof image *'
                        : 'Tải lên ảnh minh chứng *'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleProofUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {tr('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--dl-admin-primary)] text-white hover:bg-[var(--dl-admin-primary-hover)] cursor-pointer shadow-2xs"
                >
                  {tr('common.save')}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
};

// ==========================================
// 4. MAIN COMPONENT: AdminBillingManagement
// ==========================================

export const AdminBillingManagement: React.FC = () => {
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

  const [invoices, setInvoices] = useState<BillingInvoice[]>(
    () => syncUnifiedPlatformData().invoices
  );
  const [tenantList, setTenantList] = useState<UnifiedTenantRecord[]>(
    () => syncUnifiedPlatformData().tenants
  );

  const [searchTerm, setSearchTerm] = useState('');
  const [durationFilter, setDurationFilter] = useState<'ALL' | PackageDuration>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InvoicePaymentState>('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [renewalTargetInv, setRenewalTargetInv] = useState<BillingInvoice | null>(null);
  const [previewProofImage, setPreviewProofImage] = useState<{
    title: string;
    subtitle: string;
    imageUrl: string;
  } | null>(null);

  const [partialTopUpInv, setPartialTopUpInv] = useState<BillingInvoice | null>(null);
  const [topUpAmountInput, setTopUpAmountInput] = useState<string>('');
  const [topUpNextDueDate, setTopUpNextDueDate] = useState<string>('');
  const [topUpError, setTopUpError] = useState<string>('');

  const [selectedTenantId, setSelectedTenantId] = useState<string>('CUSTOM');
  const [tenantName, setTenantName] = useState('');
  const [tenantCode, setTenantCode] = useState('');
  const [selectedTier, setSelectedTier] = useState<ServiceTier>('ENTERPRISE');
  const [selectedDuration, setSelectedDuration] = useState<PackageDuration>(6);
  const [startDate, setStartDate] = useState<string>(() => formatLocalDateISO(new Date()));
  const [dueDate, setDueDate] = useState<string>(() =>
    addDays(formatLocalDateISO(new Date()), 7)
  );
  const [paymentMethod, setPaymentMethod] = useState<'BANK_TRANSFER' | 'INVOICE'>('BANK_TRANSFER');
  const [proofImage, setProofImage] = useState<string>('');

  const [paymentMode, setPaymentMode] = useState<'FULL' | 'PARTIAL' | 'UNPAID'>('FULL');
  const [partialPaidInput, setPartialPaidInput] = useState<string>('5000000');
  const [remainingDueDateInput, setRemainingDueDateInput] = useState<string>(() =>
    addDays(formatLocalDateISO(new Date()), 14)
  );

  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');

  const adminName = sessionStorage.getItem('sys_core_admin_name') || 'Nguyễn Nhật Long';
  const adminUsername = sessionStorage.getItem('sys_core_username') || '';

  const logBillingAction = (action: string, details: string) => {
    recordAdminAction(
      action,
      details,
      adminUsername ? { username: adminUsername, fullName: adminName } : undefined
    );
  };

  useEffect(() => {
    const handleSync = () => {
      const synced = syncUnifiedPlatformData();
      setInvoices(synced.invoices);
      setTenantList(synced.tenants);
    };

    const loadRemoteInvoices = async () => {
      try {
        const snapshot = await syncPlatformDataFromBackend();
        if (snapshot) {
          setInvoices(snapshot.invoices);
          setTenantList(snapshot.tenants);
        }
      } catch {
        // fallback giữ nguyên dữ liệu local
      }
    };

    loadRemoteInvoices();

    window.addEventListener(PLATFORM_SYNC_EVENT, handleSync);
    window.addEventListener(LEGACY_PLATFORM_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleSync);
    return () => {
      window.removeEventListener(PLATFORM_SYNC_EVENT, handleSync);
      window.removeEventListener(LEGACY_PLATFORM_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  const persistAll = (nextInvoices: BillingInvoice[], nextTenants: UnifiedTenantRecord[]) => {
    const synced = commitUnifiedPlatformData(nextTenants, nextInvoices);
    setInvoices(synced.invoices);
    setTenantList(synced.tenants);
  };

  const todayStr = useMemo(() => formatLocalDateISO(new Date()), []);

  const activePackage = useMemo(() => {
    const basePkg = getRentalPackageByDuration(selectedDuration);
    return {
      ...basePkg,
      price: getPackagePrice(selectedTier, selectedDuration),
    };
  }, [selectedDuration, selectedTier]);

  const computedEndDate = useMemo(
    () => calculateExactEndDate(startDate, selectedDuration),
    [startDate, selectedDuration]
  );

  const maxAllowedPartialDate = useMemo(() => {
    const policyMax = addDays(todayStr, MAX_PARTIAL_SETTLE_DAYS);
    if (computedEndDate && computedEndDate < policyMax) {
      return computedEndDate;
    }
    return policyMax;
  }, [todayStr, computedEndDate]);

  const unifiedMetrics = useMemo(
    () => computeUnifiedPlatformMetrics(tenantList, invoices),
    [tenantList, invoices]
  );

  const tierCounts = useMemo(() => {
    let basic = 0;
    let enterprise = 0;
    invoices.forEach((inv) => {
      if (inv.tier === 'BASIC') {
        basic += 1;
      } else {
        enterprise += 1;
      }
    });
    return { basic, enterprise };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    return invoices.filter((item) => {
      const matchesSearch =
        item.tenantName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.invoiceCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.tenantCode.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesDuration = durationFilter === 'ALL' || item.duration === durationFilter;
      const itemState = getInvoicePaymentState(item, todayStr);
      const matchesStatus = statusFilter === 'ALL' || itemState === statusFilter;
      return matchesSearch && matchesDuration && matchesStatus;
    });
  }, [invoices, searchTerm, durationFilter, statusFilter, todayStr]);

  const handleOpenCreateModal = () => {
    const today = formatLocalDateISO(new Date());

    if (tenantList.length > 0) {
      const first = tenantList[0];
      const nextStart = resolveRenewalStartDate({
        invoices,
        tenantId: first.id,
        tenantCode: first.code,
        fallbackEndDate: first.expiresAt,
        preferredStartDate: today,
        referenceDate: today,
      });
      setSelectedTenantId(first.id);
      setTenantName(first.name);
      setTenantCode(first.code);
      setSelectedTier(first.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE');
      setStartDate(nextStart);
      setDueDate(addDays(nextStart, 7));
    } else {
      setSelectedTenantId('CUSTOM');
      setTenantName('');
      setTenantCode('');
      setSelectedTier('ENTERPRISE');
      setStartDate(today);
      setDueDate(addDays(today, 7));
    }

    setSelectedDuration(6);
    setPaymentMethod('BANK_TRANSFER');
    setProofImage('');
    setPaymentMode('FULL');
    setPartialPaidInput('5000000');
    setRemainingDueDateInput(addDays(today, 14));
    setNote('');
    setFormError('');
    setIsModalOpen(true);
  };

  const handleSelectExistingTenant = (value: string) => {
    setSelectedTenantId(value);
    if (value === 'CUSTOM') {
      setTenantName('');
      setTenantCode('');
      setSelectedTier('ENTERPRISE');
      setStartDate(todayStr);
      setDueDate(addDays(todayStr, 7));
      return;
    }
    const found = tenantList.find((t) => t.id === value);
    if (found) {
      const nextStart = resolveRenewalStartDate({
        invoices,
        tenantId: found.id,
        tenantCode: found.code,
        fallbackEndDate: found.expiresAt,
        preferredStartDate: todayStr,
        referenceDate: todayStr,
      });
      setTenantName(found.name);
      setTenantCode(found.code);
      setSelectedTier(found.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE');
      setStartDate(nextStart);
      setDueDate(addDays(nextStart, 7));
    }
  };

  const handleProofImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validationError = validateProofImageFile(file, adminLang);
    if (validationError) {
      setFormError(validationError);
      e.target.value = '';
      return;
    }
    const compressed = await compressImageToDataURL(file);
    setProofImage(compressed);
    if (formError) setFormError('');
  };

  const resolvePaidAmountFromForm = (pkgPrice: number): {
    paidAmount: number;
    remainingDueDate?: string;
    error?: string;
  } => {
    if (paymentMode === 'FULL') {
      return { paidAmount: pkgPrice, remainingDueDate: undefined };
    }
    if (paymentMode === 'UNPAID') {
      return { paidAmount: 0, remainingDueDate: undefined };
    }
    const parsedPartial = Number(partialPaidInput.replace(/[^0-9]/g, ''));
    if (!parsedPartial || parsedPartial <= 0) {
      return {
        paidAmount: 0,
        error:
          adminLang === 'en'
            ? 'Please enter a valid prepaid amount.'
            : 'Vui lòng nhập số tiền trả trước hợp lệ (lớn hơn 0).',
      };
    }
    if (parsedPartial >= pkgPrice) {
      return {
        paidAmount: 0,
        error:
          adminLang === 'en'
            ? 'Prepaid amount must be less than package total.'
            : `Số tiền trả trước phải nhỏ hơn giá trọn gói (${formatVND(pkgPrice)}).`,
      };
    }
    const dueErr = validatePartialDueDate(
      remainingDueDateInput,
      computedEndDate,
      todayStr,
      adminLang
    );
    if (dueErr) {
      return { paidAmount: 0, error: dueErr };
    }
    return {
      paidAmount: parsedPartial,
      remainingDueDate: remainingDueDateInput,
    };
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantName.trim()) {
      setFormError(
        adminLang === 'en' ? 'Please enter enterprise name.' : 'Vui lòng nhập tên doanh nghiệp.'
      );
      return;
    }
    if (!tenantCode.trim()) {
      setFormError(
        adminLang === 'en' ? 'Please enter enterprise code.' : 'Vui lòng nhập mã doanh nghiệp.'
      );
      return;
    }
    if (!startDate) {
      setFormError(
        adminLang === 'en' ? 'Please select start date.' : 'Vui lòng chọn ngày bắt đầu hiệu lực.'
      );
      return;
    }
    if (!proofImage) {
      setFormError(
        adminLang === 'en' ? 'Please upload proof image.' : 'Vui lòng tải lên hình ảnh minh chứng.'
      );
      return;
    }

    const paymentCheck = resolvePaidAmountFromForm(activePackage.price);
    if (paymentCheck.error) {
      setFormError(paymentCheck.error);
      return;
    }

    const nowIso = new Date().toISOString();
    const { paidAmount, remainingDueDate } = paymentCheck;
    const remainingAmount = Math.max(0, activePackage.price - paidAmount);
    const tierOpt = SERVICE_TIERS[selectedTier];
    const cleanCode = tenantCode.trim().toUpperCase();
    const resolvedTenantId =
      selectedTenantId !== 'CUSTOM' ? selectedTenantId : `COMPANY_${Date.now()}`;

    const effectiveStart = startDate;
    const exactEnd = calculateExactEndDate(effectiveStart, activePackage.duration);

    let newInvoiceId = `inv-${Date.now()}`;
    let newCode = `INV-${cleanCode}-${Date.now().toString().slice(-6)}`;

    if (hasRealCoreToken()) {
      try {
        const bePlan = selectedTier === 'BASIC' ? 'STARTER' : 'ENTERPRISE';
        const orgMatch = /^ORG_(\d+)$/.exec(resolvedTenantId);
        const createdRes = await coreAdminService.createBillingInvoice({
          organizationId: orgMatch ? Number(orgMatch[1]) : undefined,
          companyCode: cleanCode,
          invoiceCode: newCode,
          plan: bePlan,
          tier: selectedTier,
          duration: activePackage.duration,
          amount: activePackage.price,
          paidAmount,
          status:
            remainingAmount === 0
              ? 'PAID'
              : paidAmount > 0
                ? 'PARTIAL'
                : 'PENDING',
          billingPeriod: `${effectiveStart.slice(0, 7)}-${activePackage.duration}M`,
          startDate: effectiveStart,
          endDate: exactEnd,
          dueDate: dueDate || addDays(effectiveStart, 7),
          remainingDueDate,
          paymentMethod,
          proofImage,
          note: note.trim() || undefined,
        });
        const createdData = createdRes?.data || createdRes;
        if (createdData?.id) newInvoiceId = String(createdData.id);
        if (createdData?.invoiceCode) newCode = String(createdData.invoiceCode);
        const resolvedOrgId = createdData?.organizationId || (orgMatch ? Number(orgMatch[1]) : 0);
        if (resolvedOrgId) {
          await coreAdminService.updateTenant(resolvedOrgId, {
            plan: bePlan,
            planExpiresAt: exactEnd,
          });
        }
      } catch (apiErr: unknown) {
        setFormError(getErrorMessage(apiErr, 'Không thể lưu hóa đơn lên máy chủ.'));
        return;
      }
    }

    const newEvidence: ContractEvidenceItem = {
      id: `ev-${Date.now()}`,
      type: 'INITIAL',
      title: 'Hợp đồng đăng ký gói thuê',
      tierLabel: tierOpt.label,
      packageName: activePackage.name,
      amount: activePackage.price,
      startDate: effectiveStart,
      endDate: exactEnd,
      imageUrl: proofImage,
      uploadedAt: nowIso,
      note: note.trim() || undefined,
    };

    const lifecycle = evaluateTenantLifecycle({
      rawStatus: 'ACTIVE',
      expiresAt: exactEnd,
      totalAmount: activePackage.price,
      paidAmount,
      remainingDueDate,
      isAdvanceForNextCycle: false,
    });

    const newInvoice: BillingInvoice = {
      id: newInvoiceId,
      invoiceCode: newCode,
      tenantId: resolvedTenantId,
      tenantName: tenantName.trim(),
      tenantCode: cleanCode,
      tier: selectedTier,
      tierName: tierOpt.label,
      packageId: activePackage.id,
      packageName: activePackage.name,
      duration: activePackage.duration,
      totalAmount: activePackage.price,
      paidAmount,
      remainingDueDate,
      isAdvanceForNextCycle: false,
      startDate: effectiveStart,
      endDate: exactEnd,
      dueDate: dueDate || addDays(effectiveStart, 7),
      paymentMethod,
      proofImage,
      note: note.trim() || undefined,
      updatedAt: nowIso,
    };
    const nextInvoices = [newInvoice, ...invoices];

    const tenantExists = tenantList.some(
      (t) => t.id === resolvedTenantId || t.code.toUpperCase() === cleanCode
    );
    const nextTenants = tenantExists
      ? tenantList.map((t) =>
        t.id === resolvedTenantId || t.code.toUpperCase() === cleanCode
          ? {
            ...t,
            tier: selectedTier,
            plan: activePackage.planKey,
            status: lifecycle.status,
            lifecycleStatus: lifecycle.lifecycleStatus,
            isPartialPayment: lifecycle.isPartialPayment,
            paidAmount,
            remainingAmount,
            remainingDueDate,
            daysUntilExpiry: lifecycle.daysUntilExpiry,
            packagePrice: activePackage.price,
            monthlyFee: Math.round(activePackage.price / activePackage.duration),
            activatedAt: effectiveStart,
            expiresAt: exactEnd,
            evidenceHistory: [newEvidence, ...(t.evidenceHistory || [])],
            updatedAt: nowIso,
          }
          : t
      )
      : [
        ...tenantList,
        {
          id: resolvedTenantId,
          name: tenantName.trim(),
          code: cleanCode,
          ownerName: 'Chưa cập nhật',
          phone: '',
          email: '',
          address: 'Chưa cập nhật',
          status: lifecycle.status,
          lifecycleStatus: lifecycle.lifecycleStatus,
          isPartialPayment: lifecycle.isPartialPayment,
          paidAmount,
          remainingAmount,
          remainingDueDate,
          daysUntilExpiry: lifecycle.daysUntilExpiry,
          tier: selectedTier,
          plan: activePackage.planKey,
          packagePrice: activePackage.price,
          monthlyFee: Math.round(activePackage.price / activePackage.duration),
          activatedAt: effectiveStart,
          expiresAt: exactEnd,
          evidenceHistory: [newEvidence],
          notes: '',
          updatedAt: nowIso,
        },
      ];

    persistAll(nextInvoices, nextTenants);
    logBillingAction(
      adminLang === 'en' ? 'BILLING' : 'THANH TOÁN',
      `Lập phiếu ${newCode} cho ${tenantName.trim()} (${formatDateVN(effectiveStart)} → ${formatDateVN(exactEnd)})`
    );
    setIsModalOpen(false);
  };

  const openPartialTopUpModal = (inv: BillingInvoice) => {
    const rem = Math.max(0, (inv.totalAmount || 0) - (inv.paidAmount || 0));
    const exactEnd = calculateExactEndDate(inv.startDate, inv.duration) || inv.endDate;
    const defaultNext =
      exactEnd && exactEnd < addDays(todayStr, 7)
        ? exactEnd
        : addDays(todayStr, 7);
    setPartialTopUpInv(inv);
    setTopUpAmountInput(String(rem));
    setTopUpNextDueDate(inv.remainingDueDate || defaultNext);
    setTopUpError('');
  };

  const handleConfirmPartialTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partialTopUpInv) return;

    const currentRemaining = Math.max(
      0,
      (partialTopUpInv.totalAmount || 0) - (partialTopUpInv.paidAmount || 0)
    );
    const addPaid = Number(topUpAmountInput.replace(/[^0-9]/g, ''));

    if (!addPaid || addPaid <= 0) {
      setTopUpError(
        adminLang === 'en'
          ? 'Enter a valid amount.'
          : 'Vui lòng nhập số tiền thanh toán thêm lớn hơn 0.'
      );
      return;
    }
    if (addPaid > currentRemaining) {
      setTopUpError(
        adminLang === 'en'
          ? `Payment amount cannot exceed remaining balance (${formatVND(currentRemaining)}).`
          : `Số tiền thanh toán không được vượt quá công nợ còn lại (${formatVND(currentRemaining)}).`
      );
      return;
    }

    const nextPaidAmount = Math.min(
      partialTopUpInv.totalAmount,
      (partialTopUpInv.paidAmount || 0) + addPaid
    );
    const nextRemaining = Math.max(0, partialTopUpInv.totalAmount - nextPaidAmount);
    const nextRemainingDueDate =
      nextRemaining > 0 ? topUpNextDueDate : undefined;
    const exactEnd =
      calculateExactEndDate(partialTopUpInv.startDate, partialTopUpInv.duration) ||
      partialTopUpInv.endDate;

    if (nextRemaining > 0) {
      const dueErr = validatePartialDueDate(
        nextRemainingDueDate || '',
        exactEnd,
        todayStr,
        adminLang
      );
      if (dueErr) {
        setTopUpError(dueErr);
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const pkgPrice =
      partialTopUpInv.totalAmount ||
      getPackagePrice(partialTopUpInv.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE', partialTopUpInv.duration);

    const nextInvoices = invoices.map((item) =>
      item.id === partialTopUpInv.id
        ? {
          ...item,
          endDate: exactEnd,
          paidAmount: nextPaidAmount,
          remainingDueDate: nextRemainingDueDate,
          isAdvanceForNextCycle:
            nextRemaining > 0 ? Boolean(item.isAdvanceForNextCycle) : false,
          updatedAt: nowIso,
        }
        : item
    );

    const lifecycle = evaluateTenantLifecycle({
      rawStatus: 'ACTIVE',
      expiresAt: exactEnd,
      totalAmount: partialTopUpInv.totalAmount,
      paidAmount: nextPaidAmount,
      remainingDueDate: nextRemainingDueDate,
      isAdvanceForNextCycle: Boolean(partialTopUpInv.isAdvanceForNextCycle),
    });

    const nextTenants = tenantList.map((t) => {
      if (
        t.id !== partialTopUpInv.tenantId &&
        t.code.toUpperCase() !== partialTopUpInv.tenantCode.toUpperCase()
      ) {
        return t;
      }
      return {
        ...t,
        status: lifecycle.status,
        lifecycleStatus: lifecycle.lifecycleStatus,
        isPartialPayment: lifecycle.isPartialPayment,
        paidAmount: nextPaidAmount,
        remainingAmount: nextRemaining,
        remainingDueDate: nextRemainingDueDate,
        daysUntilExpiry: lifecycle.daysUntilExpiry,
        packagePrice: pkgPrice,
        monthlyFee: Math.round(pkgPrice / partialTopUpInv.duration),
        updatedAt: nowIso,
      };
    });

    if (hasRealCoreToken()) {
      try {
        await coreAdminService.settleInvoice({
          invoiceId: /^\d+$/.test(String(partialTopUpInv.id)) ? partialTopUpInv.id : undefined,
          invoiceCode: partialTopUpInv.invoiceCode,
          amount: addPaid,
          remainingDueDate: nextRemainingDueDate,
          paymentNote: `Thu thêm ${formatVND(addPaid)} cho ${partialTopUpInv.tenantName} (${partialTopUpInv.invoiceCode})`
        });
      } catch (apiErr: unknown) {
        setTopUpError(getErrorMessage(apiErr, 'Không thể đồng bộ thanh toán lên máy chủ.'));
        return;
      }
    }

    persistAll(nextInvoices, nextTenants);
    logBillingAction(
      adminLang === 'en' ? 'COLLECT' : 'THU TIỀN',
      `Thu thêm ${formatVND(addPaid)} cho ${partialTopUpInv.tenantName} (${partialTopUpInv.invoiceCode})`
    );
    setPartialTopUpInv(null);
  };

  const handleDeleteInvoice = async (inv: BillingInvoice) => {
    const cleanCode = inv.tenantCode.trim().toUpperCase();
    const remainingForTenant = invoices.filter(
      (item) =>
        item.id !== inv.id &&
        (item.tenantId === inv.tenantId ||
          item.tenantCode.trim().toUpperCase() === cleanCode)
    );

    const confirmMsg =
      adminLang === 'en'
        ? `Delete invoice ${inv.invoiceCode} for ${inv.tenantName}?`
        : `Xác nhận xóa phiếu ${inv.invoiceCode} của ${inv.tenantName}?`;

    if (!window.confirm(confirmMsg)) {
      return;
    }

    if (hasRealCoreToken() && /^\d+$/.test(String(inv.id))) {
      try {
        await coreAdminService.deleteBillingInvoice(inv.id);
      } catch (apiErr: unknown) {
        alert(getErrorMessage(apiErr, 'Không thể xóa hóa đơn trên máy chủ.'));
        return;
      }
    }

    const nextInvoices = invoices.filter((item) => item.id !== inv.id);
    const nowIso = new Date().toISOString();

    let nextTenants: UnifiedTenantRecord[];
    if (remainingForTenant.length === 0) {
      nextTenants = tenantList.filter(
        (t) =>
          t.id !== inv.tenantId &&
          t.code.trim().toUpperCase() !== cleanCode
      );
    } else {
      const latestRemaining = remainingForTenant.reduce<BillingInvoice | undefined>(
        (acc, cur) => pickLatestInvoice(acc, cur),
        undefined
      )!;
      const revertedEnd = calculateExactEndDate(
        latestRemaining.startDate,
        latestRemaining.duration
      );
      const revertedPlan = durationToPlanKey(latestRemaining.duration);
      const revertedLifecycle = evaluateTenantLifecycle({
        rawStatus: 'ACTIVE',
        expiresAt: revertedEnd,
        totalAmount: latestRemaining.totalAmount,
        paidAmount: latestRemaining.paidAmount,
        remainingDueDate: latestRemaining.remainingDueDate,
        isAdvanceForNextCycle: false,
      });

      nextTenants = tenantList.map((t) => {
        const match =
          t.id === inv.tenantId || t.code.trim().toUpperCase() === cleanCode;
        if (!match) return t;
        return {
          ...t,
          tier: latestRemaining.tier,
          plan: revertedPlan,
          packagePrice: latestRemaining.totalAmount,
          monthlyFee: Math.round(
            latestRemaining.totalAmount / latestRemaining.duration
          ),
          activatedAt: latestRemaining.startDate,
          expiresAt: revertedEnd,
          status: revertedLifecycle.status,
          lifecycleStatus: revertedLifecycle.lifecycleStatus,
          isPartialPayment: revertedLifecycle.isPartialPayment,
          paidAmount: latestRemaining.paidAmount,
          remainingAmount: revertedLifecycle.remainingAmount,
          remainingDueDate: latestRemaining.remainingDueDate,
          advanceNextCycleAmount: 0,
          advanceNextCycleDueDate: undefined,
          daysUntilExpiry: revertedLifecycle.daysUntilExpiry,
          updatedAt: nowIso,
        };
      });
    }

    persistAll(nextInvoices, nextTenants);
    logBillingAction(
      adminLang === 'en' ? 'DELETE' : 'XÓA',
      `Xóa phiếu ${inv.invoiceCode} của ${inv.tenantName}`
    );
  };

  const renderStatusBadge = (inv: BillingInvoice) => {
    const state = getInvoicePaymentState(inv, todayStr);
    if (state === 'PAID') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          {adminLang === 'en' ? 'Paid' : 'Đã thanh toán'}
        </span>
      );
    }
    if (state === 'PARTIAL') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
          <Wallet className="w-3.5 h-3.5 text-amber-600" />
          {inv.isAdvanceForNextCycle
            ? adminLang === 'en'
              ? 'Paid Ahead Next Cycle'
              : 'Trả trước kỳ mới'
            : tr('admin.statusPartial')}
        </span>
      );
    }
    if (state === 'EXPIRING_SOON') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200">
          <Clock className="w-3.5 h-3.5 text-sky-600" />
          {tr('admin.statusExpiring')}
        </span>
      );
    }
    if (state === 'OVERDUE') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700">
          <AlertCircle className="w-3.5 h-3.5" />
          {adminLang === 'en' ? 'Overdue' : 'Quá hạn'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
        <Clock className="w-3.5 h-3.5" />
        {adminLang === 'en' ? 'Pending' : 'Chờ thanh toán'}
      </span>
    );
  };

  return (
    <main className="w-full space-y-4 sm:space-y-5 text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200/80 shadow-xs text-xs text-slate-600 tabular-nums">
          <Wallet className="w-4 h-4 text-sky-600 shrink-0" />
          <span>{adminLang === 'en' ? 'Total Plan Value' : 'Tổng giá trị các gói'}:</span>
          <strong className="font-bold text-slate-900">
            {formatVND(unifiedMetrics.totalPackageValue)}
          </strong>
        </div>
        <button
          type="button"
          onClick={handleOpenCreateModal}
          className="h-9 px-4 rounded-xl bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs shadow-sky-500/20 active:scale-95"
        >
          <Plus className="w-4 h-4" />
          <span>
            {adminLang === 'en' ? 'Register New Plan' : 'Đăng ký gói thuê mới'}
          </span>
        </button>
      </div>

      {/* 3 THẺ THỐNG KÊ KPI ĐỒNG BỘ PHONG CÁCH DRIVELINKER */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {adminLang === 'en' ? 'COLLECTED' : 'ĐÃ THỰC THU'}
            </span>
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100/80 shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2 tabular-nums leading-none">
            {formatVND(unifiedMetrics.totalCollected)}
          </p>
          <span className="text-xs text-slate-500 mt-2 block tabular-nums">
            {adminLang === 'en' ? 'Remaining' : 'Còn phải thu'}:{' '}
            <strong className="text-slate-700">{formatVND(unifiedMetrics.totalRemainingAll)}</strong>
          </span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {adminLang === 'en' ? 'TOTAL PLAN VALUE' : 'TỔNG GIÁ TRỊ CÁC GÓI'}
            </span>
            <span className="p-2 rounded-xl bg-sky-50 text-sky-600 border border-sky-100/80 shrink-0">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-2 tabular-nums leading-none">
            {formatVND(unifiedMetrics.totalPackageValue)}
          </p>
          <span className="text-xs text-slate-500 mt-2 block tabular-nums">
            {invoices.length}{' '}
            {adminLang === 'en' ? 'registered plans' : 'gói đã đăng ký'} ·{' '}
            {tierCounts.basic} {tr('admin.tierBasic')} ·{' '}
            {tierCounts.enterprise} {tr('admin.tierEnterprise')}
          </span>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-rose-100 shadow-xs relative overflow-hidden flex flex-col justify-between">
          <div className="absolute top-0 right-0 w-20 h-20 bg-rose-500/10 rounded-bl-full pointer-events-none" />
          <div className="flex items-start justify-between gap-2 relative z-10">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
              {adminLang === 'en' ? 'OVERDUE DEBT' : 'CÔNG NỢ QUÁ HẠN'}
            </span>
            <span className="p-2 rounded-xl bg-rose-100/80 text-rose-600 shrink-0">
              <AlertCircle className="w-4 h-4" />
            </span>
          </div>
          <p
            className={`text-2xl sm:text-3xl font-black mt-2 tabular-nums leading-none relative z-10 ${
              unifiedMetrics.totalOverdueDebt > 0 ? 'text-rose-600' : 'text-slate-900'
            }`}
          >
            {formatVND(unifiedMetrics.totalOverdueDebt)}
          </p>
          <span className="text-xs text-slate-500 mt-2 block tabular-nums relative z-10">
            {unifiedMetrics.overdueInvoices.length}{' '}
            {adminLang === 'en' ? 'overdue invoice(s)' : 'phiếu quá hạn'}
          </span>
        </div>
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={tr('common.search')}
            className="h-9 w-full pl-9 pr-3 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={durationFilter}
            onChange={(e) =>
              setDurationFilter(
                e.target.value === 'ALL'
                  ? 'ALL'
                  : (Number(e.target.value) as PackageDuration)
              )
            }
            className="h-9 px-3 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
          >
            <option value="ALL">{tr('admin.filterAllPlans')}</option>
            <option value={6}>{tr('admin.pkg6m')}</option>
            <option value={12}>{tr('admin.pkg12m')}</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | InvoicePaymentState)}
            className="h-9 px-3 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
          >
            <option value="ALL">{tr('fleet.filterAllStatus')}</option>
            <option value="PAID">{adminLang === 'en' ? 'Paid' : 'Đã thanh toán'}</option>
            <option value="PARTIAL">{tr('admin.statusPartial')}</option>
            <option value="EXPIRING_SOON">{tr('admin.statusExpiring')}</option>
            <option value="PENDING">{adminLang === 'en' ? 'Pending' : 'Chờ thanh toán'}</option>
            <option value="OVERDUE">{adminLang === 'en' ? 'Overdue' : 'Quá hạn'}</option>
          </select>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="py-3.5 px-5">{adminLang === 'en' ? 'Invoice' : 'Mã phiếu'}</th>
                <th className="py-3.5 px-4">{tr('admin.colTenant')}</th>
                <th className="py-3.5 px-4">{tr('admin.colTierPlan')}</th>
                <th className="py-3.5 px-4">{adminLang === 'en' ? 'Term & Due' : 'Hiệu lực & Hẹn trả đủ'}</th>
                <th className="py-3.5 px-4 text-right">{adminLang === 'en' ? 'Paid / Total' : 'Đã trả / Tổng gói'}</th>
                <th className="py-3.5 px-4">{adminLang === 'en' ? 'Proof' : 'Minh chứng'}</th>
                <th className="py-3.5 px-4">{tr('common.status')}</th>
                <th className="py-3.5 px-5 text-right">{tr('admin.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500 text-sm">
                    {tr('common.noData')}
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv, idx) => {
                  const invState = getInvoicePaymentState(inv, todayStr);
                  const remaining = getReceivableAmountForInvoice(inv, todayStr);
                  const isUnpaid = remaining > 0;
                  const isPartial =
                    invState === 'PARTIAL' ||
                    ((inv.paidAmount || 0) > 0 &&
                      Math.max(0, (inv.totalAmount || 0) - (inv.paidAmount || 0)) > 0);
                  const tierLabel =
                    inv.tier === 'BASIC'
                      ? tr('admin.tierBasic')
                      : tr('admin.tierEnterprise');
                  const displayEndDate =
                    calculateExactEndDate(inv.startDate, inv.duration) || inv.endDate;

                  return (
                    <tr key={`inv-${inv.id}-${idx}`} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-5 font-mono text-xs font-semibold text-slate-700">
                        {inv.invoiceCode}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{inv.tenantName}</div>
                        <div className="text-xs text-slate-500">{inv.tenantCode}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-[#0F172A] text-white">
                            {tierLabel}
                          </span>
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {formatPackageDurationLabel(inv.duration, adminLang)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {formatDateVN(inv.startDate)} → {formatDateVN(displayEndDate)}
                          </span>
                        </div>
                        {isPartial && inv.remainingDueDate && (
                          <div className="text-[11px] font-semibold text-amber-700 mt-0.5">
                            {adminLang === 'en' ? 'Due full' : 'Hẹn trả đủ'}: {formatDateVN(inv.remainingDueDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums">
                        <div className="font-bold text-slate-900">
                          {formatVND(inv.paidAmount)} / {formatVND(inv.totalAmount)}
                        </div>
                        {remaining > 0 && (
                          <div className="text-[11px] font-semibold text-rose-600 mt-0.5">
                            {adminLang === 'en' ? 'Balance' : 'Còn nợ'}: {formatVND(remaining)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {inv.proofImage ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewProofImage({
                                title: `${inv.tenantName} · ${inv.invoiceCode}`,
                                subtitle: `${tierLabel} · ${formatPackageDurationLabel(inv.duration, adminLang)}`,
                                imageUrl: inv.proofImage || '',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-sky-600" />
                            <span>{adminLang === 'en' ? 'View' : 'Xem ảnh'}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">{tr('admin.noContractImg')}</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">{renderStatusBadge(inv)}</td>
                      <td className="py-3.5 px-5">
                        <div className="flex items-center justify-end gap-2 flex-wrap">
                          {isPartial && (
                            <button
                              type="button"
                              onClick={() => openPartialTopUpModal(inv)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
                            >
                              {adminLang === 'en' ? 'Collect Part' : 'Thu thêm'}
                            </button>
                          )}
                          {isUnpaid && (
                            <button
                              type="button"
                              onClick={() => openPartialTopUpModal(inv)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                            >
                              {tr('admin.settleDebtBtn')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setRenewalTargetInv(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>{tr('admin.renewBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteInvoice(inv)}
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

      {/* MODAL GIA HẠN DÙNG CHUNG */}
      <SharedRenewalModal
        isOpen={Boolean(renewalTargetInv)}
        onClose={() => setRenewalTargetInv(null)}
        tenantId={renewalTargetInv?.tenantId || ''}
        tenantName={renewalTargetInv?.tenantName || ''}
        tenantCode={renewalTargetInv?.tenantCode || ''}
        currentExpiresAt={
          renewalTargetInv
            ? calculateExactEndDate(
              renewalTargetInv.startDate,
              renewalTargetInv.duration
            ) || renewalTargetInv.endDate
            : undefined
        }
        initialTier={renewalTargetInv?.tier === 'BASIC' ? 'BASIC' : 'ENTERPRISE'}
        initialDuration={renewalTargetInv?.duration || 6}
        sourceInvoiceCode={renewalTargetInv?.invoiceCode}
        onCompleted={({ tenants: nextTenants, invoices: nextInvoices, newInvoice }) => {
          setTenantList(nextTenants);
          setInvoices(nextInvoices);
          logBillingAction(
            adminLang === 'en' ? 'RENEW' : 'GIA HẠN',
            `Tạo phiếu ${newInvoice.invoiceCode} gia hạn cho ${newInvoice.tenantName} (${formatDateVN(newInvoice.startDate)} → ${formatDateVN(newInvoice.endDate)})`
          );
        }}
      />

      {/* MODAL ĐĂNG KÝ GÓI THUÊ MỚI */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-600" />
                <h3 className="text-base font-bold text-slate-900">
                  {adminLang === 'en' ? 'Register New Plan' : 'Đăng ký gói thuê dịch vụ'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveInvoice} className="p-6 overflow-y-auto space-y-4">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                  {formError}
                </div>
              )}

              {tenantList.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {tr('admin.colTenant')}
                  </label>
                  <select
                    value={selectedTenantId}
                    onChange={(e) => handleSelectExistingTenant(e.target.value)}
                    className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {tenantList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.code})
                      </option>
                    ))}
                    <option value="CUSTOM">+ {tr('admin.addNewBtn')}</option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Enterprise Name *' : 'Tên doanh nghiệp *'}
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      disabled={selectedTenantId !== 'CUSTOM'}
                      value={tenantName}
                      onChange={(e) => setTenantName(e.target.value)}
                      className="h-10 w-full pl-9 pr-3 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Code *' : 'Mã doanh nghiệp *'}
                  </label>
                  <input
                    type="text"
                    disabled={selectedTenantId !== 'CUSTOM'}
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value.toUpperCase())}
                    className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg uppercase font-semibold disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {adminLang === 'en' ? 'Service Tier' : 'Hạng gói dịch vụ'}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {Object.values(SERVICE_TIERS).map((tierOpt) => {
                    const isSelected = selectedTier === tierOpt.key;
                    const label =
                      tierOpt.key === 'BASIC'
                        ? tr('admin.tierBasic')
                        : tr('admin.tierEnterprise');
                    return (
                      <button
                        key={tierOpt.key}
                        type="button"
                        onClick={() => setSelectedTier(tierOpt.key)}
                        className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${isSelected
                          ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-xs'
                          : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold">{label}</span>
                          <span
                            className={`text-xs font-bold tabular-nums ${isSelected ? 'text-sky-300' : 'text-sky-600'
                              }`}
                          >
                            {formatVND(tierOpt.prices[selectedDuration])}
                          </span>
                        </div>
                        <div
                          className={`text-xs font-medium mt-1.5 ${isSelected ? 'text-slate-200' : 'text-slate-500'
                            }`}
                        >
                          {adminLang === 'en' ? tierOpt.quotaLabelEn : tierOpt.quotaLabel}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">
                  {adminLang === 'en' ? 'Rental Duration' : 'Chọn gói thời hạn'}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {RENTAL_PACKAGES.map((pkg) => {
                    const isSelected = pkg.duration === selectedDuration;
                    const tierPkgPrice = getPackagePrice(selectedTier, pkg.duration);
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        onClick={() => setSelectedDuration(pkg.duration)}
                        className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${isSelected
                          ? 'border-sky-600 bg-sky-50/50 ring-1 ring-sky-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                      >
                        <div className="text-sm font-bold text-slate-900">
                          {formatPackageDurationLabel(pkg.duration, adminLang)}
                        </div>
                        <div className="text-sm font-bold text-sky-600 mt-1 tabular-nums">
                          {formatVND(tierPkgPrice)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Start Date' : 'Ngày bắt đầu hiệu lực'}
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      setDueDate(addDays(e.target.value, 7));
                    }}
                    className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg"
                  />
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {adminLang === 'en' ? 'End date' : 'Kết thúc kỳ'}:{' '}
                    <strong className="text-slate-700">{formatDateVN(computedEndDate)}</strong>{' '}
                    ({selectedDuration} {adminLang === 'en' ? 'months' : 'tháng'})
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {adminLang === 'en' ? 'Payment Method' : 'Hình thức thanh toán'}
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as 'BANK_TRANSFER' | 'INVOICE')
                    }
                    className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="BANK_TRANSFER">
                      {adminLang === 'en' ? 'Bank Transfer' : 'Chuyển khoản ngân hàng'}
                    </option>
                    <option value="INVOICE">
                      {adminLang === 'en' ? 'Credit Invoice' : 'Xuất hóa đơn công nợ'}
                    </option>
                  </select>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {adminLang === 'en' ? 'Payment Status' : 'Tình trạng thanh toán'}
                </label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('FULL')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'FULL'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Paid in Full' : 'Trả đủ trọn gói'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('PARTIAL')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'PARTIAL'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Partial Payment' : 'Trả trước 1 phần'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('UNPAID')}
                    className={`py-2 px-2.5 rounded-lg border font-semibold cursor-pointer ${paymentMode === 'UNPAID'
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white text-slate-700 border-slate-300'
                      }`}
                  >
                    {adminLang === 'en' ? 'Unpaid' : 'Chưa thanh toán'}
                  </button>
                </div>

                {paymentMode === 'PARTIAL' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en' ? 'Prepaid Amount *' : 'Số tiền trả trước *'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={activePackage.price - 1}
                        value={partialPaidInput}
                        onChange={(e) => {
                          setPartialPaidInput(e.target.value);
                          if (formError) setFormError('');
                        }}
                        className="h-10 w-full px-3 text-sm font-semibold border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {adminLang === 'en'
                          ? `Settlement Due (max ${MAX_PARTIAL_SETTLE_DAYS}d) *`
                          : `Ngày hẹn trả đủ (tối đa ${MAX_PARTIAL_SETTLE_DAYS} ngày) *`}
                      </label>
                      <input
                        type="date"
                        min={todayStr}
                        max={maxAllowedPartialDate}
                        value={remainingDueDateInput}
                        onChange={(e) => {
                          setRemainingDueDateInput(e.target.value);
                          if (formError) setFormError('');
                        }}
                        className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                {proofImage ? (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                    <img
                      src={proofImage}
                      alt="Proof"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setProofImage('')}
                      className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      {tr('common.delete')}
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-sky-400 bg-slate-50/70 transition-colors cursor-pointer text-center">
                    <Upload className="w-5 h-5 text-slate-400 mb-1.5" />
                    <span className="text-xs font-semibold text-slate-700">
                      {adminLang === 'en'
                        ? 'Upload proof image *'
                        : 'Tải lên ảnh minh chứng hợp đồng *'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleProofImageChange}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {tr('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--dl-admin-primary)] text-white hover:bg-[var(--dl-admin-primary-hover)] cursor-pointer shadow-2xs"
                >
                  {tr('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {partialTopUpInv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                {partialTopUpInv.tenantName}
              </h3>
              <button
                type="button"
                onClick={() => setPartialTopUpInv(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmPartialTopUp} className="p-6 space-y-4">
              {topUpError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                  {topUpError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {adminLang === 'en' ? 'Amount to Collect *' : 'Số tiền thanh toán đợt này *'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={topUpAmountInput}
                  onChange={(e) => {
                    setTopUpAmountInput(e.target.value);
                    if (topUpError) setTopUpError('');
                  }}
                  className="h-10 w-full px-3 text-sm font-bold border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {adminLang === 'en'
                    ? `Next Settlement Due (max ${MAX_PARTIAL_SETTLE_DAYS}d)`
                    : `Ngày hẹn trả đủ phần còn lại (tối đa ${MAX_PARTIAL_SETTLE_DAYS} ngày)`}
                </label>
                <input
                  type="date"
                  min={todayStr}
                  max={
                    partialTopUpInv.endDate &&
                      partialTopUpInv.endDate < addDays(todayStr, MAX_PARTIAL_SETTLE_DAYS)
                      ? partialTopUpInv.endDate
                      : addDays(todayStr, MAX_PARTIAL_SETTLE_DAYS)
                  }
                  value={topUpNextDueDate}
                  onChange={(e) => {
                    setTopUpNextDueDate(e.target.value);
                    if (topUpError) setTopUpError('');
                  }}
                  className="h-10 w-full px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPartialTopUpInv(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {tr('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                >
                  {tr('common.confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {previewProofImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          onClick={() => setPreviewProofImage(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-sky-600" />
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    {previewProofImage.title}
                  </h4>
                  <p className="text-xs text-slate-500">
                    {previewProofImage.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProofImage(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 bg-slate-100 flex items-center justify-center max-h-[78vh] overflow-auto">
              <img
                src={previewProofImage.imageUrl}
                alt={previewProofImage.title}
                className="max-w-full max-h-[72vh] rounded-lg object-contain shadow-sm"
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default AdminBillingManagement;
