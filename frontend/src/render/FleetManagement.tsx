/**
 * @file FleetManagement.tsx
 * @description Trang Quản lý & Theo dõi Đội xe (Fleet Tracking) hoàn chỉnh.
 * Hỗ trợ 6 trạng thái phương tiện, CRUD phương tiện, kiểm tra ràng buộc,
 * tích hợp bộ lọc, tìm kiếm và hỗ trợ song ngữ Tiếng Việt - English.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Truck, Search, Plus, RefreshCw, AlertTriangle, CheckCircle2,
  Clock, Wrench, ShieldAlert, Edit3, Trash2, Eye, X, Phone,
  ChevronRight, Car, Cpu, Radio, Camera
} from 'lucide-react';
import {
  vehicleService,
  matchesPlate,
  isUnassignedDriverLabel,
  subscribeFleetSync,
  type Vehicle,
  type VehicleStatus,
} from '../services/vehicleService';
import { useLanguage } from '../context/languageStore';
import coreAdminService from '../api/coreAdminService';
import axiosClient, { hasRealCoreToken, hasRealTenantToken } from '../api/axiosClient';
import { isManagerRole } from '../utils/roleUtils';
import { getErrorMessage } from '../utils/errorUtils';

interface AdminDevice {
  id: string;
  imei: string;
  serial: string;
  type: string;
  status?: string;
  tenantId?: string;
  vehicle?: string;
}

const DEFAULT_ADMIN_DEVICES: AdminDevice[] = [
  { id: 'demo-1', imei: '356938035643809', serial: 'CAM-DL-001', type: 'Camera', status: 'Tồn kho' },
  { id: 'demo-2', imei: '356938035643817', serial: 'GPS-DL-002', type: 'DL GPS', status: 'Tồn kho' },
  { id: 'demo-3', imei: '356938035643825', serial: 'CAM-DL-003', type: 'Camera', status: 'Tồn kho' },
  { id: 'demo-4', imei: '123456789076899', serial: '1234567893788248', type: 'Camera', status: 'Tồn kho' }
];

const normalizeAdminDevice = (rawInput: unknown): AdminDevice => {
  const d = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;
  const rawType = String(d.type ?? d.deviceType ?? 'Camera');
  const normalizedType =
    rawType === 'AI Camera'
      ? 'Camera'
      : rawType === 'GPS Tracker' || rawType.toUpperCase().includes('GPS')
        ? 'DL GPS'
        : rawType === 'CAMERA'
          ? 'Camera'
          : rawType;

  return {
    id: String(d.id ?? `dev-${Date.now()}`),
    imei: String(d.imei ?? ''),
    serial: String(d.serial ?? d.serialNumber ?? d.deviceCode ?? ''),
    type: normalizedType,
    status: typeof d.status === 'string' ? d.status : typeof d.inventoryStatus === 'string' ? d.inventoryStatus : undefined,
    tenantId: typeof d.tenantId === 'string' ? d.tenantId : undefined,
    vehicle: String(d.vehicle ?? d.licensePlate ?? ''),
  };
};

const readAdminDevices = (): AdminDevice[] => {
  if (hasRealTenantToken()) {
    return [];
  }
  try {
    const raw = localStorage.getItem('sys_admin_inventory_demo_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(normalizeAdminDevice);
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_ADMIN_DEVICES;
};

export default function FleetManagement() {
  const { t, language } = useLanguage();
  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const userRole = localStorage.getItem('userRole') || 'TENANT_STAFF';
  const isManager = isManagerRole(userRole);

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const pendingReload = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<VehicleStatus | 'ALL'>('ALL');
  const [refreshToast, setRefreshToast] = useState<{ show: boolean; msg: string; type: 'success' | 'error' } | null>(null);

  const formatSeatPayload = (rawPayload?: string): string => {
    const clean = String(rawPayload || '').trim();
    if (!clean) return language === 'vi' ? '5 Chỗ' : '5 Seats';
    if (language === 'en') {
      const seatMatch = clean.match(/^(\d+)\s*chỗ(\s*ngồi)?$/i);
      if (seatMatch) return `${seatMatch[1]} Seats`;
      return clean
        .replace(/\bchỗ\s*ngồi\b/gi, 'Seats')
        .replace(/\bchỗ\b/gi, 'Seats')
        .replace(/\btấn\b/gi, 'Tons');
    }
    return clean;
  };

  // Modals state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [viewingVehicle, setViewingVehicle] = useState<Vehicle | null>(null);
  const [deletingVehicle, setDeletingVehicle] = useState<Vehicle | null>(null);
  const [inspectingVehicle, setInspectingVehicle] = useState<Vehicle | null>(null);
  const [completingVehicle, setCompletingVehicle] = useState<Vehicle | null>(null);

  // Form state for Add / Edit
  const [formData, setFormData] = useState({
    plate: '',
    brand: '',
    model: '',
    year: '' as unknown as number,
    payload: '',
    status: 'AVAILABLE' as VehicleStatus,
    driver: '',
    driverPhone: '',
    notes: '',
    // Thiết bị Định vị GPS & Camera AI DMS gắn với xe
    gpsImei: '',
    gpsSerial: '',
    gpsInstallDate: '',
    cameraImei: '',
    cameraSerial: '',
    cameraInstallDate: '',
    firstImageReceivedAt: '',
  });
  const [formError, setFormError] = useState<string>('');

  // Danh sách thiết bị đồng bộ từ trang Quản trị Admin (AdminDevices)
  const [adminDevices, setAdminDevices] = useState<AdminDevice[]>(() => readAdminDevices());

  useEffect(() => {
    const syncDevices = () => {
      if (!hasRealTenantToken()) {
        setAdminDevices(readAdminDevices());
      }
    };

    const fetchRemoteDevices = async () => {
      // FE-H4: Khi dùng JWT Tenant thật, lấy danh sách thiết bị đúng quyền doanh nghiệp qua /vehicles/devices
      if (hasRealTenantToken()) {
        try {
          const res = await axiosClient.get('/vehicles/devices');
          const fetched = res.data?.data || res.data;
          if (Array.isArray(fetched)) {
            setAdminDevices(fetched.map(normalizeAdminDevice));
            return;
          }
        } catch (err) {
          console.warn('Không thể tải danh sách thiết bị doanh nghiệp:', err);
        }
      }
      if (!hasRealCoreToken()) return;
      try {
        const res = await coreAdminService.getDevices();
        const fetched = res?.data || res;
        if (Array.isArray(fetched)) {
          const normalized = fetched.map(normalizeAdminDevice);
          setAdminDevices(normalized);
          localStorage.setItem('sys_admin_inventory_demo_v1', JSON.stringify(normalized));
        }
      } catch {
        // ignore
      }
    };

    fetchRemoteDevices();
    window.addEventListener('sys_platform_sync_v1', syncDevices);
    window.addEventListener('storage', syncDevices);
    return () => {
      window.removeEventListener('sys_platform_sync_v1', syncDevices);
      window.removeEventListener('storage', syncDevices);
    };
  }, [tenantId]);

  // Danh sách thiết bị GPS từ Admin
  const gpsDeviceOptions = useMemo(() => {
    return adminDevices.filter(d => {
      const tUpper = (d.type ?? '').toUpperCase();
      const sUpper = (d.serial ?? '').toUpperCase();
      return d.type === 'DL GPS' || d.type === 'GPS Tracker' || tUpper.includes('GPS') || sUpper.startsWith('GPS');
    });
  }, [adminDevices]);

  // Danh sách thiết bị Camera AI từ Admin
  const cameraDeviceOptions = useMemo(() => {
    return adminDevices.filter(d => {
      const tUpper = (d.type ?? '').toUpperCase();
      const sUpper = (d.serial ?? '').toUpperCase();
      return (
        d.type === 'Camera' ||
        d.type === 'AI Camera' ||
        tUpper.includes('CAM') ||
        sUpper.startsWith('CAM') ||
        (d.type !== 'DL GPS' && !tUpper.includes('GPS'))
      );
    });
  }, [adminDevices]);

  // Tập hợp các Serial GPS đã được lắp đặt trên xe khác (để ẩn đi tránh trùng lặp)
  const usedGpsSerials = useMemo(() => {
    const used = new Set<string>();
    vehicles.forEach(v => {
      // Bỏ qua xe hiện tại đang được chỉnh sửa để xe này vẫn thấy và giữ lại serial của mình
      if (editingVehicle && (v.id === editingVehicle.id || (v.plate ?? '').toUpperCase() === (editingVehicle.plate ?? '').toUpperCase())) {
        return;
      }
      if (v.gpsSerial && v.gpsSerial.trim()) {
        used.add(v.gpsSerial.trim().toUpperCase());
      }
    });

    // Kiểm tra thêm nếu thiết bị trong kho Admin đã được liên kết với xe khác
    adminDevices.forEach(d => {
      if (d.vehicle && d.vehicle.trim()) {
        if (editingVehicle && d.vehicle.trim().toUpperCase() === (editingVehicle.plate ?? '').toUpperCase()) {
          return;
        }
        if (d.serial && d.serial.trim()) {
          used.add(d.serial.trim().toUpperCase());
        }
      }
    });

    return used;
  }, [vehicles, editingVehicle, adminDevices]);

  // Tập hợp các Serial Camera AI đã được lắp đặt trên xe khác (để ẩn đi tránh trùng lặp)
  const usedCameraSerials = useMemo(() => {
    const used = new Set<string>();
    vehicles.forEach(v => {
      if (editingVehicle && (v.id === editingVehicle.id || (v.plate ?? '').toUpperCase() === (editingVehicle.plate ?? '').toUpperCase())) {
        return;
      }
      if (v.cameraSerial && v.cameraSerial.trim()) {
        used.add(v.cameraSerial.trim().toUpperCase());
      }
    });

    adminDevices.forEach(d => {
      if (d.vehicle && d.vehicle.trim()) {
        if (editingVehicle && d.vehicle.trim().toUpperCase() === (editingVehicle.plate ?? '').toUpperCase()) {
          return;
        }
        if (d.serial && d.serial.trim()) {
          used.add(d.serial.trim().toUpperCase());
        }
      }
    });

    return used;
  }, [vehicles, editingVehicle, adminDevices]);

  // Danh sách các thiết bị GPS khả dụng: Lọc bỏ thiết bị đã lắp trên xe khác
  const activeGpsOptions = useMemo(() => {
    // Chỉ lấy các thiết bị chưa bị xe khác dùng
    const list = gpsDeviceOptions.filter(d => {
      const serial = (d.serial ?? '').trim().toUpperCase();
      return Boolean(serial) && !usedGpsSerials.has(serial);
    });

    // Đảm bảo serial hiện tại của xe đang sửa luôn có trong danh sách
    if (formData.gpsSerial && !list.some(d => (d.serial ?? '').toUpperCase() === formData.gpsSerial.toUpperCase())) {
      list.unshift({
        id: `curr-gps-${formData.gpsSerial}`,
        serial: formData.gpsSerial,
        imei: formData.gpsImei || '',
        type: 'DL GPS'
      });
    }
    return list;
  }, [gpsDeviceOptions, usedGpsSerials, formData.gpsSerial, formData.gpsImei]);

  // Danh sách các thiết bị Camera AI khả dụng: Lọc bỏ thiết bị đã lắp trên xe khác
  const activeCameraOptions = useMemo(() => {
    const list = cameraDeviceOptions.filter(d => {
      const serial = (d.serial ?? '').trim().toUpperCase();
      return Boolean(serial) && !usedCameraSerials.has(serial);
    });

    if (formData.cameraSerial && !list.some(d => (d.serial ?? '').toUpperCase() === formData.cameraSerial.toUpperCase())) {
      list.unshift({
        id: `curr-cam-${formData.cameraSerial}`,
        serial: formData.cameraSerial,
        imei: formData.cameraImei || '',
        type: 'Camera'
      });
    }
    return list;
  }, [cameraDeviceOptions, usedCameraSerials, formData.cameraSerial, formData.cameraImei]);

  // Tự động đồng bộ IMEI tương ứng khi chọn Serial định vị
  const handleSelectGpsSerial = (selectedSerial: string) => {
    if (!selectedSerial) {
      setFormData(prev => ({ ...prev, gpsSerial: '', gpsImei: '' }));
      return;
    }
    const matched = adminDevices.find(d => d.serial === selectedSerial);
    setFormData(prev => ({
      ...prev,
      gpsSerial: selectedSerial,
      gpsImei: matched ? matched.imei : (prev.gpsSerial === selectedSerial ? prev.gpsImei : '')
    }));
  };

  // Tự động đồng bộ IMEI tương ứng khi chọn Serial Camera AI
  const handleSelectCameraSerial = (selectedSerial: string) => {
    if (!selectedSerial) {
      setFormData(prev => ({ ...prev, cameraSerial: '', cameraImei: '' }));
      return;
    }
    const matched = adminDevices.find(d => d.serial === selectedSerial);
    setFormData(prev => ({
      ...prev,
      cameraSerial: selectedSerial,
      cameraImei: matched ? matched.imei : (prev.cameraSerial === selectedSerial ? prev.cameraImei : '')
    }));
  };

  const loadVehicles = useCallback(async (forceSync = false) => {
    if (pendingReload.current !== null) {
      clearTimeout(pendingReload.current);
      pendingReload.current = null;
    }
    setLoading(true);
    try {
      const data = await vehicleService.getFleetList(tenantId, undefined, forceSync);
      setVehicles(data);
    } catch (err: unknown) {
      console.error('Lỗi khi tải danh sách xe:', err);
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  // Xử lý sự kiện nhấn nút Làm mới dữ liệu: đồng bộ dữ liệu thực tế từ backend/hợp đồng và cập nhật state
  const handleRefresh = async () => {
    setLoading(true);
    try {
      await vehicleService.syncWithBackend(tenantId, true);
      const data = await vehicleService.getFleetList(tenantId, undefined, false);
      setVehicles(data);
      setRefreshToast({
        show: true,
        msg: language === 'vi' ? 'Đã làm mới danh sách đội xe thành công' : 'Fleet list refreshed successfully',
        type: 'success'
      });
      setTimeout(() => setRefreshToast(null), 3000);
    } catch (err: unknown) {
      console.error('Lỗi khi làm mới đội xe:', err);
      setRefreshToast({
        show: true,
        msg: language === 'vi' ? 'Lỗi khi làm mới dữ liệu đội xe' : 'Failed to refresh fleet list',
        type: 'error'
      });
      setTimeout(() => setRefreshToast(null), 3000);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void loadVehicles();
    }, 0);

    // Lắng nghe sự kiện cập nhật dữ liệu từ các tab hoặc component khác
    const handleStorageUpdate = () => {
      // Một thao tác có thể phát cả hai sự kiện; chỉ đọc storage một lần.
      if (pendingReload.current === null) {
        pendingReload.current = setTimeout(() => {
          pendingReload.current = null;
          void loadVehicles(true);
        }, 0);
      }
    };
    window.addEventListener('storage', handleStorageUpdate);
    const unsubscribeFleet = subscribeFleetSync(() => handleStorageUpdate());

    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('storage', handleStorageUpdate);
      unsubscribeFleet();
      if (pendingReload.current !== null) {
        clearTimeout(pendingReload.current);
        pendingReload.current = null;
      }
    };
  }, [loadVehicles]);

  // Đếm các trạng thái trong một lượt duyệt danh sách.
  const stats = useMemo(() => {
    const counts = {
      total: vehicles.length,
      available: 0,
      rented: 0,
      reserved: 0,
      maintenance: 0,
      pendingInspection: 0,
      inactive: 0,
    };
    for (const vehicle of vehicles) {
      switch (vehicle.status) {
        case 'AVAILABLE': counts.available++; break;
        case 'RENTED': counts.rented++; break;
        case 'RESERVED': counts.reserved++; break;
        case 'MAINTENANCE': counts.maintenance++; break;
        case 'PENDING_INSPECTION': counts.pendingInspection++; break;
        case 'INACTIVE': counts.inactive++; break;
      }
    }
    return counts;
  }, [vehicles]);

  // Lọc danh sách xe theo biển số và trạng thái được chọn.
  const filteredVehicles = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    return vehicles.filter(v => {
      const matchStatus = selectedStatus === 'ALL' || v.status === selectedStatus;
      const matchSearch = !q || matchesPlate(v.plate, q);
      return matchStatus && matchSearch;
    });
  }, [vehicles, selectedStatus, searchTerm]);

  // Mở modal thêm xe (để trống hoàn toàn các trường thông tin cơ bản để người dùng nhập mới)
  const handleOpenAddModal = () => {
    setEditingVehicle(null);
    const todayStr = new Date().toISOString().split('T')[0];
    setFormData({
      plate: '',
      brand: '',
      model: '',
      year: '' as unknown as number,
      payload: '',
      status: 'AVAILABLE',
      driver: '',
      driverPhone: '',
      notes: '',
      gpsImei: '',
      gpsSerial: '',
      gpsInstallDate: todayStr,
      cameraImei: '',
      cameraSerial: '',
      cameraInstallDate: todayStr,
      firstImageReceivedAt: '',
    });
    setFormError('');
    setIsModalOpen(true);
  };

  // Mở modal sửa xe
  const handleOpenEditModal = (vehicle: Vehicle) => {
    setEditingVehicle(vehicle);

    // Tự động tìm IMEI tương ứng từ Serial nếu IMEI trên xe chưa có
    let initialGpsImei = vehicle.gpsImei || '';
    if (!initialGpsImei && vehicle.gpsSerial) {
      const foundGps = adminDevices.find(d => d.serial === vehicle.gpsSerial);
      if (foundGps) initialGpsImei = foundGps.imei;
    }

    let initialCameraImei = vehicle.cameraImei || '';
    if (!initialCameraImei && vehicle.cameraSerial) {
      const foundCam = adminDevices.find(d => d.serial === vehicle.cameraSerial);
      if (foundCam) initialCameraImei = foundCam.imei;
    }

    setFormData({
      plate: vehicle.plate,
      brand: vehicle.brand,
      model: vehicle.model,
      year: vehicle.year,
      payload: vehicle.payload,
      status: vehicle.status,
      driver: isUnassignedDriverLabel(vehicle.driver) ? '' : (vehicle.driver || ''),
      // Chuẩn hóa số điện thoại cũ trước khi đưa vào biểu mẫu chỉnh sửa.
      driverPhone: (vehicle.driverPhone || '').replace(/\D/g, ''),
      notes: vehicle.notes || '',
      gpsImei: initialGpsImei,
      gpsSerial: vehicle.gpsSerial || '',
      gpsInstallDate: vehicle.gpsInstallDate || '',
      cameraImei: initialCameraImei,
      cameraSerial: vehicle.cameraSerial || '',
      cameraInstallDate: vehicle.cameraInstallDate || '',
      firstImageReceivedAt: vehicle.firstImageReceivedAt || '',
    });
    setFormError('');
    setIsModalOpen(true);
  };

  /**
   * Phương thức: handleSubmitForm
   * Mục đích: Xử lý lưu dữ liệu Form cho cả 2 luồng: Thêm mới (Create) và Cập nhật (Edit) phương tiện.
   * 
   * Cơ chế phân quyền (RBAC):
   * - Quản lý (isManager = true): Có toàn quyền chỉnh sửa tất cả thông số, bao gồm cả thiết bị phần cứng GPS & Camera.
   * - Nhân viên (Staff - isManager = false): Được phép cập nhật tình trạng thuê xe (AVAILABLE, RENTED, RESERVED, v.v.),
   *   tài xế, số điện thoại và ghi chú vận hành. Tuy nhiên, toàn bộ thông số phần cứng GPS & Camera được bảo toàn 100%
   *   từ dữ liệu gốc của xe (editingVehicle), ngăn chặn tuyệt đối việc can thiệp hoặc thay đổi trái phép.
   * 
   * Chi tiết luồng xử lý và các điều kiện ràng buộc:
   * 1. Bước 1 - Kiểm tra Biển số xe: Biển số là trường định danh bắt buộc, không được để trống hoặc chỉ chứa khoảng trắng.
   * 2. Bước 2 - Kiểm tra Số điện thoại tài xế (nếu có nhập): Phải tuân theo định dạng 10 chữ số và bắt đầu bằng số 0.
   * 3. Bước 3 - Phân luồng nghiệp vụ:
   *    - Trường hợp Cập nhật (editingVehicle !== null):
   *      + Nếu là Staff: Giữ nguyên tuyệt đối các trường gpsImei, gpsSerial, gpsInstallDate, cameraImei, cameraSerial,
   *        cameraInstallDate và firstImageReceivedAt của xe gốc.
   *      + Nếu là Manager: Cho phép cập nhật cả thông số thiết bị phần cứng theo biểu mẫu đã chọn.
   *      + Gọi `vehicleService.updateVehicle` để đồng bộ dữ liệu.
   *    - Trường hợp Thêm mới (editingVehicle === null):
   *      + Chỉ Manager mới có quyền tạo phương tiện mới vào đội xe.
   *      + Khởi tạo phương tiện với `firstImageReceivedAt = ''` (rỗng) vì xe mới tạo chưa lắp đặt xong thiết bị.
   *      + Gọi `vehicleService.createVehicle` để lưu mới.
   * 4. Bước 4 - Hoàn tất: Đóng modal, xóa thông báo lỗi và tải lại danh sách đội xe để cập nhật giao diện người dùng.
   */
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.plate.trim()) {
      setFormError('Vui lòng nhập biển số xe.');
      return;
    }
    // Số điện thoại là tùy chọn; nếu có, phải gồm 10 chữ số và bắt đầu bằng 0.
    if (formData.driverPhone && !/^0\d{9}$/.test(formData.driverPhone)) {
      setFormError(language === 'vi'
        ? 'Số điện thoại tài xế phải gồm 10 chữ số và bắt đầu bằng số 0.'
        : 'The driver phone number must contain 10 digits and start with 0.');
      return;
    }

    try {
      if (editingVehicle) {
        // Bảo toàn tuyệt đối mốc thời gian nhận hình ảnh đầu tiên đã ghi nhận từ trước
        const preservedFirstImage = editingVehicle.firstImageReceivedAt || formData.firstImageReceivedAt || '';

        // Phân quyền RBAC bảo vệ thiết bị phần cứng:
        // Nhân viên chỉ được thay đổi trạng thái xe và thông tin cơ bản; phần cứng GPS & Camera được bảo toàn nguyên gốc.
        const hardwareFields = !isManager
          ? {
              gpsImei: editingVehicle.gpsImei,
              gpsSerial: editingVehicle.gpsSerial,
              gpsInstallDate: editingVehicle.gpsInstallDate,
              cameraImei: editingVehicle.cameraImei,
              cameraSerial: editingVehicle.cameraSerial,
              cameraInstallDate: editingVehicle.cameraInstallDate,
              firstImageReceivedAt: editingVehicle.firstImageReceivedAt || '',
            }
          : {
              gpsImei: formData.gpsImei,
              gpsSerial: formData.gpsSerial,
              gpsInstallDate: formData.gpsInstallDate,
              cameraImei: formData.cameraImei,
              cameraSerial: formData.cameraSerial,
              cameraInstallDate: formData.cameraInstallDate,
              firstImageReceivedAt: preservedFirstImage,
            };

        await vehicleService.updateVehicle(tenantId, editingVehicle.id, {
          ...formData,
          year: Number(formData.year) || new Date().getFullYear(),
          ...hardwareFields,
        });
      } else {
        if (!isManager) {
          throw new Error('Chỉ Quản lý (Manager) mới có quyền tạo mới phương tiện vào đội xe.');
        }
        await vehicleService.createVehicle(tenantId, {
          ...formData,
          year: Number(formData.year) || new Date().getFullYear(),
          firstImageReceivedAt: '', // Khi tạo mới chưa có ảnh, sẽ tính khi lắp đặt xong và chụp về
        });
      }
      setIsModalOpen(false);
      await loadVehicles(true);
    } catch (err: unknown) {
      setFormError(getErrorMessage(err, 'Lỗi khi lưu phương tiện.'));
    }
  };

  // Xóa phương tiện
  const handleConfirmDelete = async () => {
    if (!deletingVehicle) return;
    try {
      await vehicleService.deleteVehicle(tenantId, deletingVehicle.id);
      setDeletingVehicle(null);
      await loadVehicles();
    } catch (err: unknown) {
      alert(getErrorMessage(err, 'Lỗi khi xóa phương tiện.'));
    }
  };

  // Xử lý kiểm tra nghiệm thu (từ PENDING_INSPECTION sang AVAILABLE hoặc MAINTENANCE)
  const handleConfirmInspection = async (targetStatus: 'AVAILABLE' | 'MAINTENANCE') => {
    if (!inspectingVehicle) return;
    try {
      await vehicleService.updateVehicleStatus(
        tenantId,
        inspectingVehicle.id,
        targetStatus,
        targetStatus === 'AVAILABLE'
          ? 'Nghiệm thu đạt chuẩn - sẵn sàng cho thuê tiếp'
          : 'Phát hiện hư hỏng sau chuyến đi - chuyển xưởng sửa chữa'
      );
      setInspectingVehicle(null);
      await loadVehicles();
    } catch (err: unknown) {
      alert(getErrorMessage(err, 'Lỗi khi nghiệm thu phương tiện.'));
    }
  };

  // Xử lý hoàn tất bảo dưỡng xe (từ MAINTENANCE sang AVAILABLE)
  const handleConfirmCompleteMaintenance = async () => {
    if (!completingVehicle) return;
    try {
      await vehicleService.updateVehicleStatus(
        tenantId,
        completingVehicle.id,
        'AVAILABLE',
        'Hoàn thành bảo dưỡng - sẵn sàng bàn giao đón khách'
      );
      setCompletingVehicle(null);
      await loadVehicles();
    } catch (err: unknown) {
      alert(getErrorMessage(err, 'Lỗi khi cập nhật trạng thái.'));
    }
  };

  // Badge màu sắc cho từng trạng thái
  const renderStatusBadge = (status: VehicleStatus) => {
    switch (status) {
      case 'AVAILABLE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            {t('fleet.statusAvailable')}
          </span>
        );
      case 'RENTED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
            {t('fleet.statusRented')}
          </span>
        );
      case 'RESERVED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
            <Clock className="w-3.5 h-3.5 text-indigo-500" />
            {t('fleet.statusReserved')}
          </span>
        );
      case 'MAINTENANCE':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200">
            <Wrench className="w-3.5 h-3.5 text-amber-500" />
            {t('fleet.statusMaintenance')}
          </span>
        );
      case 'PENDING_INSPECTION':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 animate-pulse">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
            {t('fleet.statusPendingInspection')}
          </span>
        );
      case 'INACTIVE':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            {t('fleet.statusInactive')}
          </span>
        );
    }
  };

  return (
    <div className="flex-1 overflow-auto bg-[var(--dl-page-bg)] p-6 space-y-6 font-sans">
      {/* 1. HEADER & ACTIONS */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
            <span>{t('common.menu')}</span>
            <ChevronRight className="w-3 h-3 mx-2" />
            <span className="text-sky-600">{t('nav.fleet')}</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Truck className="w-7 h-7 text-sky-600" />
            {t('fleet.title')}
          </h2>
          <p className="text-xs text-slate-500 mt-1">{t('fleet.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-500 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? (language === 'vi' ? 'Đang đồng bộ...' : 'Syncing...') : t('common.refresh')}</span>
          </button>

          {isManager && (
            <button
              onClick={handleOpenAddModal}
              className="bg-gradient-to-r from-[var(--dl-fleet-btn-from)] to-[var(--dl-fleet-btn-to)] hover:brightness-95 text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 shadow-md shadow-sky-500/20 transition active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t('fleet.addVehicle')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. STATS KPI CARDS (6 Trạng thái) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {/* KPI 1: TẤT CẢ */}
        <div
          onClick={() => setSelectedStatus('ALL')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'ALL'
              ? 'bg-[var(--dl-fleet-tab-all-bg)] text-white border-[var(--dl-fleet-tab-all-bg)] shadow-md ring-2 ring-slate-400'
              : 'bg-white hover:border-slate-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'ALL' ? 'text-slate-200' : 'text-slate-500'}`}>
              {t('fleet.kpiTotal')}
            </span>
            <Car className={`w-4 h-4 ${selectedStatus === 'ALL' ? 'text-white' : 'text-slate-400'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'ALL' ? 'text-white' : 'text-slate-900'}`}>
            {stats.total}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'ALL' ? 'text-slate-300' : 'text-slate-400'}`}>
            {t('common.all')}
          </p>
        </div>

        {/* KPI 2: SẴN SÀNG CHO THUÊ */}
        <div
          onClick={() => setSelectedStatus('AVAILABLE')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'AVAILABLE'
              ? 'bg-[var(--dl-fleet-tab-available-bg)] text-white border-[var(--dl-fleet-tab-available-bg)] shadow-md shadow-emerald-600/20 ring-2 ring-emerald-300'
              : 'bg-white hover:border-emerald-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'AVAILABLE' ? 'text-white' : 'text-emerald-600'}`}>
              {t('fleet.kpiAvailable')}
            </span>
            <CheckCircle2 className={`w-4 h-4 ${selectedStatus === 'AVAILABLE' ? 'text-white' : 'text-emerald-500'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'AVAILABLE' ? 'text-white' : 'text-emerald-600'}`}>
            {stats.available}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'AVAILABLE' ? 'text-emerald-100' : 'text-slate-400'}`}>
            {t('fleet.subAvailable')}
          </p>
        </div>

        {/* KPI 3: ĐANG CHO THUÊ */}
        <div
          onClick={() => setSelectedStatus('RENTED')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'RENTED'
              ? 'bg-[var(--dl-fleet-tab-rented-bg)] text-white border-[var(--dl-fleet-tab-rented-bg)] shadow-md shadow-sky-600/20 ring-2 ring-sky-300'
              : 'bg-white hover:border-sky-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'RENTED' ? 'text-white' : 'text-sky-600'}`}>
              {t('fleet.kpiRented')}
            </span>
            <Truck className={`w-4 h-4 ${selectedStatus === 'RENTED' ? 'text-white' : 'text-sky-500'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'RENTED' ? 'text-white' : 'text-sky-600'}`}>
            {stats.rented}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'RENTED' ? 'text-sky-100' : 'text-slate-400'}`}>
            {t('fleet.subRented')}
          </p>
        </div>

        {/* KPI 4: ĐÃ ĐẶT TRƯỚC */}
        <div
          onClick={() => setSelectedStatus('RESERVED')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'RESERVED'
              ? 'bg-[var(--dl-fleet-tab-reserved-bg)] text-white border-[var(--dl-fleet-tab-reserved-bg)] shadow-md shadow-indigo-600/20 ring-2 ring-indigo-300'
              : 'bg-white hover:border-indigo-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'RESERVED' ? 'text-white' : 'text-indigo-600'}`}>
              {t('fleet.kpiReserved')}
            </span>
            <Clock className={`w-4 h-4 ${selectedStatus === 'RESERVED' ? 'text-white' : 'text-indigo-500'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'RESERVED' ? 'text-white' : 'text-indigo-600'}`}>
            {stats.reserved}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'RESERVED' ? 'text-indigo-100' : 'text-slate-400'}`}>
            {t('fleet.subReserved')}
          </p>
        </div>

        {/* KPI 5: ĐANG BẢO DƯỠNG */}
        <div
          onClick={() => setSelectedStatus('MAINTENANCE')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'MAINTENANCE'
              ? 'bg-[var(--dl-fleet-tab-maintenance-bg)] text-white border-[var(--dl-fleet-tab-maintenance-bg)] shadow-md shadow-amber-600/20 ring-2 ring-amber-300'
              : 'bg-white hover:border-amber-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'MAINTENANCE' ? 'text-white' : 'text-amber-600'}`}>
              {t('fleet.kpiMaintenance')}
            </span>
            <Wrench className={`w-4 h-4 ${selectedStatus === 'MAINTENANCE' ? 'text-white' : 'text-amber-500'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'MAINTENANCE' ? 'text-white' : 'text-amber-600'}`}>
            {stats.maintenance}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'MAINTENANCE' ? 'text-amber-100' : 'text-slate-400'}`}>
            {t('fleet.subMaintenance')}
          </p>
        </div>

        {/* KPI 6: CHỜ KIỂM TRA */}
        <div
          onClick={() => setSelectedStatus('PENDING_INSPECTION')}
          className={`p-4 rounded-xl border transition-all cursor-pointer select-none ${
            selectedStatus === 'PENDING_INSPECTION'
              ? 'bg-[var(--dl-fleet-tab-inactive-bg)] text-white border-[var(--dl-fleet-tab-inactive-bg)] shadow-md shadow-rose-600/20 ring-2 ring-rose-300'
              : 'bg-white hover:border-rose-300 text-slate-700 hover:shadow-xs'
          }`}
        >
          <div className="flex justify-between items-center mb-1">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${selectedStatus === 'PENDING_INSPECTION' ? 'text-white' : 'text-rose-600'}`}>
              {t('fleet.kpiPendingInspection')}
            </span>
            <AlertTriangle className={`w-4 h-4 ${selectedStatus === 'PENDING_INSPECTION' ? 'text-white' : 'text-rose-500 animate-pulse'}`} />
          </div>
          <h3 className={`text-2xl font-black ${selectedStatus === 'PENDING_INSPECTION' ? 'text-white' : 'text-rose-600'}`}>
            {stats.pendingInspection}
          </h3>
          <p className={`text-[10px] mt-1 font-medium ${selectedStatus === 'PENDING_INSPECTION' ? 'text-rose-100' : 'text-slate-400'}`}>
            {t('fleet.subPendingInspection')}
          </p>
        </div>
      </div>

      {/* 3. TOOLBAR: SEARCH & STATUS FILTER */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder={t('fleet.searchPlaceholder')}
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
          />
        </div>
        {/* Ds bộ lọc trạng thái xe */}
        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
          <select
            value={selectedStatus}
            onChange={e => setSelectedStatus(e.target.value as VehicleStatus | 'ALL')}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none focus:border-sky-500 cursor-pointer"
          >
            <option value="ALL">{t('fleet.filterAllStatus')} • {vehicles.length}</option>
            <option value="AVAILABLE">{t('fleet.statusAvailable')} • {stats.available}</option>
            <option value="RENTED">{t('fleet.statusRented')} • {stats.rented}</option>
            <option value="RESERVED">{t('fleet.statusReserved')} • {stats.reserved}</option>
            <option value="MAINTENANCE">{t('fleet.statusMaintenance')} • {stats.maintenance}</option>
            <option value="PENDING_INSPECTION">{t('fleet.statusPendingInspection')} • {stats.pendingInspection}</option>
            <option value="INACTIVE">{t('fleet.statusInactive')} • {stats.inactive}</option>
          </select>
        </div>
      </div>

      {/* 4. MAIN VEHICLE TABLE */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <tr>
                <th className="p-4 pl-6">{t('fleet.colPlate')}</th>
                <th className="p-4">{t('fleet.colType')}</th>
                <th className="p-4">{t('fleet.colStatus')}</th>
                <th className="p-4">{t('fleet.colTelemetry')}</th>
                <th className="p-4">{t('fleet.colDriver')}</th>
                <th className="p-4 pr-6 text-right">{t('fleet.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredVehicles.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-slate-400">
                    <Truck className="w-12 h-12 mx-auto mb-3 text-slate-200" />
                    <p className="font-bold text-slate-600 text-sm">{t('common.noData')}</p>
                    <p className="text-xs text-slate-400 mt-1">{t('fleet.noVehiclesFiltered')}</p>
                  </td>
                </tr>
              ) : (
                // Ds hiển thị những xe đã qua bộ lọc
                filteredVehicles.map((v, idx) => (
                  <tr key={`fleet-${v.id}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                    {/* Cột 1: Biển số & Hãng */}
                    <td className="p-4 pl-6">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-slate-100 rounded-lg text-slate-700 font-bold">
                          <Car className="w-4 h-4 text-sky-600" />
                        </div>
                        <div>
                          <span className="font-mono font-bold text-slate-900 text-sm bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {v.plate}
                          </span>
                          <p className="text-[11px] text-slate-500 mt-1 font-medium">
                            {v.brand} {v.model} ({v.year})
                          </p>
                        </div>
                      </div>
                    </td>

                    {/* Cột 2: Tải trọng quy định */}
                    <td className="p-4">
                      <p className="font-bold text-slate-800">{formatSeatPayload(v.payload)}</p>
                    </td>

                    {/* Cột 3: Trạng thái */}
                    <td className="p-4">
                      <div className="flex items-center gap-2 flex-wrap">
                        {renderStatusBadge(v.status)}
                        {v.status === 'MAINTENANCE' && (
                          <button
                            type="button"
                            onClick={() => setCompletingVehicle(v)}
                            title={t('fleet.completeMaintenanceBtn')}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 hover:bg-emerald-100 transition cursor-pointer shadow-xs active:scale-95"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{t('fleet.completeMaintenanceBtn')}</span>
                          </button>
                        )}
                      </div>
                      {v.status === 'PENDING_INSPECTION' && (
                        <button
                          onClick={() => setInspectingVehicle(v)}
                          className="mt-1.5 block text-[10px] font-bold text-rose-600 hover:text-rose-700 underline"
                        >
                          {t('fleet.inspectNowBtn')}
                        </button>
                      )}
                    </td>

                    {/* Cột 4: Telematics IoT */}
                    <td className="p-4">
                      <div className="space-y-1">
                        <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${v.gpsOnline ? 'text-emerald-600' : 'text-slate-400'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${v.gpsOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          <span>
                            {v.gpsOnline
                              ? t('fleet.gpsOnline')
                              : (language === 'vi' ? 'GPS Ngoại tuyến' : 'GPS Offline')}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {typeof v.lat === 'number' && typeof v.lng === 'number' && Number.isFinite(v.lat) && Number.isFinite(v.lng)
                            ? `${t('fleet.gpsCoords')} ${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}`
                            : (language === 'vi' ? 'Chưa có tọa độ GPS' : 'No GPS coordinates')}
                        </div>
                        {(v.gpsSerial || v.cameraSerial) && (
                          <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 pt-0.5">
                            {v.gpsSerial && (
                              <span className="bg-sky-50 text-sky-700 px-1.5 py-0.2 rounded border border-sky-100 font-bold">
                                {v.gpsSerial}
                              </span>
                            )}
                            {v.cameraSerial && (
                              <span className="bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded border border-indigo-100 font-bold">
                                {v.cameraSerial}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Cột 5: Tài xế phụ trách */}
                    <td className="p-4">
                      {!isUnassignedDriverLabel(v.driver) ? (
                        <div>
                          <p className="font-bold text-slate-800">{v.driver}</p>
                          {v.driverPhone && (
                            <p className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                              <Phone className="w-3 h-3 text-slate-400" />
                              {v.driverPhone}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 italic bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                          {t('fleet.unassignedDriver')}
                        </span>
                      )}
                    </td>

                    {/* Cột 6: Thao tác */}
                    <td className="p-4 pr-6 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setViewingVehicle(v)}
                          title={t('common.details')}
                          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition"
                        >
                          <Eye className="w-4 h-4" />
                        </button>

                        {/* Nút Sửa: Cấp quyền cho cả Quản lý và Nhân viên mở modal để cập nhật tình trạng thuê xe & thông tin vận hành */}
                        <button
                          onClick={() => handleOpenEditModal(v)}
                          title={isManager ? t('common.edit') : (language === 'vi' ? 'Cập nhật tình trạng xe' : 'Update Vehicle Status')}
                          className="p-1.5 text-slate-400 hover:text-sky-600 hover:bg-sky-50 rounded-lg transition"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>

                        {/* Nút Xóa: Chỉ Quản lý (Manager) mới có quyền xóa phương tiện khỏi đội xe */}
                        {isManager && (
                          <button
                            onClick={() => setDeletingVehicle(v)}
                            title={t('common.delete')}
                            disabled={v.status === 'RENTED'}
                            className={`p-1.5 rounded-lg transition ${
                              v.status === 'RENTED'
                                ? 'text-slate-200 cursor-not-allowed'
                                : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                            }`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ================= MODAL: THÊM / SỬA PHƯƠNG TIỆN ================= */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 md:p-6">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl lg:max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-100">
            {/* Header Modal */}
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-gradient-to-r from-slate-50 to-white shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-sky-100 text-sky-600 rounded-xl shadow-xs">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base leading-tight">
                    {editingVehicle
                      ? (isManager ? t('fleet.editVehicle') : (language === 'vi' ? 'Cập nhật tình trạng & thông tin xe' : 'Update Vehicle Status & Info'))
                      : t('fleet.addVehicle')}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {editingVehicle
                      ? (!isManager
                          ? (language === 'vi' ? 'Cập nhật tình trạng thuê xe, tài xế phụ trách và xem thông số thiết bị phần cứng' : 'Update rental status, driver info and view hardware telemetry')
                          : (t('fleet.editVehicleSubtitle') || 'Cập nhật thông tin phương tiện, thiết bị phần cứng và mốc kích hoạt nhận diện'))
                      : (t('fleet.addVehicleSubtitle') || 'Mã định danh phần cứng IMEI, Serial và ngày lắp đặt thiết bị')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <form onSubmit={handleSubmitForm} className="flex-1 flex flex-col overflow-hidden">
              <div className="p-6 space-y-6 overflow-y-auto flex-1 bg-slate-50/20">
                {formError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold text-rose-600 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* KHỐI 1: THÔNG TIN PHƯƠNG TIỆN CƠ BẢN */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <Car className="w-4 h-4 text-sky-600" />
                      <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                        {t('fleet.basicInfoTitle')}
                      </h4>
                    </div>
                    <span className="text-[11px] text-slate-400 font-medium">
                      {language === 'vi' ? 'Bắt buộc nhập biển số' : 'License plate is required'}
                    </span>
                  </div>

                  {/* Grid thông tin xe */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5">
                    {/* Biển số xe */}
                    <div className="sm:col-span-2 md:col-span-1">
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formPlate')} <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        disabled={!!editingVehicle}
                        value={formData.plate}
                        onChange={e => setFormData({ ...formData, plate: e.target.value.toUpperCase() })}
                        placeholder={language === 'vi' ? 'VD: 43A-123.45' : 'e.g., 43A-123.45'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold uppercase outline-none focus:border-sky-500 focus:bg-white disabled:opacity-60 transition"
                      />
                    </div>

                    {/* Hãng xe */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formBrand')}
                      </label>
                      <input
                        type="text"
                        value={formData.brand}
                        onChange={e => setFormData({ ...formData, brand: e.target.value })}
                        placeholder="VD: Hyundai, Toyota..."
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>

                    {/* Dòng xe */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formModel') || 'Dòng xe'}
                      </label>
                      <input
                        type="text"
                        value={formData.model}
                        onChange={e => setFormData({ ...formData, model: e.target.value })}
                        placeholder="VD: Accent, Vios, CX-5..."
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>

                    {/* Năm sản xuất */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formYear')}
                      </label>
                      <input
                        type="number"
                        value={formData.year || ''}
                        onChange={e => setFormData({ ...formData, year: e.target.value ? Number(e.target.value) : 0 })}
                        placeholder="VD: 2024"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>

                    {/* Tải trọng quy định */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formPayload')}
                      </label>
                      <input
                        type="text"
                        value={formData.payload}
                        onChange={e => setFormData({ ...formData, payload: e.target.value })}
                        placeholder={language === 'vi' ? 'VD: 5 Chỗ, 7 Chỗ...' : 'e.g., 5 Seats, 7 Seats...'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>

                    {/* Trạng thái phương tiện */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formStatus')}
                      </label>
                      <select
                        value={formData.status}
                        onChange={e => setFormData({ ...formData, status: e.target.value as VehicleStatus })}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 outline-none focus:border-sky-500 focus:bg-white transition cursor-pointer"
                      >
                        <option value="AVAILABLE">{t('fleet.statusAvailable')}</option>
                        <option value="RENTED">{t('fleet.statusRented')}</option>
                        <option value="RESERVED">{t('fleet.statusReserved')}</option>
                        <option value="MAINTENANCE">{t('fleet.statusMaintenance')}</option>
                        <option value="PENDING_INSPECTION">{t('fleet.statusPendingInspection')}</option>
                        <option value="INACTIVE">{t('fleet.statusInactive')}</option>
                      </select>
                    </div>

                    {/* Tài xế phụ trách */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formDriver')}
                      </label>
                      <input
                        type="text"
                        value={formData.driver}
                        onChange={e => setFormData({ ...formData, driver: e.target.value })}
                        placeholder={t('fleet.modalDriver') || 'Tên tài xế...'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>

                    {/* Số điện thoại tài xế */}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {t('fleet.formDriverPhone')}
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        value={formData.driverPhone}
                        onChange={e => setFormData({ ...formData, driverPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                        placeholder="0xxxxxxxxx"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium outline-none focus:border-sky-500 focus:bg-white transition"
                      />
                    </div>
                  </div>
                </div>

                {/* KHỐI 2: THIẾT BỊ ĐỊNH VỊ GPS & CAMERA AI GẮN VỚI XE */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs space-y-4">
                  <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
                    <div className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg">
                      <Cpu className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                        {t('fleet.deviceSectionTitle')}
                      </h4>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {t('fleet.deviceSectionDesc')}
                      </p>
                    </div>
                  </div>

                  {/* Thông báo quyền hạn cho Nhân viên: chỉ xem thông số phần cứng, không chỉnh sửa như Quản lý */}
                  {!isManager && (
                    <div className="p-3 bg-amber-50/90 border border-amber-200/80 rounded-xl flex items-start gap-2.5 text-xs text-amber-800">
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="leading-relaxed">
                        <span className="font-bold block">
                          {language === 'vi' ? 'Quyền hạn Nhân viên:' : 'Staff Role Permissions:'}
                        </span>
                        <span>
                          {language === 'vi'
                            ? 'Bạn có quyền thay đổi tình trạng thuê xe và thông tin vận hành. Các thông số thiết bị phần cứng GPS và Camera ở trạng thái chỉ đọc để tra cứu, chỉ Quản lý mới có quyền gán hoặc đổi thiết bị.'
                            : 'You are authorized to update vehicle rental status and operational details. Hardware device parameters GPS and Camera are view-only and can only be assigned or modified by a Manager.'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 2 Cột song song: Bên trái GPS, Bên phải Camera */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">

                    {/* CỘT A: THIẾT BỊ ĐỊNH VỊ GPS */}
                    <div className="p-4 bg-sky-50/50 border border-sky-200/80 rounded-xl space-y-3">
                      <div className="flex items-center gap-1.5 pb-2 border-b border-sky-100">
                        <Radio className="w-4 h-4 text-sky-600" />
                        <span className="text-xs font-bold text-sky-900">
                          {t('fleet.gpsDeviceTitle')}
                        </span>
                      </div>

                      {/* Mã IMEI Thiết bị định vị */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.gpsImei')}
                        </label>
                        <input
                          type="text"
                          readOnly
                          value={formData.gpsImei}
                          placeholder={t('fleet.autoSyncedImei') || 'Tự động đồng bộ từ thiết bị Admin'}
                          className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-600 outline-none cursor-not-allowed select-all"
                        />
                      </div>

                      {/* Số Serial định vị */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.gpsSerial')}
                        </label>
                        {isManager ? (
                          <select
                            value={formData.gpsSerial}
                            onChange={e => handleSelectGpsSerial(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-sky-200 rounded-lg text-xs font-mono font-bold uppercase text-slate-800 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-200 cursor-pointer"
                          >
                            <option value="">
                              {activeGpsOptions.length > 0
                                ? `-- ${t('fleet.selectGpsPlaceholder') || 'Chọn Serial định vị từ Admin...'} --`
                                : `-- ${t('fleet.noGpsAvailable') || 'Không có thiết bị định vị khả dụng'} --`}
                            </option>
                            {activeGpsOptions.map(dev => (
                              <option key={dev.id || dev.serial} value={dev.serial}>
                                {dev.serial} {dev.imei ? `- IMEI: ${dev.imei}` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={formData.gpsSerial ? `${formData.gpsSerial}` : (language === 'vi' ? 'Chưa gán thiết bị định vị' : 'No GPS assigned')}
                            className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-600 outline-none cursor-not-allowed select-all"
                          />
                        )}
                      </div>

                      {/* Ngày lắp đặt định vị */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.gpsInstallDate')}
                        </label>
                        {isManager ? (
                          <input
                            type="date"
                            value={formData.gpsInstallDate}
                            onChange={e => setFormData({ ...formData, gpsInstallDate: e.target.value })}
                            className="w-full px-3 py-2 bg-white border border-sky-200 rounded-lg text-xs font-medium text-slate-800 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-200"
                          />
                        ) : (
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={formData.gpsInstallDate || (language === 'vi' ? 'Chưa ghi nhận' : 'Not recorded')}
                            className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-medium text-slate-600 outline-none cursor-not-allowed"
                          />
                        )}
                      </div>
                    </div>

                    {/* CỘT B: CAMERA AI DMS */}
                    <div className="p-4 bg-indigo-50/50 border border-indigo-200/80 rounded-xl space-y-3">
                      <div className="flex items-center gap-1.5 pb-2 border-b border-indigo-100">
                        <Camera className="w-4 h-4 text-indigo-600" />
                        <span className="text-xs font-bold text-indigo-900">
                          {t('fleet.cameraDeviceTitle')}
                        </span>
                      </div>

                      {/* Mã IMEI Camera AI */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.cameraImei')}
                        </label>
                        <input
                          type="text"
                          readOnly
                          value={formData.cameraImei}
                          placeholder={t('fleet.autoSyncedImei') || 'Tự động đồng bộ từ thiết bị Admin'}
                          className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-600 outline-none cursor-not-allowed select-all"
                        />
                      </div>

                      {/* Số Serial Camera AI */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.cameraSerial')}
                        </label>
                        {isManager ? (
                          <select
                            value={formData.cameraSerial}
                            onChange={e => handleSelectCameraSerial(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-mono font-bold uppercase text-slate-800 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200 cursor-pointer"
                          >
                            <option value="">
                              {activeCameraOptions.length > 0
                                ? `-- ${t('fleet.selectCameraPlaceholder') || 'Chọn Serial Camera từ Admin...'} --`
                                : `-- ${t('fleet.noCameraAvailable') || 'Không có Camera khả dụng'} --`}
                            </option>
                            {activeCameraOptions.map(dev => (
                              <option key={dev.id || dev.serial} value={dev.serial}>
                                {dev.serial} {dev.imei ? `- IMEI: ${dev.imei}` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={formData.cameraSerial ? `${formData.cameraSerial}` : (language === 'vi' ? 'Chưa gán Camera' : 'No Camera assigned')}
                            className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-600 outline-none cursor-not-allowed select-all"
                          />
                        )}
                      </div>

                      {/* Ngày lắp đặt Camera */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('fleet.cameraInstallDate')}
                        </label>
                        {isManager ? (
                          <input
                            type="date"
                            value={formData.cameraInstallDate}
                            onChange={e => setFormData({ ...formData, cameraInstallDate: e.target.value })}
                            className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-lg text-xs font-medium text-slate-800 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-200"
                          />
                        ) : (
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={formData.cameraInstallDate || (language === 'vi' ? 'Chưa ghi nhận' : 'Not recorded')}
                            className="w-full px-3 py-2 bg-slate-100/90 border border-slate-200 rounded-lg text-xs font-medium text-slate-600 outline-none cursor-not-allowed"
                          />
                        )}
                      </div>

                      {/* 
                        KHỐI HIỂN THỊ THỜI GIAN NHẬN HÌNH ẢNH ĐẦU TIÊN KHI ACTIVE:
                        - Quy tắc hiển thị: Chỉ xuất hiện ở chế độ Cập nhật phương tiện (editingVehicle !== null).
                          Ẩn hoàn toàn khi Thêm phương tiện mới vì xe mới chưa hoàn thành lắp đặt phần cứng.
                        - Phân nhánh 1 - Đã có mốc ảnh: Hiển thị mốc thời gian dạng chỉ đọc (Read-only) và thông báo
                          trạng thái "Camera hoạt động ổn định" với biểu tượng tích xanh.
                        - Phân nhánh 2 - Chưa có mốc ảnh: Hiển thị khung cảnh báo màu vàng giải thích quy trình tự động:
                          khi lắp đặt xong, bức ảnh đầu tiên chụp gửi về sẽ tự động ghi nhận làm mốc kích hoạt,
                          kèm nút bấm thử nghiệm cho phép người dùng mô phỏng quá trình này nếu muốn (chỉ hiển thị cho Manager).
                      */}
                      {editingVehicle && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            {t('fleet.firstImageTime')}
                          </label>
                          {editingVehicle.firstImageReceivedAt || formData.firstImageReceivedAt ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2 px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg">
                                <Camera className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span className="font-mono text-xs font-bold text-slate-800">
                                  {(editingVehicle.firstImageReceivedAt || formData.firstImageReceivedAt).replace('T', ' ')}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                                <span>{t('fleet.firstImageRecorded') || 'Camera hoạt động ổn định'}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="p-2.5 bg-amber-50/90 border border-amber-200/90 rounded-lg flex items-start gap-2">
                              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                              <div className="text-[11px] text-amber-900 leading-relaxed">
                                <span className="font-bold block">{t('fleet.firstImagePending') || 'Chưa nhận hình ảnh đầu tiên'}</span>
                                <span className="text-amber-700">
                                  {t('fleet.firstImagePendingDesc') || 'Khi lắp đặt xong, hình ảnh đầu tiên Camera chụp gửi về sẽ tự động được tính làm mốc kích hoạt ban đầu.'}
                                </span>
                                {isManager && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nowIso = new Date().toISOString().slice(0, 16);
                                      setFormData(prev => ({ ...prev, firstImageReceivedAt: nowIso }));
                                    }}
                                    className="mt-2 text-[11px] font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1 cursor-pointer bg-white/80 hover:bg-white px-2 py-1 rounded border border-amber-200 transition"
                                  >
                                    <Camera className="w-3 h-3 text-indigo-600" />
                                    <span>{language === 'vi' ? 'Ghi nhận mốc ảnh đầu tiên ngay' : 'Record first photo timestamp now'}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                  </div>
                </div>

              </div>

              {/* Sticky Footer */}
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-xl transition cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 rounded-xl shadow-sm transition cursor-pointer active:scale-95"
                >
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL: XÁC NHẬN XÓA PHƯƠNG TIỆN ================= */}
      {deletingVehicle && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 text-center animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-900 text-lg mb-2">{t('fleet.deleteVehicle')}</h3>
            <p className="text-xs text-slate-500 leading-relaxed mb-6">
              {t('fleet.confirmDelete')}
              <br />
              <strong className="text-slate-800 font-mono mt-1 block">{t('fleet.plateLabel')} {deletingVehicle.plate}</strong>
            </p>
            <div className="flex justify-center gap-3">
              <button
                onClick={() => setDeletingVehicle(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleConfirmDelete}
                className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow transition"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL: KIỂM ĐỊNH NGHIỆM THU XE ================= */}
      {inspectingVehicle && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 text-center animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4">
              <Wrench className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-slate-900 text-lg mb-2">{t('fleet.inspectModalTitle')}</h3>
            <p className="text-xs text-slate-500 mb-6">
              {t('fleet.inspectModalDesc')} (<strong className="text-slate-800 font-mono">{inspectingVehicle.plate}</strong>)
            </p>
            <div className="flex flex-col gap-2.5">
              <button
                onClick={() => handleConfirmInspection('AVAILABLE')}
                className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                <CheckCircle2 className="w-4 h-4" />
                {t('fleet.inspectPassLabel')}
              </button>
              <button
                onClick={() => handleConfirmInspection('MAINTENANCE')}
                className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                <Wrench className="w-4 h-4" />
                {t('fleet.inspectFailLabel')}
              </button>
              <button
                onClick={() => setInspectingVehicle(null)}
                className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-700"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL: HOÀN TẤT BẢO DƯỠNG ================= */}
      {completingVehicle && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm sm:max-w-md p-6 sm:p-8 text-center animate-in zoom-in-95">
            {/* Icon Checkmark tròn xanh trong khung bo góc mint */}
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100/80 text-emerald-600 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8 text-emerald-500" strokeWidth={2.3} />
            </div>

            {/* Tiêu đề */}
            <h3 className="font-extrabold text-slate-900 text-xl mb-3 tracking-tight">
              {t('fleet.completeMaintenanceModalTitle')}
            </h3>

            {/* Nội dung thông báo */}
            <p className="text-sm text-slate-600 leading-relaxed mb-8 max-w-[320px] mx-auto">
              {language === 'vi' ? (
                <>
                  Xác nhận phương tiện <strong className="text-slate-900 font-bold font-mono">{completingVehicle.plate}</strong> đã hoàn thành bảo dưỡng và sẵn sàng bàn giao đón khách?
                </>
              ) : (
                <>
                  Confirm that vehicle <strong className="text-slate-900 font-bold font-mono">{completingVehicle.plate}</strong> has completed maintenance and is ready for dispatch?
                </>
              )}
            </p>

            {/* 2 Nút thao tác: Hủy bỏ & Xác nhận */}
            <div className="grid grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => setCompletingVehicle(null)}
                className="py-3 px-5 text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200/90 rounded-2xl transition cursor-pointer shadow-xs active:scale-95"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmCompleteMaintenance}
                className="py-3 px-5 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-2xl shadow-md shadow-emerald-600/25 transition cursor-pointer active:scale-95"
              >
                {t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL: CHI TIẾT PHƯƠNG TIỆN ================= */}
      {viewingVehicle && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-100">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/80">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-sky-100 text-sky-600 rounded-xl">
                  <Car className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">{t('fleet.modalDetailsTitle')}</h3>
                  <p className="text-[11px] text-slate-400">
                    {language === 'vi' ? 'Hồ sơ phương tiện và phần cứng giám sát' : 'Vehicle profile & monitoring hardware'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingVehicle(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                <div>
                  <span className="font-mono text-lg font-black text-slate-900">{viewingVehicle.plate}</span>
                  <p className="text-slate-500 mt-0.5">
                    {viewingVehicle.brand} {viewingVehicle.model} • {language === 'vi' ? 'Năm' : 'Year'} {viewingVehicle.year}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {renderStatusBadge(viewingVehicle.status)}
                  {viewingVehicle.status === 'MAINTENANCE' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingVehicle;
                        setViewingVehicle(null);
                        setCompletingVehicle(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 hover:bg-emerald-100 transition cursor-pointer shadow-xs active:scale-95"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{t('fleet.completeMaintenanceBtn')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Thông số cơ bản */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 bg-white border border-slate-200/80 rounded-xl">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">{t('fleet.modalPayload')}</span>
                  <span className="font-bold text-slate-800">{formatSeatPayload(viewingVehicle.payload)}</span>
                </div>
                <div className="p-3 bg-white border border-slate-200/80 rounded-xl">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">{t('fleet.modalDriver')}</span>
                  <span className="font-bold text-slate-800 truncate block">
                    {!isUnassignedDriverLabel(viewingVehicle.driver) ? viewingVehicle.driver : t('fleet.unassignedDriver')}
                  </span>
                </div>
                <div className="p-3 bg-white border border-slate-200/80 rounded-xl">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">{t('fleet.modalGps')}</span>
                  <span className="font-mono text-slate-800 font-bold">
                    {typeof viewingVehicle.lat === 'number' &&
                    typeof viewingVehicle.lng === 'number' &&
                    Number.isFinite(viewingVehicle.lat) &&
                    Number.isFinite(viewingVehicle.lng)
                      ? `${viewingVehicle.lat.toFixed(4)}, ${viewingVehicle.lng.toFixed(4)}`
                      : '---'}
                  </span>
                </div>
              </div>

              {/* THÔNG TIN THIẾT BỊ GẮN XE (ĐỊNH VỊ GPS & CAMERA AI) */}
              <div className="pt-2">
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{t('fleet.deviceSectionTitle')}</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Thiết bị GPS */}
                  <div className="p-3.5 bg-sky-50/60 border border-sky-200/80 rounded-xl space-y-2">
                    <div className="flex items-center justify-between pb-1.5 border-b border-sky-100">
                      <span className="font-bold text-sky-900 text-xs flex items-center gap-1.5">
                        <Radio className="w-3.5 h-3.5 text-sky-600" />
                        {t('fleet.gpsDeviceTitle')}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-sky-100 text-sky-700 font-bold">
                        {viewingVehicle.gpsSerial || (language === 'vi' ? 'Chưa gán' : 'Unassigned')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-400">{language === 'vi' ? 'Mã IMEI:' : 'IMEI:'}</span>
                        <strong className="font-mono text-slate-800">{viewingVehicle.gpsImei || (language === 'vi' ? 'Chưa thiết lập' : 'Not set')}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">{language === 'vi' ? 'Ngày lắp đặt:' : 'Install Date:'}</span>
                        <strong className="text-slate-800">{viewingVehicle.gpsInstallDate || (language === 'vi' ? 'Chưa ghi nhận' : 'Not recorded')}</strong>
                      </div>
                      <div className="flex justify-between items-center pt-1 border-t border-sky-100 text-[10px] text-sky-700 font-medium">
                        <span>{language === 'vi' ? 'Trạng thái:' : 'Status:'}</span>
                        {viewingVehicle.gpsSerial ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {language === 'vi' ? 'Đã kích hoạt / Đã liên kết' : 'Active / Bound'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                            {language === 'vi' ? 'Chưa liên kết' : 'Unbound'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Camera AI DMS */}
                  <div className="p-3.5 bg-indigo-50/60 border border-indigo-200/80 rounded-xl space-y-2">
                    <div className="flex items-center justify-between pb-1.5 border-b border-indigo-100">
                      <span className="font-bold text-indigo-900 text-xs flex items-center gap-1.5">
                        <Camera className="w-3.5 h-3.5 text-indigo-600" />
                        {t('fleet.cameraDeviceTitle')}
                      </span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-700 font-bold">
                        {viewingVehicle.cameraSerial || (language === 'vi' ? 'Chưa gán' : 'Unassigned')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-400">{language === 'vi' ? 'Mã IMEI:' : 'IMEI:'}</span>
                        <strong className="font-mono text-slate-800">{viewingVehicle.cameraImei || (language === 'vi' ? 'Chưa thiết lập' : 'Not set')}</strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">{language === 'vi' ? 'Ngày lắp đặt:' : 'Install Date:'}</span>
                        <strong className="text-slate-800">{viewingVehicle.cameraInstallDate || (language === 'vi' ? 'Chưa ghi nhận' : 'Not recorded')}</strong>
                      </div>
                      <div className="flex justify-between items-center pt-1 border-t border-indigo-100 text-[10px] text-indigo-700 font-medium">
                        <span>{language === 'vi' ? 'Trạng thái:' : 'Status:'}</span>
                        {viewingVehicle.cameraSerial ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {language === 'vi' ? 'Đã kích hoạt / Đã liên kết' : 'Active / Bound'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                            {language === 'vi' ? 'Chưa liên kết' : 'Unbound'}
                          </span>
                        )}
                      </div>
                      <div className="flex justify-between pt-1 border-t border-indigo-100">
                        <span className="text-slate-400">{language === 'vi' ? 'Ảnh đầu khi active:' : 'First active photo:'}</span>
                        <strong className="font-mono text-indigo-700">
                          {viewingVehicle.firstImageReceivedAt ? viewingVehicle.firstImageReceivedAt.replace('T', ' ') : (language === 'vi' ? 'Chưa kích hoạt' : 'Not activated')}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {viewingVehicle.notes && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800">
                  <span className="font-bold block mb-1">{t('fleet.modalNotes')}</span>
                  <p>{viewingVehicle.notes}</p>
                </div>
              )}

              {/* LỊCH SỬ SỰ CỐ & BẢO TRÌ LIÊN KẾT TỪ BIÊN BẢN THU HỒI (HR_06) */}
              {(() => {
                let vehicleRecalls: Array<{
                  id: string;
                  contractId: string;
                  vehiclePlate?: string;
                  tenantId?: string;
                  handoverDate?: string;
                  completedAt?: string;
                  handoverOdo?: number;
                  returnOdo?: number;
                  mileage?: string;
                  exteriorNotes?: string;
                  damageFee?: number;
                  inspectionResult?: string;
                  incidentPhotos?: Array<{ id: string; name: string; dataUrl: string }>;
                }> = [];
                try {
                  const raw = JSON.parse(localStorage.getItem('sys_vehicle_recalls') || '[]');
                  if (Array.isArray(raw)) {
                    const targetPlate = String(viewingVehicle.plate || '').replace(/\./g, '').toUpperCase();
                    vehicleRecalls = raw.filter(
                      (r) =>
                        String(r?.vehiclePlate || '').replace(/\./g, '').toUpperCase() === targetPlate &&
                        (!r?.tenantId || r.tenantId === tenantId)
                    );
                  }
                } catch {
                  vehicleRecalls = [];
                }
                if (vehicleRecalls.length === 0) return null;
                return (
                  <div className="pt-2">
                    <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-amber-600" />
                      <span>
                        {language === 'vi'
                          ? `Lịch sử sự cố & Bảo trì (${vehicleRecalls.length})`
                          : `Incident & Maintenance History (${vehicleRecalls.length})`}
                      </span>
                    </h4>
                    <div className="space-y-2.5">
                      {vehicleRecalls.map((rec) => (
                        <div key={rec.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-slate-800">{rec.contractId}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                rec.inspectionResult === 'FAIL'
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {rec.inspectionResult === 'FAIL'
                                ? (language === 'vi' ? 'Cần bảo trì' : 'Maintenance Required')
                                : (language === 'vi' ? 'Đạt kỹ thuật' : 'Passed Inspection')}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap gap-3">
                            <span>
                              {language === 'vi' ? 'Ngày:' : 'Date:'} <strong>{rec.completedAt || rec.handoverDate || '---'}</strong>
                            </span>
                            {(rec.handoverOdo !== undefined || rec.returnOdo !== undefined || rec.mileage) && (
                              <span>
                                ODO: <strong>{rec.handoverOdo !== undefined ? `${rec.handoverOdo.toLocaleString('vi-VN')} → ` : ''}{rec.returnOdo !== undefined ? `${rec.returnOdo.toLocaleString('vi-VN')} km` : rec.mileage}</strong>
                              </span>
                            )}
                            {Number(rec.damageFee || 0) > 0 && (
                              <span className="text-rose-600 font-bold">
                                {language === 'vi' ? 'Phụ phí:' : 'Damage fee:'} {Number(rec.damageFee).toLocaleString('vi-VN')} đ
                              </span>
                            )}
                          </div>
                          {rec.exteriorNotes && (
                            <p className="text-[11px] text-slate-700 bg-white p-2 rounded border border-slate-200/80">
                              {rec.exteriorNotes}
                            </p>
                          )}
                          {Array.isArray(rec.incidentPhotos) && rec.incidentPhotos.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {rec.incidentPhotos.map((ph) => (
                                <a
                                  key={ph.id}
                                  href={ph.dataUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block w-16 h-12 rounded overflow-hidden border border-slate-300 hover:ring-2 hover:ring-sky-500"
                                >
                                  <img src={ph.dataUrl} alt={ph.name} className="w-full h-full object-cover" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex justify-between items-center">
              <button
                type="button"
                onClick={() => {
                  const target = viewingVehicle;
                  setViewingVehicle(null);
                  handleOpenEditModal(target);
                }}
                className="px-4 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5 border border-sky-200 active:scale-95 shadow-2xs"
              >
                <Edit3 className="w-3.5 h-3.5 text-sky-600" />
                <span>{language === 'vi' ? 'Cập nhật tình trạng / thông tin xe' : 'Update Status / Info'}</span>
              </button>

              <button
                type="button"
                onClick={() => setViewingVehicle(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast thông báo Làm mới dữ liệu */}
      {refreshToast?.show && (
        <div
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl border text-xs font-bold transition-all animate-in fade-in slide-in-from-bottom-4 duration-300 ${
            refreshToast.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500 shadow-emerald-600/20'
              : 'bg-rose-600 text-white border-rose-500 shadow-rose-600/20'
          }`}
        >
          {refreshToast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-white" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-white" />
          )}
          <span>{refreshToast.msg}</span>
        </div>
      )}
    </div>
  );
}

