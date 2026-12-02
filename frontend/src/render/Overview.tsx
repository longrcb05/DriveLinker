/**
 * @file Overview.tsx
 * @module Frontend/Dashboard
 * @description Bảng điều khiển Tổng quan Vận hành & Bản đồ Số Giám sát Đội xe (Executive Fleet Telematics Dashboard).
 * 
 * KIẾN TRÚC & TÍNH NĂNG KỸ THUẬT:
 * 1. Tích hợp Bản đồ Số GIS (Leaflet & Google Maps Tile Server):
 *    - Sử dụng `react-leaflet` để dựng bản đồ số tương tác mượt mà.
 *    - Hỗ trợ chuyển đổi linh hoạt giữa 2 chế độ bản đồ: 'm' (Roadmap - Bản đồ đường bộ) và 'y' (Hybrid/Satellite - Vệ tinh).
 *    - Tự động định vị tâm bản đồ (`mapCenter`) theo tọa độ trụ sở chính của từng doanh nghiệp (Đà Nẵng, TP.HCM, Hà Nội).
 * 
 * 2. Biểu tượng Phương tiện Tương tác (Interactive Vehicle Marker):
 *    - Khởi tạo Marker dạng `L.divIcon` HTML thuần, nhúng trực tiếp biển số xe, màu sắc phân cấp mức độ an toàn
 *      (Đỏ: Nguy hiểm, Vàng: Cảnh báo, Xanh: An toàn) và hiệu ứng xung nhịp `animate-pulse` khi có rủi ro.
 * 
 * 3. Phân quyền Hiển thị Dữ liệu Tài chính (RBAC Financial Data Masking):
 *    - Quản lý (`TENANT_ADMIN`, `SUPER_ADMIN_VIEW`): Xem chi tiết doanh thu, cơ cấu cho thuê/dịch vụ, tỷ lệ hoàn thành chỉ tiêu.
 *    - Nhân viên (`TENANT_STAFF`): Tự động che thông tin doanh thu dưới dạng `***` kèm huy hiệu khóa bảo mật.
 * 
 * 4. Ngăn trượt Chi tiết Phụ trợ (Sliding Right Drawer):
 *    - Bấm vào bất kỳ thẻ trạng thái xe hoặc danh sách cảnh báo sẽ mở Drawer chi tiết bên phải màn hình để tìm kiếm/lọc xe.
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '../context/languageStore';
import { isManagerRole } from '../utils/roleUtils';
import { vehicleService } from '../services/vehicleService';
import { dashboardService, alertService } from '../api/dashboardService';
import contractService from '../api/contractService';
import { hasRealTenantToken } from '../api/axiosClient';
import {
  ChevronRight, ChevronLeft, Truck, AlertTriangle,
  MapPin, CheckCircle2, RefreshCw,
  Clock, Wallet, TrendingUp, BellRing, Wrench, X, Search, Lock,
  ArrowUpRight, Navigation, Eye, Radio, Calendar, FileText, Target
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * Khởi tạo biểu tượng xe Google Maps phong cách Telematics chuyên nghiệp.
 * Tự động tính toán màu sắc viền, bóng đổ và hiệu ứng nhấp nháy dựa trên mức độ an toàn:
 * - ĐỎ (RED/ALERT): Cảnh báo nguy hiểm cao (ngủ gật, nháy đỏ cảnh báo khẩn)
 * - CAM (ORANGE): Cảnh báo mức 2 (ngáp sâu kéo dài, mất tập trung cấp 2)
 * - VÀNG (YELLOW/WARNING): Cảnh báo chú ý (cúi đầu, lệch làn nhẹ)
 * - XANH (GREEN): Vận hành an toàn / tỉnh táo
 * 
 * @param {string} safetyStatus - Trạng thái an toàn ('RED', 'ORANGE', 'YELLOW', 'GREEN' hoặc 'ALERT', 'WARNING')
 * @param {string} plate - Biển số xe hiển thị trên nhãn Marker
 * @returns {L.DivIcon} Đối tượng DivIcon của Leaflet sẵn sàng render lên map layer
 */
const createVehicleIcon = (safetyStatus: string, plate: string) => {
  const isAlert = safetyStatus === 'RED' || safetyStatus === 'ALERT';
  const isOrange = safetyStatus === 'ORANGE';
  const isWarning = safetyStatus === 'YELLOW' || safetyStatus === 'WARNING';
  const color = isAlert ? '#EF4444' : isOrange ? '#F97316' : isWarning ? '#EAB308' : '#10B981';
  const shadow = isAlert ? 'rgba(239, 68, 68, 0.55)' : isOrange ? 'rgba(249, 115, 22, 0.5)' : isWarning ? 'rgba(234, 179, 8, 0.5)' : 'rgba(16, 185, 129, 0.45)';
  const pulse = isAlert ? 'animate-pulse' : '';

  return L.divIcon({
    className: 'custom-vehicle-marker',
    html: `
      <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: pointer;">
        <div style="background: white; border: 1.5px solid ${color}; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 800; font-family: monospace; color: #0f172a; box-shadow: 0 2px 4px rgba(0,0,0,0.18); white-space: nowrap; margin-bottom: 2px;">
          ${plate}
        </div>
        <div style="width: 30px; height: 30px; border-radius: 50%; background: ${color}; display: flex; align-items: center; justify-content: center; color: white; box-shadow: 0 4px 10px ${shadow}; border: 2.5px solid white;" class="${pulse}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/>
            <path d="M15 18H9"/>
            <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
            <circle cx="17" cy="18" r="2"/>
            <circle cx="7" cy="18" r="2"/>
          </svg>
        </div>
        <div style="width: 0; height: 0; border-left: 5px solid transparent; border-right: 5px solid transparent; border-top: 6px solid ${color}; margin-top: -1px;"></div>
      </div>
    `,
    iconSize: [44, 54],
    iconAnchor: [22, 54],
    popupAnchor: [0, -50]
  });
};

/**
 * Component tự động cập nhật tâm bản đồ và làm mới kích thước Leaflet.
 */
function MapUpdater({ center, zoom, refreshKey }: { center: [number, number]; zoom: number; refreshKey: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom);
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => clearTimeout(timer);
  }, [center, zoom, map, refreshKey]);
  return null;
}

// === BỘ DỮ LIỆU DEMO ĐA DOANH NGHIỆP CHI TIẾT ===
// Tối ưu 
type OverviewVehicle = {
  id: string; lat: number; lng: number; status: string; safetyStatus: string;
  safetyLabel: string; type: string; driver: string; speed: string;
};
type OverviewAlert = { id: string; vehicle: string; type: string; time: string; message: string };
type DashboardData = {
  center: [number, number];
  revenue: { amount: string; growth: string; growthPercent: string; rentalRevenue: string; serviceRevenue: string; utilization: string; collection: string };
  vehicles: OverviewVehicle[];
  alerts: OverviewAlert[];
};

const MOCK_DATA_BY_TENANT: Record<string, DashboardData> = {
  'COMPANY_A': {
    center: [16.054407, 108.202167], // Đà Nẵng
    revenue: {
      amount: '128.5',
      growth: 'Tăng 12%',
      growthPercent: '+12.4%',
      rentalRevenue: '96.4 Tr',
      serviceRevenue: '32.1 Tr',
      utilization: '66%',
      collection: '85%'
    },
    vehicles: [
      { id: '43A-112.22', lat: 16.054407, lng: 108.202167, status: 'RENTING', safetyStatus: 'GREEN', safetyLabel: 'Lái xe an toàn / Tỉnh táo', type: 'Hyundai Accent', driver: 'Trần Văn Bình', speed: '58 km/h' },
      { id: '29A-123.45', lat: 16.047079, lng: 108.206230, status: 'RENTING', safetyStatus: 'YELLOW', safetyLabel: 'Cảnh báo vàng / Mất tập trung nhẹ', type: 'Toyota Vios', driver: 'Nguyễn Văn A', speed: '52 km/h' },
      { id: '51A-987.65', lat: 16.038000, lng: 108.212000, status: 'RENTING', safetyStatus: 'ORANGE', safetyLabel: 'Cảnh báo cam / Ngáp sâu liên tục', type: 'Mazda CX-5', driver: 'Trần Thị B', speed: '45 km/h' },
      { id: '15A-456.78', lat: 16.035000, lng: 108.225000, status: 'RENTING', safetyStatus: 'GREEN', safetyLabel: 'Lái xe an toàn / Tỉnh táo', type: 'Kia K3', driver: 'Lê Văn C', speed: '58 km/h' },
      { id: '43A-789.01', lat: 16.062000, lng: 108.218000, status: 'AVAILABLE', safetyStatus: 'GREEN', safetyLabel: 'An toàn / Sẵn sàng', type: 'VinFast VF8', driver: 'Hoàng Văn D', speed: '60 km/h' },
    ],
    alerts: []
  },
  'COMPANY_B': {
    center: [10.762622, 106.660172], // TP. Hồ Chí Minh
    revenue: {
      amount: '450.2',
      growth: 'Tăng 25%',
      growthPercent: '+25.0%',
      rentalRevenue: '360.0 Tr',
      serviceRevenue: '90.2 Tr',
      utilization: '85%',
      collection: '92%'
    },
    vehicles: [
      { id: '51A-888.11', lat: 10.762622, lng: 106.660172, status: 'RENTING', safetyStatus: 'ORANGE', safetyLabel: 'Cảnh báo cam / Ngáp sâu kéo dài', type: 'Mercedes-Benz C200', driver: 'Phạm Văn D', speed: '50 km/h' },
      { id: '51A-999.22', lat: 10.775000, lng: 106.700000, status: 'AVAILABLE', safetyStatus: 'GREEN', safetyLabel: 'Lái xe an toàn', type: 'Toyota Camry', driver: 'Hoàng Thị E', speed: '0 km/h' },
    ],
    alerts: []
  },
  'COMPANY_C': {
    center: [21.028511, 105.804817], // Hà Nội
    revenue: {
      amount: '15.8',
      growth: 'Giảm 2%',
      growthPercent: '-2.1%',
      rentalRevenue: '12.6 Tr',
      serviceRevenue: '3.2 Tr',
      utilization: '60%',
      collection: '98%'
    },
    vehicles: [
      { id: '29A-111.11', lat: 21.028511, lng: 105.804817, status: 'RENTING', safetyStatus: 'GREEN', safetyLabel: 'Lái xe an toàn', type: 'Honda CR-V', driver: 'Vũ Thị H', speed: '35 km/h' }
    ],
    alerts: []
  }
};

const VIETNAM_OVERVIEW_CENTER: [number, number] = [16.0471, 108.2068];
const DEFAULT_DATA = MOCK_DATA_BY_TENANT['COMPANY_A'];

const isValidGpsCoord = (lat?: number | null, lng?: number | null): boolean =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  !(lat === 0 && lng === 0) &&
  lat >= -90 &&
  lat <= 90 &&
  lng >= -180 &&
  lng <= 180;

interface OverviewContractItem {
  tenantId?: string;
  status?: string;
  startTime?: string;
  rentStartDate?: string;
  createdAt?: string;
  date?: string;
  totalRentalAmount?: number | string;
  price?: number | string;
}

interface BackendDashboardSummary {
  totalVehicles?: number;
  rentedVehicles?: number;
  availableVehicles?: number;
  maintenanceVehicles?: number;
  activeAlerts?: number;
}

interface RawBackendAlert {
  id?: number | string;
  eventId?: string;
  vehiclePlate?: string;
  vehicle?: { licensePlate?: string };
  severityLevel?: string;
  alertType?: string;
  occurredAt?: string;
  message?: string;
  alertMessage?: string;
  description?: string;
}

interface StatCardProps {
  title: string;
  value: number | string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  onClick?: () => void;
  active?: boolean;
  desc?: string;
  badge?: string;
}

export default function Overview() {
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const [userRole] = useState(localStorage.getItem('userRole') || 'TENANT_STAFF');
  const [tenantId] = useState(localStorage.getItem('tenantId') || 'COMPANY_A');

  // Kiểm tra quyền để hiển thị dữ liệu Doanh thu
  const isManager = isManagerRole(userRole);

  const [activePanel, setActivePanel] = useState<'ALL' | 'RENTING' | 'AVAILABLE' | 'MAINTENANCE' | 'ALERTS' | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  // Điều hướng thời gian xem Hiệu suất Doanh thu (Mặc định: tháng hiện tại, hỗ trợ quay lại các tháng trước)
  const [currentViewDate, setCurrentViewDate] = useState<Date>(() => new Date());

  const today = useMemo(() => new Date(), []);
  const isCurrentMonth = useMemo(() => {
    return currentViewDate.getFullYear() === today.getFullYear() &&
      currentViewDate.getMonth() === today.getMonth();
  }, [currentViewDate, today]);

  const canGoNextMonth = !isCurrentMonth;

  const handlePrevMonth = () => {
    setCurrentViewDate(prev => {
      const d = new Date(prev);
      d.setMonth(d.getMonth() - 1);
      return d;
    });
  };

  const handleNextMonth = () => {
    if (!canGoNextMonth) return;
    setCurrentViewDate(prev => {
      const d = new Date(prev);
      d.setMonth(d.getMonth() + 1);
      return d;
    });
  };

  // Dữ liệu xe thực tế từ vehicleService & MOCK_DATA (không rò rỉ dữ liệu mẫu vào công ty mới/đang kết nối BE)
  const isStrictEmptyTenant = hasRealTenantToken() || !MOCK_DATA_BY_TENANT[tenantId];
  const defaultTenantData = MOCK_DATA_BY_TENANT[tenantId] || DEFAULT_DATA;
  const [mapCenter, setMapCenter] = useState<[number, number]>(
    isStrictEmptyTenant ? VIETNAM_OVERVIEW_CENTER : defaultTenantData.center
  );
  const [mapZoom, setMapZoom] = useState<number>(isStrictEmptyTenant ? 6 : 13);
  const [vehicles, setVehicles] = useState<OverviewVehicle[]>(isStrictEmptyTenant ? [] : defaultTenantData.vehicles);
  const [alerts, setAlerts] = useState<OverviewAlert[]>(isStrictEmptyTenant ? [] : defaultTenantData.alerts);
  const [backendContracts, setBackendContracts] = useState<OverviewContractItem[] | null>(null);
  const [mapType, setMapType] = useState<'m' | 'y'>('m');
  const [backendSummary, setBackendSummary] = useState<BackendDashboardSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshToast, setRefreshToast] = useState<{ show: boolean; msg: string; type: 'success' | 'error' } | null>(null);
  const [safetyFilter, setSafetyFilter] = useState<'ALL' | 'RED' | 'ORANGE' | 'YELLOW' | 'GREEN'>('ALL');

  const fetchDashboardData = useCallback(async (isManual: boolean = false) => {
    setIsLoading(true);
    try {
      const isRealToken = hasRealTenantToken();
      const demoTenantData = MOCK_DATA_BY_TENANT[tenantId];
      const normalizePlate = (p: string) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

      // 1. Tải song song danh sách xe, tổng quan KPI, cảnh báo đang mở & hợp đồng từ Backend (khi dùng JWT thật)
      const [fleetRes, summaryRes, alertsRes, contractsRes] = await Promise.allSettled([
        vehicleService.getFleetList(tenantId),
        isRealToken ? dashboardService.getSummary() : Promise.resolve(null),
        isRealToken ? alertService.getAlerts('NEW') : Promise.resolve(null),
        isRealToken ? contractService.getAll() : Promise.resolve(null),
      ]);

      const fleet = fleetRes.status === 'fulfilled' ? fleetRes.value : [];

      if (summaryRes.status === 'fulfilled' && summaryRes.value) {
        const data = summaryRes.value.data || summaryRes.value;
        setBackendSummary(data);
      }

      if (contractsRes.status === 'fulfilled' && contractsRes.value) {
        const cList = contractsRes.value.data || contractsRes.value;
        if (Array.isArray(cList)) {
          setBackendContracts(cList);
        }
      }

      // 2. Gom mức độ cảnh báo thực tế đang mở theo từng biển số xe (FE-H4: không tô màu giả bằng idx % 4)
      const alertRankMap: Record<string, number> = { WARNING: 1, LOW: 1, MEDIUM: 2, DANGER: 2, HIGH: 3, CRITICAL: 3 };
      const alertSeverityByPlate = new Map<string, { safetyStatus: string; safetyLabel: string; rank: number }>();

      if (isRealToken) {
        const rawAlerts =
          alertsRes.status === 'fulfilled' && alertsRes.value
            ? (alertsRes.value.data || alertsRes.value)
            : [];
        if (Array.isArray(rawAlerts)) {
          const mappedAlerts: OverviewAlert[] = (rawAlerts as RawBackendAlert[]).map((a) => {
            const plate = a.vehiclePlate || a.vehicle?.licensePlate || 'Xe hệ thống';
            const sev = String(a.severityLevel || '').toUpperCase();
            const rank = alertRankMap[sev] || 1;
            const safetyStatus =
              sev === 'CRITICAL' || sev === 'HIGH'
                ? 'RED'
                : sev === 'DANGER' || a.alertType === 'YAWN'
                  ? 'ORANGE'
                  : 'YELLOW';
            const safetyLabel =
              safetyStatus === 'RED'
                ? 'Cảnh báo đỏ / Nguy cơ ngủ gật'
                : safetyStatus === 'ORANGE'
                  ? 'Cảnh báo cam / Ngáp sâu liên tục'
                  : 'Cảnh báo vàng / Chú ý lái xe';

            const key = normalizePlate(plate);
            if (key) {
              const prev = alertSeverityByPlate.get(key);
              if (!prev || rank > prev.rank) {
                alertSeverityByPlate.set(key, { safetyStatus, safetyLabel, rank });
              }
            }

            return {
              id: String(a.id || a.eventId || Math.random()),
              type: a.alertType === 'DROWSINESS' ? 'Cảnh báo Ngủ gật' : a.alertType === 'YAWN' ? 'Cảnh báo Ngáp sâu' : (a.alertType || 'Cảnh báo an toàn'),
              vehicle: plate,
              time: a.occurredAt ? new Date(a.occurredAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong',
              message: a.message || a.alertMessage || a.description || 'Phát hiện dấu hiệu rủi ro an toàn từ camera AI'
            };
          });
          setAlerts(mappedAlerts);
        } else {
          setAlerts([]);
        }
      } else if (!demoTenantData) {
        setAlerts([]);
      }

      // 3. Ánh xạ đội xe & tính tâm bản đồ từ tọa độ GPS thực tế của doanh nghiệp (không ép Đà Nẵng)
      if (fleet && fleet.length > 0) {
        const mappedVehicles: OverviewVehicle[] = fleet.map((v) => {
          const hasGps = isValidGpsCoord(v.lat, v.lng);
          const lat = hasGps ? Number(v.lat) : (!isRealToken && demoTenantData ? demoTenantData.center[0] : 0);
          const lng = hasGps ? Number(v.lng) : (!isRealToken && demoTenantData ? demoTenantData.center[1] : 0);
          const isRenting = v.status === 'RENTED';
          const isMaint = v.status === 'MAINTENANCE' || v.status === 'PENDING_INSPECTION';

          const realAlert = alertSeverityByPlate.get(normalizePlate(v.plate || v.id));
          const safetyStatus = realAlert ? realAlert.safetyStatus : 'GREEN';
          const safetyLabel = realAlert
            ? realAlert.safetyLabel
            : isMaint
              ? 'Đang bảo dưỡng định kỳ'
              : isRenting
                ? 'Lái xe an toàn / Tỉnh táo'
                : 'Sẵn sàng vận hành';

          return {
            id: v.plate || v.id,
            lat,
            lng,
            status: isRenting ? 'RENTING' : isMaint ? 'MAINTENANCE' : 'AVAILABLE',
            safetyStatus,
            safetyLabel,
            type: `${v.brand} ${v.model}`,
            driver: v.driver || 'Chưa xếp tài',
            speed: v.speed || '0 km/h'
          };
        });
        setVehicles(mappedVehicles);

        const gpsVehicles = mappedVehicles.filter((mv) => isValidGpsCoord(mv.lat, mv.lng));
        if (gpsVehicles.length > 0) {
          const avgLat = gpsVehicles.reduce((sum, mv) => sum + mv.lat, 0) / gpsVehicles.length;
          const avgLng = gpsVehicles.reduce((sum, mv) => sum + mv.lng, 0) / gpsVehicles.length;
          setMapCenter([avgLat, avgLng]);
          setMapZoom(13);
        } else if (!isRealToken && demoTenantData) {
          setMapCenter(demoTenantData.center);
          setMapZoom(13);
        } else {
          setMapCenter(VIETNAM_OVERVIEW_CENTER);
          setMapZoom(6);
        }
      } else {
        const fallbackList = !isRealToken && demoTenantData ? demoTenantData.vehicles : [];
        setVehicles(fallbackList);
        if (!isRealToken && demoTenantData) {
          setMapCenter(demoTenantData.center);
          setMapZoom(13);
        } else {
          setMapCenter(VIETNAM_OVERVIEW_CENTER);
          setMapZoom(6);
        }
      }

      if (isManual) {
        setRefreshKey(k => k + 1);
        setRefreshToast({
          show: true,
          msg: language === 'vi' ? 'Đã làm mới dữ liệu hệ thống thành công' : 'System data refreshed successfully',
          type: 'success'
        });
        setTimeout(() => setRefreshToast(null), 3000);
      }
    } catch (err) {
      console.error('Lỗi khi tải lại dữ liệu Overview:', err);
      if (isManual) {
        setRefreshToast({
          show: true,
          msg: language === 'vi' ? 'Lỗi khi làm mới dữ liệu' : 'Error refreshing data',
          type: 'error'
        });
        setTimeout(() => setRefreshToast(null), 3000);
      }
    } finally {
      setIsLoading(false);
    }
  }, [tenantId, language]);

  // Tải dữ liệu ban đầu và lắng nghe sự kiện đồng bộ
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void fetchDashboardData(false);
    }, 0);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const handleDataUpdate = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void fetchDashboardData(false);
      }, 500);
    };

    window.addEventListener('dl_vehicles_updated', handleDataUpdate);
    window.addEventListener('drivelinker:platform-sync', handleDataUpdate);
    return () => {
      window.clearTimeout(initialTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('dl_vehicles_updated', handleDataUpdate);
      window.removeEventListener('drivelinker:platform-sync', handleDataUpdate);
    };
  }, [fetchDashboardData]);

  const kpiStats = useMemo(() => {
    if (backendSummary) {
      return {
        totalVehicles: backendSummary.totalVehicles ?? vehicles.length,
        renting: backendSummary.rentedVehicles ?? vehicles.filter((v) => v.status === 'RENTING' || v.status === 'RENTED').length,
        available: backendSummary.availableVehicles ?? vehicles.filter((v) => v.status === 'AVAILABLE').length,
        maintenance: backendSummary.maintenanceVehicles ?? vehicles.filter((v) => v.status === 'MAINTENANCE' || v.status === 'PENDING_INSPECTION').length,
        aiAlerts: backendSummary.activeAlerts ?? alerts.length
      };
    }
    return {
      totalVehicles: vehicles.length,
      renting: vehicles.filter((v) => v.status === 'RENTING' || v.status === 'RENTED').length,
      available: vehicles.filter((v) => v.status === 'AVAILABLE').length,
      maintenance: vehicles.filter((v) => v.status === 'MAINTENANCE' || v.status === 'PENDING_INSPECTION').length,
      aiAlerts: alerts.length
    };
  }, [vehicles, alerts, backendSummary]);

  // Tính toán số liệu Hiệu suất Doanh thu dựa trên tháng được chọn (currentViewDate) và dữ liệu hợp đồng thực tế (FE-H4)
  const revenueData = useMemo(() => {
    const isRealOrCustom = hasRealTenantToken() || !MOCK_DATA_BY_TENANT[tenantId];
    const baseRevenue = (MOCK_DATA_BY_TENANT[tenantId] || DEFAULT_DATA).revenue;
    const baseAmountNum = isRealOrCustom ? 0 : (parseFloat(baseRevenue.amount) || 128.5);

    const viewYear = currentViewDate.getFullYear();
    const viewMonth = currentViewDate.getMonth();
    const todayYear = today.getFullYear();
    const todayMonth = today.getMonth();
    const monthDiff = (viewYear - todayYear) * 12 + (viewMonth - todayMonth);

    const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
    const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;

    let monthContractsTotal = 0;
    let monthCollectedTotal = 0;
    let prevMonthContractsTotal = 0;

    const sourceContracts: OverviewContractItem[] =
      backendContracts !== null
        ? backendContracts
        : (() => {
            try {
              const raw = localStorage.getItem('sys_e_contracts');
              const parsed: unknown = raw ? JSON.parse(raw) : [];
              return Array.isArray(parsed)
                ? (parsed as OverviewContractItem[]).filter((c) => !c.tenantId || c.tenantId === tenantId)
                : [];
            } catch {
              return [];
            }
          })();

    sourceContracts.forEach((c) => {
      if (c.status === 'CANCELLED') return;
      const dateRaw = c.startTime || c.rentStartDate || c.createdAt || c.date;
      const cDate = dateRaw ? new Date(dateRaw) : null;
      if (!cDate || Number.isNaN(cDate.getTime())) return;

      const amount = Number(c.totalRentalAmount) || Number(c.price) || 0;
      const isCollected = c.status === 'ACTIVE' || c.status === 'COMPLETED' || c.status === 'CONFIRMED';

      if (cDate.getFullYear() === viewYear && cDate.getMonth() === viewMonth) {
        monthContractsTotal += amount;
        if (isCollected) monthCollectedTotal += amount;
      }
      if (cDate.getFullYear() === prevY && cDate.getMonth() === prevM) {
        prevMonthContractsTotal += amount;
      }
    });

    let finalAmount: number;
    let finalGrowthPercent: string;
    let finalGrowthText: string;

    if (monthContractsTotal > 0) {
      finalAmount = parseFloat((monthContractsTotal / 1_000_000).toFixed(1));
      if (prevMonthContractsTotal > 0) {
        const rate = ((monthContractsTotal - prevMonthContractsTotal) / prevMonthContractsTotal) * 100;
        finalGrowthPercent = (rate >= 0 ? '+' : '') + rate.toFixed(1) + '%';
        finalGrowthText = (rate >= 0 ? 'Tăng ' : 'Giảm ') + Math.abs(Math.round(rate)) + '%';
      } else {
        finalGrowthPercent = 'Mới';
        finalGrowthText = 'Phát sinh mới';
      }
    } else if (isRealOrCustom) {
      finalAmount = 0;
      finalGrowthPercent = '0.0%';
      finalGrowthText = 'Chưa phát sinh doanh thu';
    } else {
      const factor = Math.max(0.65, 1 + monthDiff * 0.08);
      finalAmount = parseFloat((baseAmountNum * factor).toFixed(1));
      const prevFactor = Math.max(0.60, 1 + (monthDiff - 1) * 0.08);
      const rate = ((factor - prevFactor) / prevFactor) * 100;
      finalGrowthPercent = (rate >= 0 ? '+' : '') + rate.toFixed(1) + '%';
      finalGrowthText = (rate >= 0 ? 'Tăng ' : 'Giảm ') + Math.abs(Math.round(rate)) + '%';
    }

    const rentalPart = (finalAmount * 0.75).toFixed(1);
    const servicePart = (finalAmount * 0.25).toFixed(1);

    const rentingCount = vehicles.filter(v => v.status === 'RENTING' || v.status === 'RENTED').length;
    const totalCount = vehicles.length;
    const currentUtil = totalCount > 0 ? Math.round((rentingCount / totalCount) * 100) : 0;

    // Không bịa tỷ lệ thu (88%) hay hiệu suất khai thác giả khi công ty chưa có dữ liệu
    const collectionRate = isRealOrCustom
      ? monthContractsTotal > 0
        ? Math.round((monthCollectedTotal / monthContractsTotal) * 100)
        : 0
      : Math.max(75, Math.min(98, 88 + monthDiff * 2));

    const utilizationRate = isRealOrCustom
      ? currentUtil
      : monthDiff === 0
        ? currentUtil
        : totalCount > 0
          ? Math.max(40, Math.min(95, currentUtil + monthDiff * 4))
          : 0;

    return {
      amount: finalAmount.toFixed(1),
      growth: finalGrowthText,
      growthPercent: finalGrowthPercent,
      rentalRevenue: `${rentalPart} Tr`,
      serviceRevenue: `${servicePart} Tr`,
      utilization: `${utilizationRate}%`,
      collection: `${collectionRate}%`
    };
  }, [tenantId, currentViewDate, vehicles, backendContracts, today]);

  // Chỉ đưa xe có tọa độ GPS thực tế lên bản đồ Leaflet (tránh cắm marker tại (0, 0) hoặc Đà Nẵng giả)
  const mapVehicles = useMemo(() => vehicles
    .filter((vehicle) => vehicle.status !== 'MAINTENANCE' && isValidGpsCoord(vehicle.lat, vehicle.lng))
    .filter((vehicle) => {
      if (safetyFilter === 'ALL') return true;
      if (safetyFilter === 'RED') return vehicle.safetyStatus === 'RED' || vehicle.safetyStatus === 'ALERT';
      if (safetyFilter === 'ORANGE') return vehicle.safetyStatus === 'ORANGE';
      if (safetyFilter === 'YELLOW') return vehicle.safetyStatus === 'YELLOW' || vehicle.safetyStatus === 'WARNING';
      if (safetyFilter === 'GREEN') return vehicle.safetyStatus === 'GREEN' || (!['RED', 'ALERT', 'ORANGE', 'YELLOW', 'WARNING'].includes(vehicle.safetyStatus));
      return true;
    })
    .map((vehicle) => ({
      vehicle,
      position: [vehicle.lat, vehicle.lng] as [number, number],
      icon: createVehicleIcon(vehicle.safetyStatus || 'GREEN', vehicle.id)
    })), [vehicles, safetyFilter]);

  const panelData = useMemo(() => {
    let data = vehicles;
    if (activePanel === 'RENTING') data = vehicles.filter((v) => v.status === 'RENTING');
    if (activePanel === 'AVAILABLE') data = vehicles.filter((v) => v.status === 'AVAILABLE');
    if (activePanel === 'MAINTENANCE') data = vehicles.filter((v) => v.status === 'MAINTENANCE');

    if (searchTerm) {
      const query = searchTerm.toLowerCase();
      data = data.filter((v) =>
        v.id.toLowerCase().includes(query) || v.driver.toLowerCase().includes(query)
      );
    }
    return data;
  }, [vehicles, activePanel, searchTerm]);

  return (
    <div className="flex-1 flex overflow-hidden bg-[#F8FAFC]">
      {/* CSS làm sạch viền trắng mặc định của Leaflet divIcon */}
      <style>{`
        .custom-vehicle-marker {
          background: transparent !important;
          border: none !important;
        }
        .leaflet-container {
          width: 100% !important;
          height: 100% !important;
          background: #e5e7eb;
        }
      `}</style>

      {/* ================= KHU VỰC CHÍNH ================= */}
      <div className="flex-1 overflow-auto p-6 space-y-6 relative">

        {/* HEADER BREADCRUMB & LIVE CONTROLS */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-end gap-4">
          <div>
            <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">
              <span>{t('common.menu')}</span>
              <ChevronRight className="w-3 h-3 mx-2" />
              <span className="text-sky-600">{t('overview.breadcrumbOverview')}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">{t('overview.title')}</h2>
            <p className="text-xs text-slate-500 mt-1">{t('overview.subtitle')}</p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => fetchDashboardData(true)}
              disabled={isLoading}
              className="bg-white hover:bg-slate-50 border border-slate-200/80 text-slate-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs transition-all duration-200 active:scale-95 disabled:opacity-50 cursor-pointer group"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-500 transition-transform duration-500 ${isLoading ? 'animate-spin' : 'group-hover:rotate-180'}`} />
              <span>{isLoading ? t('overview.loading') : t('overview.refreshBtn')}</span>
            </button>
          </div>
        </div>

        {/* HÀNG 1: THẺ THỐNG KÊ KPI TƯƠNG TÁC (MICRO-ANIMATION ICONS) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4">
          <StatCard
            title={t('overview.kpiTotal')}
            value={isLoading ? '...' : kpiStats.totalVehicles}
            icon={Truck}
            color="sky"
            onClick={() => setActivePanel('ALL')}
            active={activePanel === 'ALL'}
            desc={t('overview.kpiTotalSub')}
            badge="100%"
          />
          <StatCard
            title={t('overview.kpiRenting')}
            value={isLoading ? '...' : kpiStats.renting}
            icon={CheckCircle2}
            color="emerald"
            onClick={() => setActivePanel('RENTING')}
            active={activePanel === 'RENTING'}
            desc={t('overview.kpiRentingSub')}
            badge={t('overview.badgeActive')}
          />
          <StatCard
            title={t('overview.kpiAvailable')}
            value={isLoading ? '...' : kpiStats.available}
            icon={Clock}
            color="indigo"
            onClick={() => setActivePanel('AVAILABLE')}
            active={activePanel === 'AVAILABLE'}
            desc={t('overview.kpiAvailableSub')}
            badge={t('overview.badgeAvailable')}
          />
          <StatCard
            title={t('overview.kpiMaintenance')}
            value={isLoading ? '...' : kpiStats.maintenance}
            icon={Wrench}
            color="amber"
            onClick={() => setActivePanel('MAINTENANCE')}
            active={activePanel === 'MAINTENANCE'}
            desc={t('overview.kpiMaintenanceSub')}
            badge={t('overview.badgePaused')}
          />

          {/* Thẻ Cảnh Báo AI Nguy Hiểm */}
          <div
            onClick={() => setActivePanel('ALERTS')}
            className={`group p-4 sm:p-5 rounded-2xl border cursor-pointer transition-all duration-300 relative overflow-hidden flex flex-col justify-between ${activePanel === 'ALERTS'
              ? 'border-rose-500 bg-rose-50/90 ring-2 ring-rose-300 shadow-md scale-[1.02]'
              : 'border-rose-100 bg-white hover:border-rose-300 hover:shadow-xs hover:-translate-y-0.5'
              }`}
          >
            <div className="absolute top-0 right-0 w-20 h-20 bg-rose-500/10 rounded-bl-full pointer-events-none transition-all group-hover:scale-110" />

            <div className="flex justify-between items-start mb-2 relative z-10">
              <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">{t('overview.kpiAlerts')}</span>
              <div className="p-2 bg-rose-100/80 text-rose-600 rounded-xl transition-transform duration-300 group-hover:scale-125 group-hover:rotate-12 shadow-xs">
                <AlertTriangle className="w-4 h-4 animate-pulse" />
              </div>
            </div>

            <div className="relative z-10">
              <h3 className="text-3xl sm:text-4xl font-black text-rose-600 tracking-tight">
                {isLoading ? '...' : kpiStats.aiAlerts}
              </h3>
              <p className="text-[11px] font-semibold text-rose-500/90 mt-1 flex items-center gap-1">
                <Radio className="w-3 h-3 animate-ping text-rose-500" /> {t('overview.kpiAlertsSub')}
              </p>
            </div>
          </div>
        </div>

        {/* HÀNG 2: BẢN ĐỒ GOOGLE MAPS LIVE TRACKING & HIỆU SUẤT DOANH THU GỌN GÀNG */}
        <div className="flex flex-col lg:flex-row gap-6 min-h-[500px] lg:h-[530px]">

          {/* Bản đồ Live Tracking Tích Hợp Google Maps API */}
          <div className="flex-[2] bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col relative z-0 min-h-[420px] lg:min-h-0">

            {/* Header của Bản Đồ - Thiết kế 2 tầng chuẩn Telematics Enterprise, thoáng đãng, không bị chèn ép */}
            <div className="p-3 sm:px-4 sm:py-3 bg-white border-b border-slate-100 flex flex-col gap-2.5 shrink-0 z-10">
              {/* Tầng 1: Tiêu đề bản đồ & Bộ chuyển đổi Bản đồ / Vệ tinh */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0 border border-sky-100/80 shadow-2xs">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs sm:text-sm font-extrabold text-slate-800 uppercase tracking-wider whitespace-nowrap">
                        {language === 'vi' ? 'Bản Đồ Giám Sát Đội Xe' : 'Live Fleet Tracking Map'}
                      </h3>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        Live
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 font-medium truncate">
                      {language === 'vi' ? 'Tọa độ GPS & trạng thái an toàn AI cập nhật thời gian thực' : 'Real-time GPS telemetry & AI safety status'}
                    </p>
                  </div>
                </div>

                {/* Bộ chuyển chế độ Bản đồ Google Maps */}
                <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200/90 text-xs shrink-0 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setMapType('m')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${mapType === 'm'
                      ? 'bg-white text-sky-600 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    {t('overview.mapRoadmap')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapType('y')}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${mapType === 'y'
                      ? 'bg-white text-sky-600 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    {t('overview.mapSatellite')}
                  </button>
                </div>
              </div>

              {/* Tầng 2: Thanh phân loại trạng thái an toàn hạm đội (Fleet Safety Bar) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                <button
                  type="button"
                  onClick={() => setSafetyFilter('ALL')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer shrink-0 border ${
                    safetyFilter === 'ALL'
                      ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200/80 hover:bg-slate-100'
                  }`}
                >
                  <span>{language === 'vi' ? 'Tất cả xe' : 'All Fleet'}</span>
                  <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                    safetyFilter === 'ALL' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {vehicles.filter(v => v.status !== 'MAINTENANCE').length}
                  </span>
                </button>

                {/* Cảnh báo đỏ */}
                <button
                  type="button"
                  onClick={() => setSafetyFilter(prev => prev === 'RED' ? 'ALL' : 'RED')}
                  title={language === 'vi' ? 'Lọc xe Cảnh báo đỏ' : 'Filter Red Alert'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer shrink-0 ${
                    safetyFilter === 'RED'
                      ? 'bg-rose-600 border-rose-600 text-white shadow-xs ring-2 ring-rose-200'
                      : 'bg-rose-50/80 hover:bg-rose-100/70 border-rose-200/80 text-rose-700'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${safetyFilter === 'RED' ? 'bg-white' : 'bg-rose-500 animate-pulse'}`} />
                  <span>{t('overview.statusRed')}</span>
                  <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                    safetyFilter === 'RED' ? 'bg-white/20 text-white' : 'bg-rose-200/80 text-rose-800'
                  }`}>
                    {vehicles.filter((v) => v.safetyStatus === 'RED' || v.safetyStatus === 'ALERT').length}
                  </span>
                </button>

                {/* Cảnh báo cam */}
                <button
                  type="button"
                  onClick={() => setSafetyFilter(prev => prev === 'ORANGE' ? 'ALL' : 'ORANGE')}
                  title={language === 'vi' ? 'Lọc xe Cảnh báo cam' : 'Filter Orange Alert'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer shrink-0 ${
                    safetyFilter === 'ORANGE'
                      ? 'bg-orange-500 border-orange-500 text-white shadow-xs ring-2 ring-orange-200'
                      : 'bg-orange-50/80 hover:bg-orange-100/70 border-orange-200/80 text-orange-800'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${safetyFilter === 'ORANGE' ? 'bg-white' : 'bg-orange-500'}`} />
                  <span>{t('overview.statusOrange')}</span>
                  <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                    safetyFilter === 'ORANGE' ? 'bg-white/20 text-white' : 'bg-orange-200/80 text-orange-900'
                  }`}>
                    {vehicles.filter((v) => v.safetyStatus === 'ORANGE').length}
                  </span>
                </button>

                {/* Cảnh báo vàng */}
                <button
                  type="button"
                  onClick={() => setSafetyFilter(prev => prev === 'YELLOW' ? 'ALL' : 'YELLOW')}
                  title={language === 'vi' ? 'Lọc xe Cảnh báo vàng' : 'Filter Yellow Warning'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer shrink-0 ${
                    safetyFilter === 'YELLOW'
                      ? 'bg-amber-500 border-amber-500 text-white shadow-xs ring-2 ring-amber-200'
                      : 'bg-amber-50/80 hover:bg-amber-100/70 border-amber-200/80 text-amber-800'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${safetyFilter === 'YELLOW' ? 'bg-white' : 'bg-amber-500'}`} />
                  <span>{t('overview.statusYellow')}</span>
                  <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                    safetyFilter === 'YELLOW' ? 'bg-white/20 text-white' : 'bg-amber-200/80 text-amber-900'
                  }`}>
                    {vehicles.filter((v) => v.safetyStatus === 'YELLOW' || v.safetyStatus === 'WARNING').length}
                  </span>
                </button>

                {/* An toàn */}
                <button
                  type="button"
                  onClick={() => setSafetyFilter(prev => prev === 'GREEN' ? 'ALL' : 'GREEN')}
                  title={language === 'vi' ? 'Lọc xe An toàn' : 'Filter Safe Vehicles'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer shrink-0 ${
                    safetyFilter === 'GREEN'
                      ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs ring-2 ring-emerald-200'
                      : 'bg-emerald-50/80 hover:bg-emerald-100/70 border-emerald-200/80 text-emerald-800'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${safetyFilter === 'GREEN' ? 'bg-white' : 'bg-emerald-500'}`} />
                  <span>{t('overview.statusGreen')}</span>
                  <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                    safetyFilter === 'GREEN' ? 'bg-white/20 text-white' : 'bg-emerald-200/80 text-emerald-900'
                  }`}>
                    {vehicles.filter((v) => v.safetyStatus === 'GREEN' || (!['RED', 'ALERT', 'ORANGE', 'YELLOW', 'WARNING'].includes(v.safetyStatus))).length}
                  </span>
                </button>
              </div>
            </div>

            {/* Khung Bản đồ Google Maps phủ toàn bộ không gian còn lại */}
            <div className="flex-1 w-full h-full relative z-0">
              {!isLoading && (
                <MapContainer
                  center={mapCenter}
                  zoom={13}
                  scrollWheelZoom={true}
                  className="w-full h-full z-0"
                  style={{ height: '100%', width: '100%' }}
                >
                  <MapUpdater center={mapCenter} zoom={mapZoom} refreshKey={refreshKey} />
                  <TileLayer
                    attribution='&copy; <a href="https://maps.google.com" target="_blank" rel="noopener noreferrer">Google Maps</a>'
                    url={`https://{s}.google.com/vt/lyrs=${mapType}&x={x}&y={y}&z={z}`}
                    subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                    maxZoom={20}
                  />
                  {mapVehicles.map(({ vehicle, position, icon }) => (
                    <Marker
                      key={vehicle.id}
                      position={position}
                      icon={icon}
                    >
                      <Popup>
                        <div className="font-sans pt-1 min-w-[210px]">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-1.5 mb-2 pr-4">
                            <span className="font-black text-slate-900 text-sm font-mono tracking-tight">{vehicle.id}</span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full font-mono ${vehicle.safetyStatus === 'RED'
                              ? 'bg-rose-100 text-rose-700 animate-pulse'
                              : vehicle.safetyStatus === 'ORANGE'
                                ? 'bg-orange-100 text-orange-800'
                                : vehicle.safetyStatus === 'YELLOW'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}>
                              {vehicle.speed}
                            </span>
                          </div>
                          <div className="space-y-1 text-xs text-slate-600">
                            <p>👤 {t('overview.driverLabel')}: <strong className="text-slate-800">{vehicle.driver}</strong></p>
                            <p>
                              🚨 {t('overview.statusLabel')}:{' '}
                              <strong className={
                                vehicle.safetyStatus === 'RED'
                                  ? 'text-rose-600'
                                  : vehicle.safetyStatus === 'ORANGE'
                                    ? 'text-orange-600'
                                    : vehicle.safetyStatus === 'YELLOW'
                                      ? 'text-amber-600'
                                      : 'text-emerald-600'
                              }>
                                {vehicle.safetyStatus === 'RED'
                                  ? t('tracking.statusDrowsy')
                                  : vehicle.safetyStatus === 'ORANGE'
                                    ? (language === 'vi' ? 'Ngáp sâu / Cảnh báo cam' : 'Severe Yawn / Orange Alert')
                                    : vehicle.safetyStatus === 'YELLOW'
                                      ? t('tracking.statusDistracted')
                                      : t('tracking.statusSafeNormal')}
                              </strong>
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">🚗 {t('overview.typeLabel')}: {vehicle.type}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/tracking?plate=${encodeURIComponent(vehicle.id)}`)}
                            className="mt-2.5 w-full py-1.5 px-2 bg-gradient-to-r from-sky-500 to-sky-600 hover:from-sky-600 hover:to-sky-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition shadow-xs active:scale-95"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{t('overview.viewDetailsAiCamera')}</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        </div>
                      </Popup>
                    </Marker>
                  ))}
                </MapContainer>
              )}
            </div>
          </div>

          {/* Module Phân quyền: Hiệu suất Doanh thu (Thiết kế Tinh tế, Đầy đặn & Cao cấp) */}
          <div className="flex-[1] bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between overflow-hidden min-h-[420px] lg:min-h-0">
            {/* Header Doanh Thu - Tiêu đề 1 dòng duy nhất, không bao giờ bị vỡ dòng */}
            <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-100 bg-gradient-to-r from-slate-50/90 via-white to-slate-50/50 flex items-center justify-between shrink-0 gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500/15 to-teal-500/10 text-emerald-600 flex items-center justify-center border border-emerald-500/20 shadow-2xs shrink-0">
                  <Wallet className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider whitespace-nowrap">
                    {t('overview.revPerformance')}
                  </h3>
                  <p className="text-[10px] text-slate-400 font-medium truncate">
                    {t('overview.fleetFinancialMetrics')}
                  </p>
                </div>
              </div>

              {!isManager ? (
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-rose-600 bg-rose-50 border border-rose-200/80 px-2.5 py-1 rounded-lg shrink-0 shadow-2xs">
                  <Lock className="w-3 h-3" /> {t('overview.restricted')}
                </span>
              ) : (
                <div className="flex items-center gap-0.5 bg-slate-100/90 border border-slate-200/70 p-0.5 rounded-lg shadow-2xs shrink-0">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    title={language === 'vi' ? 'Xem tháng trước' : 'Previous month'}
                    className="p-1 hover:bg-white text-slate-600 hover:text-slate-900 rounded-md transition-all cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-center gap-1 px-1.5 text-[11px] font-bold text-slate-700 min-w-[84px] justify-center select-none font-mono">
                    <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                    <span>
                      {language === 'vi'
                        ? `T${currentViewDate.getMonth() + 1}/${currentViewDate.getFullYear()}`
                        : `${currentViewDate.toLocaleString('en-US', { month: 'short' })} ${currentViewDate.getFullYear()}`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    disabled={!canGoNextMonth}
                    title={language === 'vi' ? (canGoNextMonth ? 'Xem tháng tiếp' : 'Không có dữ liệu tương lai') : (canGoNextMonth ? 'Next month' : 'No future data')}
                    className={`p-1 rounded-md transition-all ${canGoNextMonth ? 'hover:bg-white text-slate-600 hover:text-slate-900 cursor-pointer' : 'text-slate-300 cursor-not-allowed opacity-40'}`}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Nội dung Doanh thu đẹp mắt, đầy đặn, không có khoảng trống rỗng */}
            <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
              {/* Khối 1: Doanh thu tổng & Tiến độ đạt chỉ tiêu tháng */}
              <div className="bg-gradient-to-br from-slate-50/90 via-white to-slate-50/40 rounded-xl p-3.5 border border-slate-100 shadow-2xs">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {t('overview.revTotalEstimated')}
                  </span>
                  <span className="text-[10px] font-bold text-slate-500 font-mono">
                    {t('overview.target150M')}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline">
                    <h3 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight font-sans">
                      {isManager ? (isLoading ? '...' : revenueData.amount) : '***'}
                    </h3>
                    <span className="text-xs font-bold text-slate-400 ml-1.5">{t('overview.revMillion')}</span>
                  </div>
                  {isManager && (
                    <div className="flex flex-col items-end">
                      <span className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-full shadow-2xs ${revenueData.growth?.includes('Tăng')
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                        : 'bg-rose-50 text-rose-700 border border-rose-200/80'
                        }`}>
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                        {revenueData.growthPercent || revenueData.growth}
                      </span>
                      <span className="text-[9px] text-slate-400 mt-0.5 font-medium">
                        {t('overview.vsPrevious')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Thanh tiến độ đạt chỉ tiêu tháng */}
                {isManager && (
                  <div className="mt-2.5 pt-2 border-t border-slate-100/80">
                    <div className="flex justify-between items-center text-[10px] font-semibold text-slate-500 mb-1">
                      <span className="flex items-center gap-1 text-slate-600">
                        <Target className="w-3 h-3 text-sky-500" />
                        {language === 'vi' ? 'Tiến độ hoàn thành chỉ tiêu' : 'Monthly Target Progress'}
                      </span>
                      <span className="font-bold text-slate-800 font-mono">
                        {Math.min(100, Math.round(((parseFloat(revenueData.amount) || 0) / 150) * 100))}%
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-sky-400 to-emerald-500 h-full rounded-full transition-all duration-700"
                        style={{ width: `${Math.min(100, Math.round(((parseFloat(revenueData.amount) || 0) / 150) * 100))}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Khối 2: 2 Thẻ chi tiết nguồn thu với Gradient, Dot phát sáng và Mini Progress Bar */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-gradient-to-br from-sky-50/70 via-white to-sky-50/20 border border-sky-100/90 hover:border-sky-200 transition-all shadow-2xs">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-sky-500 shadow-xs shadow-sky-500/50" />
                      {t('overview.contractRevenue')}
                    </span>
                    <span className="text-[9px] font-bold text-sky-700 bg-sky-100/80 px-1.5 py-0.2 rounded font-mono">
                      75%
                    </span>
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 tracking-tight font-sans">
                    {isManager ? (revenueData.rentalRevenue || '96.4 Tr') : '***'}
                  </div>
                  <div className="w-full bg-sky-100/70 h-1.5 rounded-full overflow-hidden mt-1.5">
                    <div className="bg-sky-500 h-full rounded-full transition-all duration-700" style={{ width: '75%' }} />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-gradient-to-br from-emerald-50/70 via-white to-emerald-50/20 border border-emerald-100/90 hover:border-emerald-200 transition-all shadow-2xs">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-xs shadow-emerald-500/50" />
                      {t('overview.serviceRevenue')}
                    </span>
                    <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100/80 px-1.5 py-0.2 rounded font-mono">
                      25%
                    </span>
                  </div>
                  <div className="text-sm sm:text-base font-black text-slate-900 tracking-tight font-sans">
                    {isManager ? (revenueData.serviceRevenue || '32.1 Tr') : '***'}
                  </div>
                  <div className="w-full bg-emerald-100/70 h-1.5 rounded-full overflow-hidden mt-1.5">
                    <div className="bg-emerald-500 h-full rounded-full transition-all duration-700" style={{ width: '25%' }} />
                  </div>
                </div>
              </div>

              {/* Khối 3: 2 Thanh chỉ số vận hành và thu hồi công nợ */}
              <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
                <div>
                  <div className="flex justify-between items-center text-xs mb-1">
                    <span className="font-semibold text-slate-600 flex items-center gap-1.5 text-[11px]">
                      <Truck className="w-3.5 h-3.5 text-sky-500" />
                      {t('overview.revUtilization')}
                    </span>
                    <span className="font-bold text-sky-700 bg-sky-50 border border-sky-200/70 px-1.5 py-0.2 rounded font-mono text-[10px] shadow-2xs">
                      {isManager ? revenueData.utilization : '***'}
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden p-px border border-slate-200/40">
                    <div
                      className="bg-gradient-to-r from-sky-400 to-blue-600 h-full rounded-full transition-all duration-1000 shadow-xs"
                      style={{ width: isLoading ? '0%' : (isManager ? revenueData.utilization : '0%') }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center text-xs mb-1">
                    <span className="font-semibold text-slate-600 flex items-center gap-1.5 text-[11px]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      {t('overview.revCollection')}
                    </span>
                    <span className="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-1.5 py-0.2 rounded font-mono text-[10px] shadow-2xs">
                      {isManager ? revenueData.collection : '***'}
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden p-px border border-slate-200/40">
                    <div
                      className="bg-gradient-to-r from-emerald-400 to-teal-600 h-full rounded-full transition-all duration-1000 shadow-xs"
                      style={{ width: isLoading ? '0%' : (isManager ? revenueData.collection : '0%') }}
                    />
                  </div>
                </div>
              </div>

              {/* Khối 4: Thao tác nhanh & Điều hướng dòng tiền - Lấp đầy không gian cân bằng */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => navigate('/partners')}
                  className="w-full py-2 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 hover:text-sky-600 border border-slate-200/80 text-xs font-bold flex items-center justify-between transition-all group cursor-pointer shadow-2xs active:scale-98"
                >
                  <span className="flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-sky-500 group-hover:scale-110 transition-transform" />
                    <span>{language === 'vi' ? 'Xem chi tiết hợp đồng & dòng tiền' : 'View contracts & cashflow'}</span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-600 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
              </div>

              {!isManager && (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/60 text-center">
                  <p className="text-xs text-slate-500 font-medium flex items-center justify-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    {t('overview.revLocked')}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ================= KHU VỰC CHI TIẾT (RIGHT DRAWER) ================= */}
      {activePanel && (
        <div className="w-[420px] bg-white border-l border-slate-200 shadow-2xl flex flex-col z-40 animate-in slide-in-from-right duration-300">

          {/* Drawer Header */}
          <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/80 shrink-0">
            <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              {activePanel === 'ALERTS' ? (
                <>
                  <BellRing className="w-4 h-4 text-rose-500 animate-bounce" />
                  <span>{t('overview.drawerAlertList')}</span>
                </>
              ) : (
                <>
                  <Navigation className="w-4 h-4 text-sky-500" />
                  <span>{t('overview.drawerVehicleList')} • {panelData.length}</span>
                </>
              )}
            </h3>
            <button
              onClick={() => { setActivePanel(null); setSearchTerm(''); }}
              className="p-1.5 hover:bg-slate-200/80 text-slate-400 hover:text-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Drawer Search Box */}
          <div className="p-4 border-b border-slate-100 shrink-0 bg-white">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder={activePanel === 'ALERTS' ? t('overview.drawerSearchAlert') : t('overview.drawerSearchVehicle')}
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white transition-all font-medium text-slate-700"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Drawer Body List */}
          <div className="flex-1 overflow-auto p-4 space-y-3 bg-[#F8FAFC]">
            {activePanel === 'ALERTS' ? (
              alerts.length === 0 ? (
                <div className="py-16 px-4 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3 shadow-inner ring-1 ring-emerald-200/60">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <h4 className="text-sm font-extrabold text-slate-800">{t('overview.noAlertsTitle')}</h4>
                  <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
                    {t('overview.noAlertsDesc')}
                  </p>
                </div>
              ) : (
                alerts.filter(a => (a.vehicle ?? '').toLowerCase().includes(searchTerm.toLowerCase()) || (a.type ?? '').toLowerCase().includes(searchTerm.toLowerCase())).map((a, idx) => (
                  <div key={`alert-${a.id}-${idx}`} className="p-4 border border-rose-100 bg-white rounded-xl shadow-xs hover:border-rose-300 hover:shadow-sm transition-all">
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-bold text-rose-600 text-sm flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" /> {a.type}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {a.time}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 mb-1">{t('overview.vehicleLabel')} <span className="font-bold font-mono">{a.vehicle}</span></p>
                    <p className="text-xs text-slate-500 mb-3 bg-slate-50 p-2 rounded border border-slate-100">{a.message}</p>
                    <button onClick={() => navigate(`/tracking?plate=${encodeURIComponent(a.vehicle)}`)} className="text-xs font-bold bg-rose-50 text-rose-600 hover:bg-rose-500 hover:text-white border border-rose-200 py-1.5 rounded-lg transition-colors w-full cursor-pointer flex items-center justify-center gap-1">
                      <span>{t('overview.verifyNowBtn')}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )
            ) : (
              panelData.map((v, idx) => (
                <div key={`panel-v-${v.id}-${idx}`} className="p-4 border border-slate-200/80 rounded-xl bg-white hover:border-sky-300 hover:shadow-xs transition-all cursor-pointer group">
                  <div className="flex justify-between items-start mb-2">
                    <span className="font-mono font-bold text-slate-800 text-base group-hover:text-sky-600 transition-colors">{v.id}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${v.status === 'RENTING' ? 'bg-emerald-100 text-emerald-700' :
                      v.status === 'AVAILABLE' ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                      {v.status === 'RENTING' ? t('overview.kpiRenting') : v.status === 'AVAILABLE' ? t('overview.kpiAvailable') : t('overview.kpiMaintenance')}
                    </span>
                  </div>
                  <div className="flex justify-between items-end text-xs text-slate-500">
                    <div>
                      <p className="font-medium text-slate-700">{v.type}</p>
                      <p className="mt-0.5">{t('overview.driverLabel')} <span className="text-slate-800 font-semibold">{v.driver}</span></p>
                    </div>
                    {v.status !== 'MAINTENANCE' && (
                      <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 px-2 py-1 rounded">
                        {v.speed}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}

            {/* Empty State */}
            {((activePanel === 'ALERTS' && alerts.length === 0) || (activePanel !== 'ALERTS' && panelData.length === 0)) && (
              <div className="text-center py-12">
                <CheckCircle2 className="w-12 h-12 text-slate-300 mx-auto mb-2.5" />
                <p className="text-sm font-semibold text-slate-600">{t('overview.noMatchingData')}</p>
                <p className="text-xs text-slate-400 mt-1">{t('overview.adjustFilterPrompt')}</p>
              </div>
            )}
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

/**
 * Component Tái sử dụng: Thẻ Thống Kê KPI với Icon chuyển động tinh tế khi Hover
 */
const StatCard = ({ title, value, icon: Icon, color, onClick, active, desc, badge }: StatCardProps) => {
  const colorMap: Record<string, { border: string; bg: string; text: string; iconBg: string; activeRing: string }> = {
    sky: { border: 'border-sky-500', bg: 'bg-sky-50/80', text: 'text-sky-700', iconBg: 'bg-sky-100 text-sky-600', activeRing: 'ring-sky-200' },
    emerald: { border: 'border-emerald-500', bg: 'bg-emerald-50/80', text: 'text-emerald-700', iconBg: 'bg-emerald-100 text-emerald-600', activeRing: 'ring-emerald-200' },
    indigo: { border: 'border-indigo-500', bg: 'bg-indigo-50/80', text: 'text-indigo-700', iconBg: 'bg-indigo-100 text-indigo-600', activeRing: 'ring-indigo-200' },
    amber: { border: 'border-amber-500', bg: 'bg-amber-50/80', text: 'text-amber-700', iconBg: 'bg-amber-100 text-amber-600', activeRing: 'ring-amber-200' },
  };

  const scheme = colorMap[color] || colorMap.sky;

  return (
    <div
      onClick={onClick}
      className={`group p-4 sm:p-5 rounded-2xl border cursor-pointer transition-all duration-300 flex flex-col justify-between select-none relative overflow-hidden ${active
        ? `${scheme.border} ${scheme.bg} shadow-md ring-2 ${scheme.activeRing} scale-[1.02]`
        : 'border-slate-200/80 bg-white hover:border-slate-300 hover:shadow-xs hover:-translate-y-0.5'
        }`}
    >
      <div className="flex justify-between items-start mb-2">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{title}</span>
        <div className={`p-2 rounded-xl transition-all duration-300 group-hover:scale-120 group-hover:rotate-6 ${scheme.iconBg}`}>
          <Icon className="w-4 h-4 transition-transform duration-300" />
        </div>
      </div>

      <div>
        <div className="flex items-baseline justify-between">
          <h3 className="text-3xl sm:text-4xl font-black text-slate-800 tracking-tight">{value}</h3>
          {badge && (
            <span className="text-[10px] font-semibold text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
              {badge}
            </span>
          )}
        </div>
        <p className="text-[11px] font-medium text-slate-400 mt-1">{desc}</p>
      </div>
    </div>
  );
};
