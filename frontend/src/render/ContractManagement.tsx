import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ChevronRight, FileText, Printer,
  User, Eye, Search, ShieldAlert, Edit3, Trash2,
  RotateCcw, Clock, AlertTriangle, CheckCircle2, Car, X, Loader2, Calendar,
  PenTool, Eraser, Check, Users, Save
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import RequestPriceChangeModal from '../components/RequestPriceChangeModal';
import VehicleRecallModal from '../components/VehicleRecallModal';
import { useLanguage } from '../context/languageStore';
import { isManagerRole } from '../utils/roleUtils';
import contractService from '../api/contractService';
import customerService, { type CustomerData } from '../api/customerService';
import priceService from '../api/priceService';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { printContractElement } from '../utils/contractPrint';
import LegalContractDocument from '../components/LegalContractDocument';
import { getErrorMessage } from '../utils/errorUtils';
import {
  isUnassignedDriverLabel,
  subscribeFleetSync,
  vehicleService
} from '../services/vehicleService';

const computeRentalDays = (startRaw?: string, endRaw?: string, fallbackDays?: number): number => {
  if (startRaw && endRaw) {
    const startMs = new Date(startRaw).getTime();
    const endMs = new Date(endRaw).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      return Math.max(1, Math.ceil((endMs - startMs) / (1000 * 60 * 60 * 24)));
    }
  }
  return fallbackDays && fallbackDays > 0 ? fallbackDays : 1;
};

const isSignatureCanvasBlank = (canvas: HTMLCanvasElement | null): boolean => {
  if (!canvas) return true;
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) return false;
  }
  return true;
};

interface ContractPartyA {
  name?: string;
  partyAName?: string;
  address?: string;
  partyAAddress?: string;
  phone?: string;
  partyAPhone?: string;
  role?: string;
  partyARole?: string;
  representative?: string;
  partyARepresentative?: string;
}

interface ContractPartyB {
  name?: string;
  phone?: string;
  address?: string;
  cccd?: string;
  cccdDate?: string;
  cccdPlace?: string;
  licenseNumber?: string;
  licenseClass?: string;
  guarantorName?: string;
  guarantorRelation?: string;
  guarantorPhone?: string;
}

interface ContractFormSnapshot {
  carPlate?: string;
  partyAName?: string;
  partyAAddress?: string;
  partyAPhone?: string;
  partyARole?: string;
  partyARepresentative?: string;
  renterName?: string;
  renterPhone?: string;
  renterAddress?: string;
  cccdNumber?: string;
  cccdDate?: string;
  cccdPlace?: string;
  licenseNumber?: string;
  licenseClass?: string;
  guarantorName?: string;
  guarantorRelation?: string;
  guarantorPhone?: string;
  rentStartDate?: string;
  rentEndDate?: string;
  rentPrice?: string | number;
  depositAmount?: string | number;
  requireInvoice?: boolean;
  taxCode?: string;
  companyName?: string;
  companyAddress?: string;
  signatureData?: string | null;
}

interface StoredContractRecord {
  id: string;
  contractCode?: string;
  backendId?: number;
  vehicleId?: number;
  vehicleStatus?: string;
  tenantId?: string;
  partnerName?: string;
  partnerPhone?: string;
  driverName?: string | null;
  driverPhone?: string | null;
  carPlate?: string;
  type?: string;
  status?: string;
  recallStatus?: string;
  hasPendingRequest?: boolean;
  totalRentalAmount?: number;
  price?: number;
  rentPrice?: string | number;
  depositAmount?: number | string;
  rentalDays?: number;
  notes?: string;
  value?: string;
  rentStartDate?: string;
  rentEndDate?: string;
  date?: string;
  cccdNumber?: string;
  hasInvoice?: boolean;
  requireInvoice?: boolean;
  taxCode?: string;
  companyName?: string;
  companyAddress?: string;
  signature?: string | null;
  vehicleModel?: string;
  partyA?: ContractPartyA;
  partyB?: ContractPartyB;
  contractData?: ContractFormSnapshot;
  vehicle?: { licensePlate?: string; plate?: string; model?: string; price?: number | string };
  customer?: { fullName?: string; phone?: string };
  lastApprovalStatus?: string;
  lastApprovalNote?: string;
  lastApprovedAt?: string;
  [key: string]: unknown;
}

interface ContractDraftRecord extends StoredContractRecord {
  lastModified?: string;
  formData?: ContractFormSnapshot;
}

interface RawBackendContract {
  id: number;
  customerId?: number;
  vehicleId?: number;
  vehicleStatus?: string;
  customerName?: string;
  customerPhone?: string;
  driverName?: string | null;
  driverPhone?: string | null;
  licensePlate?: string;
  status?: string;
  recallStatus?: string;
  recallNote?: string | null;
  hasPendingPriceRequest?: boolean;
  signatureUrl?: string | null;
  reSignedAt?: string | null;
  price?: number;
  depositAmount?: number;
  notes?: string;
  startTime?: string;
  endTime?: string;
  createdAt?: string;
  vehicle?: { licensePlate?: string; plate?: string; model?: string; price?: number | string };
  customer?: { fullName?: string; phone?: string };
}

function ContractPrintDocument({ contract }: { contract: StoredContractRecord }) {
  const activeTenantName =
    localStorage.getItem('tenantName') || 'Công ty TNHH Vận tải & Cho thuê xe';
  const plate =
    contract.carPlate ||
    contract.vehicle?.plate ||
    contract.contractData?.carPlate ||
    '';
  const rawPartyAName =
    contract.partyA?.name ||
    contract.partyA?.partyAName ||
    contract.contractData?.partyAName ||
    activeTenantName;
  const partyAName = /drivelinker/i.test(rawPartyAName) ? activeTenantName : rawPartyAName;
  const partyAAddress =
    contract.partyA?.address ||
    contract.partyA?.partyAAddress ||
    contract.contractData?.partyAAddress ||
    '120 Hoàng Minh Thảo, Phường Hòa Khánh, TP Đà Nẵng';
  const partyAPhone =
    contract.partyA?.phone ||
    contract.partyA?.partyAPhone ||
    contract.contractData?.partyAPhone ||
    '0977737475';
  const partyARole =
    contract.partyA?.role ||
    contract.partyA?.partyARole ||
    contract.contractData?.partyARole ||
    'Giám đốc';
  const rawRepresentative =
    contract.partyA?.representative ||
    contract.partyA?.partyARepresentative ||
    contract.contractData?.partyARepresentative ||
    'Đại diện doanh nghiệp';
  const partyARepresentative = /drivelinker/i.test(rawRepresentative)
    ? 'Đại diện doanh nghiệp'
    : rawRepresentative;

  const renterName =
    contract.partnerName ||
    contract.partyB?.name ||
    contract.contractData?.renterName ||
    '';
  const renterPhone =
    contract.partnerPhone ||
    contract.partyB?.phone ||
    contract.contractData?.renterPhone ||
    '';
  const renterAddress =
    contract.partyB?.address ||
    contract.contractData?.renterAddress ||
    '';
  const renterCccd =
    contract.partyB?.cccd ||
    contract.cccdNumber ||
    contract.contractData?.cccdNumber ||
    '';
  const renterCccdDate =
    contract.partyB?.cccdDate || contract.contractData?.cccdDate || '';
  const renterCccdPlace =
    contract.partyB?.cccdPlace || contract.contractData?.cccdPlace || '';
  const renterLicense =
    contract.partyB?.licenseNumber || contract.contractData?.licenseNumber || '';
  const renterLicenseClass =
    contract.partyB?.licenseClass || contract.contractData?.licenseClass || '';
  const guarantorName =
    contract.partyB?.guarantorName || contract.contractData?.guarantorName || '';
  const guarantorRelation =
    contract.partyB?.guarantorRelation || contract.contractData?.guarantorRelation || '';
  const guarantorPhone =
    contract.partyB?.guarantorPhone || contract.contractData?.guarantorPhone || '';

  const rawRentPrice =
    contract.price ||
    contract.rentPrice ||
    contract.contractData?.rentPrice ||
    contract.vehicle?.price ||
    contract.value ||
    '';
  const rawDeposit =
    contract.depositAmount || contract.contractData?.depositAmount || '';

  const hasInvoice = Boolean(
    contract.hasInvoice ||
    contract.requireInvoice ||
    contract.contractData?.requireInvoice
  );
  const taxCode = contract.taxCode || contract.contractData?.taxCode || '';
  const companyName = contract.companyName || contract.contractData?.companyName || '';
  const companyAddress =
    contract.companyAddress || contract.contractData?.companyAddress || '';
  const signature = contract.signature || contract.contractData?.signatureData || null;

  const resolvedStart = contract.rentStartDate || contract.contractData?.rentStartDate;
  const resolvedEnd = contract.rentEndDate || contract.contractData?.rentEndDate;
  const computedDays = computeRentalDays(resolvedStart, resolvedEnd, contract.rentalDays);
  const numericUnitRate =
    typeof rawRentPrice === 'number'
      ? rawRentPrice
      : Number(String(rawRentPrice || '').replace(/[^\d]/g, '')) || 0;
  const computedTotalRental =
    numericUnitRate > 0 ? numericUnitRate * computedDays : contract.totalRentalAmount || undefined;

  return (
    <LegalContractDocument
      data={{
        contractCode: contract.id,
        signedDateText: contract.date || undefined,
        partyAName,
        partyAAddress,
        partyAPhone,
        partyARepresentative,
        partyARole,
        renterName,
        renterPhone,
        renterAddress,
        cccdNumber: renterCccd,
        cccdDate: renterCccdDate,
        cccdPlace: renterCccdPlace,
        licenseNumber: renterLicense,
        licenseClass: renterLicenseClass,
        guarantorName,
        guarantorRelation,
        guarantorPhone,
        carPlate: plate,
        vehicleModel: contract.vehicle?.model || contract.vehicleModel || undefined,
        rentStartDate: resolvedStart,
        rentEndDate: resolvedEnd,
        rentalDays: computedDays,
        rentPrice: rawRentPrice,
        totalRental: computedTotalRental,
        depositAmount: rawDeposit,
        requireInvoice: hasInvoice,
        companyName,
        taxCode,
        companyAddress,
        signatureData: signature
      }}
    />
  );
}

export default function ContractManagement() {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const userRole = localStorage.getItem('userRole') || 'TENANT_STAFF';
  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';

  const isManager = isManagerRole(userRole);

  const [activeTab, setActiveTab] = useState<'OFFICIAL' | 'DRAFT' | 'CUSTOMERS'>('OFFICIAL');
  const [contracts, setContracts] = useState<StoredContractRecord[]>([]);
  const [drafts, setDrafts] = useState<ContractDraftRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerData[]>([]);
  const [editingCustomer, setEditingCustomer] = useState<CustomerData | null>(null);
  const [customerForm, setCustomerForm] = useState({
    fullName: '',
    phone: '',
    idCardNumber: '',
    drivingLicense: '',
    address: '',
  });
  const [customerFormError, setCustomerFormError] = useState('');
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [viewingContract, setViewingContract] = useState<StoredContractRecord | null>(null);
  const [isReSigning, setIsReSigning] = useState(false);
  const [isReSignDrawing, setIsReSignDrawing] = useState(false);
  const [hasReSignStrokes, setHasReSignStrokes] = useState(false);
  const [reSignError, setReSignError] = useState('');
  const reSignCanvasRef = useRef<HTMLCanvasElement>(null);
  const [requestContractId, setRequestContractId] = useState<string | null>(null);
  const [recallingContract, setRecallingContract] = useState<StoredContractRecord | null>(null);
  const [handoverContract, setHandoverContract] = useState<StoredContractRecord | null>(null);
  const [isHandingOver, setIsHandingOver] = useState(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [feedbackModal, setFeedbackModal] = useState<{
    type: 'success' | 'error' | 'warning';
    title: string;
    message: string;
    contractCode?: string;
    plate?: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!localStorage.getItem('sys_price_requests')) {
      localStorage.setItem('sys_price_requests', JSON.stringify([]));
    }

    let allContracts: StoredContractRecord[] = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');

    // Đồng bộ từ Backend API nếu có token xác thực thực
    try {
      if (hasRealTenantToken()) {
        const beRes = await contractService.getAll();
        const beList = beRes?.data || beRes;
        if (Array.isArray(beList)) {
          const prevById = new Map<string, StoredContractRecord>();
          allContracts
            .filter((c) => c.tenantId === tenantId)
            .forEach((c) => {
              if (c.backendId) prevById.set(String(c.backendId), c);
              if (c.id) prevById.set(String(c.id), c);
            });

          const syncedForTenant: StoredContractRecord[] = (beList as RawBackendContract[]).map((bc) => {
            const cId = `HD-${bc.id}`;
            const cur: Partial<StoredContractRecord> = prevById.get(String(bc.id)) || prevById.get(cId) || {};
            const normalizedRecall = bc.recallStatus || 'NONE';
            const isHistoricalContract =
              bc.status === 'COMPLETED' ||
              bc.status === 'CANCELLED' ||
              normalizedRecall === 'COMPLETED' ||
              normalizedRecall === 'RECALLED';
            const liveVehicleDriver =
              bc.driverName || (bc.vehicle as { driverName?: string } | undefined)?.driverName || null;
            const liveVehicleDriverPhone =
              bc.driverPhone || (bc.vehicle as { driverPhone?: string } | undefined)?.driverPhone || null;

            const cleanLiveDriver = !isUnassignedDriverLabel(liveVehicleDriver)
              ? String(liveVehicleDriver).trim()
              : null;
            const cleanLivePhone = liveVehicleDriverPhone ? String(liveVehicleDriverPhone).trim() : null;
            const contractCustomerName = bc.customerName || bc.customer?.fullName || cur.partnerName || 'Khách hàng';
            const contractCustomerPhone = bc.customerPhone || bc.customer?.phone || cur.partnerPhone || '';

            const unitRate = Number(bc.price || 0);
            const rentalDays = computeRentalDays(bc.startTime, bc.endTime, cur.rentalDays);
            const totalRentalAmount = unitRate > 0 ? unitRate * rentalDays : 0;

            const syncedSignature = bc.signatureUrl || cur.signature || cur.contractData?.signatureData || null;
            const syncedReSignedAt = bc.reSignedAt || (typeof cur.reSignedAt === 'string' ? cur.reSignedAt : undefined);

            return {
              ...cur,
              id: cId,
              contractCode: cId,
              backendId: bc.id,
              customerId: bc.customerId ?? (typeof cur.customerId === 'number' ? cur.customerId : undefined),
              vehicleId: bc.vehicleId ?? cur.vehicleId,
              vehicleStatus: bc.vehicleStatus ?? cur.vehicleStatus,
              tenantId,
              // Tài xế phụ trách chính là khách hàng thuê xe:
              // - Hợp đồng đang hiệu lực/chờ bàn giao đồng bộ trực tiếp theo tài xế mới nhất của xe từ Fleet Management
              // - Hợp đồng lịch sử (COMPLETED/CANCELLED) giữ nguyên khách hàng gốc của hợp đồng, không bị ghi đè
              partnerName: isHistoricalContract ? contractCustomerName : (cleanLiveDriver || contractCustomerName),
              partnerPhone: isHistoricalContract ? contractCustomerPhone : (cleanLivePhone || contractCustomerPhone),
              driverName: isHistoricalContract ? null : cleanLiveDriver,
              driverPhone: isHistoricalContract ? null : cleanLivePhone,
              carPlate: bc.licensePlate || bc.vehicle?.licensePlate || cur.carPlate || '---',
              type: 'E_CONTRACT',
              status: bc.status || 'DRAFT',
              recallStatus: normalizedRecall,
              recallNote: bc.recallNote ?? (typeof cur.recallNote === 'string' ? cur.recallNote : null),
              hasPendingRequest: Boolean(bc.hasPendingPriceRequest),
              signature: syncedSignature,
              ...(syncedReSignedAt ? { reSignedAt: syncedReSignedAt } : {}),
              ...(syncedSignature && cur.contractData
                ? { contractData: { ...cur.contractData, signatureData: syncedSignature } }
                : {}),
              rentalDays,
              totalRentalAmount,
              price: unitRate,
              depositAmount: bc.depositAmount ?? cur.depositAmount ?? 0,
              notes: bc.notes ?? cur.notes ?? '',
              value: `${unitRate.toLocaleString('vi-VN')} VNĐ`,
              rentStartDate: bc.startTime ? bc.startTime.slice(0, 16) : '',
              rentEndDate: bc.endTime ? bc.endTime.slice(0, 16) : '',
              date: bc.createdAt ? new Date(bc.createdAt).toLocaleDateString('vi-VN') : '',
              vehicle: bc.vehicle,
              customer: bc.customer
            };
          });

          allContracts = [
            ...allContracts.filter((c) => c.tenantId !== tenantId),
            ...syncedForTenant
          ];
          localStorage.setItem('sys_e_contracts', JSON.stringify(allContracts));
        }

        // Tải danh sách hồ sơ khách hàng riêng từ Backend cho tab Hồ sơ khách hàng (CM_05)
        try {
          const custRes = await customerService.getAll();
          const custList = custRes?.data || custRes;
          if (Array.isArray(custList)) {
            setCustomers(custList as CustomerData[]);
          }
        } catch (custErr) {
          console.warn('Backend customers sync fallback:', custErr);
        }
      }
    } catch (err) {
      console.warn('Backend contract sync fallback:', err);
    }

    setContracts(allContracts.filter((c) => c.tenantId === tenantId));

    const legacyDrafts: ContractDraftRecord[] = JSON.parse(localStorage.getItem(`sys_contract_drafts_${tenantId}`) || '[]');
    const standardDrafts: ContractDraftRecord[] = JSON.parse(localStorage.getItem('sys_contract_drafts') || '[]');
    const draftMap = new Map<string, ContractDraftRecord>();
    [...legacyDrafts, ...standardDrafts].forEach((d) => {
      if (d && d.id) draftMap.set(d.id, d);
    });
    const merged = Array.from(draftMap.values());
    localStorage.setItem('sys_contract_drafts', JSON.stringify(merged));

    // Làm giàu tài xế phụ trách mới nhất từ Fleet cho các bản nháp theo biển số xe
    const fleetByPlate = new Map<string, { driver: string | null; phone: string | null }>();
    try {
      const rawVehicles = JSON.parse(localStorage.getItem('sys_vehicles') || '[]');
      if (Array.isArray(rawVehicles)) {
        rawVehicles
          .filter((v: { tenantId?: string }) => v?.tenantId === tenantId)
          .forEach((v: { plate?: string; driver?: string; driverPhone?: string }) => {
            const key = String(v.plate || '').replace(/\./g, '').toUpperCase().trim();
            if (!key) return;
            fleetByPlate.set(key, {
              driver: !isUnassignedDriverLabel(v.driver) ? String(v.driver).trim() : null,
              phone: v.driverPhone ? String(v.driverPhone).trim() : null,
            });
          });
      }
    } catch {
      // ignore
    }

    const enrichedDrafts = merged
      .filter((d) => d.tenantId === tenantId)
      .map((d) => {
        const draftPlate = String(d.carPlate || d.formData?.carPlate || d.contractData?.carPlate || '').trim();
        const key = draftPlate.replace(/\./g, '').toUpperCase();
        const matchedFleet = key ? fleetByPlate.get(key) : undefined;
        return {
          ...d,
          carPlate: draftPlate || d.carPlate,
          partnerName: matchedFleet?.driver || d.partnerName || d.formData?.renterName,
          partnerPhone: matchedFleet?.phone || d.partnerPhone || d.formData?.renterPhone,
          driverName: matchedFleet ? matchedFleet.driver : null,
          driverPhone: matchedFleet ? matchedFleet.phone : null,
        };
      });

    setDrafts(enrichedDrafts);
  }, [tenantId]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void loadData();
    }, 0);
    const handleStorageChange = () => {
      void loadData();
    };
    window.addEventListener('storage', handleStorageChange);
    const unsubscribeFleet = subscribeFleetSync(() => handleStorageChange());
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('storage', handleStorageChange);
      unsubscribeFleet();
    };
  }, [loadData]);

  const calculateContractExpiry = useCallback((contract: StoredContractRecord) => {
    if (
      contract.status === 'COMPLETED' ||
      contract.recallStatus === 'COMPLETED' ||
      contract.recallStatus === 'RECALLED'
    ) {
      return {
        status: 'COMPLETED',
        badge: t('contracts.statusRecalled'),
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
        remainingText: t('contracts.contractEnded'),
      };
    }

    if (contract.status === 'RECEIVED' || contract.recallStatus === 'RECEIVED') {
      return {
        status: 'RECEIVED',
        badge: t('contracts.statusReceived'),
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-300 font-bold',
        remainingText: t('contracts.inspectingField'),
      };
    }

    if (contract.status === 'PENDING_RECALL' || contract.recallStatus === 'PENDING_RECALL') {
      return {
        status: 'PENDING_RECALL',
        badge: t('contracts.statusPendingRecall'),
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-300 font-bold',
        remainingText: t('contracts.awaitingHandover'),
      };
    }

    if (contract.status === 'CANCELLED') {
      return {
        status: 'CANCELLED',
        badge: language === 'vi' ? 'Đã hủy' : 'Cancelled',
        badgeClass: 'bg-slate-100 text-slate-500 border-slate-300',
        remainingText: language === 'vi' ? 'Hợp đồng đã hủy' : 'Contract cancelled',
      };
    }

    if (contract.status === 'DRAFT') {
      return {
        status: 'DRAFT',
        badge: language === 'vi' ? 'Chờ xác nhận (DRAFT)' : 'Pending Confirmation (DRAFT)',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
        remainingText: language === 'vi' ? 'Chưa bàn giao xe' : 'Not yet handed over',
      };
    }

    if (contract.status === 'CONFIRMED') {
      return {
        status: 'CONFIRMED',
        badge: language === 'vi' ? 'Đã duyệt (Chờ bàn giao)' : 'Confirmed (Awaiting Handover)',
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
        remainingText: language === 'vi' ? 'Chờ bàn giao xe' : 'Awaiting handover',
      };
    }

    const endDateStr = contract.rentEndDate || contract.contractData?.rentEndDate;
    if (!endDateStr) {
      return {
        status: 'ACTIVE',
        badge: t('contracts.statusActive'),
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        remainingText: t('contracts.unlimitedDays'),
      };
    }

    let endDate: Date;
    if (endDateStr.includes('/')) {
      const parts = endDateStr.split('/');
      endDate =
        parts.length === 3
          ? new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]), 23, 59, 59)
          : new Date(endDateStr);
    } else {
      endDate = new Date(endDateStr);
    }

    const diffDays = Math.ceil((endDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return {
        status: 'EXPIRED',
        badge: t('contracts.statusExpired'),
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-300 font-extrabold',
        remainingText: t('contracts.overdueDays', { days: Math.abs(diffDays) }),
      };
    }

    if (diffDays <= 3) {
      return {
        status: 'EXPIRING_SOON',
        badge: t('contracts.statusExpiringSoon'),
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-300 font-extrabold animate-pulse',
        remainingText: t('contracts.daysRemaining', { days: diffDays }),
      };
    }

    return {
      status: 'ACTIVE',
      badge: t('contracts.statusActive'),
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      remainingText: t('contracts.daysRemaining', { days: diffDays }),
    };
  }, [t, language]);

  // Luôn chuyển yêu cầu sửa giá sang trạng thái PENDING để bên Duyệt đơn giá xử lý
  const handleSubmitPriceRequest = async (reason: string, proposedPrice?: number) => {
    if (!requestContractId) return;

    const allContracts: StoredContractRecord[] = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
    const targetContract = allContracts.find((c) => c.id === requestContractId);
    const currentNumPrice = Number(
      String(
        targetContract?.value ||
        targetContract?.rentPrice ||
        targetContract?.price ||
        0
      ).replace(/[^0-9]/g, '')
    );

    const staffName =
      localStorage.getItem('userName') ||
      localStorage.getItem('username') ||
      sessionStorage.getItem('sys_core_admin_name') ||
      (isManager ? 'Quản lý' : 'Nhân viên');

    const newRequest = {
      id: `REQ-${Date.now()}`,
      tenantId, // Gắn tenantId để tránh rò rỉ dữ liệu chéo doanh nghiệp
      contractId: requestContractId,
      customer: targetContract?.partnerName || targetContract?.partyB?.name || 'Khách hàng',
      staff: staffName,
      date: new Date().toLocaleString('vi-VN'),
      reason,
      suggestedPrice: proposedPrice && proposedPrice > 0 ? proposedPrice : currentNumPrice,
      status: 'PENDING',
      managerNote: ''
    };

    // Đồng bộ lên Backend Price Request nếu có JWT thật (KHÔNG tạo yêu cầu giả khi Backend trả lỗi)
    let createdBackendReqId: string | null = null;
    if (hasRealTenantToken()) {
      const numericContractId =
        targetContract?.backendId ||
        (/^HD-(\d+)$/.test(String(requestContractId))
          ? Number(String(requestContractId).replace(/^HD-/, ''))
          : null);
      if (!numericContractId) {
        setFeedbackModal({
          type: 'error',
          title: 'Không thể gửi yêu cầu sửa giá',
          message: 'Không xác định được ID hợp đồng trên hệ thống Backend để gửi yêu cầu đổi giá.',
          contractCode: requestContractId,
        });
        return;
      }
      try {
        const prRes = await priceService.createRequest(numericContractId, {
          proposedPrice: newRequest.suggestedPrice,
          reason
        });
        const saved = prRes?.data || prRes;
        if (saved?.id) {
          createdBackendReqId = String(saved.id);
        }
      } catch (prErr: unknown) {
        setFeedbackModal({
          type: 'error',
          title: 'Gửi yêu cầu sửa giá thất bại',
          message: getErrorMessage(prErr, 'Không thể gửi yêu cầu đổi giá lên máy chủ.'),
          contractCode: requestContractId,
        });
        return;
      }
    }

    const finalRequest = createdBackendReqId ? { ...newRequest, id: createdBackendReqId } : newRequest;
    const requests = JSON.parse(localStorage.getItem('sys_price_requests') || '[]');
    localStorage.setItem('sys_price_requests', JSON.stringify([finalRequest, ...requests]));

    const updatedContracts = allContracts.map((c) =>
      c.id === requestContractId ? { ...c, hasPendingRequest: true } : c
    );
    localStorage.setItem('sys_e_contracts', JSON.stringify(updatedContracts));

    loadData();
    const submittedCode = requestContractId;
    setRequestContractId(null);
    setFeedbackModal({
      type: 'success',
      title: 'Đã gửi yêu cầu điều chỉnh giá',
      message: t('contracts.alertPriceRequestSuccess'),
      contractCode: submittedCode,
    });
    window.dispatchEvent(new Event('storage'));
  };

  const handleConfirmDeleteDraft = () => {
    if (!deletingDraftId) return;
    const allStoredDrafts: ContractDraftRecord[] = JSON.parse(localStorage.getItem('sys_contract_drafts') || '[]');
    const remainingAll = allStoredDrafts.filter(
      (d) => !(String(d.id) === String(deletingDraftId) && (!d.tenantId || d.tenantId === tenantId))
    );
    localStorage.setItem('sys_contract_drafts', JSON.stringify(remainingAll));
    setDrafts(drafts.filter((d) => String(d.id) !== String(deletingDraftId)));
    const deletedCode = deletingDraftId;
    setDeletingDraftId(null);
    setFeedbackModal({
      type: 'success',
      title: 'Đã xóa bản nháp',
      message: `Bản nháp hợp đồng ${deletedCode} đã được xóa khỏi danh sách.`,
      contractCode: deletedCode,
    });
  };

  const handleConfirmHandover = async () => {
    if (!handoverContract?.backendId) return;
    const targetContract = handoverContract;
    const contractPlate =
      targetContract.carPlate ||
      targetContract.vehicle?.plate ||
      targetContract.contractData?.carPlate ||
      '---';
    setIsHandingOver(true);
    try {
      // Gọi trực tiếp /handover (Backend hỗ trợ nguyên tử cả DRAFT & CONFIRMED -> ACTIVE cho Staff/Manager/Admin)
      try {
        await contractService.handover(targetContract.backendId);
      } catch (directErr: unknown) {
        const directMsg = getErrorMessage(directErr, '');
        if (targetContract.status === 'DRAFT' && /CONFIRMED/i.test(directMsg)) {
          await contractService.confirm(targetContract.backendId);
          await contractService.handover(targetContract.backendId);
        } else {
          throw directErr;
        }
      }
      await vehicleService.syncWithBackend(tenantId, true);
      await loadData();
      setHandoverContract(null);
      setFeedbackModal({
        type: 'success',
        title: 'Bàn giao xe thành công',
        message: `Hợp đồng ${targetContract.id} đã được kích hoạt sang trạng thái Đang hiệu lực (ACTIVE) và bật phiên giám sát cho xe ${contractPlate}.`,
        contractCode: targetContract.id,
        plate: contractPlate,
      });
    } catch (err: unknown) {
      setHandoverContract(null);
      setFeedbackModal({
        type: 'error',
        title: 'Không thể bàn giao xe',
        message: getErrorMessage(err, 'Không thể bàn giao kích hoạt hợp đồng.'),
        contractCode: targetContract.id,
        plate: contractPlate,
      });
    } finally {
      setIsHandingOver(false);
    }
  };

  const totalClients = useMemo(() => contracts.length, [contracts]);
  const eContractCount = useMemo(
    () => contracts.filter((c) => c.type === 'E_CONTRACT' || c.status === 'OFFICIAL').length,
    [contracts]
  );
  const expectedRevenue = useMemo(() => {
    return contracts.reduce((sum, c) => {
      const val = Number(c.totalRentalAmount || c.price || c.rentPrice || 0);
      return sum + (isNaN(val) ? 0 : val);
    }, 0);
  }, [contracts]);

  const openCustomerEditModal = (cust: CustomerData) => {
    setEditingCustomer(cust);
    setCustomerForm({
      fullName: cust.fullName || '',
      phone: cust.phone || '',
      idCardNumber: cust.idCardNumber || '',
      drivingLicense: cust.drivingLicense || '',
      address: cust.address || '',
    });
    setCustomerFormError('');
  };

  const handleSaveCustomerProfile = async () => {
    if (!editingCustomer?.id) return;
    const cleanName = customerForm.fullName.trim();
    const cleanPhone = customerForm.phone.trim();
    const cleanCccd = customerForm.idCardNumber.trim();
    if (cleanName.length < 2) {
      setCustomerFormError(language === 'vi' ? 'Vui lòng nhập họ tên khách hàng (tối thiểu 2 ký tự).' : 'Please enter customer full name (min 2 characters).');
      return;
    }
    if (!/^0\d{9}$/.test(cleanPhone)) {
      setCustomerFormError(language === 'vi' ? 'Số điện thoại phải gồm đúng 10 chữ số và bắt đầu bằng 0.' : 'Phone must be 10 digits starting with 0.');
      return;
    }
    if (!/^\d{12}$/.test(cleanCccd)) {
      setCustomerFormError(language === 'vi' ? 'Số CCCD bắt buộc gồm đúng 12 chữ số.' : 'Citizen ID must be exactly 12 digits.');
      return;
    }

    setIsSavingCustomer(true);
    setCustomerFormError('');
    try {
      await customerService.update(editingCustomer.id, {
        fullName: cleanName,
        phone: cleanPhone,
        idCardNumber: cleanCccd,
        drivingLicense: customerForm.drivingLicense.trim() || undefined,
        address: customerForm.address.trim() || undefined,
      });
      await loadData();
      setEditingCustomer(null);
      setFeedbackModal({
        type: 'success',
        title: language === 'vi' ? 'Cập nhật hồ sơ khách hàng thành công' : 'Customer profile updated',
        message:
          language === 'vi'
            ? `Hồ sơ khách hàng "${cleanName}" (CCCD: ${cleanCccd}) đã được lưu vào hệ thống.`
            : `Customer "${cleanName}" (ID: ${cleanCccd}) has been saved.`,
      });
    } catch (err: unknown) {
      setCustomerFormError(
        getErrorMessage(
          err,
          language === 'vi' ? 'Không thể cập nhật hồ sơ khách hàng.' : 'Failed to update customer profile.'
        )
      );
    } finally {
      setIsSavingCustomer(false);
    }
  };

  // Ký lại điện tử trực tiếp trên bản hợp đồng đã duyệt sửa giá (PC_04 + EC_05)
  useEffect(() => {
    if (isReSigning && reSignCanvasRef.current) {
      const ctx = reSignCanvasRef.current.getContext('2d');
      if (ctx) {
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#000000';
      }
    }
  }, [isReSigning]);

  const startReSignDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = reSignCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (canvas.width / rect.width);
    const y = (e.clientY - rect.top) * (canvas.height / rect.height);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.5, y + 0.5);
    ctx.stroke();
    setIsReSignDrawing(true);
    setHasReSignStrokes(true);
    if (reSignError) setReSignError('');
  };

  const moveReSignDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isReSignDrawing) return;
    const canvas = reSignCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(
      (e.clientX - rect.left) * (canvas.width / rect.width),
      (e.clientY - rect.top) * (canvas.height / rect.height)
    );
    ctx.stroke();
    if (!hasReSignStrokes) setHasReSignStrokes(true);
    if (reSignError) setReSignError('');
  };

  const stopReSignDraw = () => setIsReSignDrawing(false);

  const clearReSignPad = () => {
    const canvas = reSignCanvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setHasReSignStrokes(false);
    setReSignError('');
  };

  const confirmReSignContract = async () => {
    if (!viewingContract) return;
    const canvas = reSignCanvasRef.current;
    if (!hasReSignStrokes || isSignatureCanvasBlank(canvas)) {
      setReSignError(
        language === 'vi'
          ? 'Vui lòng ký tên vào khung chữ ký trước khi xác nhận ký lại hợp đồng.'
          : 'Please draw your signature before confirming re-signing.'
      );
      return;
    }
    const newSigData = canvas?.toDataURL('image/png') || null;
    if (!newSigData) return;

    let finalSignature = newSigData;
    let signedAtIso = new Date().toISOString();

    if (hasRealTenantToken() && viewingContract.backendId) {
      try {
        const res = await axiosClient.post(`/contracts/${viewingContract.backendId}/resign`, {
          signatureData: newSigData,
        });
        const payload = res?.data?.data;
        if (payload?.signatureUrl) {
          finalSignature = String(payload.signatureUrl);
        }
        if (payload?.signedAt) {
          signedAtIso = String(payload.signedAt);
        }
      } catch (beErr: unknown) {
        setReSignError(
          getErrorMessage(
            beErr,
            language === 'vi'
              ? 'Không thể đồng bộ chữ ký điện tử lên hệ thống. Vui lòng thử lại.'
              : 'Failed to sync electronic signature to server. Please try again.'
          )
        );
        return;
      }
    }

    const updatedViewing: StoredContractRecord = {
      ...viewingContract,
      type: 'E_CONTRACT',
      signature: finalSignature,
      reSignedAt: signedAtIso,
      contractData: viewingContract.contractData
        ? { ...viewingContract.contractData, signatureData: finalSignature }
        : { signatureData: finalSignature },
    };

    const allStored: StoredContractRecord[] = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
    const nextStored = allStored.map((c) =>
      c.id === viewingContract.id && c.tenantId === tenantId ? updatedViewing : c
    );
    try {
      localStorage.setItem('sys_e_contracts', JSON.stringify(nextStored));
    } catch {
      // Bỏ qua nếu bộ nhớ trình duyệt đầy — chữ ký đã được lưu an toàn trên Cloudinary + Backend
    }
    setContracts((prev) => prev.map((c) => (c.id === viewingContract.id ? updatedViewing : c)));
    setViewingContract(updatedViewing);
    setIsReSigning(false);
    setHasReSignStrokes(false);
    setReSignError('');
    window.dispatchEvent(new Event('storage'));

    setFeedbackModal({
      type: 'success',
      title: language === 'vi' ? 'Đã ký lại bản sửa hợp đồng' : 'Revised contract re-signed',
      message:
        language === 'vi'
          ? `Hợp đồng ${viewingContract.id} đã được cập nhật chữ ký điện tử mới trên bản sửa giá và sẵn sàng in/tải PDF.`
          : `Contract ${viewingContract.id} has been re-signed with the updated pricing and is ready to print/export.`,
      contractCode: viewingContract.id,
      plate: viewingContract.carPlate,
    });
  };

  const filteredData = useMemo<StoredContractRecord[]>(() => {
    const displayData: StoredContractRecord[] =
      activeTab === 'OFFICIAL' ? contracts : drafts;
    const lowerSearch = searchTerm.trim().toLowerCase();

    return displayData.filter((c) => {
      if (activeTab === 'OFFICIAL' && statusFilter !== 'ALL') {
        if (statusFilter === 'PENDING_PRICE') {
          if (!c.hasPendingRequest) return false;
        } else if (statusFilter === 'PENDING_RECALL') {
          if (c.recallStatus !== 'PENDING_RECALL' && c.recallStatus !== 'RECEIVED') return false;
        } else {
          if (String(c.status || '').toUpperCase() !== statusFilter) return false;
        }
      }

      if (!lowerSearch) return true;
      return (
        (c.partnerName || c.partyB?.name || '').toLowerCase().includes(lowerSearch) ||
        (c.partnerPhone || c.partyB?.phone || '').toLowerCase().includes(lowerSearch) ||
        (c.cccdNumber || c.partyB?.cccd || '').toLowerCase().includes(lowerSearch) ||
        (c.driverName || '').toLowerCase().includes(lowerSearch) ||
        (c.carPlate || '').toLowerCase().includes(lowerSearch) ||
        c.id?.toLowerCase().includes(lowerSearch)
      );
    });
  }, [activeTab, contracts, drafts, searchTerm, statusFilter]);

  const filteredCustomers = useMemo<CustomerData[]>(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        (c.fullName || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.idCardNumber || '').toLowerCase().includes(q) ||
        (c.drivingLicense || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
    );
  }, [customers, searchTerm]);

  const formatMoney = (amount: unknown) => {
    if (!amount) return '0 VNĐ';
    const num = Number(String(amount).replace(/[^0-9]/g, ''));
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(num);
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[var(--dl-page-bg)] relative overflow-hidden">
      <style>{`
        .a4-page {
          width: 210mm;
          min-height: 297mm;
          padding: 15mm 18mm;
          background: white;
          margin: 0 auto 24px auto;
          box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1);
          font-family: "Times New Roman", Times, serif;
          font-size: 13pt;
          line-height: 1.35;
          box-sizing: border-box;
        }

        @media print {
          body * {
            visibility: hidden !important;
          }

          #printable-pdf-area, #printable-pdf-area * {
            visibility: visible !important;
          }

          #printable-pdf-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
          }

          .a4-page {
            box-shadow: none !important;
            margin: 0 !important;
            width: 100% !important;
            min-height: auto !important;
            height: auto !important;
            padding: 0 !important;
            box-sizing: border-box !important;
          }

          .a4-page.page-1 {
            page-break-after: always !important;
            break-after: page !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }

          .a4-page.page-2 {
            page-break-before: always !important;
            break-before: page !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }

          @page {
            size: A4 portrait;
            margin: 12mm 18mm;
          }
        }
      `}</style>

      <div className="no-print flex-1 overflow-auto">
        <div className="px-6 pt-5 pb-3">
          <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
            <span>{t('contracts.breadcrumbMenu')}</span>
            <ChevronRight className="w-3 h-3 mx-2" />
            <span className="text-sky-600">{t('contracts.breadcrumbContracts')}</span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-800 leading-tight">
              {t('contracts.title')}
            </h2>
            <button
              onClick={() => navigate('/create-contract')}
              className="bg-[var(--dl-contract-btn-bg)] hover:bg-[var(--dl-contract-btn-hover)] text-white px-4 sm:px-5 py-2.5 rounded-lg text-sm font-bold flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer shrink-0"
            >
              <User className="w-4 h-4" /> {t('contracts.createContract')}
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-6 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              {t('contracts.kpiTotal')}
            </p>
            <h3 className="text-3xl font-bold text-sky-600 leading-none">{totalClients}</h3>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              {t('contracts.kpiOfficial')}
            </p>
            <h3 className="text-3xl font-bold text-emerald-600 leading-none">
              {eContractCount}
            </h3>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              {t('contracts.kpiExpectedRevenue')}
            </p>
            <h3 className="text-3xl font-bold text-slate-800 leading-none">
              {isManager ? `${expectedRevenue.toLocaleString('vi-VN')} đ` : '***'}
            </h3>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
              {t('contracts.kpiDrafts')}
            </p>
            <h3 className="text-3xl font-bold text-amber-500 leading-none">{drafts.length}</h3>
          </div>
        </div>

        <div className="px-6 pb-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="flex border-b border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('OFFICIAL')}
                className={`px-6 py-4 text-sm font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-2 ${activeTab === 'OFFICIAL'
                  ? 'border-sky-500 text-sky-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
              >
                <span>{t('contracts.officialTab')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${activeTab === 'OFFICIAL'
                    ? 'bg-sky-100 text-sky-700'
                    : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {contracts.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('DRAFT')}
                className={`px-6 py-4 text-sm font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-2 ${activeTab === 'DRAFT'
                  ? 'border-amber-500 text-amber-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
              >
                <span>{t('contracts.draftTab')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${activeTab === 'DRAFT'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {drafts.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('CUSTOMERS')}
                className={`px-6 py-4 text-sm font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-2 ${activeTab === 'CUSTOMERS'
                  ? 'border-emerald-500 text-emerald-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
              >
                <Users className="w-4 h-4" />
                <span>{language === 'vi' ? 'Hồ sơ khách hàng' : 'Customer Profiles'}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-bold ${activeTab === 'CUSTOMERS'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {customers.length}
                </span>
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-wrap justify-between items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={
                    activeTab === 'CUSTOMERS'
                      ? (language === 'vi' ? 'Tìm tên, SĐT, CCCD, GPLX...' : 'Search name, phone, ID, license...')
                      : t('contracts.searchPlaceholder')
                  }
                  className="pl-9 pr-4 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:border-sky-500 w-72 bg-white transition-all"
                />
              </div>

              {activeTab === 'OFFICIAL' && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-xs font-bold text-slate-500">
                    {language === 'vi' ? 'Trạng thái:' : 'Status:'}
                  </label>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label={language === 'vi' ? 'Lọc theo trạng thái hợp đồng' : 'Filter by contract status'}
                    className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 outline-none focus:border-sky-500 cursor-pointer"
                  >
                    <option value="ALL">{language === 'vi' ? 'Tất cả trạng thái' : 'All Statuses'}</option>
                    <option value="DRAFT">{language === 'vi' ? 'Chờ xác nhận (DRAFT)' : 'Draft (DRAFT)'}</option>
                    <option value="CONFIRMED">{language === 'vi' ? 'Đã xác nhận (CONFIRMED)' : 'Confirmed (CONFIRMED)'}</option>
                    <option value="ACTIVE">{language === 'vi' ? 'Đang hiệu lực (ACTIVE)' : 'Active (ACTIVE)'}</option>
                    <option value="PENDING_PRICE">{language === 'vi' ? 'Chờ duyệt giá' : 'Pending Price Approval'}</option>
                    <option value="PENDING_RECALL">{language === 'vi' ? 'Đang thu hồi xe' : 'Pending Recall'}</option>
                    <option value="COMPLETED">{language === 'vi' ? 'Đã hoàn tất (COMPLETED)' : 'Completed (COMPLETED)'}</option>
                    <option value="CANCELLED">{language === 'vi' ? 'Đã hủy (CANCELLED)' : 'Cancelled (CANCELLED)'}</option>
                  </select>
                </div>
              )}
            </div>

            {activeTab === 'CUSTOMERS' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-white text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
                    <tr>
                      <th className="p-4 pl-6">{language === 'vi' ? 'Họ và tên' : 'Full Name'}</th>
                      <th className="p-4">{language === 'vi' ? 'Số điện thoại' : 'Phone'}</th>
                      <th className="p-4">{language === 'vi' ? 'Số CCCD' : 'Citizen ID'}</th>
                      <th className="p-4">{language === 'vi' ? 'Giấy phép lái xe' : 'Driver License'}</th>
                      <th className="p-4">{language === 'vi' ? 'Địa chỉ' : 'Address'}</th>
                      <th className="p-4 text-right pr-6">{language === 'vi' ? 'Thao tác' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 text-xs">
                    {filteredCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-12 text-center text-slate-500">
                          <Users className="w-10 h-10 text-slate-200 mx-auto mb-3" />
                          <p className="font-bold text-slate-600 mb-1">
                            {language === 'vi' ? 'Không tìm thấy hồ sơ khách hàng phù hợp' : 'No matching customer profiles found'}
                          </p>
                        </td>
                      </tr>
                    ) : (
                      filteredCustomers.map((cust) => (
                        <tr key={`customer-${cust.id}`} className="hover:bg-slate-50/80 transition-colors">
                          <td className="p-4 pl-6 font-bold text-slate-800">{cust.fullName}</td>
                          <td className="p-4 font-mono text-slate-700">{cust.phone}</td>
                          <td className="p-4 font-mono font-semibold text-slate-700">{cust.idCardNumber}</td>
                          <td className="p-4 text-slate-600">{cust.drivingLicense || '---'}</td>
                          <td className="p-4 text-slate-600 max-w-xs truncate" title={cust.address || ''}>
                            {cust.address || '---'}
                          </td>
                          <td className="p-4 pr-6 text-right">
                            <button
                              type="button"
                              onClick={() => openCustomerEditModal(cust)}
                              className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              {language === 'vi' ? 'Sửa hồ sơ' : 'Edit Profile'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-white text-[10px] font-bold text-slate-400 uppercase border-b border-slate-100">
                  <tr>
                    <th className="p-4 pl-6">{t('contracts.colCodePlate')}</th>
                    <th className="p-4">{t('contracts.colCustomerRenter')}</th>
                    <th className="p-4">{t('contracts.colExpiryStatus')}</th>
                    <th className="p-4">{t('contracts.colRentalPrice')}</th>
                    <th className="p-4">{t('contracts.colRecallProgress')}</th>
                    <th className="p-4 text-right pr-6">{t('contracts.colActionsRole')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50 text-xs">
                  {filteredData.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-12 text-center text-slate-500">
                        <FileText className="w-12 h-12 text-slate-200 mx-auto mb-3" />
                        <p className="font-bold text-slate-600 mb-1">{t('contracts.noData')}</p>
                        <p className="text-xs text-slate-400 mb-4">
                          {language === 'vi'
                            ? 'Không tìm thấy dữ liệu phù hợp với bộ lọc hiện tại.'
                            : 'No records match your current search or status filter.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredData.map((item, idx) => {
                      const expiry = calculateContractExpiry(item);
                      const plate =
                        item.carPlate ||
                        item.vehicle?.plate ||
                        item.contractData?.carPlate ||
                        '---';
                      const startDate =
                        item.rentStartDate ||
                        item.contractData?.rentStartDate ||
                        item.date ||
                        '---';
                      const endDate =
                        item.rentEndDate || item.contractData?.rentEndDate || '---';
                      const isLiquidatedOrClosed =
                        item.status === 'COMPLETED' ||
                        item.status === 'CANCELLED' ||
                        item.recallStatus === 'COMPLETED' ||
                        item.recallStatus === 'RECALLED';

                      return (
                        <tr key={`contract-${item.id}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                          <td className="p-4 pl-6">
                            <span className="font-mono text-slate-800 font-bold text-xs">
                              {item.id}
                            </span>
                            <div className="flex items-center gap-1.5 mt-1">
                              <Car className="w-3.5 h-3.5 text-sky-500" />
                              <span className="font-mono font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                {plate}
                              </span>
                            </div>
                          </td>

                          <td className="p-4">
                            <p className="font-bold text-slate-800">
                              {item.partnerName || item.partyB?.name || (language === 'vi' ? 'Chưa nhập tên' : 'Unnamed Customer')}
                            </p>
                            <p className="text-[10px] font-mono text-slate-500">
                              {item.partnerPhone || item.partyB?.phone || '---'}
                            </p>
                          </td>

                          <td className="p-4">
                            {activeTab === 'OFFICIAL' ? (
                              <div className="space-y-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${expiry.badgeClass}`}
                                >
                                  {expiry.status === 'EXPIRING_SOON' && (
                                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  )}
                                  {expiry.status === 'EXPIRED' && (
                                    <AlertTriangle className="w-3 h-3 text-rose-600" />
                                  )}
                                  {expiry.status === 'ACTIVE' && (
                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                  )}
                                  {expiry.badge}
                                </span>
                                <div className="text-[10px] text-slate-500 flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-slate-400" />
                                  <span>{expiry.remainingText}</span>
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {startDate} ➔ {endDate}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-1 rounded">
                                {language === 'vi' ? 'Đang soạn thảo' : 'Drafting'}
                              </span>
                            )}
                          </td>

                          <td className="p-4 font-bold text-emerald-600 text-sm">
                            {formatMoney(item.value || item.vehicle?.price || item.rentPrice)}
                          </td>

                          <td className="p-4">
                            {activeTab === 'OFFICIAL' ? (
                              item.recallStatus === 'COMPLETED' ||
                                item.recallStatus === 'RECALLED' ||
                                item.status === 'COMPLETED' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />{' '}
                                  {language === 'vi' ? 'Đã hoàn tất thu hồi' : 'Recall Completed'}
                                </span>
                              ) : item.recallStatus === 'RECEIVED' ||
                                item.status === 'RECEIVED' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-300">
                                  <Car className="w-3 h-3 text-sky-600" />{' '}
                                  {language === 'vi' ? 'Đã nhận xe / Chờ nghiệm thu' : 'Received / Pending Inspection'}
                                </span>
                              ) : item.recallStatus === 'PENDING_RECALL' ||
                                item.status === 'PENDING_RECALL' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-300">
                                  <Clock className="w-3 h-3 text-amber-600 animate-spin" />{' '}
                                  {language === 'vi' ? 'Chờ tiếp nhận xe' : 'Pending Vehicle Return'}
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400 font-medium">
                                  {language === 'vi' ? 'Chưa yêu cầu' : 'Not requested'}
                                </span>
                              )
                            ) : (
                              <span className="text-[10px] text-slate-400">---</span>
                            )}
                          </td>

                          <td className="p-4 pr-6 text-right">
                            <div className="flex justify-end gap-1.5 items-center">
                              {activeTab === 'OFFICIAL' && (
                                <>
                                  <button
                                    onClick={() => setViewingContract(item)}
                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold rounded flex items-center gap-1 transition cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    {t('contracts.viewPdf')}
                                  </button>

                                  {isManager && !isLiquidatedOrClosed && (
                                    <button
                                      onClick={() =>
                                        navigate('/create-contract', {
                                          state: { editContractId: item.id, editContract: item }
                                        })
                                      }
                                      className="px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-600 text-xs font-bold rounded flex items-center gap-1 transition cursor-pointer"
                                      title={language === 'vi' ? 'Chỉnh sửa thông tin hợp đồng' : 'Edit contract details'}
                                    >
                                      <Edit3 className="w-3.5 h-3.5" /> {language === 'vi' ? 'Sửa' : 'Edit'}
                                    </button>
                                  )}

                                  {item.status === 'DRAFT' || item.status === 'CONFIRMED' ? (
                                    <button
                                      onClick={() => setHandoverContract(item)}
                                      className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold rounded flex items-center gap-1 transition cursor-pointer"
                                      title={language === 'vi' ? 'Xác nhận & bàn giao xe để chuyển hợp đồng sang ACTIVE' : 'Confirm & hand over vehicle to activate contract'}
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {language === 'vi' ? 'Bàn giao xe' : 'Handover'}
                                    </button>
                                  ) : !isLiquidatedOrClosed ? (
                                    <button
                                      onClick={() => setRecallingContract(item)}
                                      className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-xs font-bold rounded flex items-center gap-1 transition cursor-pointer"
                                      title={language === 'vi' ? 'Quy trình thu hồi phương tiện 3 giai đoạn' : '3-stage vehicle recall process'}
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      {t('contracts.recallBtn')}
                                    </button>
                                  ) : null}

                                  {!isLiquidatedOrClosed && (
                                    item.hasPendingRequest ? (
                                      <span className="flex items-center gap-1 text-[10px] font-bold text-amber-500 bg-amber-50 px-2 py-1.5 rounded border border-amber-100">
                                        <ShieldAlert className="w-3.5 h-3.5" /> {language === 'vi' ? 'Chờ duyệt sửa' : 'Pending Approval'}
                                      </span>
                                    ) : (
                                      <>
                                        {item.lastApprovalStatus === 'APPROVED' && (
                                          <span
                                            className="flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1.5 rounded border border-emerald-200"
                                            title={
                                              item.lastApprovalNote
                                                ? `${language === 'vi' ? 'Đã duyệt' : 'Approved'}: ${item.lastApprovalNote}`
                                                : (language === 'vi' ? 'Quản lý đã duyệt cập nhật, sẵn sàng xuất hợp đồng cho khách' : 'Approved by manager, ready for customer')
                                            }
                                          >
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> {language === 'vi' ? 'Đã duyệt sửa' : 'Approved'}
                                          </span>
                                        )}
                                        {item.lastApprovalStatus === 'REJECTED' && (
                                          <span
                                            className="flex items-center gap-1 text-[10px] font-bold text-rose-600 bg-rose-50 px-2 py-1.5 rounded border border-rose-200"
                                            title={
                                              item.lastApprovalNote
                                                ? `${language === 'vi' ? 'Từ chối' : 'Rejected'}: ${item.lastApprovalNote}`
                                                : (language === 'vi' ? 'Yêu cầu chỉnh sửa đã bị từ chối' : 'Revision request rejected')
                                            }
                                          >
                                            <AlertTriangle className="w-3.5 h-3.5 text-rose-500" /> {language === 'vi' ? 'Bị từ chối' : 'Rejected'}
                                          </span>
                                        )}
                                        <button
                                          onClick={() => setRequestContractId(item.id)}
                                          className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border border-indigo-200 text-xs font-bold rounded flex items-center gap-1 transition cursor-pointer"
                                        >
                                          <Edit3 className="w-3 h-3" /> {language === 'vi' ? 'Sửa giá' : 'Edit Price'}
                                        </button>
                                      </>
                                    )
                                  )}
                                </>
                              )}

                              {activeTab === 'DRAFT' && (
                                <>
                                  <button
                                    onClick={() =>
                                      navigate('/create-contract', {
                                        state: { draftId: item.id }
                                      })
                                    }
                                    className="px-3 py-1.5 bg-sky-50 text-sky-600 text-xs font-bold rounded flex items-center gap-1 border border-sky-200 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    {t('contracts.continueDraft')}
                                  </button>
                                  <button
                                    onClick={() => setDeletingDraftId(item.id)}
                                    className="p-1.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </div>
      </div>

      {requestContractId && (
        <RequestPriceChangeModal
          contractId={requestContractId}
          onClose={() => setRequestContractId(null)}
          onSubmit={handleSubmitPriceRequest}
        />
      )}

      {recallingContract && (
        <VehicleRecallModal
          contract={recallingContract}
          onClose={() => setRecallingContract(null)}
          onSuccess={(successMsg) => {
            const doneCode = recallingContract.id;
            const donePlate =
              recallingContract.carPlate ||
              recallingContract.vehicle?.plate ||
              recallingContract.contractData?.carPlate ||
              '';
            void loadData();
            if (successMsg) {
              setFeedbackModal({
                type: 'success',
                title: 'Hoàn tất thu hồi phương tiện',
                message: successMsg,
                contractCode: doneCode,
                plate: donePlate || undefined,
              });
            }
          }}
        />
      )}

      {/* POPUP XÁC NHẬN BÀN GIAO XE (CUSTOM MODAL) */}
      {handoverContract && (
        <div className="fixed inset-0 z-[180] flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-sky-500" />
            <div className="p-6">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-600 flex items-center justify-center shrink-0 shadow-xs">
                    <Car className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                      {language === 'vi' ? 'Xác nhận bàn giao xe' : 'Confirm Vehicle Handover'}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {language === 'vi'
                        ? 'Kích hoạt hợp đồng sang trạng thái Đang hiệu lực (ACTIVE)'
                        : 'Activate contract to ACTIVE status'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isHandingOver}
                  onClick={() => setHandoverContract(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100   rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-2.5 text-xs mb-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">{language === 'vi' ? 'Mã hợp đồng' : 'Contract ID'}</span>
                  <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                    {handoverContract.id}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">{language === 'vi' ? 'Phương tiện' : 'Vehicle'}</span>
                  <span className="font-mono font-bold text-sky-700 bg-sky-50 px-2 py-0.5 rounded border border-sky-200">
                    {handoverContract.carPlate || handoverContract.vehicle?.plate || handoverContract.contractData?.carPlate || '---'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">{language === 'vi' ? 'Khách hàng / Tài xế' : 'Customer / Driver'}</span>
                  <span className="font-bold text-slate-800 text-right">
                    {handoverContract.partnerName || handoverContract.partyB?.name || (language === 'vi' ? 'Khách hàng' : 'Customer')}
                    {handoverContract.partnerPhone ? ` · ${handoverContract.partnerPhone}` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" /> {language === 'vi' ? 'Thời hạn thuê' : 'Rental Period'}
                  </span>
                  <span className="font-mono text-slate-700">
                    {handoverContract.rentStartDate || '---'} ➔ {handoverContract.rentEndDate || '---'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isHandingOver}
                  onClick={() => setHandoverContract(null)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer disabled:opacity-50"
                >
                  {language === 'vi' ? 'Hủy bỏ' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isHandingOver}
                  onClick={() => void handleConfirmHandover()}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm shadow-emerald-600/20 flex items-center gap-2 transition cursor-pointer disabled:opacity-70"
                >
                  {isHandingOver ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {language === 'vi' ? 'Đang bàn giao...' : 'Handing over...'}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      {language === 'vi' ? 'Xác nhận bàn giao' : 'Confirm Handover'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POPUP XÁC NHẬN XÓA BẢN NHÁP (CUSTOM MODAL) */}
      {deletingDraftId && (
        <div className="fixed inset-0 z-[185] flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="h-1.5 w-full bg-gradient-to-r from-rose-500 to-orange-500" />
            <div className="p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto mb-3.5">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-base font-extrabold text-slate-900 mb-1.5">
                {language === 'vi' ? 'Xóa bản nháp hợp đồng?' : 'Delete contract draft?'}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed mb-5">
                {t('contracts.confirmDeleteDraft')} (<strong className="font-mono text-slate-700">{deletingDraftId}</strong>)
              </p>
              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeletingDraftId(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
                >
                  {language === 'vi' ? 'Hủy' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteDraft}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition cursor-pointer"
                >
                  {language === 'vi' ? 'Xóa bản nháp' : 'Delete Draft'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POPUP THÔNG BÁO KẾT QUẢ THAO TÁC (THAY THẾ WINDOW.ALERT MẶC ĐỊNH) */}
      {feedbackModal && (
        <div className="fixed inset-0 z-[190] flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200/80 overflow-hidden animate-in zoom-in-95 duration-200">
            <div
              className={`h-1.5 w-full ${feedbackModal.type === 'success'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                  : feedbackModal.type === 'warning'
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500'
                    : 'bg-gradient-to-r from-rose-500 to-red-500'
                }`}
            />
            <div className="p-6">
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${feedbackModal.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                      : feedbackModal.type === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-600'
                        : 'bg-rose-50 border-rose-200 text-rose-600'
                    }`}
                >
                  {feedbackModal.type === 'success' ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : feedbackModal.type === 'warning' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                      {feedbackModal.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setFeedbackModal(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {(feedbackModal.contractCode || feedbackModal.plate) && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {feedbackModal.contractCode && (
                        <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {feedbackModal.contractCode}
                        </span>
                      )}
                      {feedbackModal.plate && (
                        <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
                          {feedbackModal.plate}
                        </span>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-slate-600 leading-relaxed mt-2.5">
                    {feedbackModal.message}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setFeedbackModal(null)}
                  className={`px-5 py-2 rounded-xl text-xs font-bold text-white shadow-sm transition cursor-pointer ${feedbackModal.type === 'success'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : feedbackModal.type === 'warning'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-slate-800 hover:bg-slate-900'
                    }`}
                >
                  {language === 'vi' ? 'Đã hiểu' : 'Got it'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CHỈNH SỬA HỒ SƠ KHÁCH HÀNG (CM_05) */}
      {editingCustomer && (
        <div className="fixed inset-0 z-[195] flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {language === 'vi' ? 'Chỉnh sửa hồ sơ khách hàng' : 'Edit Customer Profile'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    ID #{editingCustomer.id}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => setEditingCustomer(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              {customerFormError && (
                <div role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{customerFormError}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {language === 'vi' ? 'Họ và tên khách hàng *' : 'Full Name *'}
                </label>
                <input
                  type="text"
                  value={customerForm.fullName}
                  onChange={(e) => setCustomerForm((p) => ({ ...p, fullName: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-sky-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {language === 'vi' ? 'Số điện thoại (10 số) *' : 'Phone (10 digits) *'}
                  </label>
                  <input
                    type="text"
                    maxLength={10}
                    value={customerForm.phone}
                    onChange={(e) => setCustomerForm((p) => ({ ...p, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {language === 'vi' ? 'Số CCCD (12 số) *' : 'Citizen ID (12 digits) *'}
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={customerForm.idCardNumber}
                    onChange={(e) => setCustomerForm((p) => ({ ...p, idCardNumber: e.target.value.replace(/\D/g, '').slice(0, 12) }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono outline-none focus:border-sky-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {language === 'vi' ? 'Giấy phép lái xe' : 'Driver License'}
                </label>
                <input
                  type="text"
                  value={customerForm.drivingLicense}
                  onChange={(e) => setCustomerForm((p) => ({ ...p, drivingLicense: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {language === 'vi' ? 'Địa chỉ thường trú' : 'Address'}
                </label>
                <input
                  type="text"
                  value={customerForm.address}
                  onChange={(e) => setCustomerForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-sky-500"
                />
              </div>
            </div>
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => setEditingCustomer(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-slate-200 hover:bg-slate-300 cursor-pointer"
              >
                {language === 'vi' ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => void handleSaveCustomerProfile()}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSavingCustomer ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {language === 'vi' ? 'Lưu hồ sơ' : 'Save Profile'}
              </button>
            </div>
          </div>
        </div>
      )}

      {viewingContract && (
        <div className="fixed inset-0 bg-[#323639] z-[200] flex flex-col animate-in fade-in duration-200">
          <div className="no-print h-14 bg-[#323639] border-b border-white/10 flex justify-between items-center px-6 shrink-0 shadow-md z-10">
            <div className="flex items-center gap-4">
              <FileText className="w-5 h-5 text-white/70" />
              <span className="text-white font-medium text-sm truncate max-w-md">
                HopDong_{viewingContract.id}.pdf
              </span>
            </div>
            <div className="flex items-center gap-3">
              {viewingContract.status !== 'COMPLETED' && viewingContract.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => {
                    setIsReSigning((prev) => !prev);
                    setHasReSignStrokes(false);
                    setReSignError('');
                  }}
                  className="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-600 text-white rounded-lg flex items-center gap-2 text-sm font-bold cursor-pointer shadow-sm"
                >
                  <PenTool className="w-4 h-4" />
                  {language === 'vi' ? 'Ký lại bản sửa' : 'Re-sign Revised'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const targetEl = document.getElementById('printable-pdf-area');
                  const safeName = String(viewingContract?.partnerName || 'KhachHang').trim().replace(/\s+/g, '_');
                  const pdfTitle = `HopDong_${viewingContract.id}_${safeName}`;
                  if (!printContractElement(targetEl, pdfTitle)) {
                    window.print();
                  }
                }}
                className="px-3 py-1.5 text-white/90 hover:text-white hover:bg-white/10 rounded flex items-center gap-2 text-sm font-bold cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                {t('contracts.printPdf')}
              </button>
              <div className="w-px h-6 bg-white/20 mx-1" />
              <button
                onClick={() => {
                  setIsReSigning(false);
                  setViewingContract(null);
                }}
                className="px-5 py-1.5 bg-rose-500 hover:bg-rose-600 text-white text-sm font-bold rounded-lg shadow cursor-pointer"
              >
                {language === 'vi' ? 'Đóng' : 'Close'}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-8 flex justify-center bg-[#525659]">
            <div id="printable-pdf-area">
              <ContractPrintDocument contract={viewingContract} />
            </div>
          </div>

          {isReSigning && (
            <div className="no-print bg-white border-t border-slate-200 p-4 shadow-2xl">
              <div className="max-w-4xl mx-auto space-y-2">
                {reSignError && (
                  <div role="alert" className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{reSignError}</span>
                  </div>
                )}
                <div className="flex items-center gap-4">
                  <div
                    className={`bg-slate-50 rounded-lg flex-1 border-2 border-dashed overflow-hidden relative ${
                      reSignError ? 'border-rose-400 bg-rose-50/30' : 'border-sky-400'
                    }`}
                    style={{ height: '130px' }}
                  >
                    {!isReSignDrawing && !hasReSignStrokes && (
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-30 text-sky-900 font-bold tracking-widest text-lg uppercase">
                        {language === 'vi' ? 'Ký xác nhận bản hợp đồng sửa giá tại đây' : 'Sign revised contract here'}
                      </div>
                    )}
                    <canvas
                      ref={reSignCanvasRef}
                      width={800}
                      height={130}
                      onPointerDown={startReSignDraw}
                      onPointerMove={moveReSignDraw}
                      onPointerUp={stopReSignDraw}
                      onPointerCancel={stopReSignDraw}
                      onPointerLeave={stopReSignDraw}
                      className="w-full h-full cursor-crosshair"
                      style={{ touchAction: 'none' }}
                    />
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={clearReSignPad}
                      className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eraser className="w-4 h-4" />
                      {language === 'vi' ? 'Xóa chữ ký' : 'Clear'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void confirmReSignContract()}
                      className={`px-5 py-2.5 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
                        hasReSignStrokes ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-400 hover:bg-slate-500'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {language === 'vi' ? 'Xác nhận ký lại & Lưu' : 'Confirm Re-Sign & Save'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}