/**
 * @file vehicleService.ts
 * @description Unified Vehicle Service & Storage Adapter for DriveLinker.
 * Quản lý phương tiện tập trung, phân lập dữ liệu đa doanh nghiệp (tenantId)
 * và tuân thủ máy trạng thái hữu hạn 6 cấp độ nghiêm ngặt.
 */

import axiosClient from '../api/axiosClient';

export type VehicleStatus =
  | 'AVAILABLE'
  | 'RENTED'
  | 'RESERVED'
  | 'MAINTENANCE'
  | 'PENDING_INSPECTION'
  | 'INACTIVE';

export interface Vehicle {
  id: string; // Biển số xe hoặc mã định danh duy nhất (VD: '43A-112.22')
  backendId?: number;
  plate: string;
  brand: string;
  model: string;
  year: number;
  payload: string;
  status: VehicleStatus;
  driver?: string;
  driverPhone?: string;
  speed?: string;
  lat?: number;
  lng?: number;
  gpsOnline?: boolean;
  cameraOnline?: boolean;
  tenantId: string;
  createdAt: number;
  updatedAt: number;
  notes?: string;
  // Thông tin thiết bị IoT Định vị GPS & Camera AI DMS gắn với xe
  gpsImei?: string;
  gpsSerial?: string;
  gpsInstallDate?: string;
  cameraImei?: string;
  cameraSerial?: string;
  cameraInstallDate?: string;
  firstImageReceivedAt?: string; // Thời gian nhận hình ảnh đầu tiên khi active thiết bị
}

export interface VehicleFilter {
  status?: VehicleStatus | 'ALL';
  search?: string;
}

// Tìm biển số không phân biệt chữ hoa, chữ thường và dấu phân cách.
export function matchesPlate(plate: string, search: string): boolean {
  const normalizedPlate = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const query = search.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return query.length > 0 && normalizedPlate.includes(query);
}

const STORAGE_KEY = 'sys_vehicles';

/**
 * Danh sách phương tiện mặc định (SEED_VEHICLES) phục vụ hệ thống DriveLinker:
 * Đã chuẩn hóa 100% sang toàn bộ dòng xe ô tô con (Sedan, Crossover, SUV 5 - 7 chỗ),
 * loại bỏ hoàn toàn các dòng xe tải, xe đầu kéo và xe khách thương mại theo đúng yêu cầu nghiệp vụ.
 */
const SEED_VEHICLES: Vehicle[] = [
  // --- COMPANY_A (Đà Nẵng & Miền Trung) - Toàn bộ xe ô tô con du lịch ---
  {
    id: '43A-112.22',
    plate: '43A-112.22',
    brand: 'Hyundai',
    model: 'Accent',
    year: 2024,
    payload: '5 Chỗ',
    status: 'RENTED',
    driver: 'Trần Văn Bình',
    driverPhone: '0905.123.456',
    speed: '70 km/h',
    lat: 16.054407,
    lng: 108.202167,
    gpsOnline: true,
    cameraOnline: true,
    gpsImei: '356938035643817',
    gpsSerial: 'GPS-DL-002',
    gpsInstallDate: '2026-10-10',
    cameraImei: '356938035643809',
    cameraSerial: 'CAM-DL-001',
    cameraInstallDate: '2026-10-12',
    firstImageReceivedAt: '2026-10-12T08:35',
    tenantId: 'COMPANY_A',
    createdAt: Date.now() - 86400000 * 30,
    updatedAt: Date.now(),
  },
  {
    id: '29A-123.45',
    plate: '29A-123.45',
    brand: 'Toyota',
    model: 'Vios',
    year: 2023,
    payload: '5 Chỗ',
    status: 'AVAILABLE',
    driver: 'Nguyễn Văn A',
    driverPhone: '0912.888.999',
    speed: '0 km/h',
    lat: 16.047079,
    lng: 108.206230,
    gpsOnline: true,
    cameraOnline: true,
    gpsImei: '356938035643825',
    gpsSerial: 'GPS-DL-003',
    gpsInstallDate: '2026-10-15',
    cameraImei: '356938035643833',
    cameraSerial: 'CAM-DL-004',
    cameraInstallDate: '2026-10-16',
    firstImageReceivedAt: '2026-10-16T09:12',
    tenantId: 'COMPANY_A',
    createdAt: Date.now() - 86400000 * 25,
    updatedAt: Date.now(),
  },
  {
    id: '51A-987.65',
    plate: '51A-987.65',
    brand: 'Mazda',
    model: 'CX-5',
    year: 2022,
    payload: '5 Chỗ',
    status: 'RESERVED',
    driver: 'Chưa xếp tài',
    driverPhone: '',
    speed: '0 km/h',
    lat: 16.055000,
    lng: 108.215000,
    gpsOnline: true,
    cameraOnline: false,
    gpsImei: '356938035643841',
    gpsSerial: 'GPS-DL-005',
    gpsInstallDate: '2026-10-20',
    cameraImei: '356938035643858',
    cameraSerial: 'CAM-DL-006',
    cameraInstallDate: '2026-10-22',
    firstImageReceivedAt: '2026-10-22T07:45',
    tenantId: 'COMPANY_A',
    createdAt: Date.now() - 86400000 * 20,
    updatedAt: Date.now(),
  },
  {
    id: '15A-456.78',
    plate: '15A-456.78',
    brand: 'Kia',
    model: 'K3',
    year: 2021,
    payload: '5 Chỗ',
    status: 'MAINTENANCE',
    driver: 'Đang bảo dưỡng định kỳ',
    driverPhone: '',
    speed: '0 km/h',
    lat: 16.035000,
    lng: 108.225000,
    gpsOnline: false,
    cameraOnline: false,
    tenantId: 'COMPANY_A',
    createdAt: Date.now() - 86400000 * 15,
    updatedAt: Date.now(),
    notes: 'Bảo dưỡng định kỳ mốc 20.000 km, thay dầu máy và kiểm tra hệ thống phanh ABS.',
  },
  {
    id: '43A-789.01',
    plate: '43A-789.01',
    brand: 'VinFast',
    model: 'VF8',
    year: 2023,
    payload: '5 Chỗ',
    status: 'PENDING_INSPECTION',
    driver: 'Vừa hoàn tất chuyến',
    driverPhone: '0935.444.555',
    speed: '0 km/h',
    lat: 16.060000,
    lng: 108.210000,
    gpsOnline: true,
    cameraOnline: false,
    tenantId: 'COMPANY_A',
    createdAt: Date.now() - 86400000 * 10,
    updatedAt: Date.now(),
    notes: 'Chờ vệ sinh nội thất và sạc pin sau khi hoàn tất chuyến thuê.',
  },

  // --- COMPANY_B (Hồ Chí Minh) - Dòng xe ô tô con cao cấp ---
  {
    id: '51A-888.11',
    plate: '51A-888.11',
    brand: 'Mercedes-Benz',
    model: 'C200',
    year: 2024,
    payload: '5 Chỗ',
    status: 'RENTED',
    driver: 'Phạm Văn D',
    driverPhone: '0978.111.222',
    speed: '50 km/h',
    lat: 10.762622,
    lng: 106.660172,
    gpsOnline: true,
    cameraOnline: true,
    tenantId: 'COMPANY_B',
    createdAt: Date.now() - 86400000 * 30,
    updatedAt: Date.now(),
  },
  {
    id: '51A-999.22',
    plate: '51A-999.22',
    brand: 'Toyota',
    model: 'Camry',
    year: 2023,
    payload: '5 Chỗ',
    status: 'AVAILABLE',
    driver: 'Hoàng Thị E',
    driverPhone: '0988.222.333',
    speed: '0 km/h',
    lat: 10.775000,
    lng: 106.700000,
    gpsOnline: true,
    cameraOnline: true,
    tenantId: 'COMPANY_B',
    createdAt: Date.now() - 86400000 * 20,
    updatedAt: Date.now(),
  },

  // --- COMPANY_C (Hà Nội) - Dòng SUV gia đình ---
  {
    id: '29A-111.11',
    plate: '29A-111.11',
    brand: 'Honda',
    model: 'CR-V',
    year: 2024,
    payload: '7 Chỗ',
    status: 'AVAILABLE',
    driver: 'Vũ Thị H',
    driverPhone: '0911.333.444',
    speed: '0 km/h',
    lat: 21.028511,
    lng: 105.804817,
    gpsOnline: true,
    cameraOnline: true,
    tenantId: 'COMPANY_C',
    createdAt: Date.now() - 86400000 * 10,
    updatedAt: Date.now(),
  },
];

class VehicleService {
  /**
   * Khởi tạo kho dữ liệu phương tiện an toàn từ LocalStorage:
   * Tự động nhận diện và chuyển đổi các mô hình xe tải, xe khách cũ thành các dòng xe ô tô con (Sedan, SUV, Crossover)
   * nhằm đảm bảo trải nghiệm người dùng luôn đồng bộ ngay cả khi đã có dữ liệu lưu trong trình duyệt.
   */
  private initStorage(): Vehicle[] {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_VEHICLES));
      return SEED_VEHICLES;
    }
    try {
      const parsed: Vehicle[] = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_VEHICLES));
        return SEED_VEHICLES;
      }

      let hasUpdate = false;
      const enriched = parsed.map(v => {
        let currentVehicle = { ...v };

        // 1. Kiểm tra và di trú mô hình xe cũ (xe tải, xe đầu kéo, xe khách, hoặc xe có thông số/loại thừa)
        const isLegacyOrNeedsCleanup =
          currentVehicle.model?.includes('Solati') ||
          currentVehicle.model?.includes('Forward') ||
          currentVehicle.model?.includes('500 Series') ||
          currentVehicle.model?.includes('K250') ||
          currentVehicle.model?.includes('Transit') ||
          currentVehicle.model?.includes('FH16') ||
          currentVehicle.model?.includes('Mobihome') ||
          currentVehicle.model?.includes('Ranger') ||
          currentVehicle.model?.includes('1.4 AT') ||
          currentVehicle.model?.includes('1.5G') ||
          currentVehicle.model?.includes('2.0 Premium') ||
          currentVehicle.model?.includes('1.6 Premium') ||
          currentVehicle.model?.includes('Plus') ||
          currentVehicle.model?.includes('Avantgarde') ||
          currentVehicle.model?.includes('2.0Q') ||
          currentVehicle.model?.includes('1.5L Turbo') ||
          currentVehicle.payload?.includes('Sedan') ||
          currentVehicle.payload?.includes('Crossover') ||
          currentVehicle.payload?.includes('SUV') ||
          currentVehicle.payload?.toLowerCase().includes('tải') ||
          currentVehicle.payload?.toLowerCase().includes('16 chỗ') ||
          currentVehicle.payload?.toLowerCase().includes('10 chỗ') ||
          currentVehicle.payload?.toLowerCase().includes('đầu kéo') ||
          currentVehicle.payload?.toLowerCase().includes('giường nằm');

        if (isLegacyOrNeedsCleanup) {
          hasUpdate = true;
          // Ánh xạ biển số cũ sang biển số mới và mô hình ô tô con chuẩn:
          // Chỉ ghi Hãng + Model, không ghi thông số thừa. Tải trọng quy định chỉ ghi số chỗ (VD: 5 Chỗ, 7 Chỗ)
          if (currentVehicle.plate === '43A-112.22') {
            currentVehicle.brand = 'Hyundai';
            currentVehicle.model = 'Accent';
            currentVehicle.year = 2024;
            currentVehicle.payload = '5 Chỗ';
          } else if (currentVehicle.plate === '29C-123.45' || currentVehicle.plate === '29A-123.45') {
            currentVehicle.id = '29A-123.45';
            currentVehicle.plate = '29A-123.45';
            currentVehicle.brand = 'Toyota';
            currentVehicle.model = 'Vios';
            currentVehicle.year = 2023;
            currentVehicle.payload = '5 Chỗ';
          } else if (currentVehicle.plate === '51D-987.65' || currentVehicle.plate === '51A-987.65') {
            currentVehicle.id = '51A-987.65';
            currentVehicle.plate = '51A-987.65';
            currentVehicle.brand = 'Mazda';
            currentVehicle.model = 'CX-5';
            currentVehicle.year = 2022;
            currentVehicle.payload = '5 Chỗ';
          } else if (currentVehicle.plate === '15C-456.78' || currentVehicle.plate === '15A-456.78') {
            currentVehicle.id = '15A-456.78';
            currentVehicle.plate = '15A-456.78';
            currentVehicle.brand = 'Kia';
            currentVehicle.model = 'K3';
            currentVehicle.year = 2021;
            currentVehicle.payload = '5 Chỗ';
            currentVehicle.notes = 'Bảo dưỡng định kỳ mốc 20.000 km, thay dầu máy và kiểm tra hệ thống phanh ABS.';
          } else if (currentVehicle.plate === '43B-789.01' || currentVehicle.plate === '43A-789.01') {
            currentVehicle.id = '43A-789.01';
            currentVehicle.plate = '43A-789.01';
            currentVehicle.brand = 'VinFast';
            currentVehicle.model = 'VF8';
            currentVehicle.year = 2023;
            currentVehicle.payload = '5 Chỗ';
            currentVehicle.notes = 'Chờ vệ sinh nội thất và sạc pin sau khi hoàn tất chuyến thuê.';
          } else if (currentVehicle.plate === '51F-888.11' || currentVehicle.plate === '51A-888.11') {
            currentVehicle.id = '51A-888.11';
            currentVehicle.plate = '51A-888.11';
            currentVehicle.brand = 'Mercedes-Benz';
            currentVehicle.model = 'C200';
            currentVehicle.year = 2024;
            currentVehicle.payload = '5 Chỗ';
          } else if (currentVehicle.plate === '51G-999.22' || currentVehicle.plate === '51A-999.22') {
            currentVehicle.id = '51A-999.22';
            currentVehicle.plate = '51A-999.22';
            currentVehicle.brand = 'Toyota';
            currentVehicle.model = 'Camry';
            currentVehicle.year = 2023;
            currentVehicle.payload = '5 Chỗ';
          } else if (currentVehicle.plate === '29A-111.11') {
            currentVehicle.brand = 'Honda';
            currentVehicle.model = 'CR-V';
            currentVehicle.year = 2024;
            currentVehicle.payload = '7 Chỗ';
          }
        }

        // 2. Bổ sung thông tin phần cứng thiết bị nếu bản ghi chưa có
        const seed = SEED_VEHICLES.find(s => s.plate === currentVehicle.plate || s.id === currentVehicle.id);
        if (seed && (!currentVehicle.gpsImei || !currentVehicle.cameraImei)) {
          hasUpdate = true;
          currentVehicle = {
            ...currentVehicle,
            gpsImei: currentVehicle.gpsImei || seed.gpsImei,
            gpsSerial: currentVehicle.gpsSerial || seed.gpsSerial,
            gpsInstallDate: currentVehicle.gpsInstallDate || seed.gpsInstallDate,
            cameraImei: currentVehicle.cameraImei || seed.cameraImei,
            cameraSerial: currentVehicle.cameraSerial || seed.cameraSerial,
            cameraInstallDate: currentVehicle.cameraInstallDate || seed.cameraInstallDate,
            firstImageReceivedAt: currentVehicle.firstImageReceivedAt || seed.firstImageReceivedAt,
          };
        }
        return currentVehicle;
      });

      if (hasUpdate) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(enriched));
        return enriched;
      }
      return parsed;
    } catch {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_VEHICLES));
      return SEED_VEHICLES;
    }
  }

  private lastSyncMap: Record<string, number> = {};

  private saveStorage(vehicles: Vehicle[], silent: boolean = false) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(vehicles));
    if (!silent) {
      // Phát sự kiện đồng bộ đa Tab và thông báo cho các component trong cùng tab
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new CustomEvent('dl_vehicles_updated', { detail: vehicles }));
    }
  }

  /**
   * Đồng bộ dữ liệu phương tiện từ Backend API (nếu có token) và điều hòa trạng thái với các hợp đồng đang hiệu lực.
   */
  async syncWithBackend(tenantId: string, force: boolean = false): Promise<Vehicle[]> {
    const now = Date.now();
    const lastSync = this.lastSyncMap[tenantId] || 0;
    if (!force && now - lastSync < 10_000) {
      // Bỏ qua nếu vừa mới đồng bộ trong 10 giây để chống loop và spam API
      const all = this.initStorage();
      return all.filter(v => v.tenantId === tenantId);
    }
    this.lastSyncMap[tenantId] = now;

    let all = this.initStorage();

    // 1. Đồng bộ trạng thái phương tiện dựa trên hợp đồng thuê thực tế
    try {
      const rawContracts = localStorage.getItem('sys_e_contracts');
      if (rawContracts) {
        const contracts = JSON.parse(rawContracts);
        if (Array.isArray(contracts)) {
          const activeContractPlates = new Set(
            contracts
              .filter((c: any) => c.status === 'ACTIVE' && (!c.tenantId || c.tenantId === tenantId))
              .map((c: any) => String(c.carPlate || c.contractData?.carPlate || '').trim().toUpperCase())
              .filter(Boolean)
          );

          let hasChanges = false;
          all = all.map(v => {
            if (v.tenantId !== tenantId) return v;
            const normPlate = v.plate.trim().toUpperCase();
            if (activeContractPlates.has(normPlate) && v.status !== 'RENTED') {
              hasChanges = true;
              return { ...v, status: 'RENTED', updatedAt: Date.now() };
            }
            return v;
          });

          if (hasChanges) {
            this.saveStorage(all, true);
          }
        }
      }
    } catch (cErr) {
      console.warn('Lỗi kiểm tra hợp đồng khi đồng bộ xe:', cErr);
    }

    // 2. Thử fetch từ backend API nếu có xác thực
    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
      if (token) {
        const res = await axiosClient.get('/vehicles');
        const beData = res.data?.data || res.data;
        if (Array.isArray(beData) && beData.length > 0) {
          let updated = false;
          beData.forEach((beVehicle: any) => {
            const plate = (beVehicle.licensePlate || beVehicle.plate || '').trim().toUpperCase();
            if (!plate) return;
            const normalizedBePlate = plate.replace(/\./g, '');
            const existingIdx = all.findIndex(
              v => v.tenantId === tenantId && v.plate.trim().toUpperCase().replace(/\./g, '') === normalizedBePlate
            );
            if (existingIdx >= 0) {
              const existing = all[existingIdx];
              const newBackendId = beVehicle.id ? Number(beVehicle.id) : existing.backendId;
              const newStatus = (beVehicle.status as VehicleStatus) || existing.status;
              const newBrand = beVehicle.brand || existing.brand;
              const newModel = beVehicle.model || existing.model;
              const newYear = Number(beVehicle.year) || existing.year;
              const newPhone = beVehicle.driverPhone || existing.driverPhone;

              if (
                existing.backendId !== newBackendId ||
                existing.status !== newStatus ||
                existing.brand !== newBrand ||
                existing.model !== newModel ||
                existing.year !== newYear ||
                existing.driverPhone !== newPhone
              ) {
                all[existingIdx] = {
                  ...existing,
                  backendId: newBackendId,
                  status: newStatus,
                  brand: newBrand,
                  model: newModel,
                  year: newYear,
                  driverPhone: newPhone,
                  updatedAt: Date.now()
                };
                updated = true;
              }
            } else {
              all.push({
                id: plate,
                backendId: beVehicle.id ? Number(beVehicle.id) : undefined,
                plate,
                brand: beVehicle.brand || 'Hyundai',
                model: beVehicle.model || 'Thương mại',
                year: Number(beVehicle.year) || new Date().getFullYear(),
                payload: beVehicle.payload || 'Tiêu chuẩn',
                status: (beVehicle.status as VehicleStatus) || 'AVAILABLE',
                driver: beVehicle.driver || 'Chưa xếp tài',
                tenantId,
                createdAt: Date.now(),
                updatedAt: Date.now()
              });
              updated = true;
            }
          });
          if (updated) {
            this.saveStorage(all, true);
          }
        }
      }
    } catch {
      // Backend offline hoặc chưa có dữ liệu thì giữ nguyên local storage
    }

    return all.filter(v => v.tenantId === tenantId);
  }

  /**
   * Lấy danh sách phương tiện theo Doanh nghiệp (tenantId) kèm bộ lọc tìm kiếm & trạng thái.
   */
  async getFleetList(tenantId: string, filter?: VehicleFilter): Promise<Vehicle[]> {
    // Tự động đồng bộ với backend nếu có token xác thực
    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
      if (token) {
        await this.syncWithBackend(tenantId);
      }
    } catch {
      // Graceful fallback nếu backend đang offline
    }

    const all = this.initStorage();
    let tenantVehicles = all.filter(v => v.tenantId === tenantId);

    if (filter?.status && filter.status !== 'ALL') {
      tenantVehicles = tenantVehicles.filter(v => v.status === filter.status);
    }

    if (filter?.search) {
      const q = filter.search.toLowerCase().trim();
      tenantVehicles = tenantVehicles.filter(
        v =>
          matchesPlate(v.plate, q) ||
          v.plate.toLowerCase().includes(q) ||
          v.brand.toLowerCase().includes(q) ||
          v.model.toLowerCase().includes(q) ||
          (v.driver && v.driver.toLowerCase().includes(q))
      );
    }

    return tenantVehicles;
  }

  /**
   * Lấy chi tiết phương tiện theo ID / Biển số.
   */
  async getVehicleById(tenantId: string, id: string): Promise<Vehicle | null> {
    const all = this.initStorage();
    const found = all.find(v => v.tenantId === tenantId && (v.id === id || v.plate === id));
    return found || null;
  }

  /**
   * Thêm mới phương tiện vào doanh nghiệp. Kiểm tra chống trùng biển số.
   */
  async createVehicle(
    tenantId: string,
    data: {
      plate: string;
      brand: string;
      model: string;
      year: number;
      payload: string;
      status?: VehicleStatus;
      driver?: string;
      driverPhone?: string;
      notes?: string;
      gpsImei?: string;
      gpsSerial?: string;
      gpsInstallDate?: string;
      cameraImei?: string;
      cameraSerial?: string;
      cameraInstallDate?: string;
      firstImageReceivedAt?: string;
    }
  ): Promise<Vehicle> {
    const all = this.initStorage();
    const cleanPlate = data.plate.trim().toUpperCase();

    // Kiểm tra trùng biển số trong cùng doanh nghiệp
    const isExisted = all.some(
      v => v.tenantId === tenantId && v.plate.toUpperCase() === cleanPlate
    );
    if (isExisted) {
      throw new Error(`Biển số xe "${cleanPlate}" đã tồn tại trong hệ thống!`);
    }

    const now = Date.now();
    const newVehicle: Vehicle = {
      id: cleanPlate,
      plate: cleanPlate,
      brand: data.brand.trim() || 'Toyota',
      model: data.model.trim() || 'Vios',
      year: Number(data.year) || new Date().getFullYear(),
      payload: data.payload.trim() || '5 Chỗ',
      status: data.status || 'AVAILABLE',
      driver: data.driver?.trim() || 'Chưa xếp tài',
      driverPhone: data.driverPhone?.trim() || '',
      speed: '0 km/h',
      lat: 16.047079 + (Math.random() - 0.5) * 0.02,
      lng: 108.206230 + (Math.random() - 0.5) * 0.02,
      gpsOnline: true,
      cameraOnline: Boolean(data.cameraImei),
      gpsImei: data.gpsImei?.trim() || '',
      gpsSerial: data.gpsSerial?.trim() || '',
      gpsInstallDate: data.gpsInstallDate || '',
      cameraImei: data.cameraImei?.trim() || '',
      cameraSerial: data.cameraSerial?.trim() || '',
      cameraInstallDate: data.cameraInstallDate || '',
      firstImageReceivedAt: data.firstImageReceivedAt || '',
      tenantId,
      createdAt: now,
      updatedAt: now,
      notes: data.notes?.trim() || '',
    };

    // Đồng bộ lên backend API trước khi ghi localStorage nếu có phiên đăng nhập
    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
      if (token) {
        const payloadLower = (data.payload || '').toLowerCase();
        const vType =
          payloadLower.includes('xe máy') || payloadLower.includes('mô tô') || payloadLower.includes('moto')
            ? 'MOTORCYCLE'
            : payloadLower.includes('chỗ') || payloadLower.includes('car')
              ? 'CAR'
              : 'TRUCK';
        const res = await axiosClient.post('/vehicles', {
          licensePlate: cleanPlate,
          vehicleType: vType,
          brand: data.brand.trim() || 'Hyundai',
          model: data.model.trim() || 'Thương mại',
          year: data.year,
          driverPhone: data.driverPhone?.trim() || undefined,
        });
        const createdId = res.data?.data?.id;
        if (createdId) {
          newVehicle.backendId = Number(createdId);
        }
      }
    } catch (apiErr: any) {
      if (apiErr?.response) {
        throw new Error(apiErr.response.data?.message || 'Không thể lưu phương tiện lên hệ thống.');
      }
      console.warn('Backend không phản hồi, tạm lưu phương tiện cục bộ:', apiErr);
    }

    all.unshift(newVehicle);
    this.saveStorage(all);

    return newVehicle;
  }

  /**
   * Cập nhật thông tin phương tiện.
   */
  async updateVehicle(
    tenantId: string,
    id: string,
    data: Partial<Omit<Vehicle, 'id' | 'tenantId' | 'createdAt'>>
  ): Promise<Vehicle> {
    const all = this.initStorage();
    const index = all.findIndex(v => v.tenantId === tenantId && (v.id === id || v.plate === id));
    if (index === -1) {
      throw new Error(`Không tìm thấy phương tiện "${id}"`);
    }

    const existing = all[index];
    // Bảo toàn mốc thời gian nhận hình ảnh đầu tiên nếu đã từng được ghi nhận
    const preservedFirstImage = existing.firstImageReceivedAt || data.firstImageReceivedAt || '';

    const updatedVehicle: Vehicle = {
      ...existing,
      ...data,
      firstImageReceivedAt: preservedFirstImage,
      updatedAt: Date.now(),
    };

    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
      if (token && updatedVehicle.backendId) {
        await axiosClient.put(`/vehicles/${updatedVehicle.backendId}`, {
          licensePlate: data.plate,
          brand: data.brand,
          model: data.model,
          year: data.year,
          driverPhone: data.driverPhone,
          status: data.status,
        });
      }
    } catch (apiErr: any) {
      console.warn('Cập nhật phương tiện trên backend chưa thành công:', apiErr?.response?.data?.message || apiErr);
    }

    all[index] = updatedVehicle;
    this.saveStorage(all);
    return updatedVehicle;
  }

  /**
   * Phương thức: recordFirstImageIfCaptured
   * Mục đích: Tự động ghi nhận mốc thời gian khi thiết bị Camera chụp bức ảnh đầu tiên gửi về hệ thống sau khi lắp đặt.
   * 
   * Thuật toán và luồng xử lý:
   * 1. Bước 1 - Tìm kiếm phương tiện: Tra cứu phương tiện theo `tenantId` và `idOrPlate` trong kho lưu trữ dữ liệu.
   *    Nếu không tìm thấy, trả về `null` để tránh lỗi ngoại lệ không mong muốn.
   * 2. Bước 2 - Kiểm tra tính nguyên vẹn:
   *    - Nếu phương tiện ĐÃ CÓ mốc `firstImageReceivedAt` từ trước: Lập tức trả về đối tượng hiện tại,
   *      bảo toàn 100% mốc kích hoạt ban đầu và không bao giờ ghi đè dữ liệu lịch sử.
   * 3. Bước 3 - Ghi nhận mốc kích hoạt:
   *    - Nếu phương tiện CHƯA CÓ mốc: Gán thời gian theo tham số `capturedAt` (nếu thiết bị truyền lên)
   *      hoặc tự động lấy thời điểm hiện tại (`new Date().toISOString().slice(0, 16)`).
   * 4. Bước 4 - Cập nhật và lưu trữ: Cập nhật trường `updatedAt` và lưu lại vào Storage.
   * 
   * @param tenantId Mã định danh doanh nghiệp thuê xe
   * @param idOrPlate ID phương tiện hoặc Biển số xe
   * @param capturedAt Thời điểm chụp ảnh từ thiết bị (tùy chọn)
   * @returns Phương tiện đã cập nhật hoặc null nếu không tìm thấy
   */
  async recordFirstImageIfCaptured(
    tenantId: string,
    idOrPlate: string,
    capturedAt?: string
  ): Promise<Vehicle | null> {
    const all = this.initStorage();
    const index = all.findIndex(v => v.tenantId === tenantId && (v.id === idOrPlate || v.plate === idOrPlate));
    if (index === -1) return null;

    const existing = all[index];
    if (existing.firstImageReceivedAt) {
      return existing; // Đã có mốc trước đó, bảo toàn
    }

    const recordedTime = capturedAt || new Date().toISOString().slice(0, 16);
    existing.firstImageReceivedAt = recordedTime;
    existing.updatedAt = Date.now();
    all[index] = existing;
    this.saveStorage(all);
    return existing;
  }

  /**
   * Cập nhật trạng thái xe theo Máy trạng thái hữu hạn 6 cấp độ.
   * Ngăn chặn việc chuyển trực tiếp từ RENTED sang AVAILABLE mà chưa qua PENDING_INSPECTION.
   */
  async updateVehicleStatus(
    tenantId: string,
    plateOrId: string,
    targetStatus: VehicleStatus,
    reason?: string
  ): Promise<Vehicle> {
    const vehicle = await this.getVehicleById(tenantId, plateOrId);
    if (!vehicle) {
      throw new Error(`Không tìm thấy phương tiện "${plateOrId}"`);
    }

    const currentStatus = vehicle.status;

    // RÀNG BUỘC MÁY TRẠNG THÁI:
    // 1. Xe đang thuê (RENTED) không được phép nhảy trực tiếp sang AVAILABLE
    if (currentStatus === 'RENTED' && targetStatus === 'AVAILABLE') {
      throw new Error(
        'Vi phạm quy trình: Phương tiện đang thuê bắt buộc phải chuyển sang Chờ kiểm tra trước khi được xác nhận Sẵn sàng!'
      );
    }

    if (
      vehicle.backendId &&
      (currentStatus === 'PENDING_INSPECTION' || currentStatus === 'MAINTENANCE') &&
      (targetStatus === 'AVAILABLE' || targetStatus === 'MAINTENANCE')
    ) {
      try {
        const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
        if (token) {
          await axiosClient.post(`/vehicles/${vehicle.backendId}/inspect`, {
            passed: targetStatus === 'AVAILABLE',
          });
        }
      } catch (apiErr: any) {
        console.warn('Nghiệm thu xe trên backend chưa thành công:', apiErr?.response?.data?.message || apiErr);
      }
    }

    return this.updateVehicle(tenantId, vehicle.id, {
      status: targetStatus,
      notes: reason ? `${vehicle.notes || ''} [${new Date().toLocaleDateString('vi-VN')}]: ${reason}`.trim() : vehicle.notes,
    });
  }

  /**
   * Xóa phương tiện khỏi hệ thống.
   * Chặn xóa nếu xe đang trong hợp đồng thuê RENTED.
   */
  async deleteVehicle(tenantId: string, id: string): Promise<boolean> {
    const all = this.initStorage();
    const target = all.find(v => v.tenantId === tenantId && (v.id === id || v.plate === id));
    if (!target) {
      throw new Error(`Không tìm thấy phương tiện "${id}"`);
    }

    if (target.status === 'RENTED') {
      throw new Error('Không thể xóa phương tiện đang trong hợp đồng thuê. Vui lòng hoàn tất thu hồi xe trước khi xóa!');
    }

    // Đồng bộ xóa trên backend API nếu có token và backendId số
    try {
      const token = localStorage.getItem('token') || sessionStorage.getItem('sys_core_token');
      if (token && target.backendId) {
        await axiosClient.delete(`/vehicles/${target.backendId}`);
      }
    } catch (apiErr: any) {
      throw new Error(apiErr?.response?.data?.message || 'Không thể xóa phương tiện trên hệ thống.');
    }

    const remaining = all.filter(v => !(v.tenantId === tenantId && (v.id === id || v.plate === id)));
    this.saveStorage(remaining);

    return true;
  }
}

export const vehicleService = new VehicleService();

