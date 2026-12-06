import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleAlert, MapPin, Package, Search, Plus, History, Warehouse, Wrench, X, Link2, ArrowLeft, Globe } from 'lucide-react';
import { Link } from 'react-router-dom';
import { recordAdminAction } from './adminAudit';
import { useLanguage } from '../../context/languageStore';
import coreAdminService from '../../api/coreAdminService';
import { hasRealCoreToken } from '../../api/axiosClient';
import { getErrorMessage } from '../../utils/errorUtils';

type DeviceType = 'Camera' | 'DL GPS';
type Status = 'Tồn kho' | 'Đang lắp đặt' | 'Đang sử dụng' | 'Lỗi' | 'Bảo hành' | 'Lỗi/Bảo hành';
type Entry = { time: string; detail: string };
type Device = { id: string; imei: string; serial: string; type: DeviceType; received: string; status: Status; tenantId: string; vehicle: string; history: Entry[] };
type Tenant = { id: string; name: string; code?: string };
const key = 'sys_admin_inventory_demo_v1';
const PLATFORM_SYNC_EVENT_NAME = 'sys_platform_sync_v1';
const statuses: Status[] = ['Tồn kho', 'Đang lắp đặt', 'Đang sử dụng', 'Lỗi', 'Bảo hành'];
const summaryStatuses = ['Tồn kho', 'Đang lắp đặt', 'Đang sử dụng', 'Lỗi/Bảo hành'] as const;
const statusIcons: Record<(typeof summaryStatuses)[number], typeof Package> = {
    'Tồn kho': Warehouse,
    'Đang lắp đặt': Wrench,
    'Đang sử dụng': MapPin,
    'Lỗi/Bảo hành': CircleAlert,
};
const demo: Device[] = [
    { id: 'demo-1', imei: '356938035643809', serial: 'CAM-DL-001', type: 'Camera', received: '2026-10-15', status: 'Đang sử dụng', tenantId: 'COMPANY_A', vehicle: '29A-111.11', history: [{ time: '2026-10-16T09:00:00', detail: 'Đã liên kết với Demo CTY A · xe 29A-111.11' }] },
    { id: 'demo-2', imei: '356938035643817', serial: 'GPS-DL-002', type: 'DL GPS', received: '2026-11-01', status: 'Tồn kho', tenantId: '', vehicle: '', history: [{ time: '2026-11-01T09:00:00', detail: 'Nhập thiết bị vào kho' }] },
    { id: 'demo-3', imei: '356938035643825', serial: 'CAM-DL-003', type: 'Camera', received: '2026-11-05', status: 'Bảo hành', tenantId: 'COMPANY_B', vehicle: '43A-112.22', history: [{ time: '2026-11-10T09:00:00', detail: 'Chuyển thiết bị sang bảo hành' }] },
];
const input = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-red-500';
const blank = { imei: '', serial: '', type: 'Camera' as DeviceType, received: '', status: 'Tồn kho' as Status, tenantId: '', vehicle: '' };

const emitPlatformSync = (): void => {
    try {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(PLATFORM_SYNC_EVENT_NAME));
        }
    } catch {
        // ignore
    }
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

        window.addEventListener(PLATFORM_SYNC_EVENT_NAME, syncAll);
        window.addEventListener('storage', syncAll);
        return () => {
            window.removeEventListener(PLATFORM_SYNC_EVENT_NAME, syncAll);
            window.removeEventListener('storage', syncAll);
        };
    }, []);
    // tìm tên doanh nghiệp theo id
    const tenantName = (id: string) => {
        const tenant = tenants.find(item => item.id === id);
        return tenant?.name || (id ? `Doanh nghiệp ${id}` : 'Chưa liên kết');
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
            setError('Không thể lưu dữ liệu thiết bị trên trình duyệt.');
            return false;
        }
    };
// Kiểm tra IMEI, Serial Number và thêm thiết bị vào danh sách.
    const add = async (event: FormEvent) => {
        event.preventDefault();
        const imei = form.imei.trim();
        const serial = form.serial.trim();
        if (!/^\d{15}$/.test(imei)) {
            setError('IMEI phải gồm 15 chữ số.');
            return;
        }
        if (!serial) {
            setError('Vui lòng nhập Serial Number.');
            return;
        }
        if (devices.some(d => d.imei === imei || (d.serial ?? '').toLowerCase() === serial.toLowerCase())) {
            setError('IMEI hoặc Serial Number đã tồn tại.');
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
                setError(getErrorMessage(apiErr, 'Không thể lưu thiết bị lên hệ thống.'));
                return;
            }
        }

        if (save([entry, ...devices], 'Đã thêm thiết bị.', `Thêm thiết bị ${serial}`)) {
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
                setError(getErrorMessage(apiErr, 'Không thể cập nhật trạng thái thiết bị trên hệ thống.'));
                return;
            }
        }
        save(devices.map(d => d.id === device.id ? { ...d, status: next, history: [{ time: new Date().toISOString(), detail }, ...(d.history || [])] } : d), 'Đã cập nhật trạng thái.', `${device.serial}: ${detail}`);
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
        if (vehicle && !linkTenant) { setError('Vui lòng chọn doanh nghiệp trước khi nhập phương tiện.'); return; }
        const matchedTenant = tenants.find(t => t.id === linkTenant);
        if (linkTenant && !matchedTenant) { setError('Doanh nghiệp không còn tồn tại.'); return; }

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
                const label = device.type === 'DL GPS' ? 'thiết bị GPS' : 'Camera AI';
                setError(`Xe ${vehicle} đã được liên kết ${label} (${sameTypeConflict.serial}). Vui lòng tháo thiết bị cùng loại trước khi gắn mới.`);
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
                setError(getErrorMessage(apiErr, 'Không thể đồng bộ liên kết thiết bị lên máy chủ.'));
                return;
            }
        }

        if (save(devices.map(d => d.id === device.id ? { ...d, status: nextStatus, tenantId: linkTenant, vehicle, history: [{ time: new Date().toISOString(), detail }, ...(d.history || [])] } : d), 'Đã cập nhật liên kết.', `${device.serial}: ${detail}`)) {
            syncDeviceToVehicleProfile(device, linkTenant, vehicle);
            setLinkTarget(null);
        }
    };

    const content = (
        <div className={embedded ? 'w-full' : 'mx-auto max-w-7xl'}>
            {!embedded ? (
                <>
                    <div className="flex items-center justify-between mb-4">
                        <Link to="/overview/admin" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-slate-600 hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rose-600">
                            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Quay lại quản trị
                        </Link>
                        <button
                            type="button"
                            onClick={toggleLanguage}
                            className="min-h-11 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
                            title={language === 'vi' ? 'Chuyển sang Tiếng Anh' : 'Switch to Vietnamese'}
                        >
                            <Globe className="h-4 w-4 text-rose-600" />
                            <span>{language === 'vi' ? 'VI' : 'EN'}</span>
                        </button>
                    </div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Trang chủ / <span className="text-red-600">Camera & Định vị</span></p>
                    <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Camera & Định vị</h1>
                            <p className="mt-2 text-sm text-slate-500">Quản lý kho Camera và DL GPS.</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => { setAdding(true); setError(''); setNotice(''); }}
                            className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-bold text-white hover:bg-red-700 cursor-pointer"
                        >
                            <Plus className="h-4 w-4" /> Thêm thiết bị
                        </button>
                    </div>
                </>
            ) : (
                <div className="flex items-center justify-between gap-4">
                    <p className="text-xs text-slate-500">Quản lý kho thiết bị Camera và Định vị GPS</p>
                    <button
                        type="button"
                        onClick={() => { setAdding(true); setError(''); setNotice(''); }}
                        className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                    >
                        <Plus className="h-3.5 w-3.5" /> Thêm thiết bị
                    </button>
                </div>
            )}

            {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

            <div className="my-5 grid grid-cols-2 gap-3.5 lg:grid-cols-5">
                {[{ label: 'Tổng thiết bị', count: devices.length, icon: Package }, ...summaryStatuses.map(s => ({ label: s, count: devices.filter(d => s === 'Lỗi/Bảo hành' ? ['Lỗi', 'Bảo hành', 'Lỗi/Bảo hành'].includes(d.status) : d.status === s).length, icon: statusIcons[s] }))].map(({ label, count, icon: Icon }) => (
                    <div key={label} className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
                        <div className="flex justify-between gap-2 text-xs font-bold text-slate-500">
                            <span>{label}</span>
                            <Icon className="h-4 w-4 shrink-0 text-rose-500" />
                        </div>
                        <p className="mt-2.5 text-2xl font-bold text-slate-900 tabular-nums">{count}</p>
                    </div>
                ))}
            </div>

            <section className="rounded-xl border border-slate-200/90 bg-white shadow-2xs">
                <div className="border-b border-slate-100 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="text-base font-bold text-slate-900">Danh sách thiết bị</h2>
                            <p className="mt-0.5 text-xs text-slate-500">{filtered.length} / {devices.length} thiết bị</p>
                        </div>
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <label className="relative">
                            <span className="sr-only">Tìm kiếm thiết bị</span>
                            <Search className="absolute left-3 top-3 h-5 w-5 text-slate-400" />
                            <input className={`${input} pl-10`} placeholder="IMEI, serial hoặc biển số" value={search} onChange={e => setSearch(e.target.value)} />
                        </label>
                        <label>
                            <span className="sr-only">Loại thiết bị</span>
                            <select className={input} value={type} onChange={e => setType(e.target.value)}>
                                <option value="ALL">Tất cả loại</option>
                                <option>Camera</option>
                                <option>DL GPS</option>
                            </select>
                        </label>
                        <label>
                            <span className="sr-only">Trạng thái</span>
                            <select className={input} value={status} onChange={e => setStatus(e.target.value)}>
                                <option value="ALL">Tất cả trạng thái</option>
                                {statuses.map(s => <option key={s}>{s}</option>)}
                                {devices.some(d => d.status === 'Lỗi/Bảo hành') && <option value="Lỗi/Bảo hành">Lỗi / Bảo hành</option>}
                            </select>
                        </label>
                        <label>
                            <span className="sr-only">Doanh nghiệp</span>
                            <select className={input} value={tenant} onChange={e => setTenant(e.target.value)}>
                                <option value="ALL">Tất cả doanh nghiệp</option>
                                <option value="">Chưa liên kết</option>
                                {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </label>
                    </div>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[1050px] text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                            <tr>{['Thiết bị', 'IMEI / Serial Number', 'Ngày nhập', 'Trạng thái', 'Doanh nghiệp / Phương tiện', 'Thao tác'].map(h => <th key={h} className="px-5 py-4">{h}</th>)}</tr>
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
                                            <span className="sr-only">Trạng thái {d.serial}</span>
                                            <select value={d.status} onChange={e => changeStatus(d, e.target.value as Status)} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm">
                                                {d.status === 'Lỗi/Bảo hành' && <option value="Lỗi/Bảo hành">Lỗi / Bảo hành</option>}
                                                {statuses.map(s => <option key={s}>{s}</option>)}
                                            </select>
                                        </label>
                                    </td>
                                    <td className="px-5 py-4">
                                        <div>{tenantName(d.tenantId)}</div>
                                        <div className="mt-1 text-slate-500">{d.vehicle || 'Chưa gắn phương tiện'}</div>
                                    </td>
                                    <td className="px-5 py-4">
                                        <div className="flex flex-col items-start gap-2">
                                            <button type="button" onClick={() => { setSelected(d.id); setError(''); }} className="font-semibold text-rose-600 hover:underline cursor-pointer">Chi tiết</button>
                                            <button type="button" onClick={() => { setLinkTarget(d.id); setLinkTenant(d.tenantId); setLinkVehicle(d.vehicle); setError(''); setNotice(''); }} className="font-semibold text-rose-600 hover:underline cursor-pointer">Liên kết</button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                            {!filtered.length && <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-500">Không tìm thấy thiết bị phù hợp.</td></tr>}
                        </tbody>
                    </table>
                </div>
            </section>
            {adding && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={add} role="dialog" aria-modal="true" aria-labelledby="add-device-title" className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
                        <div className="flex justify-between">
                            <h2 id="add-device-title" className="text-lg font-bold">Thêm thiết bị</h2>
                            <button type="button" aria-label="Đóng" onClick={() => { setAdding(false); setError(''); }}><X className="h-5 w-5" /></button>
                        </div>
                        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-semibold">IMEI<input required inputMode="numeric" maxLength={15} className={`${input} mt-1`} value={form.imei} onChange={e => setForm({ ...form, imei: e.target.value })} /></label>
                            <label className="text-sm font-semibold">Serial Number<input required className={`${input} mt-1`} value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} /></label>
                            <label className="text-sm font-semibold">Loại thiết bị<select className={`${input} mt-1`} value={form.type} onChange={e => setForm({ ...form, type: e.target.value as DeviceType })}><option>Camera</option><option>DL GPS</option></select></label>
                            <label className="text-sm font-semibold">
                                Ngày nhập
                                <span className="relative mt-1 block">
                                    <input required type="date" className={input} value={form.received} onChange={e => setForm({ ...form, received: e.target.value })} />
                                    <span aria-hidden="true" className={`pointer-events-none absolute inset-y-px left-px right-10 flex items-center rounded-l-lg bg-white pl-3 text-sm font-normal ${form.received ? 'text-slate-700' : 'text-slate-400'}`}>
                                        {form.received ? form.received.split('-').reverse().join('/') : 'dd/mm/yyyy'}
                                    </span>
                                </span>
                            </label>
                            <label className="text-sm font-semibold">Trạng thái<select className={`${input} mt-1`} value={form.status} onChange={e => setForm({ ...form, status: e.target.value as Status })}>{statuses.map(s => <option key={s}>{s}</option>)}</select></label>
                        </div>
                        <div className="mt-6 flex gap-3">
                            <button className="rounded-lg bg-rose-600 px-4 py-2.5 font-bold text-white cursor-pointer">Lưu thiết bị</button>
                            <button type="button" className="rounded-lg border border-slate-300 px-4 py-2.5 cursor-pointer" onClick={() => { setAdding(false); setError(''); }}>Hủy</button>
                        </div>
                    </form>
                </div>
            )}
            {linkTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <form onSubmit={updateLink} role="dialog" aria-modal="true" aria-labelledby="link-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
                        <h2 id="link-title" className="flex items-center gap-2 text-lg font-bold"><Link2 className="h-5 w-5 text-rose-600" /> Liên kết thiết bị</h2>
                        <p className="mt-2 text-sm text-slate-500">Chọn doanh nghiệp và nhập biển số. Mỗi xe có thể liên kết đồng thời 01 Camera AI và 01 thiết bị GPS. Để trống doanh nghiệp để tháo liên kết.</p>
                        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
                        <div className="mt-5 space-y-4">
                            <label className="block text-sm font-semibold">Doanh nghiệp<select className={`${input} mt-1`} value={linkTenant} onChange={e => { setLinkTenant(e.target.value); setLinkVehicle(''); }}><option value="">Chưa liên kết</option>{tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                            <label className="block text-sm font-semibold">Biển số phương tiện mẫu<input disabled={!linkTenant} className={`${input} mt-1 disabled:bg-slate-100`} value={linkVehicle} onChange={e => setLinkVehicle(e.target.value)} placeholder="Ví dụ: 29A-111.11" /></label>
                        </div>
                        <div className="mt-6 flex gap-3">
                            <button className="rounded-lg bg-rose-600 px-4 py-2.5 font-bold text-white cursor-pointer">Lưu liên kết</button>
                            <button type="button" onClick={() => { setLinkTarget(null); setError(''); }} className="rounded-lg border border-slate-300 px-4 py-2.5 cursor-pointer">Hủy</button>
                        </div>
                    </form>
                </div>
            )}
            {selectedDevice && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
                    <section role="dialog" aria-modal="true" aria-labelledby="detail-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
                        <div className="flex justify-between">
                            <h2 id="detail-title" className="text-lg font-bold">Chi tiết thiết bị</h2>
                            <button aria-label="Đóng" onClick={() => setSelected(null)}><X className="h-5 w-5" /></button>
                        </div>
                        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
                            {[['Loại', selectedDevice.type], ['Trạng thái', selectedDevice.status], ['IMEI', selectedDevice.imei], ['Serial Number', selectedDevice.serial], ['Ngày nhập', selectedDevice.received ? selectedDevice.received.split('-').reverse().join('/') : '—'], ['Doanh nghiệp', tenantName(selectedDevice.tenantId)], ['Phương tiện', selectedDevice.vehicle || 'Chưa liên kết']].map(([label, value]) => (
                                <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold break-words">{value}</dd></div>
                            ))}
                        </dl>
                        <h3 className="mt-7 flex items-center gap-2 font-bold"><History className="h-4 w-4 text-rose-600" /> Lịch sử thay đổi</h3>
                        <ul className="mt-3 space-y-3">
                            {(selectedDevice.history || []).map((entry, i) => (
                                <li key={i} className="rounded-lg bg-slate-50 p-3 text-sm">
                                    <p>{entry.detail}</p>
                                    <p className="mt-1 text-xs text-slate-500">{new Date(entry.time).toLocaleString('vi-VN')}</p>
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
