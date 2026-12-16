/**
 * @file VehicleRecallModal.tsx
 * @description Modal Quy trình Thu hồi Phương tiện trong Hợp đồng có kiểm soát 3 giai đoạn:
 * Giai đoạn 1: Tạo yêu cầu (PENDING_RECALL)
 * Giai đoạn 2: Tiếp nhận & Biên bản bàn giao hiện trường (RECEIVED, PENDING_INSPECTION)
 * Giai đoạn 3: Nghiệm thu kỹ thuật & Quyết toán tài chính (COMPLETED)
 */

import { useState, type ChangeEvent } from 'react';
import {
  RotateCcw, X, AlertTriangle, CheckCircle2,
  DollarSign, FileText, ShieldAlert, Camera, Trash2
} from 'lucide-react';
import { vehicleService } from '../services/vehicleService';
import { useLanguage } from '../context/languageStore';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';

export interface IncidentPhotoItem {
  id: string;
  name: string;
  dataUrl: string;
  uploadedAt: string;
}

export interface VehicleRecallRecord {
  id: string;
  contractId: string;
  vehiclePlate: string;
  tenantId: string;
  recallType: 'EXPIRED' | 'EARLY_TERMINATION';
  reason: string;
  requestedBy: string;
  requestDate: string;
  receivedBy?: string;
  handoverDate?: string;
  handoverOdo?: number;
  returnOdo?: number;
  mileage?: string;
  fuelLevel?: string;
  exteriorNotes?: string;
  incidentPhotos?: IncidentPhotoItem[];
  depositAmount?: number;
  damageFee?: number;
  depositRefund?: number;
  outstandingDebt?: number;
  isSettled: boolean;
  inspectionResult?: 'PASS' | 'FAIL';
  status: 'PENDING_RECALL' | 'RECEIVED' | 'COMPLETED' | 'CANCELLED';
  completedAt?: string;
}

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function parseOdoKm(raw: string | number | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  }
  const cleaned = String(raw).replace(/km/gi, '').replace(/[.,\s]/g, '').trim();
  if (!cleaned || !/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function parseMoneyValue(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function computeRentalTotalFromContract(contract: RecallContractInput): number {
  const directTotal = parseMoneyValue(contract.totalRentalAmount);
  if (directTotal > 0) return directTotal;
  const unitPrice = parseMoneyValue(contract.price ?? contract.rentPrice ?? contract.contractData?.rentPrice);
  if (unitPrice <= 0) return 0;
  const startRaw = String(contract.rentStartDate || contract.contractData?.rentStartDate || '');
  const endRaw = String(contract.rentEndDate || contract.contractData?.rentEndDate || '');
  if (startRaw && endRaw) {
    const s = new Date(startRaw).getTime();
    const e = new Date(endRaw).getTime();
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      const days = Math.max(1, Math.ceil((e - s) / (1000 * 60 * 60 * 24)));
      return unitPrice * days;
    }
  }
  const days = Number(contract.rentalDays) || 1;
  return unitPrice * Math.max(1, days);
}

function calculateSettlement(rentalTotal: number, deposit: number, extraDamageFee: number) {
  const safeRental = Math.max(0, Number(rentalTotal) || 0);
  const safeDeposit = Math.max(0, Number(deposit) || 0);
  const safeFee = Math.max(0, Number(extraDamageFee) || 0);
  const totalCharges = safeRental + safeFee;
  if (safeDeposit >= totalCharges) {
    return {
      totalCharges,
      depositRefund: safeDeposit - totalCharges,
      outstandingDebt: 0,
    };
  }
  return {
    totalCharges,
    depositRefund: 0,
    outstandingDebt: totalCharges - safeDeposit,
  };
}

interface RecallContractInput {
  id: string;
  backendId?: number;
  status?: string;
  recallStatus?: string;
  recallNote?: string | null;
  carPlate?: string;
  partnerName?: string;
  vehicle?: { licensePlate?: string; plate?: string };
  partyB?: { name?: string };
  contractData?: {
    carPlate?: string;
    renterName?: string;
    depositAmount?: number | string;
    rentPrice?: number | string;
    rentStartDate?: string;
    rentEndDate?: string;
  };
  [key: string]: unknown;
}

interface VehicleRecallModalProps {
  contract: RecallContractInput;
  onClose: () => void;
  onSuccess: (message?: string) => void;
}

const RECALL_STORAGE_KEY = 'sys_vehicle_recalls';

function createRecallId(): string {
  return `REC-${Date.now().toString().slice(-6)}`;
}

function createIncidentPhotoId(): string {
  return `IMG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function readInitialRecall(contractId: string, tenantId: string): VehicleRecallRecord | null {
  try {
    const allRecalls: VehicleRecallRecord[] = JSON.parse(localStorage.getItem(RECALL_STORAGE_KEY) || '[]');
    return allRecalls.find((r) => r.contractId === contractId && r.tenantId === tenantId) || null;
  } catch {
    return null;
  }
}

interface BackendRecallNoteMeta {
  handoverOdo?: number | null;
  returnOdo?: number | null;
  fuelLevel?: string | null;
  exteriorNotes?: string | null;
  damageFee?: number;
  depositRefund?: number;
  outstandingDebt?: number;
  isSettled?: boolean;
  incidentPhotoUrls?: Array<{ id?: string; name?: string; url?: string; uploadedAt?: string }>;
}

function parseBackendRecallNote(rawNote?: string | null): BackendRecallNoteMeta | null {
  if (!rawNote || typeof rawNote !== 'string') return null;
  const trimmed = rawNote.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as BackendRecallNoteMeta;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function VehicleRecallModal({ contract, onClose, onSuccess }: VehicleRecallModalProps) {
  const { t, language } = useLanguage();
  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const currentUser = localStorage.getItem('username') || 'Nhân viên';
  const initialRecall = readInitialRecall(contract.id, tenantId);
  const backendRecallMeta = parseBackendRecallNote(contract.recallNote);
  const initialEffectiveRecall = String(contract.recallStatus || initialRecall?.status || 'NONE').toUpperCase();

  const [activeStage, setActiveStage] = useState<1 | 2 | 3>(() => {
    if (initialEffectiveRecall === 'PENDING_RECALL') return 2;
    if (initialEffectiveRecall === 'RECEIVED' || initialEffectiveRecall === 'COMPLETED' || initialEffectiveRecall === 'RECALLED') return 3;
    return 1;
  });
  const [existingRecord, setExistingRecord] = useState<VehicleRecallRecord | null>(initialRecall);

  // Form states
  const [recallType, setRecallType] = useState<'EXPIRED' | 'EARLY_TERMINATION'>(initialRecall?.recallType || 'EXPIRED');
  const [reason, setReason] = useState<string>(initialRecall?.reason || '');
  const [requestedBy, setRequestedBy] = useState<string>(initialRecall?.requestedBy || currentUser);
  const [requestDate, setRequestDate] = useState<string>(initialRecall?.requestDate || new Date().toISOString().split('T')[0]);

  // Stage 2 fields
  const contractRentalTotal = computeRentalTotalFromContract(contract);
  const contractDeposit = parseMoneyValue(
    contract.depositAmount ?? contract.contractData?.depositAmount ?? initialRecall?.depositAmount ?? 0
  );
  const initialFee = initialRecall?.damageFee ?? backendRecallMeta?.damageFee ?? 0;
  const initialSettlement = calculateSettlement(contractRentalTotal, contractDeposit, initialFee);

  const [receivedBy, setReceivedBy] = useState<string>(initialRecall?.receivedBy || currentUser);
  const [handoverDate, setHandoverDate] = useState<string>(initialRecall?.handoverDate || new Date().toISOString().split('T')[0]);
  const [handoverOdo, setHandoverOdo] = useState<string>(
    initialRecall?.handoverOdo !== undefined
      ? String(initialRecall.handoverOdo)
      : backendRecallMeta?.handoverOdo !== undefined && backendRecallMeta.handoverOdo !== null
        ? String(backendRecallMeta.handoverOdo)
        : contract.handoverOdo !== undefined
          ? String(contract.handoverOdo)
          : ''
  );
  const [mileage, setMileage] = useState<string>(
    initialRecall?.returnOdo !== undefined
      ? String(initialRecall.returnOdo)
      : backendRecallMeta?.returnOdo !== undefined && backendRecallMeta.returnOdo !== null
        ? String(backendRecallMeta.returnOdo)
        : initialRecall?.mileage || ''
  );
  const [fuelLevel, setFuelLevel] = useState<string>(
    initialRecall?.fuelLevel || backendRecallMeta?.fuelLevel || '80%'
  );
  const [exteriorNotes, setExteriorNotes] = useState<string>(
    initialRecall?.exteriorNotes || backendRecallMeta?.exteriorNotes || 'Thân vỏ bình thường, không trầy xước.'
  );
  const [incidentPhotos, setIncidentPhotos] = useState<IncidentPhotoItem[]>(() => {
    if (initialRecall?.incidentPhotos && initialRecall.incidentPhotos.length > 0) {
      return initialRecall.incidentPhotos;
    }
    if (Array.isArray(backendRecallMeta?.incidentPhotoUrls) && backendRecallMeta.incidentPhotoUrls.length > 0) {
      return backendRecallMeta.incidentPhotoUrls
        .filter((p) => Boolean(p?.url))
        .map((p, idx) => ({
          id: p.id || `CLOUD-IMG-${idx}`,
          name: p.name || `recall_${idx + 1}.jpg`,
          dataUrl: String(p.url),
          uploadedAt: p.uploadedAt || new Date().toISOString(),
        }));
    }
    return [];
  });
  const [damageFee, setDamageFee] = useState<number>(initialFee);
  const [depositRefund, setDepositRefund] = useState<number>(
    initialRecall?.depositRefund !== undefined
      ? initialRecall.depositRefund
      : backendRecallMeta?.depositRefund !== undefined
        ? backendRecallMeta.depositRefund
        : initialSettlement.depositRefund
  );
  const [outstandingDebt, setOutstandingDebt] = useState<number>(
    initialRecall?.outstandingDebt !== undefined
      ? initialRecall.outstandingDebt
      : backendRecallMeta?.outstandingDebt !== undefined
        ? backendRecallMeta.outstandingDebt
        : initialSettlement.outstandingDebt
  );
  const [isSettled, setIsSettled] = useState<boolean>(
    Boolean(initialRecall?.isSettled ?? backendRecallMeta?.isSettled)
  );

  const handleDamageFeeChange = (rawValue: string) => {
    const nextFee = Math.max(0, Number(rawValue) || 0);
    setDamageFee(nextFee);
    const recalculated = calculateSettlement(contractRentalTotal, contractDeposit, nextFee);
    setDepositRefund(recalculated.depositRefund);
    setOutstandingDebt(recalculated.outstandingDebt);
  };

  const handleIncidentPhotoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const invalidFile = files.find((f) => !ALLOWED_IMAGE_TYPES.includes(f.type));
    if (invalidFile) {
      setErrorMsg(
        language === 'vi'
          ? `Tệp "${invalidFile.name}" không hợp lệ. Chỉ chấp nhận ảnh PNG, JPG hoặc WEBP.`
          : `Invalid file "${invalidFile.name}". Only PNG, JPG, or WEBP images are allowed.`
      );
      e.target.value = '';
      return;
    }

    const oversized = files.find((f) => f.size > 5 * 1024 * 1024);
    if (oversized) {
      setErrorMsg(
        language === 'vi'
          ? `Ảnh "${oversized.name}" vượt quá giới hạn 5MB.`
          : `Image "${oversized.name}" exceeds 5MB limit.`
      );
      e.target.value = '';
      return;
    }

    setErrorMsg('');
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setIncidentPhotos((prev) => [
            ...prev,
            {
              id: createIncidentPhotoId(),
              name: file.name,
              dataUrl: reader.result as string,
              uploadedAt: new Date().toISOString(),
            },
          ]);
        }
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleRemoveIncidentPhoto = (photoId: string) => {
    setIncidentPhotos((prev) => prev.filter((p) => p.id !== photoId));
  };

  // Stage 3 fields
  const [inspectionResult, setInspectionResult] = useState<'PASS' | 'FAIL'>(initialRecall?.inspectionResult || 'PASS');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const carPlate = contract.carPlate || contract.vehicle?.licensePlate || contract.vehicle?.plate || contract.contractData?.carPlate || '';
  const partnerName = contract.partnerName || contract.partyB?.name || contract.contractData?.renterName || 'Khách hàng';
  const backendContractId =
    contract.backendId ||
    (/^HD-(\d+)$/.test(String(contract.id || ''))
      ? Number(String(contract.id).replace(/^HD-/, ''))
      : /^\d+$/.test(String(contract.id || ''))
        ? Number(contract.id)
        : 0);

  // Lưu record vào LocalStorage (an toàn trước QuotaExceededError nếu có ảnh base64 lớn)
  const saveRecallRecord = (record: VehicleRecallRecord) => {
    const allRecalls: VehicleRecallRecord[] = JSON.parse(localStorage.getItem(RECALL_STORAGE_KEY) || '[]');
    const idx = allRecalls.findIndex(r => r.id === record.id);
    if (idx >= 0) {
      allRecalls[idx] = record;
    } else {
      allRecalls.unshift(record);
    }
    try {
      localStorage.setItem(RECALL_STORAGE_KEY, JSON.stringify(allRecalls));
    } catch {
      // Fallback: loại bỏ chuỗi base64 quá lớn, giữ lại các ảnh đã có Cloudinary URL https://
      const compactRecalls = allRecalls.map((r) => ({
        ...r,
        incidentPhotos: (r.incidentPhotos || []).filter((p) => /^https?:\/\//i.test(p.dataUrl)),
      }));
      try {
        localStorage.setItem(RECALL_STORAGE_KEY, JSON.stringify(compactRecalls));
      } catch {
        // Bỏ qua nếu bộ nhớ trình duyệt vẫn đầy — dữ liệu chính đã được lưu trên Backend
      }
    }
  };

  // Cập nhật trạng thái hợp đồng trong `sys_e_contracts`
  const updateContractStatus = (newStatus: string, recallStatus: string) => {
    const allContracts: Array<Record<string, unknown>> = JSON.parse(localStorage.getItem('sys_e_contracts') || '[]');
    const updated = allContracts.map((c) => {
      if (c.id === contract.id) {
        return {
          ...c,
          status: newStatus,
          recallStatus: recallStatus,
          lastModified: new Date().toLocaleDateString('vi-VN'),
        };
      }
      return c;
    });
    localStorage.setItem('sys_e_contracts', JSON.stringify(updated));
    window.dispatchEvent(new Event('storage'));
  };

  // XỬ LÝ GIAI ĐOẠN 1: Tạo yêu cầu thu hồi
  const handleStage1Submit = async () => {
    if (!reason.trim()) {
      setErrorMsg('Vui lòng nhập lý do cụ thể để tạo yêu cầu thu hồi xe.');
      return;
    }
    setErrorMsg('');

    if (hasRealTenantToken() && backendContractId) {
      try {
        await axiosClient.post(`/contracts/${backendContractId}/recall`, { note: reason.trim() });
      } catch (beErr: unknown) {
        setErrorMsg(getErrorMessage(beErr, 'Không thể yêu cầu thu hồi hợp đồng trên hệ thống.'));
        return;
      }
    }

    const newRecord: VehicleRecallRecord = {
      id: existingRecord?.id || createRecallId(),
      contractId: contract.id,
      vehiclePlate: carPlate,
      tenantId,
      recallType,
      reason,
      requestedBy,
      requestDate,
      isSettled: false,
      status: 'PENDING_RECALL',
    };

    saveRecallRecord(newRecord);
    setExistingRecord(newRecord);
    updateContractStatus(contract.status || 'ACTIVE', 'PENDING_RECALL');
    setActiveStage(2);
  };

  // XỬ LÝ GIAI ĐOẠN 2: Tiếp nhận bàn giao thực tế tại hiện trường (HR_04 + HR_05 + HR_06)
  const handleStage2Submit = async () => {
    if (!mileage.trim()) {
      setErrorMsg(
        language === 'vi'
          ? 'Vui lòng nhập số km công tơ mét (ODO) lúc nhận xe.'
          : 'Please enter the return ODO mileage.'
      );
      return;
    }

    const parsedReturnOdo = parseOdoKm(mileage);
    if (parsedReturnOdo === null) {
      setErrorMsg(
        language === 'vi'
          ? 'Số ODO lúc nhận xe không hợp lệ. Vui lòng nhập số km nguyên dương (VD: 15200).'
          : 'Invalid return ODO mileage. Please enter a positive number.'
      );
      return;
    }

    const parsedHandoverOdo = handoverOdo.trim() ? parseOdoKm(handoverOdo) : null;
    if (handoverOdo.trim() && parsedHandoverOdo === null) {
      setErrorMsg(
        language === 'vi'
          ? 'Số ODO bàn giao không hợp lệ. Vui lòng nhập số km nguyên dương.'
          : 'Invalid handover ODO mileage.'
      );
      return;
    }

    if (parsedHandoverOdo !== null && parsedReturnOdo < parsedHandoverOdo) {
      setErrorMsg(
        language === 'vi'
          ? `Số ODO lúc nhận xe (${parsedReturnOdo.toLocaleString('vi-VN')} km) không được nhỏ hơn ODO bàn giao (${parsedHandoverOdo.toLocaleString('vi-VN')} km). Vui lòng kiểm tra lại!`
          : `Return odometer cannot be lower than handover odometer (${parsedReturnOdo.toLocaleString()} km < ${parsedHandoverOdo.toLocaleString()} km).`
      );
      return;
    }

    setErrorMsg('');

    // Đồng bộ Backend TRƯỚC khi ghi local (hỗ trợ cả PENDING_RECALL -> RECEIVED và cập nhật idempotent khi đã RECEIVED)
    // Ảnh hiện trường sẽ được Backend đẩy lên Cloudinary CDN để đồng bộ đa thiết bị và không làm đầy LocalStorage
    let persistedPhotos: IncidentPhotoItem[] = incidentPhotos;
    if (hasRealTenantToken() && backendContractId) {
      try {
        const res = await axiosClient.post(`/contracts/${backendContractId}/recall-receive`, {
          handoverOdo: parsedHandoverOdo,
          returnOdo: parsedReturnOdo,
          fuelLevel,
          exteriorNotes,
          damageFee: Math.max(0, Number(damageFee) || 0),
          depositRefund: Math.max(0, Number(depositRefund) || 0),
          outstandingDebt: Math.max(0, Number(outstandingDebt) || 0),
          isSettled,
          incidentPhotoCount: incidentPhotos.length,
          incidentPhotos: incidentPhotos.slice(0, 6).map((p) => ({
            id: p.id,
            name: p.name,
            dataUrl: p.dataUrl,
            uploadedAt: p.uploadedAt,
          })),
        });
        const cloudUrls = res?.data?.data?.incidentPhotoUrls;
        if (Array.isArray(cloudUrls) && cloudUrls.length > 0) {
          persistedPhotos = cloudUrls.map((p: { id?: string; name?: string; url?: string; uploadedAt?: string }, idx: number) => ({
            id: p.id || `CLOUD-${idx}`,
            name: p.name || `recall_${idx + 1}.jpg`,
            dataUrl: String(p.url || ''),
            uploadedAt: p.uploadedAt || new Date().toISOString(),
          }));
          setIncidentPhotos(persistedPhotos);
        }
      } catch (beErr: unknown) {
        setErrorMsg(getErrorMessage(beErr, 'Không thể xác nhận tiếp nhận xe thu hồi trên hệ thống.'));
        return;
      }
    }

    const baseRecord: VehicleRecallRecord = existingRecord || {
      id: createRecallId(),
      contractId: contract.id,
      vehiclePlate: carPlate,
      tenantId,
      recallType,
      reason,
      requestedBy,
      requestDate,
      isSettled: false,
      status: 'PENDING_RECALL',
    };

    const updatedRecord: VehicleRecallRecord = {
      ...baseRecord,
      receivedBy,
      handoverDate,
      handoverOdo: parsedHandoverOdo ?? undefined,
      returnOdo: parsedReturnOdo,
      mileage: `${parsedReturnOdo.toLocaleString('vi-VN')} km`,
      fuelLevel,
      exteriorNotes,
      incidentPhotos: persistedPhotos,
      depositAmount: contractDeposit,
      damageFee: Math.max(0, Number(damageFee) || 0),
      depositRefund: Math.max(0, Number(depositRefund) || 0),
      outstandingDebt: Math.max(0, Number(outstandingDebt) || 0),
      isSettled,
      status: 'RECEIVED',
    };

    saveRecallRecord(updatedRecord);
    setExistingRecord(updatedRecord);
    updateContractStatus(contract.status || 'ACTIVE', 'RECEIVED');
    if (carPlate) {
      try {
        if (hasRealTenantToken()) {
          // Đồng bộ lại trạng thái PENDING_INSPECTION từ Backend về cache local để Giai đoạn 3 nghiệm thu không bị chặn
          await vehicleService.syncWithBackend(tenantId, true);
        } else {
          await vehicleService.updateVehicleStatus(
            tenantId,
            carPlate,
            'PENDING_INSPECTION',
            `Đã tiếp nhận xe thu hồi từ HĐ ${contract.id}. Chờ kiểm định kỹ thuật.`
          );
        }
      } catch (err) {
        console.warn('Lỗi cập nhật trạng thái xe cục bộ:', err);
      }
    }

    setActiveStage(3);
  };

  // XỬ LÝ GIAI ĐOẠN 3: Nghiệm thu kỹ thuật & Quyết toán hoàn tất
  const handleStage3Finalize = async () => {
    // RÀNG BUỘC NGHIÊM NGẶT: Không được phép hoàn tất nếu chưa quyết toán tài chính!
    if (!isSettled) {
      setErrorMsg(
        'RÀNG BUỘC BẮT BUỘC: Hợp đồng chưa hoàn tất thanh toán tài chính và quyết toán công nợ! Vui lòng tích chọn xác nhận quyết toán tài chính ở Giai đoạn 2 trước khi hoàn tất thu hồi xe.'
      );
      return;
    }
    setErrorMsg('');

    // Đồng bộ hoàn tất hợp đồng lên Backend TRƯỚC khi ghi local (không nuốt lỗi khi dùng JWT thật)
    if (hasRealTenantToken() && backendContractId) {
      try {
        await axiosClient.post(`/contracts/${backendContractId}/recall-complete`, {
          inspectionResult,
          isSettled: true,
        });
      } catch (beErr: unknown) {
        setErrorMsg(getErrorMessage(beErr, 'Không thể hoàn tất quy trình thu hồi trên hệ thống.'));
        return;
      }
    }

    const baseRecord: VehicleRecallRecord = existingRecord || {
      id: createRecallId(),
      contractId: contract.id,
      vehiclePlate: carPlate,
      tenantId,
      recallType,
      reason,
      requestedBy,
      requestDate,
      isSettled: true,
      status: 'RECEIVED',
    };

    const completedRecord: VehicleRecallRecord = {
      ...baseRecord,
      inspectionResult,
      isSettled: true,
      status: 'COMPLETED',
      completedAt: new Date().toLocaleString('vi-VN'),
    };

    saveRecallRecord(completedRecord);

    // Đóng hợp đồng thành COMPLETED và đồng bộ recallStatus = COMPLETED đúng chuẩn Backend
    updateContractStatus('COMPLETED', 'COMPLETED');

    // Chuyển trạng thái xe: nếu ĐẠT -> AVAILABLE, nếu HỎNG -> MAINTENANCE
    const targetVehicleStatus = inspectionResult === 'PASS' ? 'AVAILABLE' : 'MAINTENANCE';
    if (carPlate) {
      try {
        if (hasRealTenantToken()) {
          await vehicleService.syncWithBackend(tenantId, true);
        }
        await vehicleService.updateVehicleStatus(
          tenantId,
          carPlate,
          targetVehicleStatus,
          `Hoàn tất thu hồi HĐ ${contract.id}. Kết quả kiểm tra: ${inspectionResult === 'PASS' ? 'ĐẠT - Sẵn sàng cho thuê' : 'HỎNG - Chuyển bảo dưỡng'}`
        );
        if (hasRealTenantToken()) {
          await vehicleService.syncWithBackend(tenantId, true);
        }
      } catch (err: unknown) {
        console.warn('Lỗi cập nhật trạng thái nghiệm thu xe:', err);
      }
    }

    const successMessage =
      language === 'vi'
        ? 'Đã hoàn tất quy trình thu hồi phương tiện và quyết toán hợp đồng thành công!'
        : 'Vehicle recall and contract settlement completed successfully!';
    onSuccess(successMessage);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[150] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95">
        {/* HEADER */}
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-100 text-amber-700 rounded-xl">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-800 text-base">{t('recall.modalTitle')}</h3>
              <p className="text-xs text-slate-500">
                {language === 'vi' ? 'Mã HĐ:' : 'Contract ID:'} <strong className="font-mono text-slate-700">{contract.id}</strong> • {language === 'vi' ? 'Xe:' : 'Vehicle:'} <strong className="font-mono text-sky-600">{carPlate}</strong>
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* TIẾN TRÌNH 3 GIAI ĐOẠN */}
        <div className="px-6 py-3 bg-slate-100/60 border-b border-slate-200/80 flex items-center justify-between text-xs font-bold text-slate-500">
          <div
            onClick={() => setActiveStage(1)}
            className={`flex items-center gap-2 cursor-pointer ${activeStage === 1 ? 'text-sky-600 font-extrabold' : ''}`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${activeStage >= 1 ? 'bg-sky-600 text-white' : 'bg-slate-300'}`}>1</span>
            <span>{t('recall.stage1Title') || (language === 'vi' ? 'Yêu cầu thu hồi' : 'Recall Request')}</span>
          </div>
          <span className="text-slate-300">───</span>
          <div
            onClick={() => (existingRecord || initialEffectiveRecall !== 'NONE') && setActiveStage(2)}
            className={`flex items-center gap-2 cursor-pointer ${activeStage === 2 ? 'text-sky-600 font-extrabold' : ''} ${!existingRecord && initialEffectiveRecall === 'NONE' ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${activeStage >= 2 ? 'bg-sky-600 text-white' : 'bg-slate-300'}`}>2</span>
            <span>{t('recall.stage2Title') || (language === 'vi' ? 'Tiếp nhận hiện trường' : 'Field Handover')}</span>
          </div>
          <span className="text-slate-300">───</span>
          <div
            onClick={() =>
              (existingRecord?.status === 'RECEIVED' || initialEffectiveRecall === 'RECEIVED') &&
              setActiveStage(3)
            }
            className={`flex items-center gap-2 cursor-pointer ${activeStage === 3 ? 'text-sky-600 font-extrabold' : ''} ${existingRecord?.status !== 'RECEIVED' && initialEffectiveRecall !== 'RECEIVED' ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${activeStage === 3 ? 'bg-sky-600 text-white' : 'bg-slate-300'}`}>3</span>
            <span>{t('recall.stage3Title') || (language === 'vi' ? 'Nghiệm thu & Hoàn tất' : 'Inspection & Settlement')}</span>
          </div>
        </div>

        {/* NỘI DUNG CHÍNH THEO GIAI ĐOẠN */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 font-bold flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* GIAI ĐOẠN 1: TẠO YÊU CẦU */}
          {activeStage === 1 && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-400 block font-bold uppercase text-[10px]">{language === 'vi' ? 'Bên thuê / Khách hàng' : 'Renter / Customer'}</span>
                  <span className="font-bold text-slate-800 text-sm">{partnerName}</span>
                </div>
                <div>
                  <span className="text-slate-400 block font-bold uppercase text-[10px]">{language === 'vi' ? 'Phương tiện gán' : 'Assigned Vehicle'}</span>
                  <span className="font-mono font-bold text-sky-600 text-sm">{carPlate}</span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('recall.typeLabel')} *</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRecallType('EXPIRED')}
                    className={`p-3 rounded-xl border text-left font-bold transition ${recallType === 'EXPIRED' ? 'bg-sky-50 border-sky-500 text-sky-700 ring-1 ring-sky-500' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    {t('recall.typeExpired')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecallType('EARLY_TERMINATION')}
                    className={`p-3 rounded-xl border text-left font-bold transition ${recallType === 'EARLY_TERMINATION' ? 'bg-amber-50 border-amber-500 text-amber-700 ring-1 ring-amber-500' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    {t('recall.typeEarly')}
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('recall.reasonLabel')} *</label>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder={t('recall.reasonPlaceholder')}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-sky-500 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.requestedByLabel')}</label>
                  <input
                    type="text"
                    value={requestedBy}
                    onChange={e => setRequestedBy(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.requestDateLabel')}</label>
                  <input
                    type="date"
                    value={requestDate}
                    onChange={e => setRequestDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
              </div>
            </div>
          )}

          {/* GIAI ĐOẠN 2: BÀN GIAO THỰC TẾ & CÔNG NỢ */}
          {activeStage === 2 && (
            <div className="space-y-4">
              <div className="p-3 bg-sky-50 border border-sky-100 rounded-xl text-sky-800 flex items-center gap-2">
                <FileText className="w-4 h-4 shrink-0 text-sky-600" />
                <span>{language === 'vi' ? 'Ghi nhận biên bản hiện trường khi phương tiện được bàn giao thực tế về bãi kiểm soát.' : 'Record field handover minutes upon actual vehicle return to control yard.'}</span>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.receiverLabel')} *</label>
                  <input
                    type="text"
                    value={receivedBy}
                    onChange={e => setReceivedBy(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.handoverDateLabel')} *</label>
                  <input
                    type="date"
                    value={handoverDate}
                    onChange={e => setHandoverDate(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {language === 'vi' ? 'ODO bàn giao (km)' : 'Handover ODO (km)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={handoverOdo}
                    onChange={e => setHandoverOdo(e.target.value)}
                    placeholder="VD: 15200"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-mono font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.mileageLabel')} *</label>
                  <input
                    type="number"
                    min={0}
                    value={mileage}
                    onChange={e => setMileage(e.target.value)}
                    placeholder="VD: 15500"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-mono font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.fuelLabel')}</label>
                  <input
                    type="text"
                    value={fuelLevel}
                    onChange={e => setFuelLevel(e.target.value)}
                    placeholder="VD: 85%"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {language === 'vi' ? 'Ghi chú ngoại thất / Sự cố hư hỏng' : 'Exterior / Incident & Damage Notes'}
                </label>
                <textarea
                  rows={2}
                  value={exteriorNotes}
                  onChange={e => setExteriorNotes(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium"
                />
              </div>

              {/* Đính kèm ảnh hiện trường / hư hỏng (HR_06) */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-slate-700 flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-sky-600" />
                    <span>
                      {language === 'vi'
                        ? `Ảnh hiện trường / Bằng chứng sự cố (${incidentPhotos.length})`
                        : `Field / Incident Photos (${incidentPhotos.length})`}
                    </span>
                  </label>
                  <label className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-bold cursor-pointer inline-flex items-center gap-1.5 transition">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{language === 'vi' ? 'Tải ảnh (PNG/JPG)' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      onChange={handleIncidentPhotoUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                {incidentPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
                    {incidentPhotos.map((photo) => (
                      <div key={photo.id} className="relative group rounded-lg overflow-hidden border border-slate-200 bg-white">
                        <img
                          src={photo.dataUrl}
                          alt={photo.name}
                          className="w-full h-20 object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveIncidentPhoto(photo.id)}
                          title={language === 'vi' ? 'Xóa ảnh' : 'Remove photo'}
                          className="absolute top-1 right-1 p-1 rounded-full bg-rose-600/90 text-white opacity-90 hover:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Phần tài chính & Quyết toán (HR_05 — Tự động đồng bộ theo phụ phí & tiền cọc) */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <DollarSign className="w-4 h-4 text-emerald-600" />
                    {language === 'vi' ? 'Quyết toán tài chính & Công nợ' : 'Financial Settlement & Balance'}
                  </h4>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600">
                    <span>
                      {language === 'vi' ? 'Tiền thuê HĐ:' : 'Rental Total:'}{' '}
                      <strong className="font-mono text-slate-900">{contractRentalTotal.toLocaleString('vi-VN')} đ</strong>
                    </span>
                    <span>
                      {language === 'vi' ? 'Tiền cọc:' : 'Deposit:'}{' '}
                      <strong className="font-mono text-emerald-700">{contractDeposit.toLocaleString('vi-VN')} đ</strong>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.damageFeeLabel')}</label>
                    <input
                      type="number"
                      min={0}
                      value={damageFee}
                      onChange={e => handleDamageFeeChange(e.target.value)}
                      className="w-full p-2 bg-white border border-slate-200 rounded-lg font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.refundDepositLabel')}</label>
                    <input
                      type="number"
                      min={0}
                      value={depositRefund}
                      onChange={e => setDepositRefund(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-2 bg-white border border-slate-200 rounded-lg font-medium text-emerald-600 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.outstandingDebtLabel')}</label>
                    <input
                      type="number"
                      min={0}
                      value={outstandingDebt}
                      onChange={e => setOutstandingDebt(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-2 bg-white border border-slate-200 rounded-lg font-medium text-rose-600 font-bold"
                    />
                  </div>
                </div>

                <div className="pt-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="isSettled"
                    checked={isSettled}
                    onChange={e => setIsSettled(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 border-slate-300 focus:ring-emerald-500"
                  />
                  <label htmlFor="isSettled" className="font-bold text-slate-700 cursor-pointer select-none">
                    {t('recall.isSettledLabel')}
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* GIAI ĐOẠN 3: NGHIỆM THU KỸ THUẬT & HOÀN TẤT */}
          {activeStage === 3 && (
            <div className="space-y-4">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900">
                <span className="font-bold block mb-1">{language === 'vi' ? 'Phương tiện đã được bàn giao thực tế:' : 'Vehicle handed over in person:'}</span>
                <p>{language === 'vi' ? 'Biển số:' : 'Plate:'} <strong className="font-mono">{carPlate}</strong> • {language === 'vi' ? 'Số km:' : 'Mileage:'} <strong>{mileage || (language === 'vi' ? 'Đã ghi nhận' : 'Recorded')}</strong> • {language === 'vi' ? 'Nhiên liệu:' : 'Fuel:'} <strong>{fuelLevel}</strong></p>
                <p className="mt-1">
                  {language === 'vi' ? 'Trạng thái quyết toán công nợ:' : 'Debt settlement status:'} {isSettled ? <strong className="text-emerald-700">{language === 'vi' ? 'Đã thanh toán đủ' : 'Fully settled'}</strong> : <strong className="text-rose-600">{language === 'vi' ? 'Còn công nợ chưa xử lý' : 'Outstanding balance pending'}</strong>}
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">{t('recall.inspectionResultLabel')} *</label>
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setInspectionResult('PASS')}
                    className={`w-full p-3.5 rounded-xl border text-left font-bold transition flex items-center justify-between ${inspectionResult === 'PASS' ? 'bg-emerald-50 border-emerald-500 text-emerald-800 ring-1 ring-emerald-500' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    <span>{t('recall.inspectPass')}</span>
                    {inspectionResult === 'PASS' && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setInspectionResult('FAIL')}
                    className={`w-full p-3.5 rounded-xl border text-left font-bold transition flex items-center justify-between ${inspectionResult === 'FAIL' ? 'bg-amber-50 border-amber-500 text-amber-800 ring-1 ring-amber-500' : 'bg-white border-slate-200 text-slate-600'}`}
                  >
                    <span>{t('recall.inspectFail')}</span>
                    {inspectionResult === 'FAIL' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
                  </button>
                </div>
              </div>

              {!isSettled && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs space-y-2">
                  <p>{t('recall.unsettledWarning')}</p>
                  <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isSettled}
                      onChange={(e) => setIsSettled(e.target.checked)}
                      className="w-4 h-4 rounded text-emerald-600 border-slate-300 focus:ring-emerald-500"
                    />
                    <span>{t('recall.isSettledLabel')}</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        {/* FOOTER ACTIONS */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-between items-center">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-200 rounded-xl transition"
          >
            {t('common.cancel')}
          </button>

          <div className="flex gap-2">
            {activeStage === 1 && (
              <button
                type="button"
                onClick={handleStage1Submit}
                className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl shadow transition"
              >
                {t('recall.step1Submit')}
              </button>
            )}

            {activeStage === 2 && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveStage(1)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={handleStage2Submit}
                  className="px-5 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl shadow transition"
                >
                  {t('recall.step2Submit')}
                </button>
              </>
            )}

            {activeStage === 3 && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveStage(2)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl"
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  onClick={handleStage3Finalize}
                  disabled={!isSettled}
                  className={`px-5 py-2.5 font-bold rounded-xl shadow transition ${
                    isSettled
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-300 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  {t('recall.step3Submit')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

