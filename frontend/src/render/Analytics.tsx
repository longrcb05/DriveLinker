/**
 * @file Analytics.tsx
 * @description Phân hệ Phân tích và Báo cáo (Analytics & Alerts).
 * Tích hợp Biểu đồ Đường (Line Chart) và Biểu đồ Cột (Bar Chart) phân phối sự cố theo thời gian.
 * Theo dõi tần suất rủi ro, tiến độ xử lý cảnh báo an toàn và kết xuất báo cáo Excel.
 * Dữ liệu được cách ly theo định danh doanh nghiệp (tenantId).
 */

import { useState, useMemo, useEffect } from 'react';
import { useLanguage } from '../context/languageStore';
import { matchesPlate } from '../services/vehicleService';
import { analyticsService } from '../api/analyticsService';
import { alertService } from '../api/dashboardService';
import axiosClient, { hasRealTenantToken, isKnownDemoTenant } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import { subscribeCameraSync } from '../utils/cameraTabSync';
import {
  Download, ChevronRight, AlertTriangle, ShieldCheck,
  Activity, BarChart3, PieChart, FileText, Loader2,
  TrendingDown, Flame, CheckCircle2, FileSpreadsheet, X,
  Users, MessageSquare
} from 'lucide-react';

/**
 * Cấu trúc bản ghi chi tiết tình trạng xử lý sự cố an toàn
 */
export interface ResolutionRecord {
  eventId: string;
  actionId: string;
  actionLabel: string;
  note: string;
  resolvedAt: string;
  resolvedBy: string;
}

/**
 * Danh mục các biện pháp can thiệp an toàn nhanh dành cho điều phối viên
 * Bao gồm:
 * 1. Liên hệ với người đi chung được ghi trong hợp đồng để nhắc nhở tài xế
 * 2. Biện pháp khác (nhập ghi chú chi tiết)
 */
const RESOLUTION_QUICK_ACTIONS = [
  {
    id: 'CALL_COMPANION',
    label: 'Liên hệ với người đi chung được ghi trong hợp đồng để nhắc nhở tài xế',
    shortLabel: 'Liên hệ người đi chung',
    icon: Users,
  },
  {
    id: 'OTHER',
    label: 'Biện pháp khác',
    shortLabel: 'Biện pháp khác',
    icon: MessageSquare,
  }
];

const toVnDateStr = (input: Date | string): string => {
  const dt = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(dt);
};

const todayStr = toVnDateStr(new Date());

/**
 * Phương thức: formatIncidentCode
 * Mục đích: Đánh mã sự cố tự động chuẩn hóa định dạng 'VP-XX' phục vụ xuất báo cáo Excel và bảng theo dõi.
 * 
 * Chi tiết thuật toán và các bước xử lý:
 * 1. Tiền tố quy chuẩn (Prefix): Sử dụng tiền tố 'VP-' (đại diện cho Vi Phạm theo yêu cầu của hệ thống).
 * 2. Số thứ tự (Sequence Index): Bắt đầu từ 1 tương ứng với STT của sự cố (index + 1).
 * 3. Chuẩn hóa độ dài (Zero Padding):
 *    - Sử dụng `String(sequenceNumber).padStart(2, '0')` để tự động bổ sung số '0' ở đầu đối với các số từ 1 đến 9:
 *      + STT 1: index = 0 => sequenceNumber = 1 => '01' => mã 'VP-01'
 *      + STT 2: index = 1 => sequenceNumber = 2 => '02' => mã 'VP-02'
 *      + STT 9: index = 8 => sequenceNumber = 9 => '09' => mã 'VP-09'
 *    - Khi số lượng sự cố đạt từ 10 trở lên (10, 11, ... 100): Chuỗi số tự động mở rộng (VP-10, VP-99, VP-100)
 *      mà không bị tràn số, không cắt cụt dữ liệu.
 * 4. Ràng buộc toàn vẹn & Không trùng lặp:
 *    - Thuật toán xác định mã dựa trên thứ tự dòng duy nhất trong mảng đã được lọc, đảm bảo 100% không trùng lặp mã
 *      giữa các sự cố và đồng bộ nhất quán giữa số thứ tự STT và mã sự cố.
 * 
 * @param index Chỉ số của sự cố trong danh sách (0-indexed)
 * @returns Chuỗi mã sự cố hoàn chỉnh (Ví dụ: VP-01, VP-02, ...)
 */
function formatIncidentCode(index: number): string {
  const sequenceNumber = index + 1;
  const paddedNumber = String(sequenceNumber).padStart(2, '0');
  return `VP-${paddedNumber}`;
}

interface RawEventItem {
  id: string;
  tenantId?: string;
  date: string;
  time: string;
  vehicle: string;
  driver: string;
  type: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  warningTier?: 'RED' | 'ORANGE' | 'YELLOW';
  status: 'UNRESOLVED' | 'IN_PROGRESS' | 'RESOLVED';
  resolutionNote?: string | null;
}

const RAW_EVENTS: RawEventItem[] = [
  // --- Dữ liệu ngày hiện tại (Hôm nay - COMPANY_A) ---
  { id: 'EVT-017', tenantId: 'COMPANY_A', date: todayStr, time: '21:15:00', vehicle: '15A-456.78', driver: 'Lê Văn C', type: 'Ngáp liên tục', severity: 'LOW', warningTier: 'YELLOW', status: 'UNRESOLVED' },
  { id: 'EVT-016', tenantId: 'COMPANY_A', date: todayStr, time: '19:40:00', vehicle: '51A-987.65', driver: 'Trần Thị B', type: 'Mất tập trung', severity: 'MEDIUM', warningTier: 'YELLOW', status: 'RESOLVED' },
  { id: 'EVT-014', tenantId: 'COMPANY_A', date: todayStr, time: '15:10:00', vehicle: '29A-123.45', driver: 'Nguyễn Văn A', type: 'Nhắm mắt kéo dài', severity: 'HIGH', warningTier: 'RED', status: 'RESOLVED' },
  { id: 'EVT-013', tenantId: 'COMPANY_A', date: todayStr, time: '14:35:00', vehicle: '51A-987.65', driver: 'Trần Thị B', type: 'Nhắm mắt kéo dài', severity: 'HIGH', warningTier: 'RED', status: 'UNRESOLVED' },
  { id: 'EVT-012', tenantId: 'COMPANY_A', date: todayStr, time: '14:05:00', vehicle: '15A-456.78', driver: 'Lê Văn C', type: 'Ngáp liên tục', severity: 'LOW', warningTier: 'YELLOW', status: 'RESOLVED' },
  { id: 'EVT-010', tenantId: 'COMPANY_A', date: todayStr, time: '09:15:00', vehicle: '43A-112.22', driver: 'Hoàng Văn D', type: 'Mất tập trung', severity: 'MEDIUM', warningTier: 'YELLOW', status: 'RESOLVED' },
  { id: 'EVT-009', tenantId: 'COMPANY_A', date: todayStr, time: '07:50:00', vehicle: '29A-123.45', driver: 'Nguyễn Văn A', type: 'Chớp mắt chậm', severity: 'LOW', warningTier: 'YELLOW', status: 'RESOLVED' },

  // --- Dữ liệu test ngày 30/10 ---
  { id: 'EVT-008', tenantId: 'COMPANY_A', date: '2026-10-30', time: '16:45:00', vehicle: '15A-456.78', driver: 'Lê Văn C', type: 'Ngáp liên tục', severity: 'LOW', warningTier: 'YELLOW', status: 'UNRESOLVED' },
  { id: 'EVT-007', tenantId: 'COMPANY_A', date: '2026-10-30', time: '11:20:00', vehicle: '51A-987.65', driver: 'Trần Thị B', type: 'Mất tập trung', severity: 'MEDIUM', warningTier: 'YELLOW', status: 'RESOLVED' },

  // --- Dữ liệu test ngày 29/10 ---
  { id: 'EVT-005', tenantId: 'COMPANY_A', date: '2026-10-29', time: '14:30:00', vehicle: '43A-112.22', driver: 'Hoàng Văn D', type: 'Nhắm mắt kéo dài', severity: 'HIGH', warningTier: 'RED', status: 'UNRESOLVED' },

  // --- Dữ liệu cũ ---
  { id: 'EVT-001', tenantId: 'COMPANY_A', date: '2026-10-28', time: '10:15:00', vehicle: '29A-123.45', driver: 'Nguyễn Văn A', type: 'Nhắm mắt kéo dài', severity: 'HIGH', warningTier: 'RED', status: 'UNRESOLVED' },
  { id: 'EVT-003', tenantId: 'COMPANY_A', date: '2026-10-27', time: '14:20:00', vehicle: '29A-123.45', driver: 'Nguyễn Văn A', type: 'Ngáp liên tục', severity: 'LOW', warningTier: 'YELLOW', status: 'RESOLVED' },

  // --- COMPANY_B ---
  { id: 'EVT-101', tenantId: 'COMPANY_B', date: todayStr, time: '14:20:00', vehicle: '51A-888.11', driver: 'Phạm Văn D', type: 'Ngáp liên tục', severity: 'LOW', warningTier: 'YELLOW', status: 'UNRESOLVED' },
  { id: 'EVT-102', tenantId: 'COMPANY_B', date: todayStr, time: '11:15:00', vehicle: '51A-999.22', driver: 'Hoàng Thị E', type: 'Mất tập trung', severity: 'MEDIUM', warningTier: 'YELLOW', status: 'RESOLVED' },

  // --- COMPANY_C ---
  { id: 'EVT-201', tenantId: 'COMPANY_C', date: todayStr, time: '09:45:00', vehicle: '29A-111.11', driver: 'Vũ Thị H', type: 'Chớp mắt chậm', severity: 'LOW', warningTier: 'YELLOW', status: 'UNRESOLVED' },
];

export default function Analytics() {
  const { language, t } = useLanguage();
  // Trang dùng dữ liệu mẫu; lưu các dữ liệu đã xử lý theo doanh nghiệp trên trình duyệt.
  const resolutionKey = `analytics_resolved_events:${localStorage.getItem('tenantId') || 'default'}`;
  const resolutionNotesKey = `analytics_resolution_notes:${localStorage.getItem('tenantId') || 'default'}`;
  const [resolvedEvents, setResolvedEvents] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(resolutionKey) || '[]');
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [];
    } catch { return []; }
  });
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, ResolutionRecord>>(() => {
    try {
      const saved = localStorage.getItem(resolutionNotesKey);
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [pendingEvent, setPendingEvent] = useState<(typeof RAW_EVENTS)[number] | null>(null);
  const [selectedActionId, setSelectedActionId] = useState<string>('CALL_COMPANION');
  const [resolutionNote, setResolutionNote] = useState<string>('');
  const [resolutionError, setResolutionError] = useState('');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [isExporting, setIsExporting] = useState(false);

  const dateRangeError = useMemo(() => {
    if (startDate && endDate && startDate > endDate) {
      return language === 'vi'
        ? 'Ngày bắt đầu phải trước ngày kết thúc. Vui lòng chọn lại khoảng thời gian hợp lệ.'
        : 'Start date must be before end date.';
    }
    return '';
  }, [startDate, endDate, language]);

  const dateRangeDisplay = useMemo(() => {
    if (startDate && endDate) {
      return startDate === endDate ? startDate : `${startDate} → ${endDate}`;
    }
    if (startDate) return `${language === 'vi' ? 'Từ' : 'From'} ${startDate}`;
    if (endDate) return `${language === 'vi' ? 'Đến' : 'To'} ${endDate}`;
    return language === 'vi' ? 'Toàn bộ thời gian' : 'All time';
  }, [startDate, endDate, language]);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);

  const tenantName = localStorage.getItem('tenantName') || 'Công ty TNHH Vận tải DriveLinker';
  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const userName = localStorage.getItem('username') || localStorage.getItem('userName') || 'Quản trị viên vận hành';

  const [backendEvents, setBackendEvents] = useState<RawEventItem[] | null>(null);

  const normalizeAlertType = (rawType?: string): string => {
    const upper = String(rawType || '').trim().toUpperCase();
    if (
      upper === 'DROWSINESS' ||
      upper === 'MICROSLEEP' ||
      upper === 'SLEEP' ||
      upper === 'NGU_GAT' ||
      upper === 'HEAD_DROP' ||
      upper === 'GUC_DAU' ||
      upper === 'REPEATED_WARNING'
    ) {
      return 'Nhắm mắt kéo dài';
    }
    if (upper === 'YAWN' || upper === 'DEEP_YAWN' || upper === 'LIGHT_YAWN' || upper === 'NGAP') {
      return 'Ngáp liên tục';
    }
    if (
      upper === 'NO_FACE' ||
      upper === 'UNKNOWN' ||
      upper === 'MAT_MAT' ||
      upper === 'DISTRACTION' ||
      upper.includes('KHONG_THAY_KHUON_MAT')
    ) {
      return 'Mất tập trung';
    }
    if (upper === 'SLOW_BLINK' || upper === 'CHOP_MAT_CHAM' || upper === 'CHOP_MAT') {
      return 'Chớp mắt chậm';
    }
    return rawType || 'Cảnh báo an toàn';
  };

  // Đồng bộ sự kiện vi phạm và KPI từ Backend API theo thời gian thực (polling 3s + nhận sự kiện tức thì từ tab Camera giả lập)
  useEffect(() => {
    let mounted = true;
    let isFetching = false;
    let followUpTimer: number | null = null;

    const fetchAnalytics = async () => {
      if (isFetching || dateRangeError) return;
      isFetching = true;
      try {
        if (hasRealTenantToken()) {
          const res = await analyticsService.getEvents({
            startDate: startDate || undefined,
            endDate: endDate || undefined,
            limit: 200,
          });
          const list = res?.data || res;
          if (!mounted) return;
          if (Array.isArray(list)) {
            const mapped: RawEventItem[] = (list as Array<Record<string, unknown>>)
              .filter((item) => {
                const rawType = String(item.alertType || '').trim().toUpperCase();
                return rawType !== 'SPEEDING' && rawType !== 'OVERSPEED';
              })
              .map((item) => {
                const ts = typeof item.timestamp === 'string' ? item.timestamp : '';
                const vehObj = item.vehicle as Record<string, unknown> | undefined;
                const sevRaw = String(item.severity || '').toUpperCase();
                const statusRaw = String(item.status || '').toUpperCase();
                const warningTier: 'RED' | 'ORANGE' | 'YELLOW' =
                  sevRaw === 'CRITICAL' || sevRaw === 'HIGH'
                    ? 'RED'
                    : sevRaw === 'DANGER' || sevRaw === 'ORANGE'
                      ? 'ORANGE'
                      : 'YELLOW';
                const status: 'UNRESOLVED' | 'IN_PROGRESS' | 'RESOLVED' =
                  statusRaw === 'RESOLVED'
                    ? 'RESOLVED'
                    : statusRaw === 'IN_PROGRESS'
                      ? 'IN_PROGRESS'
                      : 'UNRESOLVED';
                return {
                  id: item.id ? String(item.id) : String(item.eventId || ''),
                  tenantId,
                  date: ts ? toVnDateStr(ts) : (startDate || endDate || todayStr),
                  time: ts
                    ? new Date(ts).toLocaleTimeString('vi-VN', {
                      timeZone: 'Asia/Ho_Chi_Minh',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hour12: false,
                    })
                    : '00:00:00',
                  vehicle: String(item.plateNumber || vehObj?.licensePlate || 'Xe hệ thống'),
                  driver: String(item.driver || 'Chưa xếp tài'),
                  type: normalizeAlertType(String(item.alertType || '')),
                  severity: (sevRaw === 'CRITICAL' || sevRaw === 'HIGH' ? 'HIGH' : sevRaw === 'DANGER' || sevRaw === 'MEDIUM' || sevRaw === 'WARNING' ? 'MEDIUM' : 'LOW') as 'HIGH' | 'MEDIUM' | 'LOW',
                  warningTier,
                  status,
                  resolutionNote: typeof item.resolutionNote === 'string' ? item.resolutionNote : null,
                };
              });
            setBackendEvents(mapped);
          } else {
            setBackendEvents([]);
          }
        } else {
          setBackendEvents(null);
        }
      } catch (err) {
        console.warn('Backend analytics sync fallback:', err);
        if (mounted && hasRealTenantToken()) {
          setBackendEvents((prev) => prev ?? []);
        }
      } finally {
        isFetching = false;
      }
    };

    void fetchAnalytics();
    const timer = window.setInterval(() => {
      void fetchAnalytics();
    }, 3000);
    const onRefresh = () => {
      void fetchAnalytics();
    };
    const unsubscribeCamera = subscribeCameraSync((msg) => {
      if (msg.type === 'CAMERA_ALERT_SAVED') {
        void fetchAnalytics();
        if (followUpTimer !== null) window.clearTimeout(followUpTimer);
        followUpTimer = window.setTimeout(() => {
          void fetchAnalytics();
        }, 1200);
      }
    });
    window.addEventListener('dl_vehicles_updated', onRefresh);
    window.addEventListener('focus', onRefresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
      unsubscribeCamera();
      window.removeEventListener('dl_vehicles_updated', onRefresh);
      window.removeEventListener('focus', onRefresh);
    };
  }, [startDate, endDate, dateRangeError, tenantId]);

  const [reportCode] = useState<string>(() => `RP-${Date.now().toString().slice(-6)}`);

  // Các bộ lọc dùng chung cho bảng, thống kê, biểu đồ và dữ liệu xuất báo cáo.
  const [plateSearch, setPlateSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const getEventTypeName = (type: string) => {
    if (type === 'Nhắm mắt kéo dài' || type === 'Ngủ gật / Nhắm mắt' || type === 'DROWSINESS') return t('analytics.typeDrowsy');
    if (type === 'Ngáp liên tục' || type === 'YAWN') return t('analytics.typeYawn');
    if (type === 'Mất tập trung' || type === 'HEAD_DROP' || type === 'DISTRACTION' || type === 'NO_FACE') return t('analytics.typeDistracted');
    if (type === 'Chớp mắt chậm' || type === 'SLOW_BLINK') return language === 'vi' ? 'Chớp mắt chậm' : 'Slow Blink';
    return type;
  };

  // Chế độ hiển thị biểu đồ: 'burn' (Sơ đồ Burndown) hoặc 'bar' (Biểu đồ Cột)
  const [chartMode, setChartMode] = useState<'burn' | 'bar'>('burn');
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);

  // Áp dụng cùng bộ lọc cho bảng, thống kê, biểu đồ và CSV (Lọc sự kiện theo ngày, biển số, loại cảnh báo và trạng thái xử lý)
  const isStrictLiveOrCustomTenant = hasRealTenantToken() || !isKnownDemoTenant(tenantId);

  const filteredEvents = useMemo(() => {
    if (dateRangeError) {
      return [];
    }
    const sourceEvents = backendEvents !== null
      ? backendEvents
      : isStrictLiveOrCustomTenant
        ? []
        : RAW_EVENTS.filter(e => e.tenantId === tenantId);

    // Ghép trạng thái đã lưu trước khi lọc để bảng, thống kê và CSV dùng cùng kết quả.
    return sourceEvents
      .map(event => resolvedEvents.includes(`${event.date}:${event.id}`)
        ? { ...event, status: 'RESOLVED' as const }
        : event)
      .filter(event =>
        (!startDate || event.date >= startDate) &&
        (!endDate || event.date <= endDate) &&
        (!plateSearch.trim() || matchesPlate(event.vehicle, plateSearch)) &&
        (typeFilter === 'ALL' || event.type === typeFilter) &&
        (statusFilter === 'ALL' || event.status === statusFilter)
      );
  }, [startDate, endDate, dateRangeError, plateSearch, typeFilter, statusFilter, resolvedEvents, backendEvents, tenantId, isStrictLiveOrCustomTenant]);

  /**
   * Thống kê KPI tổng quan
   */
  const stats = useMemo(() => {
    const total = filteredEvents.length;
    const resolved = filteredEvents.filter(e => e.status === 'RESOLVED').length;
    const inProgress = filteredEvents.filter(e => e.status === 'IN_PROGRESS').length;
    const unresolved = total - resolved;
    const resolveRate = total > 0 ? Math.round((resolved / total) * 100) : 100;

    const redWarningCount = filteredEvents.filter(
      e => e.warningTier === 'RED' || (!e.warningTier && e.severity === 'HIGH')
    ).length;
    const orangeWarningCount = filteredEvents.filter(
      e => e.warningTier === 'ORANGE'
    ).length;
    const yellowWarningCount = filteredEvents.filter(
      e => e.warningTier === 'YELLOW' || (!e.warningTier && e.severity !== 'HIGH')
    ).length;
    const highRiskCount = redWarningCount;
    const safetyScore = Math.max(0, 100 - (redWarningCount * 10) - (orangeWarningCount * 5) - (yellowWarningCount * 2));

    return {
      total,
      unresolved,
      inProgress,
      resolved,
      resolveRate,
      safetyScore,
      highRiskCount,
      redWarningCount,
      orangeWarningCount,
      yellowWarningCount,
    };
  }, [filteredEvents]);

  /**
   * Phương thức: handleExportExcel
   * Mục đích: Kết xuất và tải trực tiếp file Excel định dạng chuẩn .xls về máy tính của người dùng mà không qua trang trung gian.
   * 
   * Chi tiết luồng xử lý và thuật toán:
   * 1. Luồng tải trực tiếp (Direct Export):
   *    - Kích hoạt trạng thái loading `isExporting = true` để hiển thị spinner trên nút bấm và ngăn chặn việc bấm liên tiếp.
   *    - Tải trực tiếp file Excel về trình duyệt, tuyệt đối không mở modal hay giao diện xem trước HTML trung gian.
   * 2. Bảo toàn 100% định dạng bảng tính Excel hiện tại:
   *    - Giữ nguyên cấu trúc XML/HTML bảng tính tương thích hoàn hảo với Microsoft Excel.
   *    - Giữ nguyên toàn bộ bảng màu CSS (#0284c7, #ffe4e6, #fef3c7, #d1fae5), font Segoe UI/Arial, đường viền border,
   *      căn lề (căn giữa, căn trái, căn phải), độ rộng cột và các vùng gộp ô (colspan) cho thông tin chung, KPI cards,
   *      bảng chi tiết và phần chữ ký đại diện doanh nghiệp.
   * 3. Triển khai thuật toán đánh mã sự cố tự động (Incident Code Generation):
   *    - Gọi hàm `formatIncidentCode(idx)` cho từng dòng sự cố.
   *    - Tiền tố cố định 'VP-', bắt đầu từ 'VP-01', tự động tăng dần theo số lượng sự cố (VP-01, VP-02, ...).
   *    - Mỗi sự cố có một mã riêng biệt 100%, không bị trùng lặp, đúng thứ tự và thống nhất định dạng.
   * 4. Tạo file và xuất:
   *    - Chèn mã BOM UTF-8 '\uFEFF' để Microsoft Excel hiển thị chuẩn tiếng Việt có dấu.
   *    - MIME type: 'application/vnd.ms-excel;charset=utf-8'.
   *    - Đặt tên file xuất trực tiếp có đuôi mở rộng chuẩn `.xls` để Microsoft Excel nhận diện và mở chính xác
   *      cấu trúc biểu mẫu Office HTML Spreadsheet mà không bị lỗi xác thực phần mở rộng OpenXML.
   *    - Tự động kích hoạt thẻ tải và giải phóng tài nguyên URL ngay sau đó.
   */
  const handleExportExcel = () => {
    if (dateRangeError) return;
    setIsExporting(true);

    setTimeout(() => {
      try {
        const reportCode = `RP-${Date.now().toString().slice(-6)}`;
        const exportDateStr = new Date().toLocaleDateString('vi-VN');
        const periodStr = dateRangeDisplay;
        const escapeExcelHtml = (raw: unknown): string => {
          const text = String(raw ?? '');
          const safeFormula = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
          return safeFormula
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        };
        const safeTenantName = escapeExcelHtml(tenantName);
        const safeTenantId = escapeExcelHtml(tenantId);
        const safeUserName = escapeExcelHtml(userName);
        const safeReportCode = escapeExcelHtml(reportCode);
        const safePeriodStr = escapeExcelHtml(periodStr);
        const safeExportDateStr = escapeExcelHtml(exportDateStr);

        // Mẫu biểu Form Excel chuẩn doanh nghiệp với đầy đủ màu sắc, border, KPI và chi tiết dữ liệu (Bảo toàn 100% format gốc)
        const excelContent = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
  <!--[if gte mso 9]>
  <xml>
    <x:ExcelWorkbook>
      <x:ExcelWorksheets>
        <x:ExcelWorksheet>
          <x:Name>BaoCao_AnToan_VanHanh</x:Name>
          <x:WorksheetOptions>
            <x:DisplayGridlines/>
          </x:WorksheetOptions>
        </x:ExcelWorksheet>
      </x:ExcelWorksheets>
    </x:ExcelWorkbook>
  </xml>
  <![endif]-->
  <style>
    body { font-family: 'Segoe UI', Arial, Tahoma, sans-serif; }
    table { border-collapse: collapse; width: 100%; }
    .brand { font-size: 11pt; font-weight: bold; color: #0284c7; }
    .code { font-size: 9pt; font-family: Consolas, monospace; color: #64748b; text-align: right; }
    .title { font-size: 16pt; font-weight: bold; text-align: center; color: #0f172a; }
    .subtitle { font-size: 10pt; font-style: italic; text-align: center; color: #64748b; }
    .section-title { font-size: 11pt; font-weight: bold; color: #0369a1; background-color: #f0f9ff; padding: 6px 10px; border-bottom: 2px solid #0284c7; }
    .meta-th { background-color: #f8fafc; font-weight: bold; color: #475569; font-size: 9pt; border: 1px solid #cbd5e1; padding: 6px 8px; }
    .meta-td { font-size: 9pt; border: 1px solid #cbd5e1; padding: 6px 8px; color: #0f172a; }
    .kpi-box { border: 1px solid #cbd5e1; text-align: center; padding: 8px; }
    .kpi-title { font-size: 9pt; font-weight: bold; color: #64748b; text-transform: uppercase; }
    .kpi-val { font-size: 16pt; font-weight: bold; }
    .th-header { background-color: #0284c7; color: #ffffff; font-weight: bold; font-size: 9pt; text-align: center; border: 1px solid #0369a1; padding: 8px 6px; }
    .td-cell { border: 1px solid #cbd5e1; font-size: 9pt; padding: 6px 8px; vertical-align: middle; }
    .td-center { border: 1px solid #cbd5e1; font-size: 9pt; padding: 6px 8px; text-align: center; vertical-align: middle; }
    .sev-high { background-color: #ffe4e6; color: #be123c; font-weight: bold; text-align: center; }
    .sev-med { background-color: #fef3c7; color: #b45309; font-weight: bold; text-align: center; }
    .sev-low { background-color: #f1f5f9; color: #475569; font-weight: bold; text-align: center; }
    .stt-res { background-color: #d1fae5; color: #065f46; font-weight: bold; text-align: center; }
    .stt-unres { background-color: #ffedd5; color: #9a3412; font-weight: bold; text-align: center; }
    .eval-box { background-color: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; font-size: 9pt; color: #334155; }
    .sig-title { font-weight: bold; font-size: 9.5pt; text-align: center; text-transform: uppercase; color: #0f172a; }
    .sig-name { font-weight: bold; font-size: 10pt; text-align: center; color: #0f172a; }
    .sig-sub { font-size: 8.5pt; text-align: center; color: #64748b; }
    .footer-note { font-size: 8pt; color: #94a3b8; text-align: center; font-style: italic; border-top: 1px solid #e2e8f0; padding-top: 6px; }
  </style>
</head>
<body>
  <table>
    <!-- HÀNG TIÊU ĐỀ HỆ THỐNG & MÃ BÁO CÁO -->
    <tr>
      <td colspan="5" class="brand">DRIVELINKER TELEMATICS PLATFORM</td>
      <td colspan="3" class="code">MÃ BÁO CÁO: <strong>${safeReportCode}</strong></td>
    </tr>
    <tr>
      <td colspan="5" style="font-size: 10pt; font-weight: bold; color: #475569;">ĐƠN VỊ: ${safeTenantName}</td>
      <td colspan="3" class="code">NGÀY XUẤT: ${safeExportDateStr}</td>
    </tr>
    <tr><td colspan="8" style="height: 12px;"></td></tr>

    <!-- TIÊU ĐỀ LỚN CHÍNH THỨC CỦA BÁO CÁO -->
    <tr>
      <td colspan="8" class="title">BÁO CÁO GIÁM SÁT AN TOÀN VẬN HÀNH &amp; PHÂN TÍCH RỦI RO</td>
    </tr>
    <tr>
      <td colspan="8" class="subtitle">(Ban hành theo quy chuẩn an toàn vận tải &amp; hệ thống giám sát hành vi tài xế AI DMS)</td>
    </tr>
    <tr><td colspan="8" style="height: 14px;"></td></tr>

    <!-- THÔNG TIN CHUNG BÁO CÁO -->
    <tr>
      <td colspan="8" class="section-title">THÔNG TIN CHUNG DOANH NGHIỆP &amp; PHẠM VI BÁO CÁO</td>
    </tr>
    <tr>
      <td colspan="2" class="meta-th">Đơn vị vận hành:</td>
      <td colspan="2" class="meta-td"><strong>${safeTenantName}</strong></td>
      <td colspan="2" class="meta-th">Thời gian thống kê:</td>
      <td colspan="2" class="meta-td"><strong>${safePeriodStr}</strong></td>
    </tr>
    <tr>
      <td colspan="2" class="meta-th">Mã doanh nghiệp:</td>
      <td colspan="2" class="meta-td font-mono">${safeTenantId}</td>
      <td colspan="2" class="meta-th">Tổng số sự cố phát hiện:</td>
      <td colspan="2" class="meta-td" style="color: #be123c; font-weight: bold;">${stats.total} sự cố</td>
    </tr>
    <tr>
      <td colspan="2" class="meta-th">Người lập báo cáo:</td>
      <td colspan="2" class="meta-td"><strong>${safeUserName}</strong></td>
      <td colspan="2" class="meta-th">Tỷ lệ triệt tiêu rủi ro:</td>
      <td colspan="2" class="meta-td" style="color: #059669; font-weight: bold;">${stats.resolveRate}%</td>
    </tr>
    <tr><td colspan="8" style="height: 14px;"></td></tr>

    <!-- I. CHỈ SỐ VẬN HÀNH TRỌNG YẾU (KPI) -->
    <tr>
      <td colspan="8" class="section-title">I. CHỈ SỐ VẬN HÀNH TRỌNG YẾU (KEY PERFORMANCE INDICATORS)</td>
    </tr>
    <tr>
      <td colspan="2" class="kpi-box" style="background-color: #f8fafc;">
        <div class="kpi-title">TỔNG VI PHẠM</div>
        <div class="kpi-val" style="color: #0f172a;">${stats.total}</div>
      </td>
      <td colspan="2" class="kpi-box" style="background-color: #fff1f2;">
        <div class="kpi-title" style="color: #e11d48;">RỦI RO CAO (NGỦ GẬT)</div>
        <div class="kpi-val" style="color: #e11d48;">${stats.highRiskCount}</div>
      </td>
      <td colspan="2" class="kpi-box" style="background-color: #ecfdf5;">
        <div class="kpi-title" style="color: #059669;">ĐÃ XỬ LÝ NHẮC NHỞ</div>
        <div class="kpi-val" style="color: #059669;">${stats.resolved}</div>
      </td>
      <td colspan="2" class="kpi-box" style="background-color: #f0f9ff;">
        <div class="kpi-title" style="color: #0284c7;">ĐIỂM AN TOÀN ĐỘI XE</div>
        <div class="kpi-val" style="color: #0284c7;">${stats.safetyScore}/100</div>
      </td>
    </tr>
    <tr><td colspan="8" style="height: 14px;"></td></tr>

    <!-- II. BẢNG CHI TIẾT SỰ CỐ -->
    <tr>
      <td colspan="8" class="section-title">II. BẢNG DỮ LIỆU CHI TIẾT SỰ CỐ VÀ CẢNH BÁO AN TOÀN</td>
    </tr>
    <tr>
      <th class="th-header" style="width: 45px;">STT</th>
      <th class="th-header" style="width: 100px;">Mã sự cố</th>
      <th class="th-header" style="width: 140px;">Thời gian</th>
      <th class="th-header" style="width: 110px;">Biển số xe</th>
      <th class="th-header" style="width: 140px;">Tài xế</th>
      <th class="th-header" style="width: 180px;">Hành vi vi phạm</th>
      <th class="th-header" style="width: 100px;">Mức độ</th>
      <th class="th-header" style="width: 110px;">Trạng thái</th>
    </tr>
    ${filteredEvents.length === 0 ? `
    <tr>
      <td colspan="8" class="td-center" style="color: #94a3b8; padding: 16px; font-style: italic;">
        Không có sự cố nào được ghi nhận trong khoảng thời gian này.
      </td>
    </tr>
    ` : filteredEvents.map((evt, idx) => {
          // Đánh mã sự cố tuần tự theo quy chuẩn: VP-01, VP-02, VP-03...
          const incidentCode = formatIncidentCode(idx);
          return `
    <tr>
      <td class="td-center">${idx + 1}</td>
      <td class="td-center" style="font-family: Consolas, monospace; font-weight: bold; color: #334155;">${incidentCode}</td>
      <td class="td-center" style="font-family: Consolas, monospace;">${escapeExcelHtml(evt.date)} ${escapeExcelHtml(evt.time)}</td>
      <td class="td-center" style="font-family: Consolas, monospace; font-weight: bold; color: #0f172a;">${escapeExcelHtml(evt.vehicle)}</td>
      <td class="td-cell" style="font-weight: 500;">${escapeExcelHtml(evt.driver)}</td>
      <td class="td-cell" style="font-weight: 600;">${escapeExcelHtml(evt.type)}</td>
      <td class="td-center ${evt.severity === 'HIGH' ? 'sev-high' : evt.severity === 'MEDIUM' ? 'sev-med' : 'sev-low'}">
        ${evt.severity === 'HIGH' ? 'Cao' : evt.severity === 'MEDIUM' ? 'Trung bình' : 'Thấp'}
      </td>
      <td class="td-center ${evt.status === 'RESOLVED' ? 'stt-res' : 'stt-unres'}">
        ${evt.status === 'RESOLVED'
              ? (resolutionNotes[`${evt.date}:${evt.id}`]
                ? `Đã xử lý (${escapeExcelHtml(resolutionNotes[`${evt.date}:${evt.id}`].actionLabel)})`
                : 'Đã xử lý')
              : 'Chưa xử lý'}
      </td>
    </tr>
    `;
        }).join('')}
    <tr><td colspan="8" style="height: 14px;"></td></tr>

    <!-- III. ĐÁNH GIÁ TỔNG KẾT & KHUYẾN NGHỊ -->
    <tr>
      <td colspan="8" class="section-title">III. ĐÁNH GIÁ TỔNG KẾT &amp; KHUYẾN NGHỊ VẬN HÀNH</td>
    </tr>
    <tr>
      <td colspan="8" class="eval-box">
        <p style="margin: 0 0 6px 0;">• Điểm an toàn chung toàn đội xe đạt <strong>${stats.safetyScore}/100</strong>. Đã xử lý và nhắc nhở thành công <strong>${stats.resolved}/${stats.total}</strong> vi phạm phát hiện (${stats.resolveRate}%).</p>
        <p style="margin: 0;">• <strong>Khuyến nghị an toàn:</strong> Đối với các tài xế phát hiện tình trạng ngáp liên tục hoặc nhắm mắt kéo dài, yêu cầu điều phối viên gọi điện nhắc nhở ngay lập tức hoặc điều hướng xe vào trạm dừng nghỉ gần nhất theo đúng quy chuẩn lái xe an toàn.</p>
      </td>
    </tr>
    <tr><td colspan="8" style="height: 20px;"></td></tr>

    <!-- IV. XÁC NHẬN KÝ DUYỆT -->
    <tr>
      <td colspan="4" class="sig-title">NGƯỜI LẬP BÁO CÁO</td>
      <td colspan="4" class="sig-title">ĐẠI DIỆN DOANH NGHIỆP</td>
    </tr>
    <tr>
      <td colspan="4" style="height: 50px;"></td>
      <td colspan="4" style="height: 50px;"></td>
    </tr>
    <tr>
      <td colspan="4" class="sig-name">${safeUserName}</td>
      <td colspan="4" class="sig-name">${safeTenantName}</td>
    </tr>
    <tr>
      <td colspan="4" class="sig-sub">Điều phối viên an toàn</td>
      <td colspan="4" class="sig-sub">Giám đốc điều hành / Quản lý đội xe</td>
    </tr>
    <tr><td colspan="8" style="height: 16px;"></td></tr>

    <!-- FOOTER BÁO CÁO -->
    <tr>
      <td colspan="8" class="footer-note">
        Bản quyền tài liệu thuộc về Hệ thống DriveLinker Telematics • Báo cáo có giá trị pháp lý nội bộ doanh nghiệp
      </td>
    </tr>
  </table>
</body>
</html>`;

        // Tạo đối tượng Blob nhị phân với BOM UTF-8 '\uFEFF' để Microsoft Excel hiển thị đúng tiếng Việt có dấu
        // Sử dụng MIME type 'application/vnd.ms-excel' và định dạng '.xls' tương thích 100% với cấu trúc Office HTML Spreadsheet
        const blob = new Blob(['\uFEFF' + excelContent], {
          type: 'application/vnd.ms-excel;charset=utf-8'
        });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        // Đặt tên file xuất định dạng .xls để Microsoft Excel nhận diện chính xác định dạng bảng tính
        const rangeTag = startDate || endDate ? `${startDate || 'start'}_${endDate || 'end'}` : 'ALL';
        link.setAttribute('download', `BaoCao_AnToan_VanHanh_${rangeTag}_${Date.now()}.xls`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      } catch (err) {
        console.error('Lỗi khi xuất file Excel:', err);
      } finally {
        setIsExporting(false);
      }
    }, 400);
  };

  /**
   * Phương thức: handleOpenResolutionModal
   * Mục đích: Mở modal xử lý vi phạm an toàn, tải thông tin sự cố và trạng thái/ghi chú đã ghi nhận trước đó (nếu có).
   */
  const handleOpenResolutionModal = (event: RawEventItem) => {
    const key = `${event.date}:${event.id}`;
    const existing = resolutionNotes[key];
    if (existing) {
      setSelectedActionId(existing.actionId || 'CALL_COMPANION');
      setResolutionNote(existing.note || existing.actionLabel || '');
    } else {
      setSelectedActionId('CALL_COMPANION');
      setResolutionNote('Liên hệ với người đi chung được ghi trong hợp đồng để nhắc nhở tài xế');
    }
    setResolutionError('');
    setPendingEvent(event);
  };

  /**
   * Phương thức: confirmResolution
   * Mục đích: Lưu trữ xác nhận xử lý sự cố vi phạm an toàn kèm biện pháp can thiệp và ghi chú chi tiết.
   * Đồng bộ lên LocalStorage và gửi cập nhật lên Backend API (nếu có kết nối).
   */
  const confirmResolution = async () => {
    if (!pendingEvent) return;
    const key = `${pendingEvent.date}:${pendingEvent.id}`;
    const nextResolved = resolvedEvents.includes(key) ? resolvedEvents : [...resolvedEvents, key];

    const currentAction = RESOLUTION_QUICK_ACTIONS.find(a => a.id === selectedActionId) || RESOLUTION_QUICK_ACTIONS[0];

    // Nếu chọn Biện pháp khác nhưng không nhập ghi chú thì yêu cầu nhập
    if (selectedActionId === 'OTHER' && !resolutionNote.trim()) {
      setResolutionError(language === 'vi' ? 'Vui lòng nhập nội dung ghi chú cho biện pháp khác.' : 'Please enter notes for other action.');
      return;
    }

    const finalNote = resolutionNote.trim() || currentAction.label;

    const newRecord: ResolutionRecord = {
      eventId: pendingEvent.id,
      actionId: selectedActionId,
      actionLabel: currentAction.shortLabel || currentAction.label,
      note: finalNote,
      resolvedAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + new Date().toLocaleDateString('vi-VN'),
      resolvedBy: userName
    };

    const nextNotes = {
      ...resolutionNotes,
      [key]: newRecord
    };

    try {
      // Đồng bộ giải quyết sự cố lên Backend API TRƯỚC khi cập nhật local state nếu có JWT thật
      if (hasRealTenantToken() && /^\d+$/.test(String(pendingEvent.id))) {
        await alertService.resolveAlert(
          pendingEvent.id,
          selectedActionId,
          `${currentAction.label}: ${finalNote}`
        );
      }

      localStorage.setItem(resolutionKey, JSON.stringify(nextResolved));
      localStorage.setItem(resolutionNotesKey, JSON.stringify(nextNotes));
      setResolvedEvents(nextResolved);
      setResolutionNotes(nextNotes);
      window.dispatchEvent(new Event('dl_fleet_alerts_updated'));
      if (backendEvents !== null) {
        setBackendEvents((prev) =>
          prev
            ? prev.map((ev) =>
              ev.id === pendingEvent.id ? { ...ev, status: 'RESOLVED' as const } : ev
            )
            : prev
        );
      }

      setResolutionError('');
      setPendingEvent(null);
    } catch (err: unknown) {
      setResolutionError(
        getErrorMessage(
          err,
          language === 'vi' ? 'Không thể lưu trạng thái lên máy chủ. Vui lòng thử lại.' : 'Could not save status on server. Please try again.'
        )
      );
    }
  };

  /**
   * 8 Khung giờ chuẩn hóa 3 tiếng/khung (00:00 -> 24:00) tính trực tiếp từ filteredEvents cho cả Burndown & Bar Chart.
   */
  const timeSlotsConfig = useMemo(
    () =>
      Array.from({ length: 8 }, (_, i) => ({
        label: `${String(i * 3).padStart(2, '0')}:00`,
        start: i * 3,
        end: (i + 1) * 3,
      })),
    []
  );

  // Tọa độ hình học và dữ liệu phân bổ trên SVG (100% từ filteredEvents, không dùng số liệu mẫu cố định)
  const { chartPoints, chartMax } = useMemo(() => {
    const totalEvents = filteredEvents.length;
    let cumulativeResolved = 0;

    const rawPoints = timeSlotsConfig.map((slot, i) => {
      const slotEvents = filteredEvents.filter((e) => {
        const hour = parseInt(String(e.time || '0').split(':')[0], 10);
        return !Number.isNaN(hour) && hour >= slot.start && hour < slot.end;
      });
      const count = slotEvents.length;
      const high = slotEvents.filter((e) => e.severity === 'HIGH').length;
      const med = slotEvents.filter((e) => e.severity === 'MEDIUM').length;
      const low = slotEvents.filter((e) => e.severity === 'LOW').length;
      const resolvedInSlot = slotEvents.filter((e) => e.status === 'RESOLVED').length;

      cumulativeResolved += resolvedInSlot;
      const actualRemaining = Math.max(0, totalEvents - cumulativeResolved);
      const idealRemaining = totalEvents > 0 ? Number((totalEvents * (1 - i / 7)).toFixed(1)) : 0;

      return {
        ...slot,
        x: 55 + (i / 7) * 545,
        count,
        high,
        med,
        low,
        resolvedInSlot,
        actual: actualRemaining,
        ideal: idealRemaining,
      };
    });

    const maxScale =
      chartMode === 'burn'
        ? Math.max(1, totalEvents, ...rawPoints.map((p) => p.actual))
        : Math.max(1, ...rawPoints.map((p) => p.count));

    const positioned = rawPoints.map((pt) => ({
      ...pt,
      yActual: 20 + ((maxScale - pt.actual) / maxScale) * 155,
      yIdeal: 20 + ((maxScale - pt.ideal) / maxScale) * 155,
    }));

    return { chartPoints: positioned, chartMax: maxScale };
  }, [filteredEvents, chartMode, timeSlotsConfig]);

  const peakSlot = chartPoints.reduce((best, point) => point.count > best.count ? point : best, chartPoints[0]);

  // Đường vẽ SVG Burndown Line & Area
  const { burnLinePath, burnAreaPath } = useMemo(() => {
    if (!chartPoints.length) return { burnLinePath: '', burnAreaPath: '' };

    const first = chartPoints[0];
    const last = chartPoints[chartPoints.length - 1];

    const lineCommands = chartPoints.map((pt, idx) => (idx === 0 ? `M ${pt.x} ${pt.yActual}` : `L ${pt.x} ${pt.yActual}`)).join(' ');
    const areaCommands = `${lineCommands} L ${last.x} 175 L ${first.x} 175 Z`;

    return { burnLinePath: lineCommands, burnAreaPath: areaCommands };
  }, [chartPoints]);

  /**
   * Kết xuất báo cáo CSV
   */
  const handleExportCSV = async () => {
    if (dateRangeError) return;
    setIsExporting(true);
    const rangeTag = startDate || endDate ? `${startDate || 'start'}_${endDate || 'end'}` : 'ALL';

    try {
      if (hasRealTenantToken()) {
        const downloadUrl = analyticsService.getExportCsvUrl({
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        });
        const res = await axiosClient.get(downloadUrl, { responseType: 'blob' });
        const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.setAttribute("download", `BaoCao_VanHanh_${rangeTag}_${Date.now()}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
        setIsExporting(false);
        return;
      }
    } catch (apiErr) {
      console.warn('API Export CSV không khả dụng, sử dụng bộ xuất CSV cục bộ:', apiErr);
    }

    setTimeout(() => {
      const headers = [t('analytics.colId'), 'Date', t('analytics.colTime'), t('analytics.colVehicle'), t('analytics.colDriver'), t('analytics.colType'), t('analytics.colSeverity'), t('analytics.colStatus'), 'Biện pháp / Ghi chú xử lý'];
      // Bao từng ô và nhân đôi dấu ngoặc kép để dấu phẩy hoặc dấu nháy không làm lệch cột CSV.
      const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
      const csvRows = [headers.map(csvCell).join(',')];

      filteredEvents.forEach((e, idx) => {
        const record = resolutionNotes[`${e.date}:${e.id}`];
        const noteDetail = record ? `${record.actionLabel}${record.note && record.note !== record.actionLabel ? ` - ${record.note}` : ''}` : '';
        csvRows.push([formatIncidentCode(idx), e.date, e.time, e.vehicle, e.driver, e.type, e.severity, e.status, noteDetail].map(csvCell).join(','));
      });

      const csvContent = "data:text/csv;charset=utf-8,﻿" + csvRows.join('\n');
      // Chỉ mã hóa phần nội dung để ký tự đặc biệt không phá vỡ data URI.
      const encodedUri = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csvContent.slice('data:text/csv;charset=utf-8,'.length));
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `BaoCao_VanHanh_${rangeTag}_${Date.now()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setIsExporting(false);
    }, 800);
  };

  return (
    <div className="flex-1 flex flex-col overflow-auto bg-[var(--dl-page-bg)]">

      {/* KHU VỰC 1: HEADER & THANH CÔNG CỤ LỌC NGÀY (BỐ CỤC 2 TẦNG CÂN ĐỐI MỌI KÍCH THƯỚC MÀN HÌNH) */}
      <div className="px-4 sm:px-6 pt-5 pb-4 space-y-3.5">
        {/* Tầng 1: Breadcrumb + Tiêu đề bên trái | Cụm nút Xuất báo cáo thẳng hàng bên phải */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">
              <span>{t('analytics.breadcrumbMenu')}</span>
              <ChevronRight className="w-3 h-3 mx-1.5 shrink-0" />
              <span className="text-sky-600">{t('nav.analytics')}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight leading-tight">
              {t('analytics.title')}
            </h2>
            <p className="text-xs text-slate-500 mt-1">{t('analytics.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Nút xem trước báo cáo & xuất CSV */}
            <button
              type="button"
              onClick={() => setIsReportModalOpen(true)}
              disabled={Boolean(dateRangeError)}
              className="h-9 bg-white text-slate-700 border border-slate-200 px-3.5 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:bg-slate-50 hover:border-slate-300 transition-all shadow-2xs cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4 text-sky-600 shrink-0" />
              <span>{language === 'vi' ? 'Xem trước / CSV' : 'Preview / CSV'}</span>
            </button>

            {/* Nút xuất báo cáo Excel trực tiếp - Tải thẳng file .xlsx về máy tính không qua màn hình trung gian */}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={isExporting || Boolean(dateRangeError)}
              className="h-9 bg-[var(--dl-analytics-export-bg)] text-white px-4 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:bg-[var(--dl-analytics-export-hover)] transition-all shadow-xs cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed active:scale-95"
            >
              {isExporting ? <Loader2 className="w-4 h-4 animate-spin shrink-0" /> : <FileSpreadsheet className="w-4 h-4 shrink-0" />}
              <span>
                {isExporting
                  ? (language === 'vi' ? 'Đang xuất Excel...' : 'Exporting...')
                  : (t('analytics.exportExcel') || (language === 'vi' ? 'Xuất Báo Cáo Excel' : 'Export Excel Report'))}
              </span>
            </button>
          </div>
        </div>

        {/* Tầng 2: Thanh lọc khoảng ngày đồng bộ, thẳng hàng tuyệt đối */}
        <div className="bg-white px-3.5 py-2.5 rounded-xl border border-slate-200/90 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-bold text-slate-500 uppercase whitespace-nowrap">
                {language === 'vi' ? 'Từ ngày' : 'Start Date'}
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label={language === 'vi' ? 'Ngày bắt đầu' : 'Start Date'}
                className={`h-8 px-2.5 rounded-lg border text-xs font-bold focus:outline-none focus:ring-2 cursor-pointer ${dateRangeError
                  ? 'border-rose-400 text-rose-700 bg-rose-50 focus:ring-rose-400'
                  : 'border-slate-200 text-slate-700 bg-slate-50 focus:ring-[#0EA5E9]'
                  }`}
              />
            </div>

            <span className="text-slate-400 text-xs font-bold select-none">→</span>

            <div className="flex items-center gap-1.5">
              <label className="text-[11px] font-bold text-slate-500 uppercase whitespace-nowrap">
                {language === 'vi' ? 'Đến ngày' : 'End Date'}
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label={language === 'vi' ? 'Ngày kết thúc' : 'End Date'}
                className={`h-8 px-2.5 rounded-lg border text-xs font-bold focus:outline-none focus:ring-2 cursor-pointer ${dateRangeError
                  ? 'border-rose-400 text-rose-700 bg-rose-50 focus:ring-rose-400'
                  : 'border-slate-200 text-slate-700 bg-slate-50 focus:ring-[#0EA5E9]'
                  }`}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                if (!dateRangeError) {
                  window.dispatchEvent(new Event('dl_vehicles_updated'));
                }
              }}
              className="h-8 px-3.5 rounded-lg bg-[var(--dl-analytics-filter-bg)] hover:bg-[var(--dl-analytics-filter-hover)] text-white text-xs font-bold cursor-pointer transition whitespace-nowrap shadow-2xs"
            >
              {language === 'vi' ? 'Áp dụng' : 'Apply'}
            </button>
          </div>

          <div className="text-[11px] font-semibold text-slate-500 bg-slate-50 border border-slate-200/80 px-2.5 py-1 rounded-lg whitespace-nowrap">
            {language === 'vi' ? (
              <>Đang hiển thị <span className="font-bold text-slate-800">{filteredEvents.length}</span> sự kiện</>
            ) : (
              <>Showing <span className="font-bold text-slate-800">{filteredEvents.length}</span> events</>
            )}
          </div>
        </div>

        {/* Cảnh báo kiểm tra hợp lệ khoảng ngày (AN_03) */}
        {dateRangeError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold shadow-sm"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{dateRangeError}</span>
          </div>
        )}
      </div>

      {/* KHU VỰC 2: THẺ THỐNG KÊ (KPI CARDS) */}
      <div className="px-4 sm:px-6 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between transition-all hover:shadow-md">
          <div className="flex justify-between items-start mb-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t('analytics.totalViolations')}</p>
            <Activity className="w-4 h-4 text-sky-500" />
          </div>
          <h3 className="text-3xl font-bold text-slate-800">{stats.total}</h3>
        </div>

        <div className="bg-rose-50 p-5 rounded-xl border border-rose-100 shadow-sm flex flex-col justify-between transition-all hover:shadow-md">
          <div className="flex justify-between items-start mb-2">
            <p className="text-[10px] font-bold text-rose-500 uppercase tracking-wider">{t('tracking.kpiDrowsyAlert')}</p>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <h3 className="text-3xl font-bold text-rose-600">{stats.highRiskCount}</h3>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between transition-all hover:shadow-md">
          <div className="flex justify-between items-start mb-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t('analytics.resolved')}</p>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <h3 className="text-3xl font-bold text-slate-800">{stats.resolveRate}%</h3>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between transition-all hover:shadow-md">
          <div className="flex justify-between items-start mb-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t('analytics.safetyScore')}</p>
            <ShieldCheck className="w-4 h-4 text-indigo-500" />
          </div>
          <h3 className="text-3xl font-bold text-slate-800">{stats.safetyScore} <span className="text-sm font-medium text-slate-500">/ 100</span></h3>
        </div>
      </div>

      {/* KHU VỰC 3: BIỂU ĐỒ TRỰC QUAN (CHARTS) */}
      <div className="px-6 flex gap-4 mb-6">
        {/* KHU VỰC 3A: SƠ ĐỒ PHÂN PHỐI & BURNDOWN CHART THEO THỜI GIAN */}
        <div className="flex-[2] bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between min-h-[22rem]">
          {/* Header biểu đồ & Nút chuyển chế độ (Burndown vs Bar Chart) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-sky-500/10 text-sky-600 flex items-center justify-center border border-sky-500/20">
                {chartMode === 'burn' ? (
                  <TrendingDown className="w-4 h-4 text-sky-600" />
                ) : (
                  <BarChart3 className="w-4 h-4 text-sky-600" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  {t('analytics.distributionTitle')}
                </h3>
                <p className="text-[11px] text-slate-400 font-medium">
                  {chartMode === 'burn'
                    ? t('analytics.burndownSubtitle')
                    : t('analytics.barSubtitle')}
                </p>
              </div>
            </div>

            {/* Bộ chuyển đổi chế độ biểu đồ */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setChartMode('burn')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${chartMode === 'burn'
                  ? 'bg-white text-sky-700 shadow-xs border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <TrendingDown className="w-3.5 h-3.5 text-sky-500" />
                <span>{t('analytics.burndownMode')}</span>
              </button>
              <button
                type="button"
                onClick={() => setChartMode('bar')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${chartMode === 'bar'
                  ? 'bg-white text-sky-700 shadow-xs border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
                <span>{t('analytics.barMode')}</span>
              </button>
            </div>
          </div>

          {/* Thanh chỉ số nhanh & Chú thích (Legend) */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3 bg-slate-50/70 p-2.5 rounded-xl border border-slate-100 text-xs">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5 font-semibold text-slate-600">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-xs shadow-emerald-500/50" />
                <span>{t('analytics.resolvePerformance')}:</span>
                <strong className="text-emerald-700 font-bold">{stats.resolveRate}% {t('analytics.completed')}</strong>
              </span>
              <span className="hidden md:inline-block text-slate-300">|</span>
              <span className="hidden md:flex items-center gap-1.5 font-semibold text-slate-600">
                <Flame className="w-3.5 h-3.5 text-rose-500" />
                <span>{t('analytics.peakRisk')}:</span>
                <span className="text-rose-600 font-bold bg-rose-50 border border-rose-200/60 px-1.5 py-0.5 rounded text-[11px]">{peakSlot.count ? `${peakSlot.label} - ${String(peakSlot.end).padStart(2, '0')}:00` : '—'}</span>
              </span>
            </div>

            {/* Chú giải tương ứng theo chế độ */}
            <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-500">
              {chartMode === 'burn' ? (
                <span className="flex items-center gap-1.5 text-sky-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block" />
                  <span>{t('analytics.pendingIssues')}</span>
                </span>
              ) : (
                <>
                  <span className="flex items-center gap-1.5 text-rose-600">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    <span>{t('analytics.highRisk')}</span>
                  </span>
                  <span className="flex items-center gap-1.5 text-sky-600">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span>{t('analytics.medLowRisk')}</span>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Vùng vẽ đồ thị SVG linh hoạt & sắc nét */}
          <div className="relative w-full h-[220px] select-none">
            <svg
              viewBox="0 0 640 210"
              className="w-full h-full overflow-visible"
              preserveAspectRatio="none"
            >
              <defs>
                {/* Gradient nền diện tích của Burndown */}
                <linearGradient id="burnAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--dl-analytics-chart-area)" stopOpacity="0.25" />
                  <stop offset="60%" stopColor="var(--dl-analytics-chart-area)" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="var(--dl-analytics-chart-area)" stopOpacity="0.0" />
                </linearGradient>

                {/* Gradient cho cột Bar Chart tiêu chuẩn */}
                <linearGradient id="barSkyGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--dl-analytics-bar-normal-top)" />
                  <stop offset="100%" stopColor="var(--dl-analytics-bar-normal-bottom)" />
                </linearGradient>

                {/* Gradient cho cột Bar Chart nguy cơ cao */}
                <linearGradient id="barRoseGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--dl-analytics-bar-risk-top)" />
                  <stop offset="100%" stopColor="var(--dl-analytics-bar-risk-bottom)" />
                </linearGradient>
              </defs>

              {/* Cả Burndown và Bar Chart đều chia thang Y động theo dữ liệu thực tế filteredEvents */}
              {[1, 0.75, 0.5, 0.25, 0].map((fraction, idx) => {
                const val = Number((fraction * chartMax).toFixed(1));
                const y = 20 + (1 - fraction) * 155;
                return (
                  <g key={idx}>
                    <line
                      x1="40"
                      y1={y}
                      x2="615"
                      y2={y}
                      stroke="#F1F5F9"
                      strokeWidth="1"
                      strokeDasharray={val === 0 ? "none" : "3 3"}
                    />
                    <text
                      x="32"
                      y={y + 3.5}
                      textAnchor="end"
                      className="text-[10px] fill-slate-400 font-mono font-medium"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* TRƯỜNG HỢP 1: BIỂU ĐỒ ĐƯỜNG (LINE CHART) */}
              {chartMode === 'burn' && (
                <>
                  {/* Vùng diện tích Gradient thực tế */}
                  <path
                    d={burnAreaPath}
                    fill="url(#burnAreaGrad)"
                    className="transition-all duration-700"
                  />

                  {/* Đường nối thực tế */}
                  <path
                    d={burnLinePath}
                    fill="none"
                    stroke="var(--dl-analytics-chart-line)"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="transition-all duration-700 drop-shadow-sm"
                  />

                  {/* Các điểm mốc thời gian (Nodes) */}
                  {chartPoints.map((pt, idx) => (
                    <g
                      key={idx}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredSlot(idx)}
                      onMouseLeave={() => setHoveredSlot(null)}
                    >
                      {hoveredSlot === idx && (
                        <>
                          <line x1={pt.x} y1="20" x2={pt.x} y2="175" stroke="#CBD5E1" strokeWidth="1" strokeDasharray="2 2" />
                          <circle cx={pt.x} cy={pt.yActual} r="12" className="fill-sky-500/20 animate-ping" />
                        </>
                      )}
                      <circle
                        cx={pt.x}
                        cy={pt.yActual}
                        r={hoveredSlot === idx ? 6 : 4}
                        className="fill-white stroke-sky-600 stroke-[3] transition-all drop-shadow-sm"
                      />
                    </g>
                  ))}
                </>
              )}

              {/* TRƯỜNG HỢP 2: BIỂU ĐỒ CỘT (BAR CHART) */}
              {chartMode === 'bar' && (
                <>{/* Các cột dữ liệu theo khung giờ */}
                  {chartPoints.map((pt, idx) => {
                    const barHeight = (pt.count / chartMax) * 155;
                    const barY = 175 - barHeight;
                    const isHighRisk = pt.high > 0;

                    return (
                      <g
                        key={idx}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredSlot(idx)}
                        onMouseLeave={() => setHoveredSlot(null)}
                      >
                        {/* Ray trượt nền mờ */}
                        <rect
                          x={pt.x - 17}
                          y="20"
                          width="34"
                          height="155"
                          rx="6"
                          className="fill-slate-50/80 hover:fill-slate-100 transition-colors"
                        />

                        {/* Cột dữ liệu chính */}
                        <rect
                          x={pt.x - 17}
                          y={barY}
                          width="34"
                          height={barHeight}
                          rx="6"
                          fill={isHighRisk ? 'url(#barRoseGrad)' : 'url(#barSkyGrad)'}
                          className="transition-all duration-500 hover:brightness-110 drop-shadow-xs"
                        />

                        {/* Số đếm trên đầu cột */}
                        <text
                          x={pt.x}
                          y={barY - 6}
                          textAnchor="middle"
                          className="text-[11px] font-mono font-extrabold fill-slate-700"
                        >
                          {pt.count}
                        </text>
                      </g>
                    );
                  })}
                </>
              )}

              {/* Nhãn trục thời gian X */}
              {chartPoints.map((pt, idx) => (
                <text
                  key={idx}
                  x={pt.x}
                  y="196"
                  textAnchor="middle"
                  className={`text-[11px] font-mono font-bold transition-colors ${hoveredSlot === idx ? 'fill-sky-600 font-extrabold' : 'fill-slate-500'
                    }`}
                >
                  {pt.label}
                </text>
              ))}
            </svg>

            {/* Tooltip nổi bật khi người dùng rê chuột qua mốc thời gian */}
            {hoveredSlot !== null && chartPoints[hoveredSlot] && (
              <div
                className="absolute z-20 pointer-events-none bg-slate-900/95 text-white px-3.5 py-2.5 rounded-xl text-xs shadow-xl border border-slate-700 backdrop-blur-sm -translate-x-1/2 transition-all duration-150 animate-in fade-in-50 zoom-in-95"
                style={{
                  left: `${(chartPoints[hoveredSlot].x / 640) * 100}%`,
                  top: '10px',
                }}
              >
                <div className="flex items-center gap-2 border-b border-slate-700/80 pb-1 mb-1.5">
                  <span className="font-bold text-sky-400 font-mono">
                    {t('analytics.timeFrame')}: {chartPoints[hoveredSlot].label} - {chartPoints[hoveredSlot].end}:00
                  </span>
                </div>
                {chartMode === 'burn' ? (
                  <div className="space-y-1 text-[11px]">
                    <p className="flex justify-between gap-4">
                      <span className="text-slate-300">{t('analytics.actualPending')}:</span>
                      <strong className="text-amber-400 font-mono">{chartPoints[hoveredSlot].actual} {t('analytics.casesCount')}</strong>
                    </p>
                    <p className="text-[10px] text-emerald-400 pt-0.5">
                      {t('analytics.resolvedShift', { count: chartPoints[hoveredSlot].resolvedInSlot })}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1 text-[11px]">
                    <p className="flex justify-between gap-4">
                      <span className="text-slate-300">{t('analytics.totalDetected')}:</span>
                      <strong className="text-sky-400 font-mono">{chartPoints[hoveredSlot].count} {t('analytics.casesCount')}</strong>
                    </p>
                    <p className="flex justify-between gap-4">
                      <span className="text-rose-300">{t('analytics.highRiskLabel')}:</span>
                      <strong className="text-rose-400 font-mono">{chartPoints[hoveredSlot].high}</strong>
                    </p>
                    <p className="flex justify-between gap-4">
                      <span className="text-slate-400">{t('analytics.medReminder')}:</span>
                      <span className="text-slate-300 font-mono">{chartPoints[hoveredSlot].med + chartPoints[hoveredSlot].low}</span>
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* KHU VỰC 3B: PHÂN LOẠI VI PHẠM (PIE / BREAKDOWN) */}
        <div className="flex-[1] bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-col">
          <div className="flex justify-between items-center mb-6">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <PieChart className="w-4 h-4 text-rose-500" /> {t('analytics.classificationTitle')}
            </h3>
            <span className="text-[10px] bg-slate-100 text-slate-500 font-bold px-2 py-1 rounded">{stats.total} {t('analytics.casesCount')}</span>
          </div>

          <div className="flex-1 space-y-4">
            {[
              { label: t('analytics.typeDrowsy'), type: 'Nhắm mắt kéo dài', color: 'bg-rose-500' },
              { label: t('analytics.typeYawn'), type: 'Ngáp liên tục', color: 'bg-amber-500' },
              { label: t('analytics.typeDistracted'), type: 'Mất tập trung', color: 'bg-sky-500' },
              { label: language === 'vi' ? 'Chớp mắt chậm' : 'Slow Blink', type: 'Chớp mắt chậm', color: 'bg-amber-400' }
            ].map((item, i) => {
              const count = filteredEvents.filter(e => e.type === item.type).length;
              const percentage = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;

              return (
                <div key={i}>
                  <div className="flex justify-between text-[11px] font-bold mb-1.5 text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <div className={`w-2 h-2 rounded-full ${item.color}`}></div>
                      {item.label}
                    </span>
                    <span>{count} ({percentage}%)</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`${item.color} h-full transition-all duration-1000`} style={{ width: `${percentage}%` }}></div>
                  </div>
                </div>
              );
            })}
            <div className="pt-3 border-t border-slate-100 space-y-2 text-[11px] text-slate-600">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  {language === 'vi' ? 'Cảnh báo đỏ đã ghi nhận' : 'Red alerts recorded'}
                </span>
                <span className="font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                  {stats.redWarningCount} {t('analytics.casesCount')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-orange-500" />
                  {language === 'vi' ? 'Cảnh báo cam đã ghi nhận' : 'Orange alerts recorded'}
                </span>
                <span className="font-bold text-orange-700 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-full">
                  {stats.orangeWarningCount} {t('analytics.casesCount')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  {language === 'vi' ? 'Cảnh báo vàng đã ghi nhận' : 'Yellow warnings recorded'}
                </span>
                <span className="font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  {stats.yellowWarningCount} {t('analytics.casesCount')}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* KHU VỰC 4: BẢNG DỮ LIỆU CHI TIẾT (DATA TABLE) */}
      <div className="px-6 pb-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-100 bg-slate-50">
            <h3 className="text-sm font-bold text-slate-800">{t('analytics.historyTableTitle')}</h3>
            {/* Các điều khiển này cập nhật cùng tập sự kiện đang được hiển thị và xuất. */}
            <div className="mt-3 flex flex-wrap gap-2">
              <input aria-label={language === 'vi' ? 'Tìm biển số' : 'Search plate'} value={plateSearch} onChange={e => setPlateSearch(e.target.value)} placeholder={language === 'vi' ? 'Tìm biển số' : 'Search plate'} className="rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <select aria-label={language === 'vi' ? 'Loại cảnh báo' : 'Alert type'} value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                <option value="ALL">{language === 'vi' ? 'Tất cả cảnh báo' : 'All alerts'}</option>
                {['Nhắm mắt kéo dài', 'Ngáp liên tục', 'Mất tập trung', 'Chớp mắt chậm'].map(type => <option key={type} value={type}>{getEventTypeName(type)}</option>)}
              </select>
              <select aria-label={language === 'vi' ? 'Trạng thái xử lý' : 'Resolution status'} value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                <option value="ALL">{language === 'vi' ? 'Tất cả trạng thái' : 'All statuses'}</option>
                <option value="UNRESOLVED">{language === 'vi' ? 'Mới / Chưa xử lý' : 'New / Unresolved'}</option>
                <option value="IN_PROGRESS">{language === 'vi' ? 'Đang xử lý' : 'In Progress'}</option>
                <option value="RESOLVED">{t('analytics.resolved')}</option>
              </select>
            </div>
          </div>
          <div className="flex-1 overflow-auto max-h-[min(38rem,56dvh)]">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50/80 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-100 sticky top-0 backdrop-blur-sm">
                <tr>
                  <th className="p-4">{t('analytics.colTime')}</th>
                  <th className="p-4">{t('analytics.colVehicle')}</th>
                  <th className="p-4">{t('analytics.colDriver')}</th>
                  <th className="p-4">{t('analytics.colType')}</th>
                  <th className="p-4 text-center">{t('analytics.colStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filteredEvents.map((e, idx) => (
                  <tr key={`analytics-evt-${e.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                    <td className="p-4 text-slate-600 font-medium">
                      {e.date} <span className="text-slate-400 ml-1">{e.time}</span>
                    </td>
                    <td className="p-4 font-bold text-slate-800">{e.vehicle}</td>
                    <td className="p-4 text-slate-600">
                      {!e.driver || e.driver === 'Chưa xếp tài' || e.driver === 'Chưa phân công'
                        ? (language === 'vi' ? 'Chưa phân công' : 'Unassigned')
                        : e.driver}
                    </td>
                    <td className="p-4">
                      <span className="font-bold text-slate-700">{getEventTypeName(e.type)}</span>
                      <span className={`ml-2 text-[9px] px-1.5 py-0.5 rounded border font-bold ${e.warningTier === 'RED' || e.severity === 'HIGH' ? 'border-rose-200 text-rose-600 bg-rose-50' :
                        e.warningTier === 'ORANGE' ? 'border-orange-200 text-orange-700 bg-orange-50' :
                          'border-amber-200 text-amber-700 bg-amber-50'
                        }`}>
                        {e.warningTier === 'RED' || e.severity === 'HIGH'
                          ? (language === 'vi' ? 'Cảnh báo đỏ' : 'Red Alert')
                          : e.warningTier === 'ORANGE'
                            ? (language === 'vi' ? 'Cảnh báo cam' : 'Orange Alert')
                            : (language === 'vi' ? 'Cảnh báo vàng' : 'Yellow Alert')}
                      </span>
                    </td>
                    {/* chức năng " Mới " / " Đang xử lý " / " Đã xử lý " */}
                    <td className="p-4 text-center">
                      {e.status === 'RESOLVED' ? (
                        <div className="flex flex-col items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenResolutionModal(e)}
                            title={language === 'vi' ? 'Bấm để xem lại hoặc cập nhật ghi chú xử lý' : 'Click to view or edit resolution note'}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-full bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition-colors cursor-pointer group shadow-2xs"
                          >
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            <span>{t('analytics.resolved')}</span>
                          </button>
                          {(resolutionNotes[`${e.date}:${e.id}`] || e.resolutionNote) && (
                            <span
                              className="text-[10px] text-slate-500 font-medium max-w-[140px] truncate block text-center"
                              title={resolutionNotes[`${e.date}:${e.id}`]?.note || resolutionNotes[`${e.date}:${e.id}`]?.actionLabel || e.resolutionNote || ''}
                            >
                              {resolutionNotes[`${e.date}:${e.id}`]?.actionLabel || e.resolutionNote}
                            </span>
                          )}
                        </div>
                      ) : e.status === 'IN_PROGRESS' ? (
                        <button
                          type="button"
                          onClick={() => handleOpenResolutionModal(e)}
                          aria-label={`${language === 'vi' ? 'Đang xử lý' : 'In Progress'}: ${e.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-full bg-sky-100 text-sky-700 hover:bg-sky-200 cursor-pointer transition-all active:scale-95 shadow-2xs"
                        >
                          <Activity className="w-3 h-3 text-sky-600" />
                          <span>{language === 'vi' ? 'Đang xử lý' : 'In Progress'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOpenResolutionModal(e)}
                          aria-label={`${t('analytics.unresolved')}: ${e.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold rounded-full bg-amber-100 text-amber-700 hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 cursor-pointer transition-all active:scale-95 shadow-2xs"
                        >
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          <span>{language === 'vi' ? 'Mới' : t('analytics.unresolved')}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}

                {/* Trạng thái rỗng (Empty State) khi bộ lọc không có kết quả */}
                {filteredEvents.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-12 text-center">
                      <FileText className="w-10 h-10 text-slate-200 mx-auto mb-3" />
                      <p className="text-slate-500 text-sm font-medium">
                        {dateRangeError || t('analytics.emptyDate', { date: dateRangeDisplay || '---' })}
                      </p>
                      <p className="text-xs text-slate-400 mt-1">{t('analytics.emptyDatePrompt')}</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {/* Hộp thoại xử lý sự cố & ghi nhận biện pháp nghiệp vụ / ghi chú can thiệp tài xế */}
      {pendingEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-200"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setPendingEvent(null);
              setResolutionError('');
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolution-title"
            className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col"
          >
            {/* Header modal */}
            <div className="px-6 py-4 bg-gradient-to-r from-slate-50 via-slate-100/70 to-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="resolution-title" className="text-base font-bold text-slate-900">
                    {language === 'vi' ? 'Xử lý sự cố & Nhắc nhở an toàn' : 'Resolve Incident & Driver Safety Intervention'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {language === 'vi' ? 'Ghi nhận biện pháp can thiệp và tình trạng xử lý vi phạm của tài xế' : 'Record operational actions and intervention notes for driver safety'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setPendingEvent(null); setResolutionError(''); }}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Nội dung modal */}
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Thẻ tóm tắt thông tin vi phạm */}
              <div className="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200/90 grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <span className="text-slate-400 block font-medium">
                    {language === 'vi' ? 'Biển số & Tài xế:' : 'Vehicle & Driver:'}
                  </span>
                  <span className="font-bold text-slate-900">{pendingEvent.vehicle}</span>
                  <span className="text-slate-600 ml-1.5">
                    ({!pendingEvent.driver || pendingEvent.driver === 'Chưa xếp tài' || pendingEvent.driver === 'Chưa phân công'
                      ? (language === 'vi' ? 'Chưa phân công' : 'Unassigned')
                      : pendingEvent.driver})
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">
                    {language === 'vi' ? 'Thời gian ghi nhận:' : 'Recorded At:'}
                  </span>
                  <span className="font-semibold text-slate-700 font-mono">{pendingEvent.date} {pendingEvent.time}</span>
                </div>
                <div className="col-span-2 flex items-center justify-between pt-2 border-t border-slate-200/60 mt-0.5">
                  <span className="text-slate-500 font-medium">
                    {language === 'vi' ? 'Hành vi vi phạm:' : 'Violation Type:'}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-800">{getEventTypeName(pendingEvent.type)}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded font-bold border ${pendingEvent.severity === 'HIGH' ? 'bg-rose-50 text-rose-600 border-rose-200' :
                      pendingEvent.severity === 'MEDIUM' ? 'bg-amber-50 text-amber-600 border-amber-200' :
                        'bg-sky-50 text-sky-600 border-sky-200'
                      }`}>
                      {pendingEvent.severity === 'HIGH'
                        ? (language === 'vi' ? 'Mức độ Cao' : 'High Severity')
                        : pendingEvent.severity === 'MEDIUM'
                          ? (language === 'vi' ? 'Trung bình' : 'Medium')
                          : (language === 'vi' ? 'Thấp' : 'Low')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Biện pháp can thiệp / xử lý nhanh */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  {language === 'vi' ? 'Biện pháp can thiệp / xử lý nhanh' : 'Quick Intervention / Action'} <span className="text-rose-500">*</span>:
                </label>
                <div className="grid grid-cols-1 gap-2.5">
                  {RESOLUTION_QUICK_ACTIONS.map(action => {
                    const isSelected = selectedActionId === action.id;
                    const IconComp = action.icon;
                    const localizedActionLabel =
                      language === 'vi'
                        ? action.label
                        : action.id === 'CALL_COMPANION'
                          ? 'Contact co-driver / companion listed on contract to alert the driver'
                          : 'Other intervention measure';
                    return (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() => {
                          setSelectedActionId(action.id);
                          if (action.id === 'OTHER') {
                            if (!resolutionNote.trim() || resolutionNote === RESOLUTION_QUICK_ACTIONS[0].label) {
                              setResolutionNote('');
                            }
                          } else {
                            if (!resolutionNote.trim() || resolutionNote === 'Biện pháp khác') {
                              setResolutionNote(localizedActionLabel);
                            }
                          }
                        }}
                        className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${isSelected
                          ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700 hover:border-slate-300'
                          }`}
                      >
                        <div className={`p-2 rounded-lg shrink-0 ${isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                          }`}>
                          <IconComp className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={`text-xs font-bold leading-snug ${isSelected ? 'text-emerald-900' : 'text-slate-800'}`}>
                            {localizedActionLabel}
                          </p>
                        </div>
                        {isSelected && (
                          <span className="text-[10px] font-bold text-emerald-600 bg-emerald-100/80 px-2.5 py-0.5 rounded-full shrink-0">
                            {language === 'vi' ? 'Đang chọn' : 'Selected'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Ghi chú chi tiết / Tình trạng bổ sung */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  {selectedActionId === 'OTHER' ? (
                    <span>
                      {language === 'vi' ? 'Ghi chú chi tiết biện pháp khác' : 'Detailed Note for Other Action'} <span className="text-rose-500">*</span>:
                    </span>
                  ) : (
                    <span>{language === 'vi' ? 'Ghi chú chi tiết & Tình trạng cụ thể:' : 'Detailed Notes & Current Status:'}</span>
                  )}
                </label>
                <textarea
                  rows={3}
                  value={resolutionNote}
                  onChange={e => setResolutionNote(e.target.value)}
                  placeholder={
                    selectedActionId === 'OTHER'
                      ? (language === 'vi'
                        ? 'Nhập biện pháp xử lý hoặc tình trạng can thiệp thực tế tại đây...'
                        : 'Enter actual intervention measure or resolution details here...')
                      : (language === 'vi'
                        ? 'Nhập thêm thông tin nếu có (ví dụ: Đã gọi người đi cùng lúc 14:35, xác nhận tài xế đã tỉnh táo...)'
                        : 'Optional details (e.g. Called co-driver at 14:35, confirmed driver is awake and alert...)')
                  }
                  className="w-full text-xs p-3 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-slate-800 placeholder:text-slate-400 resize-none bg-slate-50/50 hover:bg-white focus:bg-white transition-colors"
                />
              </div>

              {resolutionError && (
                <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                  {resolutionError}
                </div>
              )}
            </div>

            {/* Footer hành động */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => { setPendingEvent(null); setResolutionError(''); }}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                {language === 'vi' ? 'Hủy bỏ' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={confirmResolution}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{language === 'vi' ? 'Xác nhận đã xử lý' : 'Confirm Resolved'}</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* =========================================================================
          MODAL XUẤT BÁO CÁO CHUYÊN NGHIỆP & IN / XUẤT PDF CHUẨN DOANH NGHIỆP
          ========================================================================= */}
      {isReportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
            {/* Header thanh công cụ */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {language === 'vi' ? 'Xem trước & Xuất Báo cáo Excel Vận hành' : 'Fleet Safety Excel Report Preview & Export'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {language === 'vi' ? 'Mẫu biểu bảng tính Excel chuẩn doanh nghiệp, tự động tổng hợp chỉ số KPI và danh sách vi phạm' : 'Standard enterprise spreadsheet format with automated KPI aggregation and detailed logs'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCSV}
                  disabled={isExporting}
                  className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{language === 'vi' ? 'Tải file CSV' : 'Export CSV'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={isExporting}
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer shadow-sm active:scale-95"
                >
                  {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
                  <span>{language === 'vi' ? 'Xuất file Excel (.xls)' : 'Export Excel (.xls)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsReportModalOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Khung nội dung Báo cáo (Hiển thị xem trước & In ấn trực tiếp) */}
            <div className="flex-1 overflow-y-auto p-6 sm:p-10 bg-slate-100/50">
              <div
                id="report-print-area"
                className="bg-white p-8 sm:p-12 rounded-xl border border-slate-200/80 shadow-sm max-w-3xl mx-auto space-y-6 text-slate-800 font-sans"
              >
                {/* 1. Header văn bản chuyên nghiệp */}
                <div className="border-b-2 border-slate-800 pb-5">
                  <div className="flex justify-between items-start mb-3">
                    <div>
                      <span className="text-[11px] font-black tracking-widest text-sky-700 uppercase">
                        DRIVELINKER TELEMATICS PLATFORM
                      </span>
                      <h4 className="text-xs font-bold text-slate-600 uppercase mt-0.5">
                        {tenantName}
                      </h4>
                    </div>
                    <div className="text-right text-[10px] text-slate-500 font-mono">
                      <p>{language === 'vi' ? 'MÃ BÁO CÁO:' : 'REPORT ID:'} <strong>{reportCode}</strong></p>
                      <p>{language === 'vi' ? 'NGÀY XUẤT:' : 'EXPORTED:'} {new Date().toLocaleDateString(language === 'vi' ? 'vi-VN' : 'en-US')}</p>
                    </div>
                  </div>

                  <div className="text-center mt-6">
                    <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight uppercase">
                      {language === 'vi'
                        ? 'BÁO CÁO GIÁM SÁT AN TOÀN VẬN HÀNH & PHÂN TÍCH RỦI RO'
                        : 'FLEET SAFETY MONITORING & RISK ANALYTICS REPORT'}
                    </h1>
                    <p className="text-xs text-slate-500 mt-1 italic font-medium">
                      {language === 'vi'
                        ? '(Ban hành theo quy chuẩn an toàn vận tải & hệ thống giám sát hành vi tài xế AI)'
                        : '(Issued under Transport Safety Standards & AI Driver Monitoring System)'}
                    </p>
                  </div>
                </div>

                {/* 2. Thông tin chung doanh nghiệp & Thời gian thống kê */}
                <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className="space-y-1.5">
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Đơn vị vận hành:' : 'Operating Enterprise:'}</span> <strong className="text-slate-900">{tenantName}</strong></p>
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Mã doanh nghiệp:' : 'Enterprise ID:'}</span> <span className="font-mono font-bold text-slate-700">{tenantId}</span></p>
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Người lập báo cáo:' : 'Prepared By:'}</span> <strong className="text-slate-900">{userName}</strong></p>
                  </div>
                  <div className="space-y-1.5">
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Thời gian thống kê:' : 'Reporting Period:'}</span> <strong className="text-slate-900">{dateRangeDisplay}</strong></p>
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Tổng sự cố phát hiện:' : 'Total Incidents Detected:'}</span> <span className="font-bold text-rose-600">{stats.total} {language === 'vi' ? 'sự cố' : 'incidents'}</span></p>
                    <p><span className="text-slate-500 font-medium">{language === 'vi' ? 'Tỷ lệ triệt tiêu rủi ro:' : 'Risk Resolution Rate:'}</span> <span className="font-bold text-emerald-600">{stats.resolveRate}%</span></p>
                  </div>
                </div>

                {/* 3. Bảng chỉ số tổng quan quan trọng (KPI Summary) */}
                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-sky-600" />
                    {language === 'vi' ? 'I. CHỈ SỐ VẬN HÀNH TRỌNG YẾU (KEY PERFORMANCE INDICATORS)' : 'I. KEY PERFORMANCE INDICATORS (KPI)'}
                  </h4>
                  <div className="grid grid-cols-4 gap-3 text-center">
                    <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                      <span className="text-[10px] text-slate-500 uppercase font-bold block mb-1">{language === 'vi' ? 'Tổng vi phạm' : 'Total Violations'}</span>
                      <span className="text-xl font-black text-slate-800">{stats.total}</span>
                    </div>
                    <div className="p-3 bg-rose-50 rounded-lg border border-rose-200">
                      <span className="text-[10px] text-rose-600 uppercase font-bold block mb-1">{language === 'vi' ? 'Rủi ro cao (Ngủ gật)' : 'High Risk (Drowsiness)'}</span>
                      <span className="text-xl font-black text-rose-600">{stats.highRiskCount}</span>
                    </div>
                    <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                      <span className="text-[10px] text-emerald-700 uppercase font-bold block mb-1">{language === 'vi' ? 'Đã xử lý nhắc nhở' : 'Resolved & Warned'}</span>
                      <span className="text-xl font-black text-emerald-700">{stats.resolved}</span>
                    </div>
                    <div className="p-3 bg-sky-50 rounded-lg border border-sky-200">
                      <span className="text-[10px] text-sky-700 uppercase font-bold block mb-1">{language === 'vi' ? 'Điểm an toàn' : 'Safety Score'}</span>
                      <span className="text-xl font-black text-sky-700">{stats.safetyScore}/100</span>
                    </div>
                  </div>
                </div>

                {/* 4. Bảng chi tiết danh sách sự cố */}
                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-sky-600" />
                    {language === 'vi' ? 'II. BẢNG DỮ LIỆU CHI TIẾT SỰ CỐ VÀ CẢNH BÁO AN TOÀN' : 'II. DETAILED INCIDENT & SAFETY ALERT LOG'}
                  </h4>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-100 text-slate-700 text-[10px] uppercase font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 border-r border-slate-200 text-center w-10">{language === 'vi' ? 'STT' : '#'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200">{language === 'vi' ? 'Mã sự cố' : 'Event ID'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200">{language === 'vi' ? 'Thời gian' : 'Timestamp'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200">{language === 'vi' ? 'Biển số xe' : 'License Plate'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200">{language === 'vi' ? 'Tài xế' : 'Driver'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200">{language === 'vi' ? 'Hành vi vi phạm' : 'Violation'}</th>
                          <th className="py-2.5 px-3 border-r border-slate-200 text-center">{language === 'vi' ? 'Mức độ' : 'Level'}</th>
                          <th className="py-2.5 px-3 text-center">{language === 'vi' ? 'Trạng thái' : 'Status'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredEvents.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-6 text-center text-slate-400 italic">
                              {language === 'vi'
                                ? 'Không có sự cố nào được ghi nhận trong khoảng thời gian này.'
                                : 'No incidents recorded within this reporting period.'}
                            </td>
                          </tr>
                        ) : (
                          filteredEvents.map((evt, idx) => (
                            <tr key={`dossier-evt-${evt.id}-${idx}`} className="hover:bg-slate-50">
                              <td className="py-2 px-3 border-r border-slate-200 text-center font-mono text-[11px] text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 font-mono font-bold text-slate-700">
                                {formatIncidentCode(idx)}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 font-mono text-slate-600 text-[11px]">
                                {evt.date} {evt.time}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 font-mono font-bold text-slate-900">
                                {evt.vehicle}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 font-medium text-slate-800">
                                {!evt.driver || evt.driver === 'Chưa xếp tài' || evt.driver === 'Chưa phân công'
                                  ? (language === 'vi' ? 'Chưa phân công' : 'Unassigned')
                                  : evt.driver}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 font-semibold text-slate-800">
                                {getEventTypeName(evt.type)}
                              </td>
                              <td className="py-2 px-3 border-r border-slate-200 text-center">
                                <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${evt.warningTier === 'RED' || evt.severity === 'HIGH'
                                  ? 'bg-rose-100 text-rose-700'
                                  : evt.warningTier === 'ORANGE'
                                    ? 'bg-orange-100 text-orange-700'
                                    : 'bg-amber-100 text-amber-700'
                                  }`}>
                                  {evt.warningTier === 'RED' || evt.severity === 'HIGH'
                                    ? (language === 'vi' ? 'Cảnh báo đỏ' : 'Red Alert')
                                    : evt.warningTier === 'ORANGE'
                                      ? (language === 'vi' ? 'Cảnh báo cam' : 'Orange Alert')
                                      : (language === 'vi' ? 'Cảnh báo vàng' : 'Yellow Alert')}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-center">
                                <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${evt.status === 'RESOLVED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                                  }`}>
                                  {evt.status === 'RESOLVED'
                                    ? (language === 'vi' ? 'Đã xử lý' : 'Resolved')
                                    : (language === 'vi' ? 'Chưa xử lý' : 'Unresolved')}
                                </span>
                                {evt.status === 'RESOLVED' && resolutionNotes[`${evt.date}:${evt.id}`] && (
                                  <p className="text-[9px] text-slate-500 mt-0.5 truncate max-w-[130px] mx-auto font-medium">
                                    {resolutionNotes[`${evt.date}:${evt.id}`].actionLabel}
                                  </p>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 5. Tóm tắt & Đánh giá an toàn */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                  <h4 className="font-bold text-slate-900 uppercase text-[11px]">
                    {language === 'vi' ? 'III. ĐÁNH GIÁ TỔNG KẾT & KHUYẾN NGHỊ VẬN HÀNH' : 'III. EXECUTIVE SUMMARY & SAFETY RECOMMENDATIONS'}
                  </h4>
                  <p className="text-slate-600 leading-relaxed">
                    {language === 'vi' ? (
                      <>- Điểm an toàn chung toàn đội xe đạt <strong>{stats.safetyScore}/100</strong>. Đã xử lý và nhắc nhở thành công <strong>{stats.resolved}/{stats.total}</strong> vi phạm phát hiện ({stats.resolveRate}%).</>
                    ) : (
                      <>- Overall fleet safety score reached <strong>{stats.safetyScore}/100</strong>. Successfully resolved and alerted <strong>{stats.resolved}/{stats.total}</strong> detected incidents ({stats.resolveRate}%).</>
                    )}
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    {language === 'vi' ? (
                      <>- <strong>Khuyến nghị an toàn:</strong> Đối với các tài xế phát hiện tình trạng ngáp liên tục hoặc nhắm mắt kéo dài, yêu cầu điều phối viên gọi điện nhắc nhở ngay lập tức hoặc điều hướng xe vào trạm dừng nghỉ gần nhất theo đúng quy chuẩn lái xe an toàn.</>
                    ) : (
                      <>- <strong>Safety Recommendation:</strong> For drivers showing continuous yawning or prolonged eye closure, dispatchers should contact them immediately or direct the vehicle to the nearest rest stop in accordance with fleet safety protocols.</>
                    )}
                  </p>
                </div>

                {/* 6. Chữ ký xác nhận */}
                <div className="pt-6 border-t border-slate-200 grid grid-cols-2 text-center text-xs">
                  <div className="space-y-16">
                    <p className="font-bold uppercase text-slate-800">{language === 'vi' ? 'NGƯỜI LẬP BÁO CÁO' : 'REPORT PREPARER'}</p>
                    <div>
                      <p className="font-bold text-slate-900">{userName}</p>
                      <p className="text-[10px] text-slate-400">{language === 'vi' ? 'Điều phối viên an toàn' : 'Safety Coordinator'}</p>
                    </div>
                  </div>
                  <div className="space-y-16">
                    <p className="font-bold uppercase text-slate-800">{language === 'vi' ? 'ĐẠI DIỆN DOANH NGHIỆP' : 'ENTERPRISE REPRESENTATIVE'}</p>
                    <div>
                      <p className="font-bold text-slate-900">{tenantName}</p>
                      <p className="text-[10px] text-slate-400">{language === 'vi' ? 'Giám đốc điều hành / Quản lý đội xe' : 'Operations Director / Fleet Manager'}</p>
                    </div>
                  </div>
                </div>

                {/* Footer văn bản */}
                <div className="pt-4 border-t border-slate-100 text-[10px] text-slate-400 text-center font-mono">
                  {language === 'vi'
                    ? 'Bản quyền tài liệu thuộc về Hệ thống DriveLinker Telematics • Báo cáo có giá trị pháp lý nội bộ doanh nghiệp'
                    : 'Copyright © DriveLinker Telematics Platform • Official Internal Enterprise Safety Report'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
