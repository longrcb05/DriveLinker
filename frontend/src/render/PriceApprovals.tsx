/**
 * @file PriceApprovals.tsx
 * @module Frontend/Approvals
 * @description Bàn Phê duyệt & Đàm phán Đơn giá Hợp đồng (Manager Price Approval Desk).
 * Tối ưu: O(1) lookup, Optimistic State Update, Non-blocking Toast, Pre-fill & Delta preview.
 * 
 * NGUYÊN TẮC THIẾT KẾ & TÍNH NĂNG KỸ THUẬT:
 * 1. Cơ chế Chống Duyệt Trùng (Anti-Duplicate Action Guard):
 *    - Kiểm tra điều kiện tiên quyết `status === 'PENDING'` trước khi cho phép Quản lý thao tác.
 *    - Các yêu cầu đã xử lý lập tức được khóa và chuyển sang tab "Lịch sử duyệt" (HISTORY).
 * 
 * 2. Cập nhật Nguyên tử Đồng bộ Hợp đồng (Atomic State Transition):
 *    - Khi Quản lý bấm Phê duyệt với đơn giá mới:
 *      * Cập nhật trạng thái yêu cầu sang `APPROVED`.
 *      * Tự động tìm hợp đồng tương ứng trong `sys_e_contracts` và cập nhật trường `rentPrice` sang đơn giá mới.
 *      * Ghi nhận đầy đủ vết kiểm toán: `approvedBy`, `approvedAt`, `oldPrice`, `newPrice`, `managerNote`.
 * 
 * 3. Phân tách Tab Trực quan:
 *    - Tab Chờ duyệt (`PENDING`): Hiển thị số lượng yêu cầu đang chờ xử lý bằng badge đếm động.
 *    - Tab Lịch sử (`HISTORY`): Tra cứu các quyết định duyệt/từ chối trước đó cùng ghi chú lý do.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../context/languageStore';
import { isManagerRole } from '../utils/roleUtils';
import priceService from '../api/priceService';
import { hasRealTenantToken } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import {
    ChevronRight,
    Edit3,
    X,
    CheckCircle2,
    AlertCircle,
    ArrowRight,
    RotateCcw,
    FileText,
    ShieldAlert
} from 'lucide-react';

type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

interface PriceRequest {
    id: string;
    tenantId?: string;
    contractId: string;
    staff: string;
    reason: string;
    suggestedPrice: number;
    status: RequestStatus;
    managerNote?: string;
    managerName?: string;
    oldPrice?: number;
    approvedPrice?: number;
    reviewedAt?: string;
    processedAt?: string;
    createdAt?: string;
}

interface EContract {
    id: string;
    tenantId?: string;
    price: number;
    rentPrice?: string;
    value?: string;
    rentStartDate?: string;
    rentEndDate?: string;
    rentalDays?: number;
    totalRentalAmount?: number;
    updatedAt?: string;
    hasPendingRequest?: boolean;
    [key: string]: unknown;
}

interface RawBackendPriceRequest {
    id: number | string;
    contractId: number | string;
    staffName?: string;
    managerName?: string;
    requestedByStaff?: { fullName?: string };
    reviewedByManager?: { fullName?: string };
    requester?: { fullName?: string; username?: string };
    reason?: string;
    proposedPrice?: number | string;
    approvedPrice?: number | string | null;
    currentPrice?: number;
    status?: string;
    managerNote?: string;
    createdAt?: string;
    reviewedAt?: string;
    processedAt?: string;
}

const formatAuditDateTime = (raw?: string): string => {
    if (!raw) return '---';
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    return parsed.toLocaleString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
};

const computeContractDays = (startStr?: string, endStr?: string, fallbackDays?: number): number => {
    if (startStr && endStr) {
        const s = new Date(startStr).getTime();
        const e = new Date(endStr).getTime();
        if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
            return Math.max(1, Math.ceil((e - s) / (1000 * 60 * 60 * 24)));
        }
    }
    return fallbackDays && fallbackDays > 0 ? fallbackDays : 1;
};

interface ProcessingRequest extends PriceRequest {
    currentPrice: number;
}

interface ToastState {
    type: 'success' | 'error';
    message: string;
}

// Khởi tạo formatter 1 lần duy nhất ở module scope thay vì mỗi lần render
const VND_FORMATTER = new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND'
});

const formatMoney = (amount: number): string => VND_FORMATTER.format(amount || 0);

const safeParseStorage = <T,>(key: string, fallback: T): T => {
    try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
        return fallback;
    }
};

export default function PriceApprovals() {
    const { t, language } = useLanguage();
    const navigate = useNavigate();
    const userRole = localStorage.getItem('userRole');
    const isManager = isManagerRole(userRole);

    const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';

    const [requests, setRequests] = useState<PriceRequest[]>(() => {
        const all = safeParseStorage<PriceRequest[]>('sys_price_requests', []);
        return all.filter(r => r.tenantId === tenantId);
    });
    const [contracts, setContracts] = useState<EContract[]>(() => {
        const all = safeParseStorage<EContract[]>('sys_e_contracts', []);
        return all.filter(c => c.tenantId === tenantId);
    });
    const [activeTab, setActiveTab] = useState<'PENDING' | 'HISTORY'>('PENDING');

    // State Modal & Feedback không chặn luồng
    const [processingReq, setProcessingReq] = useState<ProcessingRequest | null>(null);
    const [newPrice, setNewPrice] = useState<string>('');
    const [managerNote, setManagerNote] = useState<string>('');
    const [formError, setFormError] = useState<string>('');
    const [toast, setToast] = useState<ToastState | null>(null);

    const isInternalSyncRef = useRef(false);
    const priceInputRef = useRef<HTMLInputElement>(null);

    const showToast = useCallback((type: 'success' | 'error', message: string) => {
        setToast({ type, message });
    }, []);

    // Tự động ẩn Toast sau 3 giây
    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(() => setToast(null), 3000);
        return () => window.clearTimeout(timer);
    }, [toast]);

    // Chỉ đọc lại từ storage/backend khi thay đổi đến từ component/tab khác
    const loadData = useCallback(async () => {
        if (isInternalSyncRef.current) {
            isInternalSyncRef.current = false;
            return;
        }

        let allRequests = safeParseStorage<PriceRequest[]>('sys_price_requests', []);

        // Chuẩn hóa và làm sạch trùng lặp ID trong localStorage
        const seenIds = new Set<string>();
        const uniqueRequests: PriceRequest[] = [];
        allRequests.forEach(r => {
            const normalizedId = String(r.id);
            if (!seenIds.has(normalizedId)) {
                seenIds.add(normalizedId);
                uniqueRequests.push({ ...r, id: normalizedId });
            }
        });
        allRequests = uniqueRequests;

        // Đồng bộ từ Backend API nếu có token thực (lấy đủ cả PENDING, APPROVED, REJECTED cho tab Lịch sử)
        try {
            if (hasRealTenantToken()) {
                const [pendingRes, approvedRes, rejectedRes] = await Promise.allSettled([
                    priceService.getRequests('PENDING'),
                    priceService.getRequests('APPROVED'),
                    priceService.getRequests('REJECTED'),
                ]);
                const mergedBe: RawBackendPriceRequest[] = [];
                for (const r of [pendingRes, approvedRes, rejectedRes]) {
                    if (r.status === 'fulfilled') {
                        const list = r.value?.data || r.value;
                        if (Array.isArray(list)) mergedBe.push(...(list as RawBackendPriceRequest[]));
                    }
                }
                const syncedForTenant: PriceRequest[] = mergedBe.map((beReq) => {
                    const beIdStr = String(beReq.id);
                    const cIdStr = `HD-${beReq.contractId}`;
                    const reviewedTs = beReq.reviewedAt || beReq.processedAt || undefined;
                    return {
                        id: beIdStr,
                        tenantId,
                        contractId: cIdStr,
                        staff:
                            beReq.staffName ||
                            beReq.requestedByStaff?.fullName ||
                            beReq.requester?.fullName ||
                            beReq.requester?.username ||
                            'Nhân viên',
                        managerName: beReq.managerName || beReq.reviewedByManager?.fullName || undefined,
                        reason: beReq.reason || 'Đổi giá hợp đồng',
                        suggestedPrice: Number(beReq.proposedPrice ?? 0),
                        oldPrice: typeof beReq.currentPrice === 'number' ? beReq.currentPrice : undefined,
                        approvedPrice:
                            beReq.status === 'APPROVED'
                                ? Number(beReq.approvedPrice ?? beReq.proposedPrice ?? beReq.currentPrice ?? 0)
                                : undefined,
                        status: beReq.status === 'PENDING' ? 'PENDING' : beReq.status === 'APPROVED' ? 'APPROVED' : 'REJECTED',
                        managerNote: beReq.managerNote || '',
                        createdAt: beReq.createdAt || undefined,
                        reviewedAt: reviewedTs,
                        processedAt: reviewedTs,
                    };
                });
                allRequests = [
                    ...allRequests.filter(r => r.tenantId !== tenantId),
                    ...syncedForTenant
                ];
                localStorage.setItem('sys_price_requests', JSON.stringify(allRequests));
            }
        } catch (err) {
            console.warn('Backend price requests sync fallback:', err);
        }

        const filteredReqs = allRequests.filter(r => r.tenantId === tenantId);
        const filteredContracts = safeParseStorage<EContract[]>('sys_e_contracts', []).filter(c => c.tenantId === tenantId);
        setRequests(filteredReqs);
        setContracts(filteredContracts);
    }, [tenantId]);

    useEffect(() => {
        void loadData();
        window.addEventListener('storage', loadData);
        return () => window.removeEventListener('storage', loadData);
    }, [loadData]);

    // Phím tắt ESC để đóng nhanh Modal
    useEffect(() => {
        if (!processingReq) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setProcessingReq(null);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [processingReq]);

    // Map hợp đồng theo ID -> giảm độ phức tạp tra cứu từ O(N*M) xuống O(1)
    const contractMap = useMemo(() => {
        const map = new Map<string, EContract>();
        for (const c of contracts) {
            map.set(c.id, c);
        }
        return map;
    }, [contracts]);

    // Tách danh sách 1 lần bằng useMemo thay vì filter lặp lại trong JSX
    const { pendingRequests, historyRequests } = useMemo(() => {
        const pending: PriceRequest[] = [];
        const history: PriceRequest[] = [];
        for (const req of requests) {
            if (req.status === 'PENDING') pending.push(req);
            else history.push(req);
        }
        return { pendingRequests: pending, historyRequests: history };
    }, [requests]);

    const filteredData = activeTab === 'PENDING' ? pendingRequests : historyRequests;

    // Mở modal và pre-fill sẵn giá đề xuất (hoặc giá mới nếu Admin/Manage vừa sửa trực tiếp trong hợp đồng)
    const openProcessModal = useCallback(
        (req: PriceRequest) => {
            const contract = contractMap.get(req.contractId);
            const updatedAtMs = contract?.updatedAt ? new Date(String(contract.updatedAt)).getTime() : 0;
            const createdAtMs = req.createdAt ? new Date(String(req.createdAt)).getTime() : 0;
            const wasEditedAfterRequest = updatedAtMs > 0 && updatedAtMs >= createdAtMs && Number(contract?.price) > 0;
            const initialPrice = wasEditedAfterRequest
                ? String(contract?.price)
                : req.suggestedPrice
                    ? String(req.suggestedPrice)
                    : contract?.price
                        ? String(contract.price)
                        : '';

            setProcessingReq({
                ...req,
                currentPrice: contract?.price ?? req.oldPrice ?? 0
            });
            setNewPrice(initialPrice);
            setManagerNote('');
            setFormError('');
            requestAnimationFrame(() => priceInputRef.current?.focus());
        },
        [contractMap]
    );

    // Tính toán real-time chênh lệch giá trong Modal
    const priceDiff = useMemo(() => {
        if (!processingReq) return null;
        const parsed = Number(newPrice);
        if (!newPrice || Number.isNaN(parsed) || parsed <= 0) return null;

        const base = processingReq.currentPrice;
        const diff = parsed - base;
        const percent = base > 0 ? ((diff / base) * 100).toFixed(1) : '0';
        return { diff, percent };
    }, [newPrice, processingReq]);

    // Xử lý Phê duyệt / Từ chối (bắt buộc await Backend khi dùng JWT thật, không tạo kết quả giả khi lỗi)
    const submitAction = useCallback(
        async (action: 'APPROVED' | 'REJECTED') => {
            if (!processingReq) return;

            const numericNewPrice = Number(newPrice);
            if (action === 'APPROVED' && (!newPrice || Number.isNaN(numericNewPrice) || numericNewPrice <= 0 || numericNewPrice > 10_000_000_000)) {
                setFormError(t('approvals.alertInputNewPrice'));
                priceInputRef.current?.focus();
                return;
            }
            if (action === 'REJECTED' && !managerNote.trim()) {
                setFormError(t('approvals.alertInputNote'));
                return;
            }

            // 1. Gọi Backend API trước và chờ xác nhận (await) nếu có JWT thật
            let reviewedAtFromBe: string | undefined;
            if (hasRealTenantToken() && processingReq.id) {
                const cleanId = String(processingReq.id).replace(/^REQ-/, '');
                if (/^\d+$/.test(cleanId)) {
                    try {
                        const beRes =
                            action === 'APPROVED'
                                ? await priceService.approve(cleanId, managerNote.trim(), numericNewPrice)
                                : await priceService.reject(cleanId, managerNote.trim() || 'Từ chối');
                        const beData = beRes?.data || beRes;
                        reviewedAtFromBe = beData?.reviewedAt || undefined;
                    } catch (beErr: unknown) {
                        const errMsg = getErrorMessage(beErr, 'Lỗi đồng bộ phê duyệt lên máy chủ.');
                        setFormError(errMsg);
                        showToast('error', errMsg);
                        return;
                    }
                }
            }

            const nowIso = reviewedAtFromBe || new Date().toISOString();

            // 2. Cập nhật danh sách yêu cầu (lưu kèm oldPrice và reviewedAt)
            const updatedRequests: PriceRequest[] = requests.map((r) =>
                r.id === processingReq.id
                    ? {
                          ...r,
                          status: action,
                          managerNote: managerNote.trim(),
                          oldPrice: processingReq.currentPrice,
                          approvedPrice: action === 'APPROVED' ? numericNewPrice : undefined,
                          reviewedAt: nowIso,
                          processedAt: nowIso
                      }
                    : r
            );

            // 3. Cập nhật hợp đồng tương ứng (đồng bộ cả contractData, tổng tiền thuê và trạng thái thông báo cho Staff)
            const applyContractUpdate = (c: EContract): EContract => {
                if (c.id !== processingReq.contractId) return c;
                if (action === 'APPROVED') {
                    const prevContractData =
                        c.contractData && typeof c.contractData === 'object'
                            ? (c.contractData as Record<string, unknown>)
                            : undefined;
                    const days = computeContractDays(
                        c.rentStartDate || (prevContractData?.rentStartDate as string | undefined),
                        c.rentEndDate || (prevContractData?.rentEndDate as string | undefined),
                        Number(c.rentalDays) || 0
                    );
                    return {
                        ...c,
                        hasPendingRequest: false,
                        value: `${numericNewPrice.toLocaleString('vi-VN')} VNĐ`,
                        rentPrice: String(numericNewPrice),
                        price: numericNewPrice,
                        rentalDays: days,
                        totalRentalAmount: days * numericNewPrice,
                        contractData: prevContractData
                            ? { ...prevContractData, rentPrice: String(numericNewPrice) }
                            : c.contractData,
                        lastApprovalStatus: 'APPROVED',
                        lastApprovalNote: managerNote.trim(),
                        lastApprovedAt: nowIso
                    };
                }
                return {
                    ...c,
                    hasPendingRequest: false,
                    lastApprovalStatus: 'REJECTED',
                    lastApprovalNote: managerNote.trim(),
                    lastApprovedAt: nowIso
                };
            };

            const updatedContracts: EContract[] = contracts.map(applyContractUpdate);

            // 4. Cập nhật React State sau khi Backend đã xác nhận
            setRequests(updatedRequests);
            setContracts(updatedContracts);
            setProcessingReq(null);
            setFormError('');

            // 5. Ghi localStorage an toàn theo từng tenant & thông báo cho Staff/component khác
            isInternalSyncRef.current = true;
            const allStoredRequests = safeParseStorage<PriceRequest[]>('sys_price_requests', []);
            const mergedStoredRequests = allStoredRequests.some((r) => String(r.id) === String(processingReq.id))
                ? allStoredRequests.map((r) =>
                      String(r.id) === String(processingReq.id)
                          ? {
                                ...r,
                                status: action,
                                managerNote: managerNote.trim(),
                                oldPrice: processingReq.currentPrice,
                                approvedPrice: action === 'APPROVED' ? numericNewPrice : undefined,
                                reviewedAt: nowIso,
                                processedAt: nowIso
                            }
                          : r
                  )
                : updatedRequests;

            const allStoredContracts = safeParseStorage<EContract[]>('sys_e_contracts', []);
            const mergedStoredContracts = allStoredContracts.some((c) => c.id === processingReq.contractId)
                ? allStoredContracts.map(applyContractUpdate)
                : updatedContracts;

            localStorage.setItem('sys_price_requests', JSON.stringify(mergedStoredRequests));
            localStorage.setItem('sys_e_contracts', JSON.stringify(mergedStoredContracts));
            window.dispatchEvent(new Event('storage'));

            showToast(
                'success',
                action === 'APPROVED'
                    ? t('approvals.alertApproveSuccess')
                    : t('approvals.alertRejectSuccess')
            );
        },
        [processingReq, newPrice, managerNote, requests, contracts, t, showToast]
    );

    if (!isManager) {
        return (
            <div className="flex-1 flex items-center justify-center p-6 bg-[var(--dl-page-bg)] min-h-[500px]">
                <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200/90 shadow-sm p-8 text-center space-y-4">
                    <div className="w-14 h-14 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
                        <ShieldAlert className="w-8 h-8" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-800">
                        {language === 'vi' ? 'Truy cập bị từ chối' : 'Access Denied'}
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed">
                        {language === 'vi'
                            ? 'Chức năng Phê duyệt đơn giá chỉ dành riêng cho tài khoản Quản lý (Manager / Admin). Nhân viên (Staff) không có quyền truy cập khu vực này.'
                            : 'Price Approval is restricted to Manager / Admin accounts. Staff accounts do not have permission to access this area.'}
                    </p>
                    <button
                        onClick={() => navigate('/overview')}
                        className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition cursor-pointer"
                    >
                        {language === 'vi' ? 'Quay về Trang Tổng quan' : 'Back to Dashboard'}
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="flex-1 overflow-auto bg-[var(--dl-page-bg)] p-6 relative">
            {/* Toast Notification không chặn thao tác */}
            {toast && (
                <div
                    className={`fixed top-5 right-5 z-[110] flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-sm font-semibold transition-all animate-fade-in ${
                        toast.type === 'success'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                >
                    {toast.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <span>{toast.message}</span>
                    <button
                        onClick={() => setToast(null)}
                        className="ml-2 text-slate-400 hover:text-slate-600"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {/* Breadcrumb & Header */}
            <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
                <span>MENU</span>
                <ChevronRight className="w-3 h-3 mx-2" />
                <span className="text-sky-600">{t('approvals.breadcrumb')}</span>
            </div>
            <h2 className="text-2xl font-bold text-slate-800 mb-6">{t('approvals.title')}</h2>

            {/* Main Card */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="flex border-b border-slate-200">
                    <button
                        type="button"
                        onClick={() => setActiveTab('PENDING')}
                        className={`px-6 py-4 text-sm font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-2 ${
                            activeTab === 'PENDING'
                                ? 'border-sky-500 text-sky-600'
                                : 'border-transparent text-slate-500 hover:text-slate-700'
                        }`}
                    >
                        <span>{t('approvals.pendingTab')}</span>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${activeTab === 'PENDING' ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-600'}`}>
                            {pendingRequests.length}
                        </span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('HISTORY')}
                        className={`px-6 py-4 text-sm font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-2 ${
                            activeTab === 'HISTORY'
                                ? 'border-sky-500 text-sky-600'
                                : 'border-transparent text-slate-500 hover:text-slate-700'
                        }`}
                    >
                        <span>{t('approvals.historyTab')}</span>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${activeTab === 'HISTORY' ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-600'}`}>
                            {historyRequests.length}
                        </span>
                    </button>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase">
                            <tr>
                                <th className="p-4">{t('approvals.colContract')}</th>
                                <th className="p-4">{t('approvals.colStaff')}</th>
                                <th className="p-4">{t('approvals.colReason')}</th>
                                <th className="p-4">{t('approvals.colOldPrice')}</th>
                                <th className="p-4">{t('approvals.colProposedPrice')}</th>
                                {activeTab === 'HISTORY' && (
                                    <th className="p-4">
                                        {language === 'vi' ? 'Thời điểm xử lý' : 'Processed At'}
                                    </th>
                                )}
                                <th className="p-4 text-center">{t('approvals.colAction')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {filteredData.length === 0 ? (
                                <tr>
                                    <td colSpan={activeTab === 'HISTORY' ? 7 : 6} className="p-12 text-center text-slate-400">
                                        <FileText className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                                        <p>{t('approvals.noRequests')}</p>
                                    </td>
                                </tr>
                            ) : (
                                filteredData.map((req, idx) => {
                                    const contract = contractMap.get(req.contractId);
                                    const displayOldPrice =
                                        req.status === 'PENDING'
                                            ? contract?.price ?? req.oldPrice ?? 0
                                            : req.oldPrice ?? contract?.price ?? 0;
                                    const displayTargetPrice =
                                        req.status === 'APPROVED' && req.approvedPrice !== undefined
                                            ? req.approvedPrice
                                            : req.suggestedPrice;

                                    return (
                                        <tr key={`price-req-${req.id}-${req.contractId}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                                            <td className="p-4 font-mono font-bold text-sky-600">
                                                {req.contractId}
                                            </td>
                                            <td className="p-4 font-medium text-slate-700">{req.staff}</td>
                                            <td
                                                className="p-4 text-slate-600 max-w-xs truncate"
                                                title={req.reason}
                                            >
                                                {req.reason}
                                            </td>
                                            <td className="p-4 text-slate-400 font-bold line-through">
                                                {formatMoney(displayOldPrice)}
                                            </td>
                                            <td className="p-4 text-emerald-600 font-bold">
                                                {formatMoney(displayTargetPrice)}
                                            </td>
                                            {activeTab === 'HISTORY' && (
                                                <td className="p-4 text-xs text-slate-600 whitespace-nowrap">
                                                    <div className="font-mono font-semibold text-slate-800">
                                                        {formatAuditDateTime(req.reviewedAt || req.processedAt)}
                                                    </div>
                                                    {req.managerName && (
                                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                                            {language === 'vi' ? 'Người duyệt: ' : 'By: '}
                                                            {req.managerName}
                                                        </div>
                                                    )}
                                                    {req.createdAt && (
                                                        <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                                                            {language === 'vi' ? 'Đề xuất: ' : 'Requested: '}
                                                            {formatAuditDateTime(req.createdAt)}
                                                        </div>
                                                    )}
                                                </td>
                                            )}
                                            <td className="p-4 text-center">
                                                {req.status === 'PENDING' ? (
                                                    <div className="inline-flex items-center justify-center gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                navigate('/create-contract', {
                                                                    state: {
                                                                        editContractId: req.contractId,
                                                                        editContract: contract,
                                                                        returnTo: '/approvals'
                                                                    }
                                                                })
                                                            }
                                                            className="bg-slate-100 hover:bg-sky-50 text-slate-700 hover:text-sky-700 border border-slate-200 hover:border-sky-300 px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer"
                                                            title={language === 'vi' ? 'Chỉnh sửa thông tin hợp đồng trước khi duyệt' : 'Edit contract before processing'}
                                                        >
                                                            <Edit3 className="w-3.5 h-3.5" />
                                                            {language === 'vi' ? 'Sửa' : 'Edit'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => openProcessModal(req)}
                                                            className="bg-[var(--dl-approval-process-bg)] hover:bg-[var(--dl-approval-process-hover)] active:scale-95 text-white px-4 py-2 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer"
                                                        >
                                                            {t('approvals.processBtn')}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="inline-flex flex-col items-center gap-1">
                                                        <span
                                                            className={`px-2.5 py-1 rounded text-xs font-bold ${
                                                                req.status === 'APPROVED'
                                                                    ? 'bg-emerald-100 text-emerald-700'
                                                                    : 'bg-rose-100 text-rose-700'
                                                            }`}
                                                        >
                                                            {req.status === 'APPROVED'
                                                                ? t('approvals.statusApproved')
                                                                : t('approvals.statusRejected')}
                                                        </span>
                                                        {req.managerNote && (
                                                            <span
                                                                className="text-[11px] text-slate-400 max-w-[160px] truncate"
                                                                title={req.managerNote}
                                                            >
                                                                {req.managerNote}
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* MODAL XỬ LÝ */}
            {processingReq && (
                <div
                    className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
                    onClick={() => setProcessingReq(null)}
                >
                    <div
                        className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                            <h3 className="font-bold text-slate-800 text-lg flex items-center gap-2">
                                <Edit3 className="w-5 h-5 text-sky-500" /> {t('approvals.modalTitle')}
                            </h3>
                            <button
                                onClick={() => setProcessingReq(null)}
                                className="p-1 hover:bg-slate-200 rounded-full text-slate-400 transition-colors"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="p-6 space-y-5">
                            {/* Thông tin đối chiếu */}
                            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-2.5">
                                <div className="flex justify-between text-sm">
                                    <span className="text-slate-500 font-medium">
                                        {t('approvals.contractLabel')}
                                    </span>
                                    <span className="font-mono font-bold text-slate-800">
                                        {processingReq.contractId}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center text-sm">
                                    <span className="text-slate-500 font-medium">
                                        {t('approvals.currentPriceLabel')}
                                    </span>
                                    <div className="flex items-center gap-2 font-bold">
                                        <span className="text-slate-400 line-through">
                                            {formatMoney(processingReq.currentPrice)}
                                        </span>
                                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                                        <span className="text-sky-600">
                                            {formatMoney(processingReq.suggestedPrice)}
                                        </span>
                                    </div>
                                </div>
                                <div className="pt-2.5 border-t border-slate-200">
                                    <span className="text-xs font-bold text-slate-500 block mb-1">
                                        {t('approvals.proposalFrom', { staff: processingReq.staff })}
                                    </span>
                                    <p className="text-sm text-slate-700 italic bg-white p-3 rounded-lg border border-slate-200">
                                        "{processingReq.reason}"
                                    </p>
                                </div>
                            </div>

                            {/* Form nhập liệu */}
                            <div className="space-y-4">
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-sm font-bold text-slate-700">
                                            {t('approvals.newPriceLabel')}{' '}
                                            <span className="text-rose-500">*</span>
                                        </label>
                                        {Number(newPrice) !== processingReq.suggestedPrice && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setNewPrice(String(processingReq.suggestedPrice));
                                                    setFormError('');
                                                }}
                                                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:text-sky-700"
                                            >
                                                <RotateCcw className="w-3 h-3" />
                                                {formatMoney(processingReq.suggestedPrice)}
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        ref={priceInputRef}
                                        type="number"
                                        min={0}
                                        value={newPrice}
                                        onChange={(e) => {
                                            setNewPrice(e.target.value);
                                            if (formError) setFormError('');
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') submitAction('APPROVED');
                                        }}
                                        placeholder={t('approvals.newPricePlaceholder')}
                                        className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0EA5E9] font-bold text-emerald-600 text-lg transition-all"
                                    />
                                    {priceDiff && (
                                        <p
                                            className={`mt-1.5 text-xs font-semibold ${
                                                priceDiff.diff < 0
                                                    ? 'text-amber-600'
                                                    : 'text-emerald-600'
                                            }`}
                                        >
                                            {priceDiff.diff > 0 ? '+' : ''}
                                            {formatMoney(priceDiff.diff)} ({priceDiff.diff > 0 ? '+' : ''}
                                            {priceDiff.percent}%)
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-1">
                                        {t('approvals.managerNoteLabel')}
                                    </label>
                                    <textarea
                                        value={managerNote}
                                        onChange={(e) => {
                                            setManagerNote(e.target.value);
                                            if (formError) setFormError('');
                                        }}
                                        placeholder={t('approvals.managerNotePlaceholder')}
                                        rows={2}
                                        className="w-full px-4 py-2 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0EA5E9] text-sm text-slate-700 resize-none transition-all"
                                    />
                                </div>

                                {formError && (
                                    <div className="flex items-center gap-2 text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg">
                                        <AlertCircle className="w-4 h-4 shrink-0" />
                                        <span>{formError}</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-between gap-3">
                            <button
                                type="button"
                                onClick={() => submitAction('REJECTED')}
                                className="px-5 py-2.5 text-sm font-bold text-[var(--dl-approval-reject-text)] bg-[var(--dl-approval-reject-bg)] border border-rose-200 hover:bg-[var(--dl-approval-reject-hover)] hover:text-white rounded-xl transition-all"
                            >
                                {t('approvals.rejectBtn')}
                            </button>
                            <button
                                type="button"
                                onClick={() => submitAction('APPROVED')}
                                className="px-6 py-2.5 text-sm font-bold text-white bg-[var(--dl-approval-approve-bg)] hover:bg-[var(--dl-approval-approve-hover)] rounded-xl flex items-center gap-2 transition-all active:scale-95 shadow-sm"
                            >
                                <CheckCircle2 className="w-4 h-4" /> {t('approvals.approveUpdateBtn')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
