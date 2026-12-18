/**
 * @file CreateContract.tsx
 * @module Frontend/Contracts
 * @description Phân hệ Soạn thảo & Phát hành Hợp đồng Thuê xe Điện tử.
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { useLanguage } from '../context/languageStore';
import { getErrorMessage } from '../utils/errorUtils';
import { isManagerRole } from '../utils/roleUtils';
import contractService from '../api/contractService';
import customerService from '../api/customerService';
import priceService from '../api/priceService';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import {
    vehicleService,
    isUnassignedDriverLabel,
    subscribeFleetSync,
    UNASSIGNED_DRIVER_LABEL
} from '../services/vehicleService';
import { printContractElement } from '../utils/contractPrint';
import LegalContractDocument from '../components/LegalContractDocument';
import {
    ChevronRight,
    ChevronDown,
    ChevronUp,
    User,
    FileText,
    Save,
    AlertCircle,
    AlertTriangle,
    Printer,
    PenTool,
    Receipt,
    Check,
    X,
    Eraser,
    CheckCircle2,
    Download,
    CheckCircle,
    List,
    MapPin,
    Car,
    Users,
    Loader2,
    Info,
    Phone
} from 'lucide-react';

interface VehicleOption {
    id?: string;
    backendId?: number;
    plate: string;
    brand?: string;
    model: string;
    dailyRate: number;
    status?: string;
    driverName?: string | null;
    driverPhone?: string | null;
}

interface ContractFormData {
    id: string;
    partyAName: string;
    partyAAddress: string;
    partyAPhone: string;
    partyARepresentative: string;
    partyARole: string;

    renterName: string;
    renterPhone: string;
    renterAddress: string;

    carPlate: string;
    rentStartDate: string;
    rentEndDate: string;
    rentPrice: string;
    depositAmount: string;

    cccdNumber: string;
    cccdDate: string;
    cccdPlace: string;
    licenseNumber: string;
    licenseClass: string;

    guarantorName: string;
    guarantorPhone: string;
    guarantorRelation: string;

    requireInvoice: boolean;
    taxCode: string;
    companyName: string;
    companyAddress: string;
}

interface RentalSummary {
    isValidRange: boolean;
    days: number;
    hours: number;
    dailyRate: number;
    deposit: number;
    totalRental: number;
    grandTotal: number;
}

interface ContractPaperProps {
    formData: ContractFormData;
    signatureData: string | null;
    rentalSummary: RentalSummary;
}

const PHONE_REGEX = /^0\d{9}$/;
const CCCD_REGEX = /^\d{12}$/;
const TAX_CODE_REGEX = /^\d{10}(\d{3})?$/;
const PLATE_REGEX = /^\d{2}[A-Z]{1,2}-(?:\d{3}\.\d{2}|\d{4,5})$/;

const formatCarPlate = (value: string): string => {
    const cleaned = value
        .toUpperCase()
        .replace(/[^A-Z0-9.-]/g, '')
        .slice(0, 12);

    // Chuyển dấu '-' thứ 2 thành '.' theo chuẩn XXA-XXX.XX (VD: 15A-456-78 -> 15A-456.78)
    const hyphenDotMatch = cleaned.match(/^(\d{2}[A-Z]{1,2})[-.]?(\d{3})[-.](\d{0,2})$/);
    if (hyphenDotMatch) {
        return `${hyphenDotMatch[1]}-${hyphenDotMatch[2]}.${hyphenDotMatch[3]}`;
    }

    // Tự động định dạng biển 5 số liền nhau (VD: 15A45678 hoặc 15A-45678 -> 15A-456.78)
    const fiveDigitsMatch = cleaned.match(/^(\d{2}[A-Z]{1,2})[-.]?(\d{3})(\d{2})$/);
    if (fiveDigitsMatch) {
        return `${fiveDigitsMatch[1]}-${fiveDigitsMatch[2]}.${fiveDigitsMatch[3]}`;
    }

    // Sửa dấu '.' sau mã tỉnh thành '-' (VD: 15A.456 -> 15A-456)
    const dotAfterPrefixMatch = cleaned.match(/^(\d{2}[A-Z]{1,2})\.(\d{1,4})$/);
    if (dotAfterPrefixMatch) {
        return `${dotAfterPrefixMatch[1]}-${dotAfterPrefixMatch[2]}`;
    }

    // Tự động chèn dấu '-' sau mã tỉnh + ký tự seri khi bắt đầu nhập dãy số
    const prefixAndDigitsMatch = cleaned.match(/^(\d{2}[A-Z]{1,2})(\d{1,4})$/);
    if (prefixAndDigitsMatch) {
        return `${prefixAndDigitsMatch[1]}-${prefixAndDigitsMatch[2]}`;
    }

    return cleaned;
};

const PLATFORM_SYNC_EVENT = 'drivelinker:platform-sync';

const readActiveTenantId = (): string =>
    localStorage.getItem('tenantId') ||
    sessionStorage.getItem('tenantId') ||
    'COMPANY_A';

interface RawStoredVehicle {
    id?: string | number;
    backendId?: number;
    tenantId?: string;
    plate?: string;
    carPlate?: string;
    licensePlate?: string;
    brand?: string;
    model?: string;
    name?: string;
    vehicleName?: string;
    price?: number | string;
    dailyRate?: number | string;
    status?: string;
    driver?: string;
    driverName?: string | null;
    driverPhone?: string | null;
}

interface StoredContractLike {
    id?: string | number;
    backendId?: number;
    tenantId?: string;
    type?: string;
    status?: string;
    date?: string;
    carPlate?: string;
    partnerName?: string;
    partnerPhone?: string;
    cccdNumber?: string;
    hasInvoice?: boolean;
    requireInvoice?: boolean;
    taxCode?: string;
    companyName?: string;
    companyAddress?: string;
    price?: number | string;
    rentPrice?: string | number;
    value?: string;
    depositAmount?: string | number;
    rentStartDate?: string;
    rentEndDate?: string;
    signature?: string | null;
    vehicle?: { plate?: string; price?: number | string };
    partyA?: Partial<ContractFormData> & {
        name?: string;
        address?: string;
        phone?: string;
        representative?: string;
        role?: string;
    };
    partyB?: {
        name?: string;
        phone?: string;
        address?: string;
        cccd?: string;
        cccdDate?: string;
        cccdPlace?: string;
        licenseNumber?: string;
        licenseClass?: string;
        guarantorName?: string;
        guarantorPhone?: string;
        guarantorRelation?: string;
    };
    contractData?: Partial<ContractFormData> & { signatureData?: string | null };
    [key: string]: unknown;
}

interface StoredDraftItem {
    id: string;
    tenantId?: string;
    formData?: Partial<ContractFormData>;
    signatureData?: string | null;
    lastModified?: string;
}

interface RawCustomerApiItem {
    id: number;
    fullName?: string;
    phone?: string;
    idCardNumber?: string;
}

interface RawVehicleApiItem {
    id: number;
    licensePlate?: string;
    plate?: string;
    brand?: string;
    model?: string;
    status?: string;
    driverName?: string | null;
    driverPhone?: string | null;
}

const readAllVehiclesForTenant = (currentTenantId: string): VehicleOption[] => {
    try {
        let sourceList: RawStoredVehicle[] = [];
        const globalRaw = localStorage.getItem('sys_vehicles');
        if (globalRaw) {
            const parsedGlobal: unknown = JSON.parse(globalRaw);
            if (Array.isArray(parsedGlobal)) {
                sourceList = (parsedGlobal as RawStoredVehicle[]).filter(
                    (v) => String(v?.tenantId || '') === currentTenantId
                );
            }
        }
        const storageKey = `sys_vehicles_${currentTenantId}`;
        const storedRaw = localStorage.getItem(storageKey);
        if (storedRaw) {
            const parsed: unknown = JSON.parse(storedRaw);
            if (Array.isArray(parsed)) {
                const tenantSpecific = (parsed as RawStoredVehicle[]).filter(
                    (v) => !v?.tenantId || String(v.tenantId) === currentTenantId
                );
                tenantSpecific.forEach((tv) => {
                    const idx = sourceList.findIndex((sv) => sv.plate === tv.plate);
                    if (idx >= 0) {
                        sourceList[idx] = tv;
                    } else {
                        sourceList.push(tv);
                    }
                });
            }
        }

        return sourceList.map((v, idx: number) => {
            const rawDriver = v.driverName !== undefined ? v.driverName : v.driver;
            const cleanDriver = !isUnassignedDriverLabel(rawDriver) ? String(rawDriver).trim() : null;
            const cleanPhone = String(v.driverPhone || '').trim() || null;
            const numericBackendId = v.backendId
                ? Number(v.backendId)
                : typeof v.id === 'number'
                  ? v.id
                  : undefined;
            return {
                id: String(v.id || `${currentTenantId}-VEH-${idx}`),
                backendId: numericBackendId,
                plate: formatCarPlate(String(v.plate || v.carPlate || v.licensePlate || `XE-${idx + 1}`).trim()),
                brand: v.brand || '',
                model: v.model || v.name || v.vehicleName || '',
                dailyRate: Number(v.price || v.dailyRate || 0),
                status: v.status || 'AVAILABLE',
                driverName: cleanDriver,
                driverPhone: cleanPhone
            };
        });
    } catch {
        return [];
    }
};

const readTenantVehicles = (currentTenantId: string): VehicleOption[] => {
    try {
        const mapped = readAllVehiclesForTenant(currentTenantId);

        // Lấy danh sách các biển số xe đang có hợp đồng ACTIVE
        const activeContractPlates = new Set<string>();
        try {
            const contractsRaw = localStorage.getItem('sys_e_contracts');
            if (contractsRaw) {
                const contracts: unknown = JSON.parse(contractsRaw);
                if (Array.isArray(contracts)) {
                    (contracts as StoredContractLike[]).forEach((c) => {
                        if (c.status === 'ACTIVE' && (!c.tenantId || c.tenantId === currentTenantId)) {
                            const plate = formatCarPlate(String(c.carPlate || c.contractData?.carPlate || '').trim());
                            if (plate) activeContractPlates.add(plate);
                        }
                    });
                }
            }
        } catch {
            // ignore
        }

        // LỌC CHẶT CHẼ: Chỉ giữ lại xe thực sự "Sẵn sàng cho thuê" (AVAILABLE) VÀ CHƯA CÓ TÀI XẾ PHỤ TRÁCH tại Quản lý đội xe
        // Loại bỏ hoàn toàn: xe đã có tài xế phụ trách, Đang cho thuê (RENTED), Bảo trì (MAINTENANCE), Nghiệm thu (PENDING_INSPECTION), Đặt trước (RESERVED), Tạm dừng (INACTIVE)
        const availableOnlyList = mapped.filter((v) => {
            const statusUpper = String(v.status).trim().toUpperCase();
            const isExplicitlyAvailable =
                statusUpper === 'AVAILABLE' ||
                v.status === 'Rảnh' ||
                v.status === 'Sẵn sàng' ||
                v.status === 'Sẵn sàng cho thuê';

            const isDisqualified =
                statusUpper === 'RENTED' ||
                statusUpper === 'RENTING' ||
                statusUpper === 'MAINTENANCE' ||
                statusUpper === 'PENDING_INSPECTION' ||
                statusUpper === 'RESERVED' ||
                statusUpper === 'INACTIVE' ||
                v.status === 'Đang cho thuê' ||
                v.status === 'Đang bảo trì' ||
                v.status === 'Đang bảo dưỡng' ||
                v.status === 'Chờ nghiệm thu';

            const hasActiveContract = activeContractPlates.has(v.plate.toUpperCase());
            const hasAssignedDriver = Boolean(v.driverName && !isUnassignedDriverLabel(v.driverName));

            return isExplicitlyAvailable && !isDisqualified && !hasActiveContract && !hasAssignedDriver;
        });

        // Tuyệt đối không fallback về toàn bộ xe khi danh sách rỗng
        return availableOnlyList;
    } catch (e) {
        console.error('Lỗi tải danh sách xe theo doanh nghiệp:', e);
        return [];
    }
};

const cleanLabel = (text: string): string => text.replace(/\s*\*+$/, '').trim();

const sanitizeDigits = (value: string, maxLen: number): string =>
    value.replace(/\D/g, '').slice(0, maxLen);

const sanitizePersonName = (value: string): string =>
    value.replace(/[0-9!@#$%^&*()_+=[\]{};:"\\|<>/?~`]/g, '');

const parseLocalDateTimeInput = (raw?: string, endOfDayFallback = false): Date | null => {
    if (!raw || !String(raw).trim()) return null;
    const trimmed = String(raw).trim();
    const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
        ? `${trimmed}T${endOfDayFallback ? '23:59:59' : '00:00:00'}`
        : trimmed;
    const parsed = new Date(candidate);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const toDateTimeLocalInput = (raw?: string): string => {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
        return trimmed.slice(0, 16);
    }
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return '';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
};

const toDateInput = (raw?: string): string => {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const vnMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (vnMatch) {
        return `${vnMatch[3]}-${vnMatch[2].padStart(2, '0')}-${vnMatch[1].padStart(2, '0')}`;
    }
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ContractPaperTemplate = React.memo(function ContractPaperTemplate({
    formData,
    signatureData,
    rentalSummary
}: ContractPaperProps) {
    const matchedVeh = readAllVehiclesForTenant(readActiveTenantId()).find(
        (v) => formatCarPlate(v.plate) === formatCarPlate(formData.carPlate)
    );

    return (
        <LegalContractDocument
            data={{
                contractCode: formData.id,
                partyAName: formData.partyAName,
                partyAAddress: formData.partyAAddress,
                partyAPhone: formData.partyAPhone,
                partyARepresentative: formData.partyARepresentative,
                partyARole: formData.partyARole,

                renterName: formData.renterName,
                renterPhone: formData.renterPhone,
                renterAddress: formData.renterAddress,
                cccdNumber: formData.cccdNumber,
                cccdDate: formData.cccdDate,
                cccdPlace: formData.cccdPlace,
                licenseNumber: formData.licenseNumber,
                licenseClass: formData.licenseClass,

                guarantorName: formData.guarantorName,
                guarantorPhone: formData.guarantorPhone,
                guarantorRelation: formData.guarantorRelation,

                carPlate: formatCarPlate(formData.carPlate),
                vehicleModel: matchedVeh?.model || undefined,
                rentStartDate: formData.rentStartDate,
                rentEndDate: formData.rentEndDate,
                rentalDays: rentalSummary.days,
                rentPrice: formData.rentPrice,
                totalRental: rentalSummary.totalRental,
                depositAmount: formData.depositAmount,

                requireInvoice: formData.requireInvoice,
                companyName: formData.companyName,
                taxCode: formData.taxCode,
                companyAddress: formData.companyAddress,

                signatureData
            }}
        />
    );
});

export default function CreateContract() {
    const { t, language } = useLanguage();
    const navigate = useNavigate();
    const location = useLocation();
    const routeState = (location.state as {
        draftId?: string;
        editContractId?: string;
        editContract?: StoredContractLike;
        returnTo?: string;
    } | null) || null;
    const draftId = routeState?.draftId;
    const editContractId = routeState?.editContractId;
    const editContractSnapshot = routeState?.editContract;
    const returnToPath = routeState?.returnTo || '/partners';
    const isEditMode = Boolean(editContractId);

    const currentUserRole = localStorage.getItem('userRole') || 'TENANT_STAFF';
    const canEditOfficialContract =
        isManagerRole(currentUserRole) && currentUserRole !== 'SUPER_ADMIN_VIEW';

    const [tenantId, setTenantId] = useState<string>(() => readActiveTenantId());
    const draftKey = 'sys_contract_drafts';

    // Chặn Staff truy cập chế độ chỉnh sửa hợp đồng chính thức
    useEffect(() => {
        if (isEditMode && !canEditOfficialContract) {
            navigate('/partners', { replace: true });
        }
    }, [isEditMode, canEditOfficialContract, navigate]);

    const [allTenantVehicles, setAllTenantVehicles] = useState<VehicleOption[]>(() =>
        readAllVehiclesForTenant(readActiveTenantId())
    );
    const [availableVehicles, setAvailableVehicles] = useState<VehicleOption[]>(() =>
        readTenantVehicles(readActiveTenantId())
    );
    const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(null);
    const [standardVehiclePrice, setStandardVehiclePrice] = useState<number>(0);
    const [priceChangeReason, setPriceChangeReason] = useState<string>('');
    const [isPartyAExpanded, setIsPartyAExpanded] = useState<boolean>(false);

    const [formData, setFormData] = useState<ContractFormData>(() => {
        const activeTenantName = localStorage.getItem('tenantName') || 'Công ty TNHH Vận tải & Cho thuê xe';
        return {
            id: draftId || `HD-NHAP-${Date.now()}`,
            partyAName: activeTenantName,
            partyAAddress: '120 Hoàng Minh Thảo, Phường Hòa Khánh, TP Đà Nẵng',
            partyAPhone: '0977737475',
            partyARepresentative: 'Nguyễn Văn A',
            partyARole: 'Giám đốc',

            renterName: '',
            renterPhone: '',
            renterAddress: '',

            carPlate: '',
            rentStartDate: '',
            rentEndDate: '',
            rentPrice: '',
            depositAmount: '',

            cccdNumber: '',
            cccdDate: '',
            cccdPlace: '',
            licenseNumber: '',
            licenseClass: '',

            guarantorName: '',
            guarantorPhone: '',
            guarantorRelation: '',

            requireInvoice: false,
            taxCode: '',
            companyName: '',
            companyAddress: ''
        };
    });

    const [saveStatus, setSaveStatus] = useState<'IDLE' | 'SAVING' | 'SAVED'>('IDLE');
    const [error, setError] = useState('');
    const [phoneHint, setPhoneHint] = useState<{ field: string; message: string } | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [isSuccess, setIsSuccess] = useState(false);

    const [isContractModalOpen, setIsContractModalOpen] = useState(false);
    const [signatureData, setSignatureData] = useState<string | null>(null);
    const [isSigning, setIsSigning] = useState(false);
    const [hasDrawnSignature, setHasDrawnSignature] = useState(false);
    const [signatureError, setSignatureError] = useState('');

    const topContainerRef = useRef<HTMLDivElement>(null);
    const printPortalRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isDrawing, setIsDrawing] = useState(false);
    const formRef = useRef(formData);
    const hasUserEditedRef = useRef(false);
    const isFinalizedRef = useRef(false);
    const originalEditPlateRef = useRef<string>('');
    const editingContractMetaRef = useRef<StoredContractLike | null>(null);
    const lastAutoFilledDriverRef = useRef<{ name: string; phone: string } | null>(null);

    const todayDateStr = useMemo(() => new Date().toISOString().split('T')[0], []);

    // Đồng bộ danh sách xe (kèm ID & tài xế phụ trách mới nhất từ Backend Fleet Management) theo đúng doanh nghiệp hiện tại
    useEffect(() => {
        let isMounted = true;

        const applyTenantVehicleSnapshot = (activeId: string) => {
            if (!isMounted) return;
            setTenantId(activeId);
            const list = readTenantVehicles(activeId);
            const allList = readAllVehiclesForTenant(activeId);
            setAllTenantVehicles(allList);

            // Trong chế độ Sửa hợp đồng, luôn giữ phương tiện hiện tại của hợp đồng trong danh sách chọn
            const ownPlate = originalEditPlateRef.current;
            let mergedList = list;
            if (ownPlate && !list.some((v) => formatCarPlate(v.plate) === ownPlate)) {
                const ownVehicle = allList.find((v) => formatCarPlate(v.plate) === ownPlate);
                if (ownVehicle) {
                    mergedList = [ownVehicle, ...list];
                }
            }
            setAvailableVehicles(mergedList);

            // Không xóa biển số / đơn giá sau khi hợp đồng đã ký phát hành hoặc đang sửa hợp đồng hiện có
            if (isFinalizedRef.current || isEditMode) return;

            setFormData((prev) => {
                if (!prev.carPlate) return prev;
                const normalizedPrevPlate = formatCarPlate(prev.carPlate);
                const stillInTenant = mergedList.some(
                    (v) => formatCarPlate(v.plate) === normalizedPrevPlate
                );
                if (stillInTenant) {
                    return normalizedPrevPlate === prev.carPlate
                        ? prev
                        : { ...prev, carPlate: normalizedPrevPlate };
                }
                setSelectedVehicleId(null);
                return {
                    ...prev,
                    carPlate: '',
                    rentPrice: ''
                };
            });
        };

        const refreshTenantVehicles = async (forceBackend = false) => {
            const activeId = readActiveTenantId();
            applyTenantVehicleSnapshot(activeId);

            if (hasRealTenantToken()) {
                try {
                    await vehicleService.syncWithBackend(activeId, forceBackend);
                    applyTenantVehicleSnapshot(activeId);
                } catch {
                    // Fallback về snapshot hiện tại nếu backend tạm thời gián đoạn
                }
            }
        };

        void refreshTenantVehicles(true);
        const onLocalSync = () => {
            void refreshTenantVehicles(false);
        };
        const onFleetSync = () => {
            void refreshTenantVehicles(true);
        };

        window.addEventListener('storage', onLocalSync);
        window.addEventListener(PLATFORM_SYNC_EVENT, onFleetSync);
        const unsubscribeFleet = subscribeFleetSync(onFleetSync);
        return () => {
            isMounted = false;
            window.removeEventListener('storage', onLocalSync);
            window.removeEventListener(PLATFORM_SYNC_EVENT, onFleetSync);
            unsubscribeFleet();
        };
    }, [isEditMode]);

    // Khôi phục toàn bộ thông tin khi Admin / Manage bấm "Sửa" hợp đồng chính thức
    useEffect(() => {
        if (!editContractId || !canEditOfficialContract) return;
        const timer = window.setTimeout(() => {
            try {
                const storedContracts: unknown = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
                const foundInStorage = Array.isArray(storedContracts)
                    ? (storedContracts as StoredContractLike[]).find((item) => String(item.id) === String(editContractId))
                    : null;
                const target = foundInStorage || editContractSnapshot;
                if (!target) return;

                editingContractMetaRef.current = target;
                const cd = target.contractData || {};
                const pA = target.partyA || {};
                const pB = target.partyB || {};
                const resolvedPlate = formatCarPlate(
                    String(cd.carPlate || target.carPlate || target.vehicle?.plate || '')
                );
                originalEditPlateRef.current = resolvedPlate;

                const rawRentPrice =
                    cd.rentPrice ?? target.rentPrice ?? target.price ?? target.vehicle?.price ?? target.value ?? '';
                const cleanRentPrice = sanitizeDigits(String(rawRentPrice), 12);
                const rawDeposit = cd.depositAmount ?? target.depositAmount ?? '';
                const cleanDeposit = sanitizeDigits(String(rawDeposit), 12);

                setFormData((prev) => ({
                    ...prev,
                    id: String(target.id || editContractId),
                    partyAName: cd.partyAName || pA.partyAName || pA.name || prev.partyAName,
                    partyAAddress: cd.partyAAddress || pA.partyAAddress || pA.address || prev.partyAAddress,
                    partyAPhone: sanitizeDigits(
                        String(cd.partyAPhone || pA.partyAPhone || pA.phone || prev.partyAPhone),
                        10
                    ),
                    partyARepresentative:
                        cd.partyARepresentative || pA.partyARepresentative || pA.representative || prev.partyARepresentative,
                    partyARole: cd.partyARole || pA.partyARole || pA.role || prev.partyARole,

                    renterName: cd.renterName || target.partnerName || pB.name || '',
                    renterPhone: sanitizeDigits(
                        String(cd.renterPhone || target.partnerPhone || pB.phone || ''),
                        10
                    ),
                    renterAddress: cd.renterAddress || pB.address || '',

                    carPlate: resolvedPlate,
                    rentStartDate: toDateTimeLocalInput(cd.rentStartDate || target.rentStartDate),
                    rentEndDate: toDateTimeLocalInput(cd.rentEndDate || target.rentEndDate),
                    rentPrice: cleanRentPrice,
                    depositAmount: cleanDeposit,

                    cccdNumber: sanitizeDigits(
                        String(cd.cccdNumber || target.cccdNumber || pB.cccd || ''),
                        12
                    ),
                    cccdDate: toDateInput(cd.cccdDate || pB.cccdDate),
                    cccdPlace: cd.cccdPlace || pB.cccdPlace || '',
                    licenseNumber: cd.licenseNumber || pB.licenseNumber || '',
                    licenseClass: cd.licenseClass || pB.licenseClass || '',

                    guarantorName: cd.guarantorName || pB.guarantorName || '',
                    guarantorPhone: sanitizeDigits(
                        String(cd.guarantorPhone || pB.guarantorPhone || ''),
                        10
                    ),
                    guarantorRelation: cd.guarantorRelation || pB.guarantorRelation || '',

                    requireInvoice: Boolean(cd.requireInvoice ?? target.hasInvoice ?? target.requireInvoice),
                    taxCode: sanitizeDigits(String(cd.taxCode || target.taxCode || ''), 13),
                    companyName: cd.companyName || target.companyName || '',
                    companyAddress: cd.companyAddress || target.companyAddress || ''
                }));

                setSignatureData(target.signature || cd.signatureData || null);

                // Bổ sung xe hiện tại của hợp đồng vào danh sách chọn ngay lập tức
                const activeId = readActiveTenantId();
                const avail = readTenantVehicles(activeId);
                const allV = readAllVehiclesForTenant(activeId);
                const ownVehicle = allV.find((v) => formatCarPlate(v.plate) === resolvedPlate);
                if (ownVehicle) {
                    setStandardVehiclePrice(ownVehicle.dailyRate || 0);
                    if (!avail.some((v) => formatCarPlate(v.plate) === resolvedPlate)) {
                        setAvailableVehicles([ownVehicle, ...avail]);
                    }
                }
            } catch (err) {
                console.error('Lỗi khôi phục dữ liệu hợp đồng để chỉnh sửa:', err);
            }
        }, 0);
        return () => window.clearTimeout(timer);
    }, [editContractId, editContractSnapshot, canEditOfficialContract]);

    // Khôi phục bản nháp nếu có
    useEffect(() => {
        if (!draftId) return;
        const timer = window.setTimeout(() => {
            try {
                const drafts: StoredDraftItem[] = JSON.parse(localStorage.getItem(draftKey) || '[]');
                const draft = drafts.find((item) => item.id === draftId);
                if (draft && draft.formData) {
                    const restored = draft.formData;
                    setFormData((prev) => ({
                        ...prev,
                        ...restored,
                        carPlate: restored.carPlate ? formatCarPlate(restored.carPlate) : '',
                        partyAPhone: sanitizeDigits(restored.partyAPhone || prev.partyAPhone, 10),
                        renterPhone: sanitizeDigits(restored.renterPhone || '', 10),
                        guarantorPhone: sanitizeDigits(restored.guarantorPhone || '', 10),
                        cccdNumber: sanitizeDigits(restored.cccdNumber || '', 12),
                        taxCode: sanitizeDigits(restored.taxCode || '', 13)
                    }));
                    setSignatureData(draft.signatureData || null);
                    setSaveStatus('SAVED');
                }
            } catch (err) {
                console.error('Lỗi khôi phục bản nháp:', err);
            }
        }, 0);
        return () => window.clearTimeout(timer);
    }, [draftId]);

    useEffect(() => {
        formRef.current = formData;
    }, [formData]);

    const saveDraftToStorage = useCallback(() => {
        if (isSuccess || isEditMode) return;
        const currentData = formRef.current;
        try {
            const drafts: StoredDraftItem[] = JSON.parse(localStorage.getItem(draftKey) || '[]');
            const draftPayload: StoredDraftItem = {
                id: currentData.id,
                tenantId,
                formData: currentData,
                signatureData,
                lastModified: new Date().toISOString()
            };

            const index = drafts.findIndex((item) => item.id === currentData.id);
            if (index >= 0) {
                drafts[index] = draftPayload;
            } else {
                drafts.unshift(draftPayload);
            }
            localStorage.setItem(draftKey, JSON.stringify(drafts));
        } catch (err) {
            console.warn('Không thể lưu bản nháp vào localStorage:', err);
        }
    }, [tenantId, signatureData, isSuccess]);

    useEffect(() => {
        if (!hasUserEditedRef.current || isSuccess || isEditMode) return;

        setSaveStatus('SAVING');
        const timer = window.setTimeout(() => {
            saveDraftToStorage();
            setSaveStatus('SAVED');
        }, 1200);

        return () => window.clearTimeout(timer);
    }, [formData, signatureData, saveDraftToStorage, isSuccess]);

    const handleManualSave = () => {
        saveDraftToStorage();
        navigate('/partners');
    };

    const rentalSummary = useMemo<RentalSummary>(() => {
        const dailyRate = Number(formData.rentPrice) || 0;
        const deposit = Number(formData.depositAmount) || 0;

        if (!formData.rentStartDate || !formData.rentEndDate) {
            return {
                isValidRange: true,
                days: 0,
                hours: 0,
                dailyRate,
                deposit,
                totalRental: 0,
                grandTotal: deposit
            };
        }

        const startMs = new Date(formData.rentStartDate).getTime();
        const endMs = new Date(formData.rentEndDate).getTime();
        if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
            return {
                isValidRange: false,
                days: 0,
                hours: 0,
                dailyRate,
                deposit,
                totalRental: 0,
                grandTotal: deposit
            };
        }

        const diffHours = (endMs - startMs) / (1000 * 60 * 60);
        const days = Math.max(1, Math.ceil(diffHours / 24));
        const totalRental = days * dailyRate;

        return {
            isValidRange: true,
            days,
            hours: Math.round(diffHours),
            dailyRate,
            deposit,
            totalRental,
            grandTotal: totalRental + deposit
        };
    }, [formData.rentStartDate, formData.rentEndDate, formData.rentPrice, formData.depositAmount]);

    const hasCustomPriceDiff = useMemo(() => {
        const currentPrice = Number(formData.rentPrice) || 0;
        return standardVehiclePrice > 0 && currentPrice > 0 && currentPrice !== standardVehiclePrice;
    }, [formData.rentPrice, standardVehiclePrice]);

    const selectedVehicle = useMemo<VehicleOption | null>(() => {
        const normalizedPlate = formatCarPlate(formData.carPlate.trim());
        if (!normalizedPlate) return null;

        const targetCompact = normalizedPlate.replace(/\./g, '').toUpperCase();
        const searchPool = allTenantVehicles.length > 0 ? allTenantVehicles : availableVehicles;

        if (selectedVehicleId) {
            const byId = searchPool.find((v) => v.backendId === selectedVehicleId);
            if (byId && byId.plate.replace(/\./g, '').toUpperCase() === targetCompact) {
                return byId;
            }
        }

        return (
            searchPool.find((v) => v.plate.replace(/\./g, '').toUpperCase() === targetCompact) ||
            availableVehicles.find((v) => v.plate.replace(/\./g, '').toUpperCase() === targetCompact) ||
            null
        );
    }, [formData.carPlate, selectedVehicleId, allTenantVehicles, availableVehicles]);

    const applyVehicleDriverToRenter = (
        prev: ContractFormData,
        vehicle: VehicleOption | null
    ): Partial<ContractFormData> => {
        const nextDriverName = vehicle?.driverName?.trim() || '';
        const nextDriverPhone = vehicle?.driverPhone ? sanitizeDigits(vehicle.driverPhone, 10) : '';
        const prevAuto = lastAutoFilledDriverRef.current;

        if (nextDriverName) {
            lastAutoFilledDriverRef.current = { name: nextDriverName, phone: nextDriverPhone };
            return {
                renterName: nextDriverName,
                ...(nextDriverPhone ? { renterPhone: nextDriverPhone } : {})
            };
        }

        // Nếu xe mới chưa phân công tài xế, xóa dữ liệu cũ đã tự điền từ xe trước (tránh dính tên tài xế xe cũ)
        const patch: Partial<ContractFormData> = {};
        if (prevAuto && prev.renterName === prevAuto.name) {
            patch.renterName = '';
        }
        if (prevAuto && prevAuto.phone && prev.renterPhone === prevAuto.phone) {
            patch.renterPhone = '';
        }
        lastAutoFilledDriverRef.current = null;
        return patch;
    };

    const handleSelectPresetVehicle = (vehicle: VehicleOption) => {
        hasUserEditedRef.current = true;
        if (error) setError('');
        setSelectedVehicleId(vehicle.backendId ?? null);
        setStandardVehiclePrice(vehicle.dailyRate || 0);
        setPriceChangeReason('');
        setFormData((prev) => ({
            ...prev,
            ...applyVehicleDriverToRenter(prev, vehicle),
            carPlate: formatCarPlate(vehicle.plate),
            rentPrice: vehicle.dailyRate > 0 ? String(vehicle.dailyRate) : prev.rentPrice
        }));
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        const checked = (e.target as HTMLInputElement).checked;

        if (name === 'renterPhone' || name === 'guarantorPhone' || name === 'partyAPhone') {
            const digitsOnly = sanitizeDigits(value, 10);
            if (digitsOnly.length > 0 && digitsOnly[0] !== '0') {
                setPhoneHint({
                    field: name,
                    message:
                        language === 'vi'
                            ? 'Số điện thoại phải bắt đầu bằng số 0.'
                            : 'Phone number must start with 0.'
                });
                return;
            }
            setPhoneHint(null);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                [name]: digitsOnly
            }));
            return;
        }

        if (name === 'cccdNumber') {
            const cccdDigits = sanitizeDigits(value, 12);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                cccdNumber: cccdDigits
            }));
            return;
        }

        if (name === 'taxCode') {
            const taxDigits = sanitizeDigits(value, 13);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                taxCode: taxDigits
            }));
            return;
        }

        if (
            name === 'renterName' ||
            name === 'guarantorName' ||
            name === 'partyARepresentative' ||
            name === 'partyARole' ||
            name === 'guarantorRelation'
        ) {
            const cleanText = sanitizePersonName(value);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                [name]: cleanText
            }));
            return;
        }

        if (name === 'licenseNumber') {
            const cleanLicense = value.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 15);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                licenseNumber: cleanLicense
            }));
            return;
        }

        if (name === 'licenseClass') {
            const cleanClass = value.replace(/[^a-zA-ZÀ-ỹ0-9\s,./-]/g, '').toUpperCase().slice(0, 20);
            hasUserEditedRef.current = true;
            if (error) setError('');
            setFormData((prev) => ({
                ...prev,
                licenseClass: cleanClass
            }));
            return;
        }

        hasUserEditedRef.current = true;
        if (error) setError('');

        if (name === 'carPlate') {
            const normalizedPlate = formatCarPlate(value);
            const targetCompact = normalizedPlate.trim().replace(/\./g, '').toUpperCase();

            const matchedVehicle = availableVehicles.find(
                (v) => v.plate.replace(/\./g, '').toUpperCase() === targetCompact
            );

            if (matchedVehicle) {
                setSelectedVehicleId(matchedVehicle.backendId ?? null);
                setStandardVehiclePrice(matchedVehicle.dailyRate || 0);
                setPriceChangeReason('');
                setFormData((prev) => ({
                    ...prev,
                    ...applyVehicleDriverToRenter(prev, matchedVehicle),
                    carPlate: normalizedPlate,
                    rentPrice:
                        matchedVehicle.dailyRate > 0
                            ? String(matchedVehicle.dailyRate)
                            : prev.rentPrice
                }));
            } else {
                setSelectedVehicleId(null);
                setStandardVehiclePrice(0);
                setPriceChangeReason('');
                setFormData((prev) => ({
                    ...prev,
                    ...applyVehicleDriverToRenter(prev, null),
                    carPlate: normalizedPlate
                }));
            }
            return;
        }

        setFormData((prev) => ({
            ...prev,
            [name]: type === 'checkbox' ? checked : value
        }));
    };

    const handleMoneyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const { name, value } = e.target;
        const rawValue = sanitizeDigits(value, 12);
        hasUserEditedRef.current = true;
        if (error) setError('');
        setFormData((prev) => ({
            ...prev,
            [name]: rawValue
        }));
    };

    const isCanvasBlank = (canvas: HTMLCanvasElement | null): boolean => {
        if (!canvas) return true;
        const ctx = canvas.getContext('2d');
        if (!ctx) return true;
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] !== 0) return false;
        }
        return true;
    };

    const startDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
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
        setIsDrawing(true);
        setHasDrawnSignature(true);
        if (signatureError) setSignatureError('');
    };

    const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!isDrawing) return;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        const rect = canvas.getBoundingClientRect();
        ctx.lineTo(
            (e.clientX - rect.left) * (canvas.width / rect.width),
            (e.clientY - rect.top) * (canvas.height / rect.height)
        );
        ctx.stroke();
        if (!hasDrawnSignature) setHasDrawnSignature(true);
        if (signatureError) setSignatureError('');
    };

    const stopDrawing = () => setIsDrawing(false);

    const clearSignature = () => {
        const canvas = canvasRef.current;
        canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
        setSignatureData(null);
        setHasDrawnSignature(false);
        setSignatureError('');
    };

    const saveSignature = () => {
        const canvas = canvasRef.current;
        if (!hasDrawnSignature || isCanvasBlank(canvas)) {
            setSignatureError(
                language === 'vi'
                    ? 'Chữ ký khách hàng là bắt buộc. Vui lòng ký tên vào khung chữ ký trước khi xác nhận.'
                    : 'Customer signature is required.'
            );
            return;
        }
        hasUserEditedRef.current = true;
        setSignatureError('');
        setSignatureData(canvas?.toDataURL('image/png') || null);
        setIsSigning(false);
    };

    useEffect(() => {
        if (isSigning && canvasRef.current) {
            const ctx = canvasRef.current.getContext('2d');
            if (ctx) {
                ctx.lineWidth = 2.5;
                ctx.lineCap = 'round';
                ctx.strokeStyle = '#000000';
            }
        }
    }, [isSigning]);

    const failValidation = (message: string) => {
        setError(message);
        topContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return false;
    };

    const validateForm = () => {
        if (!formData.partyAName.trim() || formData.partyAName.trim().length < 2) {
            setIsPartyAExpanded(true);
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng nhập đầy đủ tên tổ chức / cá nhân Bên Cho Thuê.'
                    : 'Please enter the lessor organization or individual name.'
            );
        }
        if (!PHONE_REGEX.test(formData.partyAPhone)) {
            setIsPartyAExpanded(true);
            return failValidation(
                language === 'vi'
                    ? 'Số điện thoại Bên Cho Thuê phải gồm đúng 10 chữ số và bắt đầu bằng số 0.'
                    : 'Lessor phone number must be 10 digits starting with 0.'
            );
        }

        if (!formData.renterName.trim() || formData.renterName.trim().length < 2) {
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng nhập đầy đủ họ và tên khách thuê xe (tối thiểu 2 ký tự).'
                    : 'Please enter the renter full name (at least 2 characters).'
            );
        }
        if (!PHONE_REGEX.test(formData.renterPhone)) {
            return failValidation(
                language === 'vi'
                    ? 'Số điện thoại khách thuê phải gồm đúng 10 chữ số và bắt đầu bằng số 0.'
                    : 'Renter phone number must be 10 digits starting with 0.'
            );
        }

        const hasGuarantorName = formData.guarantorName.trim().length > 0;
        const hasGuarantorPhone = formData.guarantorPhone.length > 0;

        if (hasGuarantorName && formData.guarantorName.trim().length < 2) {
            return failValidation(
                language === 'vi'
                    ? 'Họ tên người bảo lãnh phải có tối thiểu 2 ký tự.'
                    : 'Guarantor name must be at least 2 characters.'
            );
        }
        if (hasGuarantorName && !hasGuarantorPhone) {
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng nhập số điện thoại của người bảo lãnh.'
                    : 'Please enter the guarantor phone number.'
            );
        }
        if (hasGuarantorPhone && !hasGuarantorName) {
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng nhập họ tên người bảo lãnh đi kèm số điện thoại.'
                    : 'Please enter the guarantor name.'
            );
        }
        if (hasGuarantorPhone && !PHONE_REGEX.test(formData.guarantorPhone)) {
            return failValidation(
                language === 'vi'
                    ? 'Số điện thoại người bảo lãnh phải gồm đúng 10 chữ số và bắt đầu bằng số 0.'
                    : 'Guarantor phone number must be 10 digits starting with 0.'
            );
        }
        if (hasGuarantorPhone && formData.guarantorPhone === formData.renterPhone) {
            return failValidation(
                language === 'vi'
                    ? 'Số điện thoại người bảo lãnh không được trùng với số điện thoại khách thuê.'
                    : 'Guarantor phone number cannot be the same as renter phone number.'
            );
        }

        if (!CCCD_REGEX.test(formData.cccdNumber)) {
            return failValidation(
                language === 'vi'
                    ? 'Số CCCD gắn chip bắt buộc phải gồm đúng 12 chữ số.'
                    : 'Citizen ID number must be exactly 12 digits.'
            );
        }
        if (formData.cccdDate && formData.cccdDate > todayDateStr) {
            return failValidation(
                language === 'vi'
                    ? 'Ngày cấp CCCD không được lớn hơn ngày hiện tại.'
                    : 'ID issue date cannot be in the future.'
            );
        }

        const cleanPlate = formatCarPlate(formData.carPlate.trim());
        if (!cleanPlate) {
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng chọn hoặc nhập biển số xe thuê sẵn sàng cho thuê.'
                    : 'Please select or enter an available vehicle license plate.'
            );
        }
        if (!PLATE_REGEX.test(cleanPlate)) {
            return failValidation(
                language === 'vi'
                    ? 'Biển số xe chưa đúng định dạng (VD: 15A-456.78 hoặc 29A-123.45).'
                    : 'Invalid license plate format (e.g. 15A-456.78).'
            );
        }

        // KIỂM TRA ĐIỀU KIỆN XE THEO TRẠNG THÁI THỰC TẾ & HỢP ĐỒNG HIỆU LỰC
        const allTenantVehicles = readAllVehiclesForTenant(tenantId);
        const targetVehicle = allTenantVehicles.find(
            (v) => formatCarPlate(v.plate) === cleanPlate
        );

        if (!targetVehicle) {
            return failValidation(
                language === 'vi'
                    ? `Biển số xe ${cleanPlate} không tồn tại trong danh mục phương tiện của doanh nghiệp.`
                    : `Vehicle ${cleanPlate} does not exist in enterprise fleet.`
            );
        }

        const isKeepingSameEditPlate =
            isEditMode &&
            Boolean(originalEditPlateRef.current) &&
            cleanPlate === originalEditPlateRef.current;

        const targetStatus = String(targetVehicle.status).trim().toUpperCase();
        if (!isKeepingSameEditPlate && (targetStatus === 'RENTED' || targetStatus === 'RENTING' || targetVehicle.status === 'Đang cho thuê')) {
            return failValidation(
                language === 'vi'
                    ? `Phương tiện ${cleanPlate} hiện đang cho thuê, không đủ điều kiện để tạo hợp đồng mới!`
                    : `Vehicle ${cleanPlate} is currently rented, not eligible for new contract!`
            );
        }
        if (!isKeepingSameEditPlate && (targetStatus === 'MAINTENANCE' || targetVehicle.status === 'Đang bảo trì' || targetVehicle.status === 'Đang bảo dưỡng')) {
            return failValidation(
                language === 'vi'
                    ? `Phương tiện ${cleanPlate} hiện đang bảo trì/bảo dưỡng trong xưởng, không đủ điều kiện cho thuê!`
                    : `Vehicle ${cleanPlate} is currently in maintenance, not eligible for rental!`
            );
        }
        if (!isKeepingSameEditPlate && (targetStatus === 'PENDING_INSPECTION' || targetVehicle.status === 'Chờ nghiệm thu')) {
            return failValidation(
                language === 'vi'
                    ? `Phương tiện ${cleanPlate} đang chờ kiểm tra nghiệm thu kỹ thuật sau chuyến đi, chưa thể bàn giao!`
                    : `Vehicle ${cleanPlate} is pending inspection, cannot be leased yet!`
            );
        }
        if (!isKeepingSameEditPlate && (targetStatus === 'INACTIVE' || targetStatus === 'RESERVED')) {
            return failValidation(
                language === 'vi'
                    ? `Phương tiện ${cleanPlate} hiện không ở trạng thái sẵn sàng cho thuê (${targetVehicle.status}).`
                    : `Vehicle ${cleanPlate} is not available for rent (${targetVehicle.status}).`
            );
        }
        if (
            !isKeepingSameEditPlate &&
            targetVehicle.driverName &&
            !isUnassignedDriverLabel(targetVehicle.driverName)
        ) {
            return failValidation(
                language === 'vi'
                    ? `Phương tiện ${cleanPlate} hiện đã có tài xế phụ trách (${targetVehicle.driverName}) tại Quản lý đội xe, không thể chọn để tạo hợp đồng mới!`
                    : `Vehicle ${cleanPlate} already has an assigned driver (${targetVehicle.driverName}) in Fleet Management and cannot be selected for a new contract!`
            );
        }

        // Kiểm tra xem xe có đang nằm trong hợp đồng có hiệu lực (ACTIVE) nào khác không
        try {
            const rawContracts = localStorage.getItem('sys_e_contracts');
            if (rawContracts) {
                const contracts: unknown = JSON.parse(rawContracts);
                if (Array.isArray(contracts)) {
                    const conflictContract = (contracts as StoredContractLike[]).find((c) => {
                        const plate = formatCarPlate(String(c.carPlate || c.contractData?.carPlate || '').trim());
                        return c.status === 'ACTIVE' && plate === cleanPlate && String(c.id) !== String(formData.id);
                    });
                    if (conflictContract) {
                        return failValidation(
                            language === 'vi'
                                ? `Phương tiện ${cleanPlate} đang có hợp đồng thuê hiệu lực (${conflictContract.id} - Khách: ${conflictContract.partnerName || 'Đang thuê'}), không thể tạo thêm hợp đồng!`
                                : `Vehicle ${cleanPlate} has an active contract (${conflictContract.id}), cannot create contract!`
                        );
                    }
                }
            }
        } catch (e) {
            console.warn('Lỗi kiểm tra trùng lịch hợp đồng:', e);
        }
        if (!formData.rentStartDate || !formData.rentEndDate) {
            return failValidation(
                language === 'vi'
                    ? 'Vui lòng chọn đầy đủ thời gian giao xe và thời gian trả xe.'
                    : 'Please select both pickup and return date/time.'
            );
        }
        if (!rentalSummary.isValidRange) {
            return failValidation(
                language === 'vi'
                    ? 'Thời gian trả xe phải sau thời gian giao xe.'
                    : 'Return date/time must be after pickup date/time.'
            );
        }
        if (!formData.rentPrice || Number(formData.rentPrice) <= 0) {
            return failValidation(
                language === 'vi'
                    ? 'Đơn giá thuê xe bắt buộc phải lớn hơn 0 VNĐ.'
                    : 'Daily rental rate must be greater than 0 VND.'
            );
        }

        if (formData.requireInvoice) {
            if (!TAX_CODE_REGEX.test(formData.taxCode)) {
                return failValidation(
                    language === 'vi'
                        ? 'Mã số thuế doanh nghiệp phải gồm đúng 10 hoặc 13 chữ số.'
                        : 'Tax ID must be 10 or 13 digits.'
                );
            }
            if (!formData.companyName.trim() || formData.companyName.trim().length < 2) {
                return failValidation(
                    language === 'vi'
                        ? 'Vui lòng nhập đầy đủ Tên đơn vị / Công ty xuất hóa đơn VAT.'
                        : 'Please enter the company name for VAT invoice.'
                );
            }
            if (!formData.companyAddress.trim() || formData.companyAddress.trim().length < 5) {
                return failValidation(
                    language === 'vi'
                        ? 'Vui lòng nhập đầy đủ Địa chỉ xuất hóa đơn VAT.'
                        : 'Please enter the company address for VAT invoice.'
                );
            }
        }

        setError('');
        return true;
    };

    const handleDownloadPDF = () => {
        if (!isSuccess && !isContractModalOpen && !validateForm()) return;

        const safeName = formData.renterName.trim().replace(/\s+/g, '_') || 'KhachHang';
        const dateStr = new Date().toLocaleDateString('vi-VN').replace(/\//g, '-');
        const pdfTitle = `HopDong_${formData.id}_${safeName}_${dateStr}`;

        const printed = printContractElement(printPortalRef.current, pdfTitle);
        if (!printed) {
            const originalTitle = document.title;
            document.title = pdfTitle;
            window.print();
            setTimeout(() => {
                document.title = originalTitle;
            }, 1000);
        }
    };

    const handleFinalizeContract = async () => {
        if (!validateForm()) return;
        setIsSaving(true);
        try {
            const enteredPrice = Number(formData.rentPrice) || 0;
            const cleanPlate = formatCarPlate(formData.carPlate.trim());
            const isKeepingSameEditPlate =
                isEditMode &&
                Boolean(originalEditPlateRef.current) &&
                cleanPlate === originalEditPlateRef.current;

            // Atomic check: Xác thực lại điều kiện xe lần cuối ngay tại thời điểm lưu hợp đồng
            const currentTenantVehicles = readAllVehiclesForTenant(tenantId);
            const liveVehicle = currentTenantVehicles.find(
                (v) => formatCarPlate(v.plate) === cleanPlate
            );
            const liveStatus = String(liveVehicle?.status || '').trim().toUpperCase();

            if (
                !isKeepingSameEditPlate &&
                (!liveVehicle || (liveStatus !== 'AVAILABLE' && liveVehicle.status !== 'Sẵn sàng cho thuê' && liveVehicle.status !== 'Rảnh'))
            ) {
                setIsSaving(false);
                setIsContractModalOpen(false);
                setAvailableVehicles(readTenantVehicles(tenantId));
                return failValidation(
                    language === 'vi'
                        ? `Phương tiện ${cleanPlate} không còn sẵn sàng cho thuê tại thời điểm xác nhận (${liveVehicle?.status || 'Không tồn tại'}). Thao tác đã bị hủy!`
                        : `Vehicle ${cleanPlate} is no longer available at the time of confirmation. Operation aborted!`
                );
            }
            if (
                !isKeepingSameEditPlate &&
                liveVehicle?.driverName &&
                !isUnassignedDriverLabel(liveVehicle.driverName)
            ) {
                setIsSaving(false);
                setIsContractModalOpen(false);
                setAvailableVehicles(readTenantVehicles(tenantId));
                return failValidation(
                    language === 'vi'
                        ? `Phương tiện ${cleanPlate} hiện đã được gán tài xế phụ trách (${liveVehicle.driverName}) tại Quản lý đội xe. Thao tác đã bị hủy!`
                        : `Vehicle ${cleanPlate} already has an assigned driver (${liveVehicle.driverName}). Operation aborted!`
                );
            }

            // Kiểm tra trùng hợp đồng hiệu lực
            const currentContracts: StoredContractLike[] = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
            const activeConflict = currentContracts.find((c) => {
                const plate = formatCarPlate(String(c.carPlate || c.contractData?.carPlate || '').trim());
                return c.status === 'ACTIVE' && plate === cleanPlate && String(c.id) !== String(formData.id);
            });
            if (activeConflict) {
                setIsSaving(false);
                setIsContractModalOpen(false);
                setAvailableVehicles(readTenantVehicles(tenantId));
                return failValidation(
                    language === 'vi'
                        ? `Phương tiện ${cleanPlate} vừa có hợp đồng thuê hiệu lực (${activeConflict.id}). Thao tác bị hủy!`
                        : `Vehicle ${cleanPlate} is already in active contract (${activeConflict.id}). Operation aborted!`
                );
            }

            // Chế độ CHỈNH SỬA HỢP ĐỒNG (chỉ Admin & Manage)
            if (isEditMode && editContractId) {
                if (!canEditOfficialContract) {
                    setIsSaving(false);
                    return failValidation(
                        language === 'vi'
                            ? 'Chỉ Admin và Manage mới có quyền chỉnh sửa hợp đồng.'
                            : 'Only Admin and Manage can edit contracts.'
                    );
                }

                const prevMeta = editingContractMetaRef.current || {};
                const oldPlate = originalEditPlateRef.current;

                // Nếu đang có phiên JWT thật -> đồng bộ chỉnh sửa hợp đồng lên Backend PUT /api/contracts/[id] trước
                if (hasRealTenantToken()) {
                    const numericBackendId =
                        prevMeta.backendId ||
                        (/^HD-(\d+)$/.test(String(editContractId))
                            ? Number(String(editContractId).replace(/^HD-/, ''))
                            : /^\d+$/.test(String(editContractId))
                              ? Number(editContractId)
                              : null);

                    if (numericBackendId) {
                        try {
                            const startDt = parseLocalDateTimeInput(formData.rentStartDate, false);
                            const endDt = parseLocalDateTimeInput(formData.rentEndDate, true);
                            if (formData.rentStartDate && !startDt) {
                                throw new Error('Thời gian nhận xe không hợp lệ.');
                            }
                            if (formData.rentEndDate && !endDt) {
                                throw new Error('Thời gian trả xe không hợp lệ.');
                            }
                            if (startDt && endDt && endDt <= startDt) {
                                throw new Error('Thời gian trả xe phải sau thời gian nhận xe.');
                            }

                            let resolvedVehicleId: number | undefined;
                            if (oldPlate && cleanPlate && oldPlate !== cleanPlate) {
                                const vListRes = await axiosClient.get('/vehicles');
                                const vList = vListRes?.data?.data || vListRes?.data || [];
                                const normalizedTargetPlate = cleanPlate.replace(/\./g, '').toUpperCase();
                                const matchedV = Array.isArray(vList)
                                    ? (selectedVehicle?.backendId
                                          ? (vList as RawVehicleApiItem[]).find((v) => v.id === selectedVehicle.backendId)
                                          : null) ||
                                      (vList as RawVehicleApiItem[]).find(
                                          (v) =>
                                              (v.licensePlate || v.plate || '').replace(/\./g, '').toUpperCase() ===
                                              normalizedTargetPlate
                                      )
                                    : null;
                                if (!matchedV) {
                                    throw new Error(`Không tìm thấy phương tiện ${cleanPlate} trên hệ thống Backend.`);
                                }
                                resolvedVehicleId = Number(matchedV.id);
                            }

                            const updateRes = await contractService.update(numericBackendId, {
                                ...(resolvedVehicleId ? { vehicleId: resolvedVehicleId } : {}),
                                ...(startDt ? { startTime: startDt.toISOString() } : {}),
                                ...(endDt ? { endTime: endDt.toISOString() } : {}),
                                price: enteredPrice,
                                depositAmount: Number(formData.depositAmount) || 0,
                                notes: `Cập nhật hợp đồng thuê xe ${cleanPlate || 'tự lái'} - Khách: ${formData.renterName}`,
                            });

                            // Đồng bộ hồ sơ khách hàng lên Backend khi chỉnh sửa thông tin Bên B trong hợp đồng
                            const resolvedCustomerId = Number(
                                updateRes?.data?.customerId ||
                                    (prevMeta as { customerId?: number }).customerId ||
                                    0
                            );
                            if (resolvedCustomerId > 0) {
                                try {
                                    await customerService.update(resolvedCustomerId, {
                                        fullName: formData.renterName.trim(),
                                        phone: formData.renterPhone.trim(),
                                        idCardNumber: formData.cccdNumber.trim(),
                                        drivingLicense: formData.licenseNumber.trim() || undefined,
                                        address: formData.renterAddress.trim() || undefined,
                                    });
                                } catch (custSyncErr) {
                                    console.warn('Customer profile sync warning during contract edit:', custSyncErr);
                                }
                            }
                        } catch (editErr: unknown) {
                            setIsSaving(false);
                            return failValidation(
                                getErrorMessage(
                                    editErr,
                                    language === 'vi'
                                        ? 'Không thể cập nhật hợp đồng lên máy chủ. Vui lòng thử lại.'
                                        : 'Failed to update contract on Backend server.'
                                )
                            );
                        }
                    }
                }

                const updatedContract = {
                    ...prevMeta,
                    id: String(editContractId),
                    tenantId,
                    type: signatureData ? 'E_CONTRACT' : prevMeta.type || 'HARDCOPY',
                    partnerName: formData.renterName.trim(),
                    partnerPhone: formData.renterPhone,
                    cccdNumber: formData.cccdNumber,
                    hasInvoice: formData.requireInvoice,
                    requireInvoice: formData.requireInvoice,
                    taxCode: formData.taxCode,
                    companyName: formData.companyName,
                    companyAddress: formData.companyAddress,
                    price: enteredPrice,
                    rentPrice: String(enteredPrice),
                    value: `${enteredPrice.toLocaleString('vi-VN')} VNĐ`,
                    totalRentalAmount: rentalSummary.totalRental,
                    rentalDays: rentalSummary.days,
                    date: prevMeta.date || new Date().toLocaleDateString('vi-VN'),
                    status: prevMeta.status || 'ACTIVE',
                    signature: signatureData,
                    partyA: { ...formData },
                    contractData: { ...formData, id: String(editContractId), carPlate: cleanPlate },
                    rentStartDate: formData.rentStartDate,
                    rentEndDate: formData.rentEndDate,
                    carPlate: cleanPlate,
                    depositAmount: formData.depositAmount,
                    updatedAt: new Date().toISOString()
                };

                const idx = currentContracts.findIndex(
                    (c) => String(c.id) === String(editContractId)
                );
                if (idx >= 0) {
                    currentContracts[idx] = updatedContract;
                } else {
                    currentContracts.unshift(updatedContract);
                }
                localStorage.setItem('sys_e_contracts', JSON.stringify(currentContracts));

                isFinalizedRef.current = true;
                setFormData((prev) => ({ ...prev, id: String(editContractId), carPlate: cleanPlate }));

                // Nếu Admin/Manage đổi sang xe khác: trả xe cũ về AVAILABLE, chuyển xe mới sang RENTED
                if (oldPlate && cleanPlate && oldPlate !== cleanPlate) {
                    try {
                        vehicleService.updateVehicleStatus(
                            tenantId,
                            oldPlate,
                            'AVAILABLE',
                            `Đổi xe hợp đồng ${editContractId} sang ${cleanPlate}`
                        );
                        vehicleService.updateVehicleStatus(
                            tenantId,
                            cleanPlate,
                            'RENTED',
                            `Cập nhật hợp đồng ${editContractId} (Khách: ${formData.renterName})`
                        );
                    } catch (vErr) {
                        console.warn('Lỗi cập nhật trạng thái xe khi đổi biển số:', vErr);
                    }
                }

                window.dispatchEvent(new Event('storage'));
                setIsSaving(false);
                setIsContractModalOpen(false);
                setIsSuccess(true);
                return;
            }

            const isRealSession = hasRealTenantToken();
            let backendContractId: number | null = null;
            let resolvedBackendVehicleId: number | null = selectedVehicle?.backendId ?? null;
            let syncedVehicleDriverName: string | null = selectedVehicle?.driverName ?? null;
            let syncedVehicleDriverPhone: string | null = selectedVehicle?.driverPhone ?? null;
            const basePriceForContract = hasCustomPriceDiff ? standardVehiclePrice : enteredPrice;

            const startDt = parseLocalDateTimeInput(formData.rentStartDate, false) || new Date();
            let endDt =
                parseLocalDateTimeInput(formData.rentEndDate, true) ||
                new Date(startDt.getTime() + 86400000 * 3);
            if (formData.rentStartDate && !parseLocalDateTimeInput(formData.rentStartDate, false)) {
                setIsSaving(false);
                return failValidation('Định dạng ngày giờ nhận xe không hợp lệ.');
            }
            if (formData.rentEndDate && !parseLocalDateTimeInput(formData.rentEndDate, true)) {
                setIsSaving(false);
                return failValidation('Định dạng ngày giờ trả xe không hợp lệ.');
            }
            if (endDt <= startDt) {
                endDt = new Date(startDt.getTime() + 86400000);
            }

            let finalContractStatus: 'ACTIVE' | 'DRAFT' = 'ACTIVE';
            if (isRealSession) {
                try {
                    // 1. Kiểm tra trùng CCCD / SĐT trong cùng doanh nghiệp (CM_03) trước khi phân giải/tạo khách hàng
                    let resolvedCustomerId: number | null = null;
                    const cleanName = formData.renterName.trim();
                    const cleanPhone = formData.renterPhone.trim();
                    const cleanCccd = formData.cccdNumber.trim();
                    const normalizeName = (v?: string) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();

                    const custRes = await customerService.getAll();
                    const custList = (custRes?.data || custRes || []) as RawCustomerApiItem[];
                    const foundByCccd = Array.isArray(custList) && cleanCccd
                        ? custList.find((c) => String(c.idCardNumber || '').trim() === cleanCccd)
                        : undefined;
                    const foundByPhone = Array.isArray(custList) && cleanPhone
                        ? custList.find((c) => String(c.phone || '').trim() === cleanPhone)
                        : undefined;

                    if (foundByCccd) {
                        const sameName = normalizeName(foundByCccd.fullName) === normalizeName(cleanName);
                        const samePhone = String(foundByCccd.phone || '').trim() === cleanPhone;
                        if (!sameName || !samePhone) {
                            throw new Error(
                                language === 'vi'
                                    ? `Số CCCD ${cleanCccd} đã tồn tại trong doanh nghiệp với khách hàng "${foundByCccd.fullName || '---'}" (SĐT: ${foundByCccd.phone || '---'}). Không thể dùng trùng CCCD cho thông tin khách hàng khác!`
                                    : `Customer with this Citizen ID already exists (${foundByCccd.fullName || '---'}).`
                            );
                        }
                        resolvedCustomerId = foundByCccd.id;
                    } else if (foundByPhone) {
                        const sameName = normalizeName(foundByPhone.fullName) === normalizeName(cleanName);
                        const sameCccd = String(foundByPhone.idCardNumber || '').trim() === cleanCccd;
                        if (!sameName || !sameCccd) {
                            throw new Error(
                                language === 'vi'
                                    ? `Số điện thoại ${cleanPhone} đã tồn tại trong doanh nghiệp với khách hàng "${foundByPhone.fullName || '---'}" (CCCD: ${foundByPhone.idCardNumber || '---'}). Vui lòng kiểm tra lại hoặc cập nhật hồ sơ khách hàng!`
                                    : `Phone number ${cleanPhone} already belongs to customer "${foundByPhone.fullName || '---'}" (ID: ${foundByPhone.idCardNumber || '---'}).`
                            );
                        }
                        resolvedCustomerId = foundByPhone.id;
                    } else if (cleanName) {
                        const licNum = formData.licenseNumber?.trim() || '';
                        const licCls = formData.licenseClass?.trim() || '';
                        const combinedDrivingLicense =
                            licNum && licCls
                                ? `${licNum} (Hạng ${licCls})`
                                : licNum || (licCls ? `Hạng ${licCls}` : undefined);
                        const newCust = await customerService.create({
                            fullName: cleanName,
                            phone: cleanPhone,
                            idCardNumber: cleanCccd,
                            drivingLicense: combinedDrivingLicense,
                            address: formData.renterAddress?.trim() || undefined,
                        });
                        resolvedCustomerId = newCust?.data?.id || newCust?.id || null;
                    }

                    // 2. Phân giải ID phương tiện & tài xế phụ trách mới nhất trên Backend (ưu tiên khớp theo ID phương tiện)
                    let resolvedVehicleId: number | null = null;
                    const normalizedTargetPlate = cleanPlate.replace(/\./g, '').toUpperCase();
                    const vListRes = await axiosClient.get('/vehicles');
                    const vList = vListRes?.data?.data || vListRes?.data || [];
                    const matchedV = Array.isArray(vList)
                        ? (selectedVehicle?.backendId
                              ? (vList as RawVehicleApiItem[]).find((v) => v.id === selectedVehicle.backendId)
                              : null) ||
                          (vList as RawVehicleApiItem[]).find(
                              (v) => (v.licensePlate || v.plate || '').replace(/\./g, '').toUpperCase() === normalizedTargetPlate
                          )
                        : null;
                    if (matchedV) {
                        resolvedVehicleId = matchedV.id;
                        resolvedBackendVehicleId = matchedV.id;
                        syncedVehicleDriverName = !isUnassignedDriverLabel(matchedV.driverName)
                            ? String(matchedV.driverName).trim()
                            : null;
                        syncedVehicleDriverPhone = matchedV.driverPhone?.trim() || null;
                    }

                    // 3. Tạo hợp đồng trên Backend (bắt buộc thành công, KHÔNG nuốt lỗi 400/403/409 để tạo hợp đồng ACTIVE giả)
                    if (!resolvedCustomerId || !resolvedVehicleId) {
                        throw new Error('Không phân giải được ID khách hàng hoặc phương tiện trên hệ thống Backend.');
                    }

                    const beContract = await contractService.create({
                        customerId: resolvedCustomerId,
                        vehicleId: resolvedVehicleId,
                        startTime: startDt.toISOString(),
                        endTime: endDt.toISOString(),
                        price: basePriceForContract || enteredPrice || 1000000,
                        depositAmount: Number(formData.depositAmount) || 0,
                        notes: `Hợp đồng thuê xe ${cleanPlate || 'tự lái'} - Khách: ${formData.renterName}`
                    });
                    backendContractId = beContract?.data?.id || beContract?.id || null;
                    if (!backendContractId) {
                        throw new Error('Backend không trả về mã hợp đồng sau khi tạo.');
                    }

                    // Kích hoạt hợp đồng sang ACTIVE trên DB (DRAFT -> CONFIRMED -> ACTIVE) & tạo MonitoringSession
                    let activatedOnBackend = false;
                    try {
                        await contractService.confirm(backendContractId);
                        await contractService.handover(backendContractId);
                        activatedOnBackend = true;
                    } catch (activateErr) {
                        console.warn('Hợp đồng đã tạo (DRAFT) trên Backend, chờ kích hoạt/bàn giao:', activateErr);
                    }
                    finalContractStatus = activatedOnBackend ? 'ACTIVE' : 'DRAFT';
                } catch (beErr: unknown) {
                    setIsSaving(false);
                    return failValidation(
                        getErrorMessage(
                            beErr,
                            language === 'vi'
                                ? 'Không thể tạo hợp đồng trên Backend. Vui lòng kiểm tra dữ liệu và thử lại.'
                                : 'Failed to create contract on Backend server.'
                        )
                    );
                }
            }

            const contractId = backendContractId ? `HD-${backendContractId}` : `HD-${Date.now().toString().slice(-6)}`;

            const newContract = {
                id: contractId,
                backendId: backendContractId,
                vehicleId: resolvedBackendVehicleId ?? undefined,
                driverName: syncedVehicleDriverName,
                driverPhone: syncedVehicleDriverPhone,
                tenantId,
                type: signatureData ? 'E_CONTRACT' : 'HARDCOPY',
                partnerName: formData.renterName.trim(),
                partnerPhone: formData.renterPhone,
                cccdNumber: formData.cccdNumber,
                hasInvoice: formData.requireInvoice,
                taxCode: formData.taxCode,
                price: basePriceForContract,
                rentPrice: String(basePriceForContract),
                value: `${basePriceForContract.toLocaleString('vi-VN')} VNĐ`,
                totalRentalAmount: rentalSummary.totalRental,
                rentalDays: rentalSummary.days,
                hasPendingRequest: hasCustomPriceDiff,
                date: new Date().toLocaleDateString('vi-VN'),
                status: finalContractStatus,
                signature: signatureData,
                partyA: { ...formData },
                contractData: { ...formData, carPlate: cleanPlate },
                rentStartDate: formData.rentStartDate,
                rentEndDate: formData.rentEndDate,
                carPlate: cleanPlate,
                depositAmount: formData.depositAmount
            };

            const existingContracts = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
            existingContracts.unshift(newContract);
            localStorage.setItem('sys_e_contracts', JSON.stringify(existingContracts));

            if (hasCustomPriceDiff) {
                const existingPriceReqs = JSON.parse(
                    localStorage.getItem('sys_price_requests') || '[]'
                );
                const staffName =
                    sessionStorage.getItem('sys_staff_name') ||
                    localStorage.getItem('userName') ||
                    localStorage.getItem('username') ||
                    'Nhân viên kinh doanh';
                const reasonText =
                    priceChangeReason.trim() ||
                    `Đề xuất điều chỉnh đơn giá xe ${cleanPlate} cho khách ${formData.renterName}`;

                if (isRealSession && backendContractId) {
                    try {
                        const prRes = await priceService.createRequest(backendContractId, {
                            proposedPrice: enteredPrice,
                            reason: reasonText
                        });
                        const prData = prRes?.data || prRes;
                        const realPrId = prData?.id ? `REQ-${prData.id}` : `PR-${Date.now().toString().slice(-6)}`;
                        existingPriceReqs.unshift({
                            id: realPrId,
                            tenantId,
                            contractId,
                            staff: staffName,
                            reason: reasonText,
                            suggestedPrice: enteredPrice,
                            status: 'PENDING',
                            createdAt: prData?.createdAt || new Date().toISOString()
                        });
                        localStorage.setItem('sys_price_requests', JSON.stringify(existingPriceReqs));
                    } catch (prErr: unknown) {
                        const prMsg = getErrorMessage(prErr, 'Không thể gửi yêu cầu duyệt giá lên máy chủ.');
                        console.error('Lỗi gửi duyệt giá lên backend:', prErr);
                        newContract.hasPendingRequest = false;
                        existingContracts[0] = newContract;
                        localStorage.setItem('sys_e_contracts', JSON.stringify(existingContracts));
                        setError(
                            `Hợp đồng đã lưu nhưng gửi duyệt giá thất bại: ${prMsg}. Bạn có thể gửi lại từ danh sách hợp đồng.`
                        );
                    }
                } else {
                    existingPriceReqs.unshift({
                        id: `PR-${Date.now().toString().slice(-6)}`,
                        tenantId,
                        contractId,
                        staff: staffName,
                        reason: reasonText,
                        suggestedPrice: enteredPrice,
                        status: 'PENDING',
                        createdAt: new Date().toISOString()
                    });
                    localStorage.setItem('sys_price_requests', JSON.stringify(existingPriceReqs));
                }
            }

            // Khóa dữ liệu formData trước khi cập nhật trạng thái xe & bắn sự kiện storage
            isFinalizedRef.current = true;
            setFormData((prev) => ({
                ...prev,
                id: contractId,
                carPlate: cleanPlate
            }));

            if (cleanPlate && finalContractStatus === 'ACTIVE') {
                try {
                    vehicleService.updateVehicleStatus(
                        tenantId,
                        cleanPlate,
                        'RENTED',
                        `Đã ký hợp đồng ${contractId} (Khách: ${formData.renterName})`
                    );
                } catch (vErr) {
                    console.warn('Lỗi đồng bộ xe sang RENTED:', vErr);
                }
            }

            const drafts: StoredDraftItem[] = JSON.parse(localStorage.getItem(draftKey) || '[]');
            localStorage.setItem(
                draftKey,
                JSON.stringify(drafts.filter((item) => item.id !== formData.id))
            );

            window.dispatchEvent(new Event('storage'));
            setIsSaving(false);
            setIsContractModalOpen(false);
            setIsSuccess(true);
        } catch (err) {
            console.error(err);
            failValidation(
                language === 'vi' ? 'Lỗi khi phát hành hợp đồng.' : 'Error finalizing contract.'
            );
            setIsSaving(false);
        }
    };

    const isRenterPhoneInvalid =
        formData.renterPhone.length > 0 && !PHONE_REGEX.test(formData.renterPhone);
    const isGuarantorPhoneInvalid =
        formData.guarantorPhone.length > 0 && !PHONE_REGEX.test(formData.guarantorPhone);
    const isPartyAPhoneInvalid =
        formData.partyAPhone.length > 0 && !PHONE_REGEX.test(formData.partyAPhone);
    const isCccdInvalid =
        formData.cccdNumber.length > 0 && !CCCD_REGEX.test(formData.cccdNumber);
    const isTaxCodeInvalid =
        formData.requireInvoice &&
        formData.taxCode.length > 0 &&
        !TAX_CODE_REGEX.test(formData.taxCode);

    return (
        <div
            ref={topContainerRef}
            className="flex-1 overflow-auto bg-[var(--dl-page-bg)] p-6 pb-28 relative h-full"
        >
            <style>{`
                @media screen {
                    #print-portal-mount { display: none !important; }
                }

                @media print {
                    #root { display: none !important; }
                    
                    #print-portal-mount { 
                        display: block !important; 
                        position: static !important;
                        width: 100% !important;
                        height: auto !important;
                        background: white !important;
                    }

                    html, body {
                        height: auto !important;
                        min-height: 100% !important;
                        overflow: visible !important;
                        background: white !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }
                    
                    @page { 
                        size: A4 portrait; 
                        margin: 12mm 18mm; 
                    }
                    
                    .contract-page.page-1 {
                        page-break-after: always !important;
                        break-after: page !important;
                    }

                    .contract-page.page-2 {
                        page-break-before: always !important;
                        break-before: page !important;
                        page-break-after: auto !important;
                        break-after: auto !important;
                    }

                    .avoid-break { page-break-inside: avoid !important; break-inside: avoid !important; }
                    .no-print { display: none !important; }
                }
            `}</style>

            {createPortal(
                <div id="print-portal-mount" ref={printPortalRef}>
                    <ContractPaperTemplate
                        formData={formData}
                        signatureData={signatureData}
                        rentalSummary={rentalSummary}
                    />
                </div>,
                document.body
            )}

            {isSuccess ? (
                <div className="no-print flex flex-col items-center justify-center min-h-[70vh] animate-in zoom-in-95">
                    <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mb-5 shadow-sm">
                        <CheckCircle className="w-10 h-10" />
                    </div>
                    <h2 className="text-2xl font-bold text-slate-800 mb-2">
                        {isEditMode
                            ? (language === 'vi'
                                ? 'Cập nhật Hợp đồng Thành công!'
                                : 'Contract Updated Successfully!')
                            : (language === 'vi'
                                ? 'Ký kết Hợp đồng Thành công!'
                                : 'Contract Signed Successfully!')}
                    </h2>
                    <p className="text-sm text-slate-500 mb-6 max-w-md text-center">
                        {language === 'vi'
                            ? 'Hợp đồng của khách hàng '
                            : 'Contract for customer '}
                        <strong className="text-slate-800">{formData.renterName}</strong>
                        {isEditMode
                            ? (language === 'vi'
                                ? ' đã được cập nhật đầy đủ thông tin.'
                                : ' has been updated successfully.')
                            : (language === 'vi'
                                ? ' đã được lưu và cập nhật trạng thái xe.'
                                : ' has been saved and vehicle status updated.')}
                    </p>
                    {!isEditMode && hasCustomPriceDiff && (
                        <div className="mb-6 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                            {language === 'vi'
                                ? 'Yêu cầu điều chỉnh đơn giá đã được gửi sang mục Duyệt đơn giá.'
                                : 'Price adjustment request has been sent to Price Approvals.'}
                        </div>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                            onClick={() => setIsContractModalOpen(true)}
                            className="px-5 py-2.5 bg-white border border-slate-300 text-slate-700 text-sm font-bold rounded-xl hover:bg-slate-50 transition-colors flex items-center gap-2 cursor-pointer"
                        >
                            <FileText className="w-4 h-4" />{' '}
                            {language === 'vi' ? 'Xem Hợp đồng' : 'View Contract'}
                        </button>
                        <button
                            onClick={handleDownloadPDF}
                            className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold rounded-xl transition-colors shadow-sm flex items-center gap-2 cursor-pointer"
                        >
                            <Download className="w-4 h-4" />{' '}
                            {language === 'vi' ? 'Xuất PDF / In' : 'Export PDF / Print'}
                        </button>
                        <button
                            onClick={() => navigate(returnToPath)}
                            className="px-5 py-2.5 bg-[var(--dl-contract-btn-bg)] hover:bg-[var(--dl-contract-btn-hover)] text-white text-sm font-bold rounded-xl transition-colors shadow-sm flex items-center gap-2 cursor-pointer"
                        >
                            <List className="w-4 h-4" />{' '}
                            {returnToPath === '/approvals'
                                ? (language === 'vi' ? 'Về Duyệt đơn giá' : 'Back to Approvals')
                                : (language === 'vi' ? 'Về Quản lý' : 'Back to Contracts')}
                        </button>
                    </div>
                </div>
            ) : (
                <div className="no-print space-y-5 max-w-7xl mx-auto">
                    <div className="flex flex-wrap justify-between items-end gap-4">
                        <div>
                            <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                                <span
                                    onClick={() => navigate('/partners')}
                                    className="hover:text-slate-800 cursor-pointer transition-colors"
                                >
                                    MENU
                                </span>
                                <ChevronRight className="w-3 h-3 mx-2" />
                                <span className="text-sky-600">
                                    {isEditMode
                                        ? (language === 'vi' ? 'CHỈNH SỬA HỢP ĐỒNG' : 'EDIT CONTRACT')
                                        : t('createContract.breadcrumbCreate')}
                                </span>
                            </div>
                            <h2 className="text-2xl font-bold text-slate-800">
                                {isEditMode
                                    ? (language === 'vi'
                                        ? `Chỉnh sửa Hợp đồng ${formData.id}`
                                        : `Edit Contract ${formData.id}`)
                                    : t('createContract.title')}
                            </h2>
                            {!isEditMode && (
                                <div className="flex items-center gap-2 text-xs font-medium text-slate-500 mt-1.5">
                                    {saveStatus === 'SAVING' && (
                                        <span className="flex items-center gap-1 text-sky-600">
                                            <Loader2 className="w-3 h-3 animate-spin" />{' '}
                                            {language === 'vi'
                                                ? 'Đang tự động lưu...'
                                                : 'Auto-saving...'}
                                        </span>
                                    )}
                                    {saveStatus === 'SAVED' && (
                                        <span className="flex items-center gap-1 text-emerald-600">
                                            <CheckCircle2 className="w-3 h-3" />{' '}
                                            {language === 'vi' ? 'Đã lưu bản nháp' : 'Draft saved'}
                                        </span>
                                    )}
                                    {saveStatus === 'IDLE' && (
                                        <span>
                                            {language === 'vi'
                                                ? 'Tự động lưu khi bạn nhập thông tin'
                                                : 'Auto-saves as you type'}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        {isEditMode ? (
                            <button
                                type="button"
                                onClick={() => navigate(returnToPath)}
                                className="px-4 py-2 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
                            >
                                <X className="w-4 h-4" /> {language === 'vi' ? 'Hủy chỉnh sửa' : 'Cancel Edit'}
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={handleManualSave}
                                className="px-4 py-2 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
                            >
                                <Save className="w-4 h-4" /> {t('createContract.saveDraftBtn')}
                            </button>
                        )}
                    </div>

                    {error && (
                        <div className="bg-rose-50 border border-rose-200 text-rose-600 px-4 py-3 rounded-xl flex items-center gap-2 text-sm font-semibold">
                            <AlertCircle className="w-5 h-5 shrink-0" />
                            <span>{error}</span>
                        </div>
                    )}

                    {/* KHỐI BÊN CHO THUÊ (BÊN A) */}
                    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                        <button
                            type="button"
                            onClick={() => setIsPartyAExpanded((prev) => !prev)}
                            className="w-full px-6 py-3.5 flex items-center justify-between text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                        >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="text-sm font-bold text-slate-800">
                                    {t('createContract.partyA')}
                                </span>
                                <span className="text-xs text-slate-500">
                                    - {formData.partyAName} ({formData.partyARepresentative} -{' '}
                                    {formData.partyAPhone})
                                </span>
                            </div>
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 shrink-0">
                                {isPartyAExpanded
                                    ? language === 'vi'
                                        ? 'Thu gọn'
                                        : 'Collapse'
                                    : language === 'vi'
                                        ? 'Chỉnh sửa'
                                        : 'Edit'}
                                {isPartyAExpanded ? (
                                    <ChevronUp className="w-4 h-4" />
                                ) : (
                                    <ChevronDown className="w-4 h-4" />
                                )}
                            </span>
                        </button>

                        {isPartyAExpanded && (
                            <div className="px-6 pb-5 pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                <div className="lg:col-span-2">
                                    <label className="block text-xs font-bold text-slate-600 mb-1">
                                        {language === 'vi'
                                            ? 'Tên tổ chức / Cá nhân'
                                            : 'Organization / Individual Name'}{' '}
                                        <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                        name="partyAName"
                                        value={formData.partyAName}
                                        onChange={handleChange}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:border-sky-500 outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-600 mb-1">
                                        {language === 'vi' ? 'Số điện thoại bên cho thuê' : 'Lessor Phone'}{' '}
                                        <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                        type="tel"
                                        inputMode="numeric"
                                        maxLength={10}
                                        name="partyAPhone"
                                        value={formData.partyAPhone}
                                        onChange={handleChange}
                                        placeholder="0977737475"
                                        className={`w-full px-3 py-2 border rounded-lg text-sm outline-none font-mono ${isPartyAPhoneInvalid || phoneHint?.field === 'partyAPhone'
                                            ? 'border-rose-400 bg-rose-50/30 focus:border-rose-500'
                                            : 'border-slate-300 focus:border-sky-500'
                                            }`}
                                    />
                                    {(isPartyAPhoneInvalid || phoneHint?.field === 'partyAPhone') && (
                                        <p className="text-[11px] text-rose-600 mt-1 font-medium">
                                            {phoneHint?.field === 'partyAPhone'
                                                ? phoneHint.message
                                                : `Nhập đủ 10 số bắt đầu bằng 0 (${formData.partyAPhone.length}/10)`}
                                        </p>
                                    )}
                                </div>
                                <div className="lg:col-span-3">
                                    <label className="block text-xs font-bold text-slate-600 mb-1">
                                        {language === 'vi'
                                            ? 'Địa chỉ trụ sở'
                                            : 'Headquarters Address'}
                                    </label>
                                    <input
                                        name="partyAAddress"
                                        value={formData.partyAAddress}
                                        onChange={handleChange}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:border-sky-500 outline-none"
                                    />
                                </div>
                                <div className="lg:col-span-2">
                                    <label className="block text-xs font-bold text-slate-600 mb-1">
                                        {language === 'vi' ? 'Người đại diện' : 'Representative'}
                                    </label>
                                    <input
                                        name="partyARepresentative"
                                        value={formData.partyARepresentative}
                                        onChange={handleChange}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:border-sky-500 outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-600 mb-1">
                                        {language === 'vi' ? 'Chức vụ' : 'Position / Title'}
                                    </label>
                                    <input
                                        name="partyARole"
                                        value={formData.partyARole}
                                        onChange={handleChange}
                                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:border-sky-500 outline-none"
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    {/* NỘI DUNG NHẬP LIỆU CHÍNH */}
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                        <div className="xl:col-span-2 space-y-6">
                            {/* Bên Thuê Xe */}
                            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
                                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 mb-4 border-b border-slate-100 pb-2">
                                    <span className="w-6 h-6 rounded-full bg-sky-100 text-sky-600 flex items-center justify-center text-xs">
                                        <User className="w-3.5 h-3.5" />
                                    </span>
                                    {t('createContract.partyB')}
                                </h3>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.renterName'))}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            name="renterName"
                                            value={formData.renterName}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-sky-500 uppercase"
                                            placeholder="NGUYỄN VĂN A"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.renterPhone'))}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="tel"
                                            inputMode="numeric"
                                            maxLength={10}
                                            name="renterPhone"
                                            value={formData.renterPhone}
                                            onChange={handleChange}
                                            className={`w-full px-3 py-2 border rounded-lg text-sm outline-none font-mono ${isRenterPhoneInvalid ||
                                                phoneHint?.field === 'renterPhone'
                                                ? 'border-rose-400 bg-rose-50/30 focus:border-rose-500'
                                                : 'border-slate-300 focus:border-sky-500'
                                                }`}
                                            placeholder="0901234567"
                                        />
                                        {(isRenterPhoneInvalid ||
                                            phoneHint?.field === 'renterPhone') && (
                                                <p className="text-[11px] text-rose-600 mt-1 font-medium">
                                                    {phoneHint?.field === 'renterPhone'
                                                        ? phoneHint.message
                                                        : `Nhập đủ 10 số bắt đầu bằng 0 (${formData.renterPhone.length}/10)`}
                                                </p>
                                            )}
                                    </div>
                                    <div className="md:col-span-2">
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {t('createContract.renterAddress')}
                                        </label>
                                        <div className="relative">
                                            <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                            <input
                                                type="text"
                                                name="renterAddress"
                                                value={formData.renterAddress}
                                                onChange={handleChange}
                                                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-sky-500"
                                                placeholder="Số nhà, Đường, Phường/Xã, Quận/Huyện..."
                                            />
                                        </div>
                                    </div>
                                </div>

                                <h4 className="text-xs font-bold text-rose-600 mb-3 flex items-center gap-2 uppercase tracking-wide">
                                    <Users className="w-4 h-4" />{' '}
                                    {t('createContract.formGuarantor')}
                                </h4>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-rose-50/50 p-4 rounded-lg border border-rose-100">
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                            {t('createContract.guarantorName')}
                                        </label>
                                        <input
                                            type="text"
                                            name="guarantorName"
                                            value={formData.guarantorName}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-rose-500"
                                            placeholder="VD: Trần Thị B"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                            {t('createContract.guarantorRelation')}
                                        </label>
                                        <input
                                            type="text"
                                            name="guarantorRelation"
                                            value={formData.guarantorRelation}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-rose-500"
                                            placeholder="Vợ/Chồng, Bố/Mẹ..."
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.guarantorPhone'))}
                                        </label>
                                        <input
                                            type="tel"
                                            inputMode="numeric"
                                            maxLength={10}
                                            name="guarantorPhone"
                                            value={formData.guarantorPhone}
                                            onChange={handleChange}
                                            className={`w-full px-3 py-2 border bg-white rounded-lg text-sm outline-none font-mono text-rose-700 ${isGuarantorPhoneInvalid ||
                                                phoneHint?.field === 'guarantorPhone'
                                                ? 'border-rose-400 focus:border-rose-500'
                                                : 'border-rose-200 focus:border-rose-500'
                                                }`}
                                            placeholder="0981234567"
                                        />
                                        {(isGuarantorPhoneInvalid ||
                                            phoneHint?.field === 'guarantorPhone') && (
                                                <p className="text-[11px] text-rose-600 mt-1 font-medium">
                                                    {phoneHint?.field === 'guarantorPhone'
                                                        ? phoneHint.message
                                                        : `Nhập đủ 10 số bắt đầu bằng 0 (${formData.guarantorPhone.length}/10)`}
                                                </p>
                                            )}
                                    </div>
                                </div>
                            </div>

                            {/* Chi tiết Giao dịch Thuê xe */}
                            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
                                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 mb-4 border-b border-slate-100 pb-2">
                                    <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-xs">
                                        <Car className="w-3.5 h-3.5" />
                                    </span>
                                    {t('createContract.tradeDetails')}
                                </h3>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-3">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.carPlate'))}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            name="carPlate"
                                            list="car-plate-options"
                                            maxLength={12}
                                            value={formData.carPlate}
                                            onChange={handleChange}
                                            placeholder={
                                                language === 'vi'
                                                    ? 'VD: 15A-456.78'
                                                    : 'e.g. 15A-456.78'
                                            }
                                            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-emerald-500 font-mono uppercase bg-slate-50 focus:bg-white font-bold text-slate-800"
                                        />
                                        <datalist id="car-plate-options">
                                            {availableVehicles.map((v, idx) => (
                                                <option key={`opt-${v.id || v.plate}-${idx}`} value={v.plate}>
                                                    {v.model
                                                        ? `${v.model}${v.dailyRate > 0
                                                            ? ` - ${v.dailyRate.toLocaleString('vi-VN')}đ/ngày`
                                                            : ''
                                                        }`
                                                        : ''}
                                                </option>
                                            ))}
                                        </datalist>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {t('createContract.pickupTime')}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="datetime-local"
                                            name="rentStartDate"
                                            value={formData.rentStartDate}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-emerald-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {t('createContract.returnTime')}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="datetime-local"
                                            name="rentEndDate"
                                            value={formData.rentEndDate}
                                            min={formData.rentStartDate || undefined}
                                            onChange={handleChange}
                                            className={`w-full px-3 py-2 border rounded-lg text-sm outline-none ${!rentalSummary.isValidRange
                                                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500'
                                                : 'border-slate-300 focus:border-emerald-500'
                                                }`}
                                        />
                                    </div>
                                </div>

                                {/* Hàng chọn nhanh biển số xe của doanh nghiệp hiện tại */}
                                <div className="mb-4 flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] font-semibold text-slate-400 mr-1">
                                        {language === 'vi' ? 'Gợi ý nhanh:' : 'Quick pick:'}
                                    </span>
                                    {availableVehicles.length === 0 ? (
                                        <span className="text-[11px] text-amber-600 font-semibold italic flex items-center gap-1">
                                            <AlertTriangle className="w-3.5 h-3.5" />
                                            {language === 'vi'
                                                ? 'Không có phương tiện nào sẵn sàng cho thuê (các xe đều đã có tài xế phụ trách, đang được thuê, bảo trì hoặc chờ nghiệm thu).'
                                                : 'No vehicles currently available for rent (all vehicles have an assigned driver, are rented, in maintenance, or pending inspection).'}
                                        </span>
                                    ) : (
                                        availableVehicles.slice(0, 6).map((v, idx) => {
                                            const isSelected =
                                                formData.carPlate.trim().toUpperCase() ===
                                                v.plate.toUpperCase();
                                            return (
                                                <button
                                                    key={`veh-btn-${v.id || v.plate}-${idx}`}
                                                    type="button"
                                                    onClick={() => handleSelectPresetVehicle(v)}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors border cursor-pointer ${isSelected
                                                        ? 'bg-emerald-600 text-white border-emerald-600 font-bold'
                                                        : 'bg-slate-50 hover:bg-emerald-50 text-slate-700 border-slate-200 hover:border-emerald-300'
                                                        }`}
                                                >
                                                    {v.plate}
                                                    {v.model && (
                                                        <span
                                                            className={`font-sans ml-1 ${isSelected
                                                                ? 'text-emerald-100'
                                                                : 'text-slate-400'
                                                                }`}
                                                        >
                                                            - {v.model}
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })
                                    )}
                                </div>

                                {/* Khối hiển thị Khách hàng / Tài xế đồng bộ theo phương tiện được chọn từ Fleet Management */}
                                {selectedVehicle && (
                                    <div className="mb-4 p-3.5 rounded-xl border border-sky-200 bg-sky-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                        <div className="flex items-start gap-2.5">
                                            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0 mt-0.5">
                                                <User className="w-4 h-4" />
                                            </div>
                                            <div>
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
                                                        {language === 'vi'
                                                            ? 'Khách hàng / Tài xế phụ trách xe'
                                                            : 'Assigned Renter / Driver'}
                                                    </span>
                                                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white text-slate-700 border border-sky-200">
                                                        {selectedVehicle.plate}
                                                        {selectedVehicle.backendId ? ` · #${selectedVehicle.backendId}` : ''}
                                                    </span>
                                                </div>
                                                {selectedVehicle.driverName ? (
                                                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                                                        <span className="font-bold text-slate-800">
                                                            {selectedVehicle.driverName}
                                                        </span>
                                                        {selectedVehicle.driverPhone && (
                                                            <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                                                                <Phone className="w-3 h-3 text-sky-600" />
                                                                {selectedVehicle.driverPhone}
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <p className="mt-1 text-xs font-semibold text-amber-700 italic">
                                                        {language === 'vi'
                                                            ? `${UNASSIGNED_DRIVER_LABEL} — Vui lòng nhập thông tin khách thuê (tài xế) ở Bên B`
                                                            : 'Unassigned — Please enter renter/driver info in Party B'}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        {selectedVehicle.model && (
                                            <div className="text-[11px] font-medium text-slate-600 bg-white/80 px-2.5 py-1 rounded-lg border border-sky-100 shrink-0">
                                                {[selectedVehicle.brand, selectedVehicle.model].filter(Boolean).join(' ')}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {!rentalSummary.isValidRange && (
                                    <p className="text-xs font-semibold text-rose-600 mb-3">
                                        {language === 'vi'
                                            ? 'Giờ trả xe phải sau giờ giao xe.'
                                            : 'Return time must be later than pickup time.'}
                                    </p>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.dailyRate'))}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600">
                                                ₫
                                            </span>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                name="rentPrice"
                                                value={
                                                    formData.rentPrice
                                                        ? Number(formData.rentPrice).toLocaleString(
                                                            'vi-VN'
                                                        )
                                                        : ''
                                                }
                                                onChange={handleMoneyChange}
                                                className="w-full pl-8 pr-12 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-emerald-500 text-emerald-700 font-bold font-mono"
                                                placeholder="800.000"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                                                VNĐ
                                            </span>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {t('createContract.depositAmount')}
                                        </label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                                                ₫
                                            </span>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                name="depositAmount"
                                                value={
                                                    formData.depositAmount
                                                        ? Number(
                                                            formData.depositAmount
                                                        ).toLocaleString('vi-VN')
                                                        : ''
                                                }
                                                onChange={handleMoneyChange}
                                                className="w-full pl-8 pr-12 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-emerald-500 font-mono text-slate-700 font-bold"
                                                placeholder="15.000.000"
                                            />
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                                                VNĐ
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {!isEditMode && hasCustomPriceDiff && (
                                    <div className="mt-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                                        <div className="flex items-start gap-2 text-xs text-amber-800 font-medium">
                                            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                            <span>
                                                {language === 'vi'
                                                    ? `Đơn giá nhập (${Number(formData.rentPrice).toLocaleString('vi-VN')}đ) khác giá niêm yết (${standardVehiclePrice.toLocaleString('vi-VN')}đ/ngày). Yêu cầu điều chỉnh giá sẽ tự động gửi tới Manager phê duyệt.`
                                                    : `Entered rate differs from standard vehicle rate (${standardVehiclePrice.toLocaleString('vi-VN')} VND/day). An approval request will be submitted to Manager.`}
                                            </span>
                                        </div>
                                        <input
                                            type="text"
                                            value={priceChangeReason}
                                            onChange={(e) => setPriceChangeReason(e.target.value)}
                                            placeholder={
                                                language === 'vi'
                                                    ? 'Nhập lý do điều chỉnh đơn giá (VD: Khách thuê dài ngày, khách quen...)'
                                                    : 'Reason for price adjustment...'
                                            }
                                            className="w-full px-3 py-1.5 bg-white border border-amber-300 rounded-md text-xs text-slate-700 outline-none focus:border-amber-500"
                                        />
                                    </div>
                                )}

                                {(rentalSummary.days > 0 || rentalSummary.totalRental > 0) && (
                                    <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                                        {rentalSummary.days > 0 && (
                                            <span>
                                                Thời lượng:{' '}
                                                <strong className="text-slate-800">
                                                    {rentalSummary.days} ngày
                                                </strong>{' '}
                                                ({rentalSummary.hours} giờ)
                                            </span>
                                        )}
                                        {rentalSummary.totalRental > 0 && (
                                            <span>
                                                Tiền thuê xe:{' '}
                                                <strong className="text-emerald-700">
                                                    {rentalSummary.totalRental.toLocaleString(
                                                        'vi-VN'
                                                    )}{' '}
                                                    VNĐ
                                                </strong>
                                            </span>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Hóa đơn VAT */}
                            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                                        <span className="w-6 h-6 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center text-xs">
                                            <Receipt className="w-3.5 h-3.5" />
                                        </span>
                                        {t('createContract.vatSection')}
                                    </h3>
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input
                                            type="checkbox"
                                            name="requireInvoice"
                                            checked={formData.requireInvoice}
                                            onChange={handleChange}
                                            className="sr-only peer"
                                        />
                                        <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-500"></div>
                                    </label>
                                </div>
                                {formData.requireInvoice && (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 pt-4 border-t border-slate-100">
                                        <div>
                                            <label className="block text-xs font-bold text-slate-600 mb-1">
                                                {t('createContract.taxCode')}{' '}
                                                <span className="text-rose-500">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                maxLength={13}
                                                name="taxCode"
                                                value={formData.taxCode}
                                                onChange={handleChange}
                                                className={`w-full px-3 py-2 border rounded-lg text-sm outline-none font-mono ${isTaxCodeInvalid
                                                    ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500'
                                                    : 'border-amber-300 bg-amber-50/30 focus:border-amber-500'
                                                    }`}
                                                placeholder="0101234567"
                                            />
                                            {isTaxCodeInvalid && (
                                                <p className="text-[11px] text-rose-600 mt-1 font-medium">
                                                    Mã số thuế gồm 10 hoặc 13 chữ số ({formData.taxCode.length}/10)
                                                </p>
                                            )}
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-slate-600 mb-1">
                                                {t('createContract.companyName')}{' '}
                                                <span className="text-rose-500">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                name="companyName"
                                                value={formData.companyName}
                                                onChange={handleChange}
                                                className="w-full px-3 py-2 border border-amber-300 bg-amber-50/30 rounded-lg text-sm outline-none focus:border-amber-500"
                                                placeholder="Công ty A..."
                                            />
                                        </div>
                                        <div className="md:col-span-2">
                                            <label className="block text-xs font-bold text-slate-600 mb-1">
                                                {t('createContract.invoiceAddress')}{' '}
                                                <span className="text-rose-500">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                name="companyAddress"
                                                value={formData.companyAddress}
                                                onChange={handleChange}
                                                className="w-full px-3 py-2 border border-amber-300 bg-amber-50/30 rounded-lg text-sm outline-none focus:border-amber-500"
                                                placeholder="Địa chỉ đăng ký kinh doanh trên hóa đơn..."
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Cột phải: Giấy tờ Pháp lý */}
                        <div className="space-y-6">
                            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
                                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 mb-4 border-b border-slate-100 pb-2">
                                    <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center text-xs">
                                        <FileText className="w-3.5 h-3.5" />
                                    </span>
                                    {t('createContract.legalDocs')}
                                </h3>
                                <div className="space-y-4">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {cleanLabel(t('createContract.cccdChip'))}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={12}
                                            name="cccdNumber"
                                            value={formData.cccdNumber}
                                            onChange={handleChange}
                                            className={`w-full px-3 py-2 border rounded-lg text-sm outline-none font-mono ${isCccdInvalid
                                                ? 'border-rose-400 bg-rose-50/30 focus:border-rose-500'
                                                : 'border-slate-300 focus:border-indigo-500'
                                                }`}
                                            placeholder="048200012345"
                                        />
                                        {isCccdInvalid && (
                                            <p className="text-[11px] text-rose-600 mt-1 font-medium">
                                                Cần nhập đủ 12 chữ số CCCD ({formData.cccdNumber.length}/12)
                                            </p>
                                        )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="block text-xs font-bold text-slate-600 mb-1">
                                                {t('createContract.issueDate')}
                                            </label>
                                            <input
                                                type="date"
                                                max={todayDateStr}
                                                name="cccdDate"
                                                value={formData.cccdDate}
                                                onChange={handleChange}
                                                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-indigo-500"
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-slate-600 mb-1">
                                                {t('createContract.issuePlace')}
                                            </label>
                                            <input
                                                type="text"
                                                name="cccdPlace"
                                                value={formData.cccdPlace}
                                                onChange={handleChange}
                                                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:border-indigo-500"
                                                placeholder="Cục CSQLHC..."
                                            />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {language === 'vi'
                                                ? 'Số giấy phép lái xe'
                                                : 'Driver License Number'}
                                        </label>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            maxLength={15}
                                            name="licenseNumber"
                                            value={formData.licenseNumber}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none font-mono focus:border-indigo-500"
                                            placeholder={
                                                language === 'vi'
                                                    ? 'VD: 790123456789'
                                                    : 'e.g. 790123456789'
                                            }
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-slate-600 mb-1">
                                            {language === 'vi'
                                                ? 'Hạng bằng lái xe'
                                                : 'Driver License Class'}
                                        </label>
                                        <input
                                            type="text"
                                            name="licenseClass"
                                            list="driver-license-class-options"
                                            maxLength={20}
                                            value={formData.licenseClass}
                                            onChange={handleChange}
                                            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none uppercase focus:border-indigo-500"
                                            placeholder={
                                                language === 'vi'
                                                    ? 'VD: B1, B2, C, D...'
                                                    : 'e.g. B1, B2, C, D...'
                                            }
                                        />
                                        <datalist id="driver-license-class-options">
                                            <option value="B1" />
                                            <option value="B2" />
                                            <option value="C" />
                                            <option value="D" />
                                            <option value="E" />
                                            <option value="FC" />
                                        </datalist>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="mt-6 bg-white rounded-xl border border-slate-200 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                        <div className="flex items-start gap-2.5 max-w-2xl">
                            <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                            <p className="text-xs leading-relaxed text-slate-600 font-medium">
                                {t('createContract.previewNote')}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                if (validateForm()) setIsContractModalOpen(true);
                            }}
                            className="shrink-0 px-6 py-2.5 bg-[var(--dl-contract-submit-bg)] hover:bg-[var(--dl-contract-submit-hover)] text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                        >
                            <FileText className="w-4 h-4" /> {t('createContract.viewSignBtn')}
                        </button>
                    </div>
                </div>
            )}

            {/* MODAL XEM TRƯỚC & KÝ HỢP ĐỒNG */}
            {isContractModalOpen && (
                <div className="fixed inset-0 bg-slate-900/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm no-print">
                    <div className="bg-white rounded-xl w-full max-w-6xl max-h-[95vh] flex flex-col shadow-2xl overflow-hidden relative">
                        <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50 shrink-0">
                            <h3 className="font-bold text-slate-800 text-lg">
                                {t('createContract.draftTitle')} {formData.renterName} -{' '}
                                {t('createContract.twoPages')}
                            </h3>
                            <button
                                onClick={() => setIsContractModalOpen(false)}
                                className="text-slate-400 hover:text-rose-500 bg-white p-1.5 rounded-md border border-slate-200 shadow-sm cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 md:p-8 bg-[#525659]">
                            <ContractPaperTemplate
                                formData={formData}
                                signatureData={signatureData}
                                rentalSummary={rentalSummary}
                            />
                        </div>

                        <div className="p-4 bg-white border-t border-slate-200 shrink-0 flex flex-wrap justify-between items-center gap-3 shadow-[0_-4px_10px_-1px_rgba(0,0,0,0.05)]">
                            {isSigning ? (
                                <div className="w-full space-y-2 animate-in slide-in-from-bottom-4">
                                    {signatureError && (
                                        <div
                                            role="alert"
                                            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
                                        >
                                            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                                            <span>{signatureError}</span>
                                        </div>
                                    )}
                                    <div className="w-full flex items-center gap-4">
                                        <div
                                            className={`bg-slate-50 rounded-lg flex-1 border-2 border-dashed overflow-hidden relative ${
                                                signatureError ? 'border-rose-400 bg-rose-50/30' : 'border-sky-400'
                                            }`}
                                            style={{ height: '140px' }}
                                        >
                                            {!isDrawing && !hasDrawnSignature && !signatureData && (
                                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-25 text-sky-900 font-bold tracking-widest text-2xl uppercase">
                                                    {t('createContract.signAreaPrompt')}
                                                </div>
                                            )}
                                            <canvas
                                                ref={canvasRef}
                                                width={800}
                                                height={140}
                                                onPointerDown={startDrawing}
                                                onPointerMove={draw}
                                                onPointerUp={stopDrawing}
                                                onPointerCancel={stopDrawing}
                                                onPointerLeave={stopDrawing}
                                                className="w-full h-full cursor-crosshair"
                                                style={{ touchAction: 'none' }}
                                            />
                                        </div>
                                        <div className="flex flex-col gap-2 shrink-0">
                                            <button
                                                type="button"
                                                onClick={clearSignature}
                                                className="px-6 py-2.5 bg-slate-200 text-slate-700 text-sm font-bold rounded-lg flex items-center justify-center gap-2 hover:bg-slate-300 cursor-pointer"
                                            >
                                                <Eraser className="w-4 h-4" />{' '}
                                                {t('createContract.clearSign')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={saveSignature}
                                                className={`px-6 py-2.5 text-white text-sm font-bold rounded-lg flex items-center justify-center gap-2 cursor-pointer transition ${
                                                    hasDrawnSignature
                                                        ? 'bg-sky-500 hover:bg-sky-600'
                                                        : 'bg-slate-400 hover:bg-slate-500'
                                                }`}
                                            >
                                                <Check className="w-4 h-4" />{' '}
                                                {t('createContract.acceptSign')}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        onClick={handleDownloadPDF}
                                        className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold rounded-lg flex items-center gap-2 border border-slate-200 transition-colors cursor-pointer"
                                    >
                                        <Printer className="w-4 h-4" />{' '}
                                        {t('createContract.printA4')}
                                    </button>
                                    <div className="flex gap-3">
                                        {isSuccess ? (
                                            <button
                                                type="button"
                                                onClick={() => setIsContractModalOpen(false)}
                                                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold rounded-lg flex items-center gap-2 cursor-pointer"
                                            >
                                                {language === 'vi' ? 'Đóng' : 'Close'}
                                            </button>
                                        ) : !signatureData ? (
                                            <>
                                                <button
                                                    onClick={() => setIsSigning(true)}
                                                    className="px-5 py-2.5 bg-sky-50 text-sky-600 hover:bg-sky-100 border border-sky-200 text-sm font-bold rounded-lg flex items-center gap-2 cursor-pointer"
                                                >
                                                    <PenTool className="w-4 h-4" />{' '}
                                                    {t('createContract.eSignBtn')}
                                                </button>
                                                <button
                                                    onClick={handleFinalizeContract}
                                                    disabled={isSaving}
                                                    className="px-6 py-2.5 bg-[#0EA5E9] text-white hover:bg-sky-600 text-sm font-bold rounded-lg flex items-center gap-2 shadow-md cursor-pointer"
                                                >
                                                    <CheckCircle2 className="w-4 h-4" />{' '}
                                                    {isEditMode
                                                        ? (language === 'vi' ? 'Lưu thay đổi Hợp đồng' : 'Save Contract Changes')
                                                        : t('createContract.paperContractBtn')}
                                                </button>
                                            </>
                                        ) : (
                                            <button
                                                onClick={handleFinalizeContract}
                                                disabled={isSaving}
                                                className="px-7 py-2.5 bg-[#0EA5E9] text-white hover:bg-sky-600 text-sm font-bold rounded-lg flex items-center gap-2 shadow-md cursor-pointer"
                                            >
                                                {isSaving ? (
                                                    <Loader2 className="w-5 h-5 animate-spin" />
                                                ) : (
                                                    <CheckCircle2 className="w-5 h-5" />
                                                )}
                                                {isSaving
                                                    ? t('createContract.saving')
                                                    : isEditMode
                                                        ? (language === 'vi' ? 'Lưu thay đổi Hợp đồng' : 'Save Contract Changes')
                                                        : t('createContract.confirmSignSubmit')}
                                            </button>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}