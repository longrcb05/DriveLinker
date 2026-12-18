import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleAlert, MapPin, Package, Search, Plus, History, Warehouse, Wrench, X, Link2, ArrowLeft, Globe } from 'lucide-react';
import { Link } from 'react-router-dom';
import { recordAdminAction } from './adminAudit';
import { useLanguage } from '../../context/languageStore';
import coreAdminService from '../../api/coreAdminService';
import { hasRealCoreToken } from '../../api/axiosClient';
import { getErrorMessage } from '../../utils/errorUtils';
import {
    PLATFORM_SYNC_EVENT,
    LEGACY_PLATFORM_SYNC_EVENT,
    emitPlatformSyncEvents,
} from './adminBillingShared';

type DeviceType = 'Camera' | 'DL GPS';
type Status = 'Tồn kho' | 'Đang lắp đặt' | 'Đang sử dụng' | 'Lỗi' | 'Bảo hành' | 'Lỗi/Bảo hành';
type Entry = { time: string; detail: string };
type Device = { id: string; imei: string; serial: string; type: DeviceType; received: string; status: Status; tenantId: string; vehicle: string; history: Entry[] };
type Tenant = { id: string; name: string; code?: string };
const key = 'sys_admin_inventory_demo_v1';
const statuses: Status[] = ['Tồn kho', 'Đang lắp đặt', 'Đang sử dụng', 'Lỗi', 'Bảo hành'];
const summaryStatuses = ['Tồn kho', 'Đang lắp đặt', 'Đang sử dụng', 'Lỗi/Bảo hành'] as const;
const statusIcons: Record<(typeof summaryStatuses)[number], typeof Package> = {
    'Tồn kho': Warehouse,
    'Đang lắp đặt': Wrench,
    'Đang sử dụng': MapPin,
    'Lỗi/Bảo hành': CircleAlert,
};
const statusLabelsEn: Record<Status, string> = {
    'Tồn kho': 'In Stock',
    'Đang lắp đặt': 'Installing',
    'Đang sử dụng': 'In Use',
    'Lỗi': 'Faulty',
    'Bảo hành': 'Warranty',
    'Lỗi/Bảo hành': 'Fault / Warranty',
};
const demo: Device[] = [
    { id: 'demo-1', imei: '356938035643809', serial: 'CAM-DL-001', type: 'Camera', received: '2026-10-15', status: 'Đang sử dụng', tenantId: 'COMPANY_A', vehicle: '29A-111.11', history: [{ time: '2026-10-16T09:00:00', detail: 'Đã liên kết với Demo CTY A · xe 29A-111.11' }] },
    { id: 'demo-2', imei: '356938035643817', serial: 'GPS-DL-002', type: 'DL GPS', received: '2026-11-01', status: 'Tồn kho', tenantId: '', vehicle: '', history: [{ time: '2026-11-01T09:00:00', detail: 'Nhập thiết bị vào kho' }] },
    { id: 'demo-3', imei: '356938035643825', serial: 'CAM-DL-003', type: 'Camera', received: '2026-11-05', status: 'Bảo hành', tenantId: 'COMPANY_B', vehicle: '43A-112.22', history: [{ time: '2026-11-10T09:00:00', detail: 'Chuyển thiết bị sang bảo hành' }] },
];
const input = 'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20';
const blank = { imei: '', serial: '', type: 'Camera' as DeviceType, received: '', status: 'Tồn kho' as Status, tenantId: '', vehicle: '' };

const emitPlatformSync = (): void => {
    emitPlatformSyncEvents();
};

const API_TO_LOCAL_STATUS: Record<string, Status> = {
    IN_STOCK: 'Tồn kho',
    INSTALLING: 'Đang lắp đặt',
    IN_USE: 'Đang sử dụng',
    FAULTY: 'Lỗi',
    WARRANTY: 'Bảo hành',
    'Trong kho': 'Tồn kho',
};

const LOCAL_TO_API_STATUS: Record<string, string> = {
    'Tồn kho': 'IN_STOCK',
    'Đang lắp đặt': 'INSTALLING',
    'Đang sử dụng': 'IN_USE',
    'Lỗi': 'FAULTY',
    'Bảo hành': 'WARRANTY',
    'Lỗi/Bảo hành': 'FAULTY',
};

function mapOrgToTenantId(raw: Record<string, unknown>): string {
    if (typeof raw?.tenantId === 'string') return raw.tenantId;
    const code = String(raw?.organizationCode || '').toUpperCase();
    if (code === 'CTA2026') return 'COMPANY_A';
    if (code === 'CTB2026') return 'COMPANY_B';
    if (code === 'CTC2026') return 'COMPANY_C';
    try {
        const stored: unknown = JSON.parse(localStorage.getItem('sys_tenants') || '[]');
        if (Array.isArray(stored) && code) {
            const matched = (stored as Array<Record<string, unknown>>).find(
                (t) => String(t.code || '').toUpperCase() === code
            );
            if (matched?.id) return String(matched.id);
        }
    } catch {
        // ignore
    }
    return raw?.organizationId ? String(raw.organizationId) : '';
}

function normalizeDeviceRecord(rawInput: unknown): Device {
    const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
    const rawType = String(raw.type || raw.deviceType || 'Camera');
    const type: DeviceType =
        rawType === 'DL GPS' || rawType === 'GPS Tracker' || rawType.toUpperCase().includes('GPS')
            ? 'DL GPS'
            : 'Camera';

    const rawInvStatus = String(raw.inventoryStatus || raw.status || 'Tồn kho');
    const mappedStatus: Status =
        API_TO_LOCAL_STATUS[rawInvStatus] ||
        (statuses.includes(rawInvStatus as Status) || rawInvStatus === 'Lỗi/Bảo hành'
            ? (rawInvStatus as Status)
            : 'Tồn kho');

    const received =
        typeof raw.received === 'string' && raw.received.trim()
            ? raw.received.trim().slice(0, 10)
            : typeof raw.createdAt === 'string' && raw.createdAt.trim()
              ? raw.createdAt.slice(0, 10)
              : '';

    const history: Entry[] = Array.isArray(raw.history)
        ? (raw.history as Entry[])
        : Array.isArray(raw.recentHistories)
          ? (raw.recentHistories as Array<Record<string, unknown>>).map((h) => ({
                time: String(h?.createdAt || new Date().toISOString()),
                detail: String(h?.note || h?.action || 'Cập nhật thiết bị'),
            }))
          : [];

    return {
        id: String(raw.id ?? `device-${Date.now()}`),
        imei: String(raw.imei ?? ''),
        serial: String(raw.serial ?? raw.serialNumber ?? raw.deviceCode ?? ''),
        type,
        received,
        status: mappedStatus,
        tenantId: mapOrgToTenantId(raw),
        vehicle: String(raw.vehicle ?? raw.licensePlate ?? ''),
        history,
    };
}

function readDevices(): Device[] {
    const raw = localStorage.getItem(key);
    if (!raw) return demo;
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) throw new Error('Dữ liệu không hợp lệ');
    return data.map(normalizeDeviceRecord);
}

function readTenants(): Tenant[] {
    try {
        const data: unknown = JSON.parse(localStorage.getItem('sys_tenants') || '[]');
        return Array.isArray(data)
            ? data
                  .filter((t) => typeof t.id === 'string' && typeof t.name === 'string')
                  .map((t) => ({ id: t.id, name: t.name, code: typeof t.code === 'string' ? t.code : undefined }))
            : [];
    } catch {
        return [];
    }
}

interface AdminDevicesProps {
    embedded?: boolean;
}

export default function AdminDevices({ embedded = false }: AdminDevicesProps) {
    const { language, toggleLanguage } = useLanguage();
    const isEn = language === 'en';
    const formatStatusLabel = (s: Status): string => (isEn ? statusLabelsEn[s] || s : s);
    const [devices, setDevices] = useState<Device[]>(() => { try { return readDevices(); } catch { return []; } });
    const [tenants, setTenants] = useState<Tenant[]>(() => readTenants());
    const [error, setError] = useState(() => { try { readDevices(); return ''; } catch { return 'Không thể đọc dữ liệu thiết bị trên trình duyệt.'; } });
    const [notice, setNotice] = useState('');
    const [search, setSearch] = useState('');
    const [type, setType] = useState('ALL');
    const [status, setStatus] = useState('ALL');
    const [tenant, setTenant] = useState('ALL');
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState(blank);
    const [selected, setSelected] = useState<string | null>(null);
    const [linkTarget, setLinkTarget] = useState<string | null>(null);
    const [linkTenant, setLinkTenant] = useState('');
    const [linkVehicle, setLinkVehicle] = useState('');

    useEffect(() => {
        const syncAll = () => {
            setTenants(readTenants());
            try {
                setDevices(readDevices());
                setError('');
            } catch {
                // ignore
            }
        };

        const loadRemoteDevices = async () => {
            if (!hasRealCoreToken()) return;
            try {
                const res = await coreAdminService.getDevices();
                const fetched = res?.data || res;
                if (Array.isArray(fetched)) {
                    const normalized = fetched.map(normalizeDeviceRecord);
                    setDevices(normalized);
                    localStorage.setItem(key, JSON.stringify(normalized));
                }
            } catch (err: unknown) {
                setError(getErrorMessage(err, 'Không thể tải danh sách thiết bị từ máy chủ.'));
            }
        };

        syncAll();
        loadRemoteDevices();

        window.addEventListener(PLATFORM_SYNC_EVENT, syncAll);
        window.addEventListener(LEGACY_PLATFORM_SYNC_EVENT, syncAll);
        window.addEventListener('storage', syncAll);
        return () => {
            window.removeEventListener(PLATFORM_SYNC_EVENT, syncAll);
            window.removeEventListener(LEGACY_PLATFORM_SYNC_EVENT, syncAll);
            window.removeEventListener('storage', syncAll);
        };
    }, []);
    // tìm tên doanh nghiệp theo id
    const tenantName = (id: string) => {
        const tenant = tenants.find(item => item.id === id);
        if (tenant?.name) return tenant.name;
        if (id) return isEn ? `Enterprise ${id}` : `Doanh nghiệp ${id}`;
        return isEn ? 'Unlinked' : 'Chưa liên kết';
    };
    const selectedDevice = devices.find(d => d.id === selected);
    const searchText = search.trim().toLowerCase();
    // Tìm thiết bị theo IMEI, Serial Number hoặc biển số và áp dụng các bộ lọc.
    const filtered = devices.filter(device => {
        const matchesSearch = [device.imei, device.serial, device.vehicle]
            .some(value => (value ?? '').toLowerCase().includes(searchText));
        return matchesSearch &&
            (type === 'ALL' || device.type === type) &&
            (status === 'ALL' || device.status === status) &&
            (tenant === 'ALL' || device.tenantId === tenant);
    });

    const save = (next: Device[], message: string, audit: string) => {
        try {
            localStorage.setItem(key, JSON.stringify(next));
            setDevices(next);
            setError('');
            setNotice(message);
            recordAdminAction('THIẾT BỊ', audit);
            emitPlatformSync();
            return true;
        } catch {
            setError(
                isEn
                    ? 'Could not save device data in browser storage.'
                    : 'Không thể lưu dữ liệu thiết bị trên trình duyệt.'
            );
            return false;
        }
    };
// Kiểm tra IMEI, Serial Number và thêm thiết bị vào danh sách.
    const add = async (event: FormEvent) => {
        event.preventDefault();
        const imei = form.imei.trim();
        const serial = form.serial.trim();
        if (!/^\d{15}$/.test(imei)) {
            setError(isEn ? 'IMEI must be 15 digits.' : 'IMEI phải gồm 15 chữ số.');
            return;
        }
        if (!serial) {
            setError(isEn ? 'Please enter Serial Number.' : 'Vui lòng nhập Serial Number.');
            return;
        }
        if (devices.some(d => d.imei === imei || (d.serial ?? '').toLowerCase() === serial.toLowerCase())) {
            setError(
                isEn
                    ? 'IMEI or Serial Number already exists.'
                    : 'IMEI hoặc Serial Number đã tồn tại.'
            );
            return;
        }
        const entry: Device = { ...form, imei, serial, id: `device-${Date.now()}-${Math.random().toString(36).slice(2)}`, history: [{ time: new Date().toISOString(), detail: `Nhập thiết bị · trạng thái ${form.status}` }] };
        
        if (hasRealCoreToken()) {
            try {
                const createdRes = await coreAdminService.createDevice({
                    deviceCode: serial,
                    imei,
                    serialNumber: serial,
                    deviceType: form.type === 'DL GPS' ? 'GPS' : 'CAMERA',
                    inventoryStatus: LOCAL_TO_API_STATUS[form.status] || 'IN_STOCK',
                });
                const createdData = createdRes?.data || createdRes;
                if (createdData?.id) {
                    entry.id = String(createdData.id);
                }
            } catch (apiErr: unknown) {
                setError(
                    getErrorMessage(
                        apiErr,
                        isEn ? 'Failed to save device to server.' : 'Không thể lưu thiết bị lên hệ thống.'
                    )
                );
                return;
            }
        }

        if (
            save(
                [entry, ...devices],
                isEn ? 'Device added successfully.' : 'Đã thêm thiết bị.',
                `Thêm thiết bị ${serial}`
            )
        ) {
            setAdding(false);
            setForm(blank);
        }
    };
// Cập nhật trạng thái và ghi lại lịch sử thay đổi của thiết bị.
    const changeStatus = async (device: Device, next: Status) => {
        if (next === device.status) return;
        const detail = `Chuyển trạng thái: ${device.status} → ${next}`;
        if (hasRealCoreToken() && /^\d+$/.test(String(device.id))) {
            try {
                await coreAdminService.updateDevice(device.id, {
                    inventoryStatus: LOCAL_TO_API_STATUS[next] || 'IN_STOCK',
                });
            } catch (apiErr: unknown) {
                setError(
                    getErrorMessage(
                        apiErr,
                        isEn
                            ? 'Failed to update device status on server.'
                            : 'Không thể cập nhật trạng thái thiết bị trên hệ thống.'
                    )
                );
                return;
            }
        }
        save(
            devices.map(d =>
                d.id === device.id
                    ? { ...d, status: next, history: [{ time: new Date().toISOString(), detail }, ...(d.history || [])] }
                    : d
            ),
            isEn ? 'Device status updated.' : 'Đã cập nhật trạng thái.',
            `${device.serial}: ${detail}`
        );
    };
// Đồng bộ thông tin thiết bị GPS / Camera AI đã liên kết sang hồ sơ phương tiện (sys_vehicles)
    const syncDeviceToVehicleProfile = (
        prevDevice: Device,
        nextTenantId: string,
        nextVehiclePlate: string
    ) => {
        try {
            const rawVehicles = localStorage.getItem('sys_vehicles');
            if (!rawVehicles) return;
            const parsed = JSON.parse(rawVehicles);
            if (!Array.isArray(parsed)) return;

            const normalizePlate = (p: string) => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
            const prevPlateNorm = normalizePlate(prevDevice.vehicle || '');
            const nextPlateNorm = normalizePlate(nextVehiclePlate || '');
            const isGps = prevDevice.type === 'DL GPS';
            const today = new Date().toISOString().slice(0, 10);
            let changed = false;

            const updated = (parsed as Array<Record<string, unknown>>).map((v) => {
                const vPlateNorm = normalizePlate(String(v.plate || v.id || ''));
                const vTenant = String(v.tenantId || '');

                // Nếu thiết bị trước đây gắn ở xe khác và nay bị tháo/chuyển sang xe mới -> xóa slot cũ
                if (
                    prevPlateNorm &&
                    vPlateNorm === prevPlateNorm &&
                    (!prevDevice.tenantId || vTenant === prevDevice.tenantId) &&
                    (nextPlateNorm !== prevPlateNorm || nextTenantId !== prevDevice.tenantId)
                ) {
                    if (isGps && String(v.gpsSerial || '').toUpperCase() === prevDevice.serial.toUpperCase()) {
                        changed = true;
                        return { ...v, gpsSerial: '', gpsImei: '', gpsInstallDate: '', updatedAt: Date.now() };
                    }
                    if (!isGps && String(v.cameraSerial || '').toUpperCase() === prevDevice.serial.toUpperCase()) {
                        changed = true;
                        return { ...v, cameraSerial: '', cameraImei: '', cameraInstallDate: '', updatedAt: Date.now() };
                    }
                }

                // Gắn thiết bị mới vào đúng xe của doanh nghiệp (hỗ trợ đồng thời 1 GPS + 1 Camera AI)
                if (nextTenantId && nextPlateNorm && vPlateNorm === nextPlateNorm && vTenant === nextTenantId) {
                    changed = true;
                    if (isGps) {
                        return {
                            ...v,
                            gpsSerial: prevDevice.serial,
                            gpsImei: prevDevice.imei,
                            gpsInstallDate: prevDevice.received || today,
                            gpsOnline: true,
                            updatedAt: Date.now(),
                        };
                    }
                    return {
                        ...v,
                        cameraSerial: prevDevice.serial,
                        cameraImei: prevDevice.imei,
                        cameraInstallDate: prevDevice.received || today,
                        cameraOnline: true,
                        updatedAt: Date.now(),
                    };
                }

                return v;
            });

            if (changed) {
                localStorage.setItem('sys_vehicles', JSON.stringify(updated));
                window.dispatchEvent(new Event('drivelinker_fleet_sync'));
            }
        } catch {
            // ignore
        }
    };

// Liên kết hoặc tháo liên kết thiết bị với doanh nghiệp và phương tiện.
    const updateLink = async (event: FormEvent) => {
        event.preventDefault();
        const device = devices.find(d => d.id === linkTarget);
        if (!device) return;
        const vehicle = linkVehicle.trim().toUpperCase();
        if (vehicle && !linkTenant) {
            setError(
                isEn
                    ? 'Please select an enterprise before entering a vehicle plate.'
                    : 'Vui lòng chọn doanh nghiệp trước khi nhập phương tiện.'
            );
            return;
        }
        const matchedTenant = tenants.find(t => t.id === linkTenant);
        if (linkTenant && !matchedTenant) {
            setError(isEn ? 'Enterprise no longer exists.' : 'Doanh nghiệp không còn tồn tại.');
            return;
        }

        // IO_04: Cho phép mỗi xe gắn đồng thời 01 Camera AI và 01 thiết bị GPS, chỉ chặn trùng cùng loại thiết bị
        if (linkTenant && vehicle) {
            const normalizePlate = (p: string) => p.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
            const targetNormPlate = normalizePlate(vehicle);
            const sameTypeConflict = devices.find(
                (other) =>
                    other.id !== device.id &&
                    other.type === device.type &&
                    other.tenantId === linkTenant &&
                    normalizePlate(other.vehicle || '') === targetNormPlate
            );
            if (sameTypeConflict) {
                const label =
                    device.type === 'DL GPS'
                        ? isEn ? 'GPS tracker' : 'thiết bị GPS'
                        : isEn ? 'AI Camera' : 'Camera AI';
                setError(
                    isEn
                        ? `Vehicle ${vehicle} already has a linked ${label} (${sameTypeConflict.serial}). Unlink the existing device first.`
                        : `Xe ${vehicle} đã được liên kết ${label} (${sameTypeConflict.serial}). Vui lòng tháo thiết bị cùng loại trước khi gắn mới.`
                );
                return;
            }
        }

        const detail = linkTenant ? `Liên kết với ${tenantName(linkTenant)}${vehicle ? ` · xe ${vehicle}` : ''}` : 'Đã tháo liên kết doanh nghiệp và phương tiện';
        const nextStatus: Status = !linkTenant ? 'Tồn kho' : vehicle ? 'Đang sử dụng' : 'Đang lắp đặt';

        if (hasRealCoreToken() && /^\d+$/.test(String(device.id))) {
            try {
                const orgIdMatch = /^ORG_(\d+)$/.exec(linkTenant);
                const resolvedCode =
                    matchedTenant?.code ||
                    (linkTenant === 'COMPANY_A'
                        ? 'CTA2026'
                        : linkTenant === 'COMPANY_B'
                          ? 'CTB2026'
                          : linkTenant === 'COMPANY_C'
                            ? 'CTC2026'
                            : undefined);
                await coreAdminService.assignDevice(device.id, {
                    vehicleId: !linkTenant ? null : undefined,
                    organizationId: orgIdMatch ? Number(orgIdMatch[1]) : undefined,
                    companyCode: linkTenant ? resolvedCode : null,
                    licensePlate: linkTenant && vehicle ? vehicle : null,
                    note: detail,
                });
            } catch (apiErr: unknown) {
                setError(
                    getErrorMessage(
                        apiErr,
                        isEn
                            ? 'Could not sync device link to server.'
                            : 'Không thể đồng bộ liên kết thiết bị lên máy chủ.'
                    )
                );
                return;
            }
        }

        if (
            save(
                devices.map(d =>
                    d.id === device.id
                        ? { ...d, status: nextStatus, tenantId: linkTenant, vehicle, history: [{ time: new Date().toISOString(), detail }, ...(d.history || [])] }
                        : d
                ),
                isEn ? 'Device link updated.' : 'Đã cập nhật liên kết.',
                `${device.serial}: ${detail}`
            )
        ) {
            syncDeviceToVehicleProfile(device, linkTenant, vehicle);
            setLinkTarget(null);
        }
    };

    const content = (
        <div className={embedded ? 'w-full space-y-4 sm:space-y-5' : 'mx-auto max-w-7xl space-y-5'}>
            {!embedded ? (
                <>
                    <div className="flex items-center justify-between mb-4">
                        <Link to="/overview/admin" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-600 hover:text-sky-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600">
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" />{' '}
                            {isEn ? 'Back to Admin Portal' : 'Quay lại quản trị'}
                        </Link>
                        <button
                            type="button"
                            onClick={toggleLanguage}
                            className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:border-sky-300 hover:bg-sky-50/50 transition-colors shadow-xs cursor-pointer"
                            title={language === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
                        >
                            <Globe className="h-3.5 w-3.5 text-sky-500" />
                            <span>{language === 'vi' ? 'VI' : 'EN'}</span>
                        </button>
                    </div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">MENU &gt; <span className="text-sky-600">{isEn ? 'Cameras & GPS' : 'Camera & Định vị'}</span></p>
                    <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{isEn ? 'Cameras & GPS' : 'Camera & Định vị'}</h1>
                            <p className="mt-1.5 text-sm text-slate-500">{isEn ? 'Manage AI Camera and DL GPS device inventory.' : 'Quản lý kho Camera và DL GPS.'}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => { setAdding(true); setError(''); setNotice(''); }}
                            className="flex items-center gap-2 rounded-xl bg-[var(--dl-admin-primary)] px-4 py-2.5 text-xs font-bold text-white hover:bg-[var(--dl-admin-primary-hover)] shadow-xs shadow-sky-500/20 cursor-pointer active:scale-95 transition-all"
                        >
                            <Plus className="h-4 w-4" /> {isEn ? 'Add Device' : 'Thêm thiết bị'}
                        </button>
                    </div>
                </>
            ) : (
                <div className="flex items-center justify-end gap-4">
                    <button
                        type="button"
                        onClick={() => { setAdding(true); setError(''); setNotice(''); }}
                        className="h-9 px-4 rounded-xl bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer shadow-xs shadow-sky-500/20 active:scale-95"
                    >
                        <Plus className="h-3.5 w-3.5" /> {isEn ? 'Add Device' : 'Thêm thiết bị'}
                    </button>
                </div>
            )}

            {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

            <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
                {[
                    { keyId: 'TOTAL', label: isEn ? 'Total Devices' : 'Tổng thiết bị', count: devices.length, icon: Package, tone: 'sky' },
                    ...summaryStatuses.map((s) => ({
                        keyId: s,
                        label: formatStatusLabel(s),
                        count: devices.filter((d) =>
                            s === 'Lỗi/Bảo hành'
                                ? ['Lỗi', 'Bảo hành', 'Lỗi/Bảo hành'].includes(d.status)
                                : d.status === s
                        ).length,
                        icon: statusIcons[s],
                        tone:
                            s === 'Tồn kho'
                                ? 'indigo'
                                : s === 'Đang lắp đặt'
                                  ? 'amber'
                                  : s === 'Đang sử dụng'
                                    ? 'emerald'
                                    : 'rose',
                    })),
                ].map(({ keyId, label, count, icon: Icon, tone }) => {
                    const isAlert = tone === 'rose';
                    const badgeCls =
                        tone === 'sky'
                            ? 'bg-sky-50 text-sky-600 border-sky-100/80'
                            : tone === 'indigo'
                              ? 'bg-indigo-50 text-indigo-600 border-indigo-100/80'
                              : tone === 'amber'
                                ? 'bg-amber-50 text-amber-600 border-amber-100/80'
                                : tone === 'emerald'
                                  ? 'bg-emerald-50 text-emerald-600 border-emerald-100/80'
                                  : 'bg-rose-100/80 text-rose-600 border-rose-200/80';
                    return (
                        <div
                            key={keyId}
                            className={`rounded-2xl border bg-white p-4 sm:p-5 shadow-xs relative overflow-hidden flex flex-col justify-between ${
                                isAlert ? 'col-span-2 lg:col-span-1 border-rose-100' : 'border-slate-200/80'
                            }`}
                        >
                            {isAlert && (
                                <div className="absolute top-0 right-0 w-20 h-20 bg-rose-500/10 rounded-bl-full pointer-events-none" />
                            )}
                            <div className="flex items-start justify-between gap-2 relative z-10">
                                <span
                                    className={`text-[10px] font-bold uppercase tracking-wider ${
                                        isAlert ? 'text-rose-600' : 'text-slate-400'
                                    }`}
                                >
                                    {label}
                                </span>
                                <span className={`p-2 rounded-xl border shrink-0 ${badgeCls}`}>
                                    <Icon className="h-4 w-4 shrink-0" />
                                </span>
                            </div>
                            <p
                                className={`mt-2.5 text-2xl sm:text-3xl font-extrabold tabular-nums leading-none relative z-10 ${
                                    isAlert && count > 0 ? 'text-rose-600' : 'text-slate-900'
                                }`}
                            >
                                {count}
                            </p>
                        </div>
                    );
                })}
            </div>

            <section className="rounded-2xl border border-slate-200/80 bg-white shadow-xs overflow-hidden">
                <div className="border-b border-slate-100 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-base font-extrabold text-slate-900">{isEn ? 'Device Inventory' : 'Danh sách thiết bị'}</h2>
                            <p className="mt-0.5 text-xs text-slate-500">{filtered.length} / {devices.length} {isEn ? 'devices' : 'thiết bị'}</p>
                        </div>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <label className="relative">
                            <span className="sr-only">{isEn ? 'Search devices' : 'Tìm kiếm thiết bị'}</span>
                            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                            <input className={`${input} pl-9`} placeholder={isEn ? 'IMEI, serial or plate number' : 'IMEI, serial hoặc biển số'} value={search} onChange={e => setSearch(e.target.value)} />
                        </label>
                        <label>
                            <span className="sr-only">{isEn ? 'Device type' : 'Loại thiết bị'}</span>
                            <select className={input} value={type} onChange={e => setType(e.target.value)}>
                                <option value="ALL">{isEn ? 'All Types' : 'Tất cả loại'}</option>
                                <option value="Camera">Camera</option>
                                <option value="DL GPS">DL GPS</option>
                            </select>
                        </label>
                        <label>
                            <span className="sr-only">{isEn ? 'Status' : 'Trạng thái'}</span>
                            <select className={input} value={status} onChange={e => setStatus(e.target.value)}>
                                <option value="ALL">{isEn ? 'All Statuses' : 'Tất cả trạng thái'}</option>
                                {statuses.map(s => <option key={s} value={s}>{formatStatusLabel(s)}</option>)}
                                {devices.some(d => d.status === 'Lỗi/Bảo hành') && <option value="Lỗi/Bảo hành">{formatStatusLabel('Lỗi/Bảo hành')}</option>}
                            </select>
                        </label>
                        <label>
                            <span className="sr-only">{isEn ? 'Enterprise' : 'Doanh nghiệp'}</span>
                            <select className={input} value={tenant} onChange={e => setTenant(e.target.value)}>
                                <option value="ALL">{isEn ? 'All Enterprises' : 'Tất cả doanh nghiệp'}</option>
                                <option value="">{isEn ? 'Unlinked' : 'Chưa liên kết'}</option>
                                {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </label>
                    </div>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[1050px] text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                            <tr>
                                {(isEn
                                    ? ['Device', 'IMEI / Serial Number', 'Received Date', 'Status', 'Enterprise / Vehicle', 'Actions']
                                    : ['Thiết bị', 'IMEI / Serial Number', 'Ngày nhập', 'Trạng thái', 'Doanh nghiệp / Phương tiện', 'Thao tác']
                                ).map(h => <th key={h} className="px-5 py-4">{h}</th>)}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {filtered.map((d, idx) => (
                                <tr key={`dev-adm-${d.id}-${idx}`}>
                                    <td className="px-5 py-4 font-bold">{d.type}</td>
                                    <td className="px-5 py-4">
                                        <div>{d.imei}</div>
                                        <div className="mt-1 text-slate-500">{d.serial}</div>
                                    </td>
                                    <td className="px-5 py-4 whitespace-nowrap">{d.received ? d.received.split('-').reverse().join('/') : '—'}</td>
                                    <td className="px-5 py-4">
                                        <label>
                                            <span className="sr-only">{isEn ? `Status ${d.serial}` : `Trạng thái ${d.serial}`}</span>
                                            <select value={d.status} onChange={e => changeStatus(d, e.target.value as Status)} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm">
                                                {d.status === 'Lỗi/Bảo hành' && <option value="Lỗi/Bảo hành">{formatStatusLabel('Lỗi/Bảo hành')}</option>}
                                                {statuses.map(s => <option key={s} value={s}>{formatStatusLabel(s)}</option>)}
                                            </select>
                                        </label>
                                    </td>
                                    <td className="px-5 py-4">
                                        <div>{tenantName(d.tenantId)}</div>
                                        <div className="mt-1 text-slate-500">{d.vehicle || (isEn ? 'Not assigned to vehicle' : 'Chưa gắn phương tiện')}</div>
                                    </td>
                                    <td className="px-5 py-4">
                                        <div className="flex flex-col items-start gap-2">
                                            <button type="button" onClick={() => { setSelected(d.id); setError(''); }} className="font-semibold text-sky-600 hover:underline cursor-pointer">{isEn ? 'Details' : 'Chi tiết'}</button>
                                            <button type="button" onClick={() => { setLinkTarget(d.id); setLinkTenant(d.tenantId); setLinkVehicle(d.vehicle); setError(''); setNotice(''); }} className="font-semibold text-sky-600 hover:underline cursor-pointer">{isEn ? 'Link' : 'Liên kết'}</button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                            {!filtered.length && <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-500">{isEn ? 'No matching devices found.' : 'Không tìm thấy thiết bị phù hợp.'}</td></tr>}
                        </tbody>
                    </table>
                </div>
            </section>
            {adding && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={add} role="dialog" aria-modal="true" aria-labelledby="add-device-title" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
                        <div className="flex justify-between">
                            <h2 id="add-device-title" className="text-lg font-bold">{isEn ? 'Add Device' : 'Thêm thiết bị'}</h2>
                            <button type="button" aria-label={isEn ? 'Close' : 'Đóng'} onClick={() => { setAdding(false); setError(''); }}><X className="h-5 w-5" /></button>
                        </div>
                        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-semibold">IMEI<input required inputMode="numeric" maxLength={15} className={`${input} mt-1`} value={form.imei} onChange={e => setForm({ ...form, imei: e.target.value })} /></label>
                            <label className="text-sm font-semibold">Serial Number<input required className={`${input} mt-1`} value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} /></label>
                            <label className="text-sm font-semibold">{isEn ? 'Device Type' : 'Loại thiết bị'}<select className={`${input} mt-1`} value={form.type} onChange={e => setForm({ ...form, type: e.target.value as DeviceType })}><option value="Camera">Camera</option><option value="DL GPS">DL GPS</option></select></label>
                            <label className="text-sm font-semibold">
                                {isEn ? 'Received Date' : 'Ngày nhập'}
                                <span className="relative mt-1 block">
                                    <input required type="date" className={input} value={form.received} onChange={e => setForm({ ...form, received: e.target.value })} />
                                    <span aria-hidden="true" className={`pointer-events-none absolute inset-y-px left-px right-10 flex items-center rounded-l-lg bg-white pl-3 text-sm font-normal ${form.received ? 'text-slate-700' : 'text-slate-400'}`}>
                                        {form.received ? form.received.split('-').reverse().join('/') : 'dd/mm/yyyy'}
                                    </span>
                                </span>
                            </label>
                            <label className="text-sm font-semibold">{isEn ? 'Status' : 'Trạng thái'}<select className={`${input} mt-1`} value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Status })}>{statuses.map(s => <option key={s} value={s}>{formatStatusLabel(s)}</option>)}</select></label>
                        </div>
                        <div className="mt-6 flex gap-3">
                            <button className="rounded-xl bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] px-4 py-2.5 text-xs font-bold text-white cursor-pointer shadow-xs">{isEn ? 'Save Device' : 'Lưu thiết bị'}</button>
                            <button type="button" className="rounded-lg border border-slate-300 px-4 py-2.5 cursor-pointer" onClick={() => { setAdding(false); setError(''); }}>{isEn ? 'Cancel' : 'Hủy'}</button>
                        </div>
                    </form>
                </div>
            )}
            {linkTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={updateLink} role="dialog" aria-modal="true" aria-labelledby="link-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
                        <h2 id="link-title" className="flex items-center gap-2 text-lg font-bold"><Link2 className="h-5 w-5 text-sky-600" /> {isEn ? 'Link Device' : 'Liên kết thiết bị'}</h2>
                        <p className="mt-2 text-sm text-slate-500">
                            {isEn
                                ? 'Select an enterprise and enter the vehicle license plate. Each vehicle supports 01 AI Camera + 01 GPS tracker simultaneously. Leave enterprise empty to unlink.'
                                : 'Chọn doanh nghiệp và nhập biển số. Mỗi xe có thể liên kết đồng thời 01 Camera AI và 01 thiết bị GPS. Để trống doanh nghiệp để tháo liên kết.'}
                        </p>
                        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
                        <div className="mt-5 space-y-4">
                            <label className="block text-sm font-semibold">{isEn ? 'Enterprise' : 'Doanh nghiệp'}<select className={`${input} mt-1`} value={linkTenant} onChange={e => { setLinkTenant(e.target.value); setLinkVehicle(''); }}><option value="">{isEn ? 'Unlinked' : 'Chưa liên kết'}</option>{tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                            <label className="block text-sm font-semibold">{isEn ? 'Vehicle License Plate' : 'Biển số phương tiện'}<input disabled={!linkTenant} className={`${input} mt-1 disabled:bg-slate-100`} value={linkVehicle} onChange={e => setLinkVehicle(e.target.value)} placeholder={isEn ? 'e.g. 29A-111.11' : 'Ví dụ: 29A-111.11'} /></label>
                        </div>
                        <div className="mt-6 flex gap-3">
                            <button className="rounded-xl bg-[var(--dl-admin-primary)] hover:bg-[var(--dl-admin-primary-hover)] px-4 py-2.5 text-xs font-bold text-white cursor-pointer shadow-xs">{isEn ? 'Save Link' : 'Lưu liên kết'}</button>
                            <button type="button" onClick={() => { setLinkTarget(null); setError(''); }} className="rounded-lg border border-slate-300 px-4 py-2.5 cursor-pointer">{isEn ? 'Cancel' : 'Hủy'}</button>
                        </div>
                    </form>
                </div>
            )}
            {selectedDevice && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <section role="dialog" aria-modal="true" aria-labelledby="detail-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
                        <div className="flex justify-between">
                            <h2 id="detail-title" className="text-lg font-bold">{isEn ? 'Device Details' : 'Chi tiết thiết bị'}</h2>
                            <button aria-label={isEn ? 'Close' : 'Đóng'} onClick={() => setSelected(null)}><X className="h-5 w-5" /></button>
                        </div>
                        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
                            {[
                                [isEn ? 'Type' : 'Loại', selectedDevice.type],
                                [isEn ? 'Status' : 'Trạng thái', formatStatusLabel(selectedDevice.status)],
                                ['IMEI', selectedDevice.imei],
                                ['Serial Number', selectedDevice.serial],
                                [isEn ? 'Received Date' : 'Ngày nhập', selectedDevice.received ? selectedDevice.received.split('-').reverse().join('/') : '—'],
                                [isEn ? 'Enterprise' : 'Doanh nghiệp', tenantName(selectedDevice.tenantId)],
                                [isEn ? 'Vehicle' : 'Phương tiện', selectedDevice.vehicle || (isEn ? 'Unlinked' : 'Chưa liên kết')]
                            ].map(([label, value]) => (
                                <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold break-words">{value}</dd></div>
                            ))}
                        </dl>
                        <h3 className="mt-7 flex items-center gap-2 font-bold"><History className="h-4 w-4 text-sky-600" /> {isEn ? 'Change History' : 'Lịch sử thay đổi'}</h3>
                        <ul className="mt-3 space-y-3">
                            {(selectedDevice.history || []).map((entry, i) => (
                                <li key={i} className="rounded-lg bg-slate-50 p-3 text-sm">
                                    <p>{entry.detail}</p>
                                    <p className="mt-1 text-xs text-slate-500">{new Date(entry.time).toLocaleString(isEn ? 'en-US' : 'vi-VN')}</p>
                                </li>
                            ))}
                        </ul>
                    </section>
                </div>
            )}
        </div>
    );

    if (embedded) return content;

    return <main className="p-5 sm:p-8">{content}</main>;
}
