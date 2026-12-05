/**
 * @file VehicleRecallModal.tsx
 * @description Modal Quy trình Thu hồi Phương tiện trong Hợp đồng có kiểm soát 3 giai đoạn:
 * Giai đoạn 1: Tạo yêu cầu (PENDING_RECALL)
 * Giai đoạn 2: Tiếp nhận & Biên bản bàn giao hiện trường (RECEIVED, PENDING_INSPECTION)
 * Giai đoạn 3: Nghiệm thu kỹ thuật & Quyết toán tài chính (COMPLETED)
 */

import { useState } from 'react';
import {
  RotateCcw, X, AlertTriangle, CheckCircle2,
  DollarSign, FileText, ShieldAlert
} from 'lucide-react';
import { vehicleService } from '../services/vehicleService';
import { useLanguage } from '../context/languageStore';
import axiosClient, { hasRealTenantToken } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';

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
  mileage?: string;
  fuelLevel?: string;
  exteriorNotes?: string;
  damageFee?: number;
  depositRefund?: number;
  outstandingDebt?: number;
  isSettled: boolean;
  inspectionResult?: 'PASS' | 'FAIL';
  status: 'PENDING_RECALL' | 'RECEIVED' | 'COMPLETED' | 'CANCELLED';
  completedAt?: string;
}

interface RecallContractInput {
  id: string;
  backendId?: number;
  status?: string;
  recallStatus?: string;
  carPlate?: string;
  partnerName?: string;
  vehicle?: { licensePlate?: string; plate?: string };
  partyB?: { name?: string };
  contractData?: { carPlate?: string; renterName?: string };
  [key: string]: unknown;
}

interface VehicleRecallModalProps {
  contract: RecallContractInput;
  onClose: () => void;
  onSuccess: (message?: string) => void;
}

const RECALL_STORAGE_KEY = 'sys_vehicle_recalls';

function readInitialRecall(contractId: string, tenantId: string): VehicleRecallRecord | null {
  try {
    const allRecalls: VehicleRecallRecord[] = JSON.parse(localStorage.getItem(RECALL_STORAGE_KEY) || '[]');
    return allRecalls.find((r) => r.contractId === contractId && r.tenantId === tenantId) || null;
  } catch {
    return null;
  }
}

export default function VehicleRecallModal({ contract, onClose, onSuccess }: VehicleRecallModalProps) {
  const { t, language } = useLanguage();
  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const currentUser = localStorage.getItem('username') || 'Nhân viên';
  const initialRecall = readInitialRecall(contract.id, tenantId);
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
  const [receivedBy, setReceivedBy] = useState<string>(initialRecall?.receivedBy || currentUser);
  const [handoverDate, setHandoverDate] = useState<string>(initialRecall?.handoverDate || new Date().toISOString().split('T')[0]);
  const [mileage, setMileage] = useState<string>(initialRecall?.mileage || '');
  const [fuelLevel, setFuelLevel] = useState<string>(initialRecall?.fuelLevel || '80%');
  const [exteriorNotes, setExteriorNotes] = useState<string>(initialRecall?.exteriorNotes || 'Thân vỏ bình thường, không trầy xước.');
  const [damageFee, setDamageFee] = useState<number>(initialRecall?.damageFee ?? 0);
  const [depositRefund, setDepositRefund] = useState<number>(initialRecall?.depositRefund ?? 1000000);
  const [outstandingDebt, setOutstandingDebt] = useState<number>(initialRecall?.outstandingDebt ?? 0);
  const [isSettled, setIsSettled] = useState<boolean>(Boolean(initialRecall?.isSettled));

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

  // Lưu record vào LocalStorage
  const saveRecallRecord = (record: VehicleRecallRecord) => {
    const allRecalls: VehicleRecallRecord[] = JSON.parse(localStorage.getItem(RECALL_STORAGE_KEY) || '[]');
    const idx = allRecalls.findIndex(r => r.id === record.id);
    if (idx >= 0) {
      allRecalls[idx] = record;
    } else {
      allRecalls.unshift(record);
    }
    localStorage.setItem(RECALL_STORAGE_KEY, JSON.stringify(allRecalls));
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
      id: existingRecord?.id || `REC-${Date.now().toString().slice(-6)}`,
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

  // XỬ LÝ GIAI ĐOẠN 2: Tiếp nhận bàn giao thực tế tại hiện trường
  const handleStage2Submit = async () => {
    if (!mileage.trim()) {
      setErrorMsg('Vui lòng nhập số km công tơ mét khi tiếp nhận xe.');
      return;
    }
    setErrorMsg('');

    // Đồng bộ Backend TRƯỚC khi ghi local (không nuốt lỗi khi dùng JWT thật)
    if (hasRealTenantToken() && backendContractId) {
      try {
        await axiosClient.post(`/contracts/${backendContractId}/recall-receive`);
      } catch (beErr: unknown) {
        setErrorMsg(getErrorMessage(beErr, 'Không thể xác nhận tiếp nhận xe thu hồi trên hệ thống.'));
        return;
      }
    }

    const baseRecord: VehicleRecallRecord = existingRecord || {
      id: `REC-${Date.now().toString().slice(-6)}`,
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
      mileage,
      fuelLevel,
      exteriorNotes,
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
        await axiosClient.post(`/contracts/${backendContractId}/recall-complete`);
      } catch (beErr: unknown) {
        setErrorMsg(getErrorMessage(beErr, 'Không thể hoàn tất quy trình thu hồi trên hệ thống.'));
        return;
      }
    }

    const baseRecord: VehicleRecallRecord = existingRecord || {
      id: `REC-${Date.now().toString().slice(-6)}`,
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

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.mileageLabel')} *</label>
                  <input
                    type="text"
                    value={mileage}
                    onChange={e => setMileage(e.target.value)}
                    placeholder="VD: 45,210 km"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t('recall.fuelLabel')}</label>
                  <input
                    type="text"
                    value={fuelLevel}
                    onChange={e => setFuelLevel(e.target.value)}
                    placeholder="VD: 85% hoặc 4/5 bình"
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t('recall.exteriorLabel')}</label>
                <textarea
                  rows={2}
                  value={exteriorNotes}
                  onChange={e => setExteriorNotes(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-medium"
                />
              </div>

              {/* Phần tài chính & Quyết toán */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <DollarSign className="w-4 h-4 text-emerald-600" />
                  {language === 'vi' ? 'Quyết toán tài chính & Công nợ' : 'Financial Settlement & Balance'}
                </h4>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.damageFeeLabel')}</label>
                    <input
                      type="number"
                      value={damageFee}
                      onChange={e => setDamageFee(Number(e.target.value))}
                      className="w-full p-2 bg-white border border-slate-200 rounded-lg font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.refundDepositLabel')}</label>
                    <input
                      type="number"
                      value={depositRefund}
                      onChange={e => setDepositRefund(Number(e.target.value))}
                      className="w-full p-2 bg-white border border-slate-200 rounded-lg font-medium text-emerald-600 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">{t('recall.outstandingDebtLabel')}</label>
                    <input
                      type="number"
                      value={outstandingDebt}
                      onChange={e => setOutstandingDebt(Number(e.target.value))}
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
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs">
                  {t('recall.unsettledWarning')}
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

