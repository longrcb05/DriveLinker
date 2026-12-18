/**
 * @file LiveTracking.tsx
 * @module Frontend/DMS
 * @description Buồng lái Giám sát An toàn Cabin & AI DMS (Driver Monitoring System Telematics Cockpit).
 * 
 * KIẾN TRÚC & QUY TRÌNH VẬN HÀNH (COCKPIT ARCHITECTURE):
 * 1. Bố cục 2 Cột Chuyên Dụng (Two-Column Telematics Layout):
 *    - Cột Trái: Danh sách đội xe cần giám sát với bộ lọc đa trạng thái (Tất cả, Cảnh báo nguy hiểm, An toàn/Tỉnh táo)
 *      và thanh tìm kiếm tức thời theo biển số, tài xế hoặc dòng xe.
 *    - Cột Phải: Bàn điều khiển trung tâm (Master Cockpit) hiển thị khung ảnh bằng chứng AI thời gian thực chụp từ camera cabin.
 * 
 * 2. Phân tích Sinh trắc học & Dữ liệu Vi phạm AI (Edge AI Metrics):
 *    - EAR (Eye Aspect Ratio): Đo lường độ mở mắt, phát hiện nhắm mắt ngủ gật (EAR < 0.22 kéo dài >= 2.5s).
 *    - MAR (Mouth Aspect Ratio): Đo lường độ mở vòm miệng, phát hiện ngáp sâu liên tục (MAR > 0.50).
 *    - Head Pitch Angle: Góc cúi đầu gục xuống vô lăng hoặc lệch hướng nhìn lái xe an toàn.
 *    - Speed & GPS Telemetry: Tốc độ xe thời gian thực đồng bộ cùng tọa độ địa lý.
 * 
 * 3. Công cụ Tua lại Lịch sử (Rewind Timeline Scrubber) & Thư viện Ảnh Bằng Chứng:
 *    - Cho phép nhân viên điều hành kéo thanh trượt tua lại các mốc sự cố nguy hiểm trong quá khứ.
 *    - Tích hợp Lightbox phóng to ảnh độ nét cao và nút tải file ảnh bằng chứng có dấu thời gian về máy tính.
 * 
 * 4. Can thiệp Khẩn cấp Từ xa (Remote Emergency Dispatch):
 *    - Nút kích hoạt còi báo động khẩn cấp cabin (`Siren`) để đánh thức tài xế tức thì.
 *    - Nút quay số trực tiếp gọi điện thoại kết nối tài xế (`Phone`).
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLanguage } from '../context/languageStore';
import { matchesPlate, subscribeFleetSync, UNASSIGNED_DRIVER_LABEL } from '../services/vehicleService';
import { trackingService } from '../api/trackingService';
import { alertService } from '../api/dashboardService';
import { hasRealTenantToken, isKnownDemoTenant } from '../api/axiosClient';
import { getErrorMessage } from '../utils/errorUtils';
import {
  CAMERA_WINDOW_NAME,
  broadcastCameraSync,
  subscribeCameraSync,
} from '../utils/cameraTabSync';
import {
  getOfflineSyncSnapshot,
  subscribeOfflineSyncState,
  type GlobalOfflineSyncState,
} from '../utils/offlineSyncManager';
import {
  getCachedReverseAddress,
  getCoordGridKey,
  isValidGpsCoords,
  reverseGeocodeVietnamese,
} from '../utils/reverseGeocode';
import {
  ChevronRight, Search, Camera,
  AlertTriangle, Clock, X, Calendar, RotateCcw,
  ZoomIn, Download, Truck, User,
  History, MapPin, Phone, BellRing,
  Flame, ShieldCheck, Siren, Power, Loader2,
  CloudUpload, CheckCircle2, RefreshCw, Route, UserX
} from 'lucide-react';
import VehicleRoutePlayback from '../components/VehicleRoutePlayback';

// === KIỂU DỮ LIỆU BẰNG CHỨNG AI DMS ===
export interface AiEvidenceItem {
  id: string;
  image: string;
  time: string;
  date: string;
  type: 'DROWSY' | 'YAWN' | 'HEAD_DROP' | 'SLOW_BLINK' | 'REPEATED_WARNING' | 'DISTRACTION' | 'NO_FACE' | string;
  typeName: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  alertLevel?: 'RED' | 'ORANGE' | 'YELLOW' | 'UNKNOWN' | 'SAFE';
  folder?: string;
  folderName?: string;
  fileName?: string;
  licensePlate?: string;
  ear?: number;
  mar?: number;
  pitch?: number;
  score?: number;
  timestamp?: number;
  mtimeMs?: number;
  speed: string;
  latitude?: number | null;
  longitude?: number | null;
  location: string;
  duration?: string;
  actionTaken: string;
}

// === KIỂU DỮ LIỆU PHƯƠNG TIỆN LIVE TRACKING ===
export interface LiveVehicle {
  id: string;
  backendId?: number;
  tenantId?: string;
  plate: string;
  deviceCode?: string;
  model: string;
  driver: string;
  driverPhone: string;
  vehicleStatus?: string;
  speed: number;
  status: 'ALERT_RED' | 'ALERT_ORANGE' | 'WARNING_YELLOW' | 'ALERT_UNKNOWN' | 'NORMAL' | 'ALERT_DROWSY' | 'WARNING_YAWN' | 'ALERT_DISTRACTED';
  statusLabel: string;
  lat: number;
  lng: number;
  currentEar: number;
  currentMar: number;
  lastSeen: string;
  lastUpdatedAt?: number;
  justUpdatedUntil?: number;
  recentEvidence: AiEvidenceItem;
  historyEvidences: AiEvidenceItem[];
}

// === DANH SÁCH BẰNG CHỨNG LỊCH SỬ PHÂN LOẠI THEO 3 FOLDER: VÀNG, CAM, ĐỎ ===
const SAMPLE_HISTORY_EVIDENCES: AiEvidenceItem[] = [
  // --- FOLDER CẢNH BÁO ĐỎ ---
  {
    id: 'EV-RED-01',
    image: '/bang_chung/NGU_GAT_1.5s_20261029_100605.jpg',
    time: '09:42:15',
    date: 'Hôm nay',
    type: 'DROWSY',
    typeName: 'Ngủ gật nguy hiểm (Mắt nhắm >= 1.5s)',
    severity: 'HIGH',
    alertLevel: 'RED',
    ear: 0.12,
    mar: 0.18,
    speed: '56 km/h',
    location: 'Đường Nguyễn Văn Linh, Đà Nẵng',
    duration: '1.5s',
    actionTaken: 'Hệ thống AI kích hoạt còi báo động khẩn cấp Cabin'
  },
  {
    id: 'EV-RED-02',
    image: '/bang_chung/NGU_GAT_(NHAM_MAT)_20261022_210804.jpg',
    time: '09:15:30',
    date: 'Hôm nay',
    type: 'DROWSY',
    typeName: 'Nhắm mắt ngủ gật khi đang lái xe',
    severity: 'HIGH',
    alertLevel: 'RED',
    ear: 0.10,
    mar: 0.15,
    speed: '52 km/h',
    location: 'Cầu Rồng, Đà Nẵng',
    duration: '1.8s',
    actionTaken: 'Hệ thống AI kích hoạt còi báo động khẩn cấp Cabin'
  },
  {
    id: 'EV-RED-03',
    image: '/bang_chung/GUC_DAU_(NHAM_MAT)_(1.5s)_20261022_230208.jpg',
    time: '08:50:12',
    date: 'Hôm nay',
    type: 'HEAD_DROP',
    typeName: 'Gục đầu nhắm mắt nguy hiểm',
    severity: 'HIGH',
    alertLevel: 'RED',
    ear: 0.11,
    mar: 0.19,
    speed: '48 km/h',
    location: 'QL1A Hòa Phước, Đà Nẵng',
    duration: '1.5s',
    actionTaken: 'Hệ thống AI kích hoạt còi báo động & gửi thông báo điều hành'
  },
  {
    id: 'EV-RED-04',
    image: '/bang_chung/CANH_BAO_DO_5_LAN_VANG_10P_-_CUI_DAU_-_MAT_MO_0.0s_20261029_100645.jpg',
    time: '08:20:45',
    date: 'Hôm nay',
    type: 'DROWSY',
    typeName: 'Cảnh báo đỏ: Cúi đầu liên tục',
    severity: 'HIGH',
    alertLevel: 'RED',
    ear: 0.14,
    mar: 0.22,
    speed: '50 km/h',
    location: 'Đường 2/9, Hải Châu, Đà Nẵng',
    duration: '2.0s',
    actionTaken: 'Phát còi khẩn cấp & gửi thông báo điều hành'
  },

  // --- FOLDER CẢNH BÁO CAM ---
  {
    id: 'EV-ORANGE-01',
    image: '/bang_chung/CANH_BAO_DO_5_LAN_VANG_10P_-_NGAP_SAU_3.0s_20261029_100635.jpg',
    time: '10:12:05',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Ngáp sâu liên tục >= 3.0s (MAR >= 0.85)',
    severity: 'MEDIUM',
    alertLevel: 'ORANGE',
    ear: 0.26,
    mar: 0.88,
    speed: '54 km/h',
    location: 'Đường Võ Nguyên Giáp, Đà Nẵng',
    duration: '3.0s',
    actionTaken: 'Hệ thống AI phát giọng nói nhắc nhở tài xế tập trung lái xe'
  },
  {
    id: 'EV-ORANGE-02',
    image: '/bang_chung/NGAP_SAU_3.0s_20261029_100614.jpg',
    time: '09:55:20',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Ngáp sâu kéo dài dấu hiệu mệt mỏi',
    severity: 'MEDIUM',
    alertLevel: 'ORANGE',
    ear: 0.27,
    mar: 0.86,
    speed: '55 km/h',
    location: 'Cảng Tiên Sa, Đà Nẵng',
    duration: '3.0s',
    actionTaken: 'Phát âm thanh nhắc nhở qua loa cabin'
  },
  {
    id: 'EV-ORANGE-03',
    image: '/bang_chung/NGAP_SAU_(4.1s)_20261024_201455.jpg',
    time: '09:30:10',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Ngáp sâu 4.1s biên độ mở miệng lớn',
    severity: 'MEDIUM',
    alertLevel: 'ORANGE',
    ear: 0.25,
    mar: 0.90,
    speed: '49 km/h',
    location: 'Đường Điện Biên Phủ, Đà Nẵng',
    duration: '4.1s',
    actionTaken: 'Phát thông báo yêu cầu tài xế nghỉ ngơi'
  },
  {
    id: 'EV-ORANGE-04',
    image: '/bang_chung/NGAP_LIEN_TUC_20261022_204935.jpg',
    time: '08:45:00',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Tích lũy ngáp liên tục nhiều lần trong 10 phút',
    severity: 'MEDIUM',
    alertLevel: 'ORANGE',
    ear: 0.28,
    mar: 0.84,
    speed: '53 km/h',
    location: 'Đường Bạch Đằng, Đà Nẵng',
    duration: '2.5s',
    actionTaken: 'Hệ thống AI phát giọng nói cảnh báo mức 2'
  },

  // --- FOLDER CẢNH BÁO VÀNG ---
  {
    id: 'EV-YELLOW-01',
    image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201525.jpg',
    time: '10:24:10',
    date: 'Hôm nay',
    type: 'SLOW_BLINK',
    typeName: 'Chớp mắt chậm (0.60s) - Mắt lờ đờ',
    severity: 'LOW',
    alertLevel: 'YELLOW',
    ear: 0.22,
    mar: 0.16,
    speed: '58 km/h',
    location: 'Đường Nguyễn Văn Linh, Đà Nẵng',
    duration: '0.6s',
    actionTaken: 'Hiển thị cảnh báo đèn vàng trên màn hình taplo Cabin'
  },
  {
    id: 'EV-YELLOW-02',
    image: '/bang_chung/CHOP_MAT_CHAM_(0.61s)_20261024_201522.jpg',
    time: '10:18:40',
    date: 'Hôm nay',
    type: 'SLOW_BLINK',
    typeName: 'Chớp mắt chậm (0.61s) liên tục',
    severity: 'LOW',
    alertLevel: 'YELLOW',
    ear: 0.23,
    mar: 0.15,
    speed: '57 km/h',
    location: 'Cầu Trần Thị Lý, Đà Nẵng',
    duration: '0.6s',
    actionTaken: 'Hiển thị cảnh báo đèn vàng trên màn hình taplo Cabin'
  },
  {
    id: 'EV-YELLOW-03',
    image: '/bang_chung/NGAP_(1.5s)_20261024_201444.jpg',
    time: '09:40:15',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Ngáp nhẹ (1.5s) - MAR >= 0.70',
    severity: 'LOW',
    alertLevel: 'YELLOW',
    ear: 0.28,
    mar: 0.72,
    speed: '51 km/h',
    location: 'Đường Duy Tân, Đà Nẵng',
    duration: '1.5s',
    actionTaken: 'Ghi nhận sự kiện chú ý và hiển thị nhắc nhở nhẹ'
  },
  {
    id: 'EV-YELLOW-04',
    image: '/bang_chung/NGAP_(1.6s)_20261024_201508.jpg',
    time: '09:05:50',
    date: 'Hôm nay',
    type: 'YAWN',
    typeName: 'Ngáp nhẹ (1.6s) xuất hiện',
    severity: 'LOW',
    alertLevel: 'YELLOW',
    ear: 0.29,
    mar: 0.71,
    speed: '53 km/h',
    location: 'Đường 30/4, Hải Châu, Đà Nẵng',
    duration: '1.6s',
    actionTaken: 'Ghi nhận sự kiện cảnh báo vàng'
  },
  {
    id: 'EV-YELLOW-05',
    image: '/bang_chung/GUC_DAU_20261022_204858.jpg',
    time: '08:35:20',
    date: 'Hôm nay',
    type: 'HEAD_DROP',
    typeName: 'Cúi đầu / Lệch hướng nhìn lái xe',
    severity: 'LOW',
    alertLevel: 'YELLOW',
    ear: 0.27,
    mar: 0.20,
    speed: '47 km/h',
    location: 'Đường Lê Duẩn, Đà Nẵng',
    duration: '2.0s',
    actionTaken: 'Phát âm thanh bíp nhắc nhở tập trung quan sát'
  }
];

// === BỘ DỮ LIỆU ĐỘI XE & BẰNG CHỨNG ẢNH AI CHỤP THẬT (TỪ /bang_chung) ===
const MOCK_LIVE_FLEET: LiveVehicle[] = [
  {
    id: 'V01',
    tenantId: 'COMPANY_A',
    plate: '43A-112.22',
    model: 'Hyundai Accent',
    driver: 'Trần Văn Bình',
    driverPhone: '0905.123.456',
    speed: 58,
    status: 'NORMAL',
    statusLabel: 'Lái xe an toàn / Tỉnh táo',
    lat: 16.054407,
    lng: 108.202167,
    currentEar: 0.31,
    currentMar: 0.16,
    lastSeen: 'Vừa xong',
    recentEvidence: {
      id: 'EV-01',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201540.jpg',
      time: '10:25:00',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Lái xe an toàn / Tỉnh táo',
      severity: 'LOW',
      alertLevel: 'SAFE',
      ear: 0.31,
      mar: 0.16,
      speed: '58 km/h',
      location: 'Đường Nguyễn Văn Linh, Đà Nẵng',
      duration: '0s',
      actionTaken: 'Hệ thống AI DMS giám sát an toàn tiêu chuẩn • Không có vi phạm'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V02',
    tenantId: 'COMPANY_A',
    plate: '29A-123.45',
    model: 'Toyota Vios',
    driver: 'Nguyễn Văn A',
    driverPhone: '0912.888.999',
    speed: 52,
    status: 'WARNING_YELLOW',
    statusLabel: 'Cảnh báo vàng',
    lat: 16.047079,
    lng: 108.206230,
    currentEar: 0.24,
    currentMar: 0.20,
    lastSeen: '5 giây trước',
    recentEvidence: {
      id: 'EV-02',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201525.jpg',
      time: '10:24:30',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Chớp mắt chậm / Lờ đờ (EAR < 0.25)',
      severity: 'LOW',
      alertLevel: 'YELLOW',
      ear: 0.24,
      mar: 0.20,
      speed: '52 km/h',
      location: 'QL1A Hòa Phước, Đà Nẵng',
      duration: '0.6s',
      actionTaken: 'Hiển thị cảnh báo đèn vàng trên màn hình taplo Cabin'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V03',
    tenantId: 'COMPANY_A',
    plate: '51A-987.65',
    model: 'Mazda CX-5',
    driver: 'Trần Thị B',
    driverPhone: '0988.777.666',
    speed: 45,
    status: 'ALERT_ORANGE',
    statusLabel: 'Cảnh báo cam',
    lat: 16.038000,
    lng: 108.212000,
    currentEar: 0.26,
    currentMar: 0.88,
    lastSeen: 'Vừa xong',
    recentEvidence: {
      id: 'EV-03',
      image: '/bang_chung/CANH_BAO_DO_5_LAN_VANG_10P_-_NGAP_SAU_3.0s_20261029_100635.jpg',
      time: '10:23:45',
      date: 'Hôm nay',
      type: 'YAWN',
      typeName: 'Ngáp sâu liên tục 3.0s (MAR >= 0.85)',
      severity: 'MEDIUM',
      alertLevel: 'ORANGE',
      ear: 0.26,
      mar: 0.88,
      speed: '45 km/h',
      location: 'Đường 2/9, Hải Châu, Đà Nẵng',
      duration: '3.0s',
      actionTaken: 'Hệ thống AI phát giọng nói nhắc nhở qua loa Cabin'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V04',
    tenantId: 'COMPANY_A',
    plate: '15A-456.78',
    model: 'Kia K3',
    driver: 'Lê Văn C',
    driverPhone: '0935.456.789',
    speed: 58,
    status: 'ALERT_RED',
    statusLabel: 'Cảnh báo đỏ',
    lat: 16.035000,
    lng: 108.225000,
    currentEar: 0.12,
    currentMar: 0.18,
    lastSeen: '15 giây trước',
    recentEvidence: {
      id: 'EV-04',
      image: '/bang_chung/NGU_GAT_1.5s_20261029_100605.jpg',
      time: '10:20:00',
      date: 'Hôm nay',
      type: 'DROWSY',
      typeName: 'Ngủ gật nguy hiểm (Mắt nhắm >= 1.5s)',
      severity: 'HIGH',
      alertLevel: 'RED',
      ear: 0.12,
      mar: 0.18,
      speed: '58 km/h',
      location: 'Đường Võ Nguyên Giáp, Đà Nẵng',
      duration: '1.5s',
      actionTaken: 'Hệ thống AI kích hoạt còi báo động khẩn cấp Cabin'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V05',
    tenantId: 'COMPANY_A',
    plate: '43A-789.01',
    model: 'VinFast VF8',
    driver: 'Lê Hoàng D',
    driverPhone: '0977.111.222',
    speed: 60,
    status: 'NORMAL',
    statusLabel: 'Lái xe an toàn / Tỉnh táo',
    lat: 16.062000,
    lng: 108.218000,
    currentEar: 0.32,
    currentMar: 0.15,
    lastSeen: '2 giây trước',
    recentEvidence: {
      id: 'EV-05',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201540.jpg',
      time: '10:18:15',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Lái xe an toàn / Tỉnh táo',
      severity: 'LOW',
      alertLevel: 'SAFE',
      ear: 0.32,
      mar: 0.15,
      speed: '60 km/h',
      location: 'Cảng Tiên Sa, Đà Nẵng',
      duration: '0s',
      actionTaken: 'Hệ thống AI DMS giám sát an toàn tiêu chuẩn • Không có vi phạm'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V06',
    tenantId: 'COMPANY_B',
    plate: '51A-888.11',
    model: 'Mercedes-Benz C200',
    driver: 'Phạm Văn D',
    driverPhone: '0978.111.222',
    speed: 50,
    status: 'NORMAL',
    statusLabel: 'Lái xe an toàn / Tỉnh táo',
    lat: 10.762622,
    lng: 106.660172,
    currentEar: 0.30,
    currentMar: 0.16,
    lastSeen: 'Vừa xong',
    recentEvidence: {
      id: 'EV-06',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201540.jpg',
      time: '10:15:00',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Lái xe an toàn / Tỉnh táo',
      severity: 'LOW',
      alertLevel: 'SAFE',
      ear: 0.30,
      mar: 0.16,
      speed: '50 km/h',
      location: 'Quận 1, TP. Hồ Chí Minh',
      duration: '0s',
      actionTaken: 'Hệ thống AI DMS giám sát an toàn tiêu chuẩn'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V07',
    tenantId: 'COMPANY_B',
    plate: '51A-999.22',
    model: 'Toyota Camry',
    driver: 'Hoàng Thị E',
    driverPhone: '0988.222.333',
    speed: 0,
    status: 'NORMAL',
    statusLabel: 'Sẵn sàng vận hành',
    lat: 10.775000,
    lng: 106.700000,
    currentEar: 0.33,
    currentMar: 0.14,
    lastSeen: 'Vừa xong',
    recentEvidence: {
      id: 'EV-07',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201540.jpg',
      time: '10:10:00',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Lái xe an toàn / Tỉnh táo',
      severity: 'LOW',
      alertLevel: 'SAFE',
      ear: 0.33,
      mar: 0.14,
      speed: '0 km/h',
      location: 'Bến xe Miền Đông, TP. Hồ Chí Minh',
      duration: '0s',
      actionTaken: 'Hệ thống AI DMS giám sát an toàn tiêu chuẩn'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  },
  {
    id: 'V08',
    tenantId: 'COMPANY_C',
    plate: '29A-111.11',
    model: 'Honda CR-V',
    driver: 'Vũ Thị H',
    driverPhone: '0911.333.444',
    speed: 0,
    status: 'NORMAL',
    statusLabel: 'Sẵn sàng vận hành',
    lat: 21.028511,
    lng: 105.804817,
    currentEar: 0.32,
    currentMar: 0.15,
    lastSeen: 'Vừa xong',
    recentEvidence: {
      id: 'EV-08',
      image: '/bang_chung/CHOP_MAT_CHAM_(0.60s)_20261024_201540.jpg',
      time: '10:05:00',
      date: 'Hôm nay',
      type: 'SLOW_BLINK',
      typeName: 'Lái xe an toàn / Tỉnh táo',
      severity: 'LOW',
      alertLevel: 'SAFE',
      ear: 0.32,
      mar: 0.15,
      speed: '0 km/h',
      location: 'Ba Đình, Hà Nội',
      duration: '0s',
      actionTaken: 'Hệ thống AI DMS giám sát an toàn tiêu chuẩn'
    },
    historyEvidences: SAMPLE_HISTORY_EVIDENCES
  }
];

const BACKEND_ORIGIN = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api'
)
  .replace(/\/api\/?$/, '')
  .replace(/\/$/, '');

interface RawLiveAlert {
  id?: number | string;
  eventId?: string;
  severityLevel?: string;
  resolutionStatus?: string;
  resolutionNote?: string;
  alertType?: string;
  occurredAt?: string;
  evidenceImageUrl?: string;
  vehiclePlate?: string;
  licensePlate?: string;
  vehicle?: { licensePlate?: string };
  earValue?: number;
  marValue?: number;
  speed?: number;
  location?: string;
  message?: string;
  alertMessage?: string;
  description?: string;
}

interface RawTrackingPosition {
  id?: number | string;
  plateNumber?: string;
  make?: string;
  model?: string;
  status?: string;
  driverName?: string;
  driverPhone?: string;
  speed?: number;
  latitude?: number;
  longitude?: number;
  lastSpeed?: number;
  lastLatitude?: number;
  lastLongitude?: number;
  lastSeenAt?: string;
  currentEar?: number;
  currentMar?: number;
  device?: {
    deviceCode?: string;
    serialNumber?: string;
  } | null;
  currentContract?: {
    customerName?: string;
    customerPhone?: string;
    renterName?: string;
    renterPhone?: string;
  };
}

// Quy đổi chuỗi lastSeen khởi tạo sang mốc timestamp thực (ms)
const parseInitialLastSeenMs = (lastSeen: string, baseNow: number): number => {
  if (!lastSeen || lastSeen === 'Vừa xong') return baseNow;
  const secMatch = lastSeen.match(/(\d+)\s*giây/);
  if (secMatch) return baseNow - parseInt(secMatch[1], 10) * 1000;
  const minMatch = lastSeen.match(/(\d+)\s*phút/);
  if (minMatch) return baseNow - parseInt(minMatch[1], 10) * 60 * 1000;
  return baseNow;
};

const appendEvidenceAuthToken = (url: string): string => {
  if (!url || !url.includes('/api/tracking/ai-evidence/file')) return url;
  if (/[?&]token=/.test(url)) return url;
  try {
    const token = localStorage.getItem('token')?.trim();
    if (!token || token.startsWith('local-fallback-')) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}token=${encodeURIComponent(token)}`;
  } catch {
    return url;
  }
};

/**
 * Chuyển đổi linh hoạt đường dẫn ảnh sang URL hợp lệ hướng về Backend Next.js
 * (FE-M1: chuẩn hóa mapping NGU_GAT / GUC_DAU / NGAP_SAU / UNKNOWN và giữ đúng thư mục con).
 */
const resolveImageUrl = (imgUrl?: string | null): string => {
  if (!imgUrl) return '';
  if (imgUrl.startsWith('http://') || imgUrl.startsWith('https://') || imgUrl.startsWith('data:')) {
    return appendEvidenceAuthToken(imgUrl);
  }
  if (imgUrl.startsWith('/api/')) {
    return appendEvidenceAuthToken(`${BACKEND_ORIGIN}${imgUrl}`);
  }
  if (imgUrl.startsWith('/bang_chung/')) {
    const subPath = imgUrl.replace(/^\/bang_chung\/+/, '');
    const parts = subPath.split('/').filter(Boolean);
    const knownFolders = new Set(['CanhBaoDo', 'CanhBaoCam', 'CanhBaoVang', 'Unknown']);
    if (parts.length >= 2 && knownFolders.has(parts[0])) {
      const folder = parts[0];
      const fileName = parts.slice(1).join('/');
      return appendEvidenceAuthToken(
        `${BACKEND_ORIGIN}/api/tracking/ai-evidence/file?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(fileName)}`
      );
    }
    const rawName = parts[parts.length - 1] || subPath;
    const upper = rawName.toUpperCase();
    let folder = 'CanhBaoVang';
    if (
      upper.startsWith('UNKNOWN_') ||
      upper.includes('KHONG_THAY_KHUON_MAT')
    ) {
      folder = 'Unknown';
    } else if (
      upper.startsWith('DO_') ||
      upper.startsWith('DANGER_') ||
      upper.includes('NGU_GAT') ||
      upper.includes('GUC_DAU') ||
      upper.includes('CANH_BAO_DO')
    ) {
      folder = 'CanhBaoDo';
    } else if (
      upper.startsWith('CAM_') ||
      upper.startsWith('ORANGE_') ||
      upper.includes('NGAP_SAU') ||
      upper.includes('NGAP_LIEN_TUC')
    ) {
      folder = 'CanhBaoCam';
    }
    return appendEvidenceAuthToken(
      `${BACKEND_ORIGIN}/api/tracking/ai-evidence/file?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(rawName)}`
    );
  }
  return appendEvidenceAuthToken(`${BACKEND_ORIGIN}${imgUrl.startsWith('/') ? '' : '/'}${imgUrl}`);
};

const EMPTY_EVIDENCE: AiEvidenceItem = {
  id: 'EV-NONE',
  image: '',
  time: '--:--:--',
  date: 'Hôm nay',
  type: 'SLOW_BLINK',
  typeName: 'Chưa có cảnh báo',
  severity: 'LOW',
  alertLevel: 'SAFE',
  ear: 0.3,
  mar: 0.16,
  speed: '0 km/h',
  location: 'Chưa cập nhật GPS',
  actionTaken: 'Đang theo dõi',
};

const formatVnInputDate = (offsetDays = 0, referenceMs?: number): string => {
  const baseMs = typeof referenceMs === 'number' ? referenceMs : Date.now();
  const vnNow = new Date(baseMs + 7 * 3600 * 1000 - offsetDays * 86400 * 1000);
  const y = vnNow.getUTCFullYear();
  const m = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnNow.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isUnknownEvidence = (e: AiEvidenceItem): boolean => {
  const typeUpper = ((e.type || '') + ' ' + (e.typeName || '') + ' ' + (e.fileName || '')).toUpperCase();
  return (
    e.alertLevel === 'UNKNOWN' ||
    e.folder === 'UNKNOWN' ||
    (e.folderName || '').toLowerCase() === 'unknown' ||
    e.type === 'NO_FACE' ||
    typeUpper.includes('KHONG_THAY_KHUON_MAT') ||
    typeUpper.includes('KHÔNG THẤY KHUÔN MẶT')
  );
};

const getEvidenceItemTimestamp = (item: AiEvidenceItem): number => {
  if (typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) && item.timestamp > 0) {
    return item.timestamp;
  }
  if (typeof item.mtimeMs === 'number' && Number.isFinite(item.mtimeMs) && item.mtimeMs > 0) {
    return item.mtimeMs;
  }
  const dMatch = String(item.date || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const tMatch = String(item.time || '').match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dMatch) {
    const [, dd, mm, yyyy] = dMatch;
    const hh = tMatch ? tMatch[1] : '00';
    const mi = tMatch ? tMatch[2] : '00';
    const ss = tMatch && tMatch[3] ? tMatch[3] : '00';
    const parsed = new Date(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+07:00`).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
};

const getEvidenceVnDateKey = (item: AiEvidenceItem, language: string): string => {
  const rawDate = String(item.date || '').trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) return rawDate;
  const ts = getEvidenceItemTimestamp(item);
  if (ts > 0) {
    const vn = new Date(ts + 7 * 3600 * 1000);
    const dd = String(vn.getUTCDate()).padStart(2, '0');
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = vn.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return language === 'vi' ? 'Không rõ ngày' : 'Unknown date';
};

export default function LiveTracking() {
  const { language, t } = useLanguage();
  const [searchParams] = useSearchParams();
  const plateParam = searchParams.get('plate');
  const viewParam = searchParams.get('view');
  const [rightViewMode, setRightViewMode] = useState<'AI_MONITOR' | 'ROUTE_PLAYBACK'>(() =>
    viewParam === 'route' ? 'ROUTE_PLAYBACK' : 'AI_MONITOR'
  );

  const getVehicleStatusLabel = (status: string, fallback: string) => {
    if (status === 'NORMAL') return t('tracking.statusSafeNormal');
    if (status === 'ALERT_RED' || status === 'ALERT_DROWSY') return t('tracking.statusRedAlert');
    if (status === 'ALERT_ORANGE') return t('tracking.statusOrangeAlert');
    if (status === 'WARNING_YELLOW' || status === 'WARNING_YAWN' || status === 'ALERT_DISTRACTED') return t('tracking.statusYellowAlert');
    if (status === 'ALERT_UNKNOWN') return language === 'vi' ? 'Không thấy mặt' : 'No Face';
    return fallback;
  };

  const [mountTimestamp] = useState<number>(() => Date.now());
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Đồng hồ đếm thời gian thực mỗi 1 giây để hiển thị "Vừa xong" / "X giây trước" nhảy liên tục cho từng xe
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Định dạng thời gian cập nhật tương đối theo từng giây (tự động nhảy "Vừa xong" -> "X giây trước" -> "X phút trước")
  const formatLiveLastSeen = (vehicle: LiveVehicle): string => {
    if (typeof vehicle.lastUpdatedAt === 'number' && vehicle.lastUpdatedAt > 0) {
      const diffSec = Math.max(0, Math.floor((nowTick - vehicle.lastUpdatedAt) / 1000));
      if (diffSec < 10) {
        return language === 'en' ? t('tracking.justNow') : 'Vừa xong';
      }
      if (diffSec < 60) {
        return language === 'en' ? `${diffSec}s ago` : `${diffSec} giây trước`;
      }
      if (diffSec < 3600) {
        const mins = Math.floor(diffSec / 60);
        return language === 'en' ? `${mins}m ago` : `${mins} phút trước`;
      }
      if (diffSec < 86400) {
        const hrs = Math.floor(diffSec / 3600);
        return language === 'en' ? `${hrs}h ago` : `${hrs} giờ trước`;
      }
      const days = Math.floor(diffSec / 86400);
      return language === 'en' ? `${days}d ago` : `${days} ngày trước`;
    }

    const lastSeen = vehicle.lastSeen;
    if (!lastSeen) return '';
    if (language === 'en') {
      if (lastSeen === 'Vừa xong') return t('tracking.justNow');
      return lastSeen.replace(' giây trước', 's ago').replace(' phút trước', 'm ago');
    }
    return lastSeen;
  };

  const formatEmergencyViolationLabel = (rawText?: string) => {
    const raw = (rawText || '').trim();
    if (!raw) {
      return language === 'vi'
        ? 'Phát hiện dấu hiệu nguy hiểm cần kiểm tra ngay'
        : 'Dangerous driving behavior detected — check immediately';
    }

    const durMatch = raw.match(/\(([^)]*\d+[^)]*s[^)]*)\)/i);
    const durSuffix = durMatch ? ` (${durMatch[1].trim()})` : '';
    const upper = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toUpperCase();

    if (upper.includes('GUC DAU') && (upper.includes('NHAM MAT') || upper.includes('NGU'))) {
      return language === 'vi'
        ? `Gục đầu nhắm mắt nguy hiểm${durSuffix}`
        : `Dangerous Head Drop & Eye Closure${durSuffix}`;
    }
    if (upper.includes('NGU GAT') || upper.includes('MICROSLEEP') || upper === 'DROWSINESS' || upper === 'DROWSY') {
      return language === 'vi'
        ? `Phát hiện ngủ gật nguy hiểm${durSuffix}`
        : `Dangerous Drowsiness Detected${durSuffix}`;
    }
    if (upper.includes('GUC DAU') || upper.includes('CUI DAU') || upper.includes('HEAD_DROP') || upper.includes('HEAD DROP')) {
      return language === 'vi'
        ? `Phát hiện gục đầu nguy hiểm${durSuffix}`
        : `Dangerous Head Drop Detected${durSuffix}`;
    }
    if (upper.includes('CANH BAO CAM') || upper.includes('5 LAN VANG') || upper.includes('TICH LUY')) {
      return language === 'vi'
        ? 'Cảnh báo cam: Tích lũy 5 lần cảnh báo vàng trong 10 phút'
        : 'Orange Alert: 5 Yellow Warnings accumulated within 10 minutes';
    }
    if (upper.includes('NGAP SAU')) {
      return language === 'vi'
        ? `Phát hiện ngáp sâu kéo dài${durSuffix}`
        : `Prolonged Deep Yawning Detected${durSuffix}`;
    }
    if (upper.includes('NGAP NHE') || upper.includes('NGAP') || upper.includes('YAWN')) {
      return language === 'vi'
        ? `Phát hiện ngáp liên tục${durSuffix}`
        : `Continuous Yawning Detected${durSuffix}`;
    }
    if (upper.includes('CHOP MAT CHAM') || upper.includes('SLOW_BLINK')) {
      return language === 'vi'
        ? `Phát hiện chớp mắt chậm${durSuffix}`
        : `Slow Blink Detected${durSuffix}`;
    }
    if (upper.includes('KHONG THAY KHUON MAT') || upper.includes('KHONG PHAT HIEN KHUON MAT') || upper.includes('NO_FACE') || upper.includes('MAT MAT')) {
      return language === 'vi'
        ? `Không phát hiện khuôn mặt tài xế${durSuffix}`
        : `Driver Face Not Detected${durSuffix}`;
    }
    if (upper.includes('NHAM MAT')) {
      return language === 'vi'
        ? `Phát hiện nhắm mắt kéo dài${durSuffix}`
        : `Prolonged Eye Closure Detected${durSuffix}`;
    }
    if (upper.includes('MAT TAP TRUNG') || upper.includes('DISTRACT')) {
      return language === 'vi'
        ? `Phát hiện mất tập trung${durSuffix}`
        : `Driver Distraction Detected${durSuffix}`;
    }
    return raw;
  };

  const formatEvidenceTypeName = (typeName: string) => {
    if (!typeName) return '';
    if (typeName.includes('Chưa có cảnh báo')) {
      return language === 'vi' ? typeName : 'No alerts yet';
    }
    if (typeName.includes('Lái xe an toàn') || typeName.includes('Tỉnh táo') || typeName.includes('Bình thường')) {
      return t('tracking.statusSafeNormal');
    }
    if (language === 'en') {
      const translated = formatEmergencyViolationLabel(typeName);
      if (translated !== typeName) return translated;
    }
    if (typeName.includes('Ngủ gật')) {
      return t('tracking.statusDrowsy');
    }
    if (typeName.includes('Ngáp')) {
      return t('tracking.statusYawn');
    }
    if (typeName.includes('Mất tập trung') || typeName.includes('Cúi đầu')) {
      return t('tracking.statusDistracted');
    }
    if (language === 'en' && typeName.includes('Cảnh báo an toàn')) {
      return 'Safety Alert';
    }
    return typeName;
  };

  const formatActionTaken = (action: string) => {
    if (!action) return '';
    if (action.includes('an toàn') && action.includes('Không có vi phạm')) {
      return t('tracking.actionSafe');
    }
    if (language === 'en') {
      if (action === 'Đang theo dõi') return 'Monitoring';
      if (action === 'Chờ xử lý') return 'Pending Review';
      if (action.includes('còi báo động khẩn cấp') || action.includes('còi khẩn cấp')) {
        return 'AI triggered emergency cabin alarm & notified dispatch';
      }
      if (action.includes('giọng nói nhắc nhở') || action.includes('loa cabin') || action.includes('nghỉ ngơi')) {
        return 'AI played cabin voice alert reminding driver to stay focused';
      }
      if (action.includes('đèn vàng') || action.includes('nhắc nhở nhẹ') || action.includes('cảnh báo vàng')) {
        return 'Displayed yellow warning indicator on cabin dashboard';
      }
    }
    return action;
  };

  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const isStrictLiveOrCustom = hasRealTenantToken() || !isKnownDemoTenant(tenantId);

  const tenantFleet = useMemo(() => {
    if (isStrictLiveOrCustom) return [];
    const list = MOCK_LIVE_FLEET.filter(v => !v.tenantId || v.tenantId === tenantId);
    return list.map(v => ({
      ...v,
      lastUpdatedAt: v.lastUpdatedAt ?? parseInitialLastSeenMs(v.lastSeen, mountTimestamp),
    }));
  }, [tenantId, isStrictLiveOrCustom, mountTimestamp]);

  const [vehicles, setVehicles] = useState<LiveVehicle[]>(tenantFleet);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(tenantFleet[0]?.id || '');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'RED' | 'ORANGE' | 'YELLOW' | 'UNKNOWN' | 'NORMAL'>('ALL');
  // Ghi nhớ tham số URL đã áp dụng để không kéo giật lại xe cũ mỗi khi danh sách vehicles cập nhật
  const appliedUrlSelectionRef = useRef<string>('');
  // Giữ trạng thái cảnh báo AI trực tiếp theo từng biển số (chống chớp ngược về "An toàn" sau 0.2s hoặc bị polling 5s ghi đè)
  const liveCameraAlertHoldRef = useRef<
    Record<
      string,
      {
        status: LiveVehicle['status'];
        levelRank: number;
        holdUntil: number;
        lastFrameAt: number;
      }
    >
  >({});
  // Trạng thái báo động còi cabin khẩn cấp (chỉ dùng cho thao tác của người điều hành)
  const [cabinAlarmAlert, setCabinAlarmAlert] = useState<string | null>(null);
  // Ghi nhớ khóa cảnh báo đỏ đã được người dùng chủ động đóng để không tự bật lại sau mỗi chu kỳ polling
  // Tham chiếu tab Camera giả lập mở song song (tránh đè tab hiện tại & tránh mở trùng tab)
  const cameraWindowRef = useRef<Window | null>(null);
  // Bộ nhớ tạm địa chỉ thực tế đã Reverse Geocoding theo ô lưới GPS (tọa độ gốc vẫn giữ nguyên trong state/DB)
  const [resolvedAddressByGrid, setResolvedAddressByGrid] = useState<Record<string, string>>({});
  const [offlineSyncState, setOfflineSyncState] = useState<GlobalOfflineSyncState>(() =>
    getOfflineSyncSnapshot()
  );

  useEffect(() => {
    return subscribeOfflineSyncState(setOfflineSyncState);
  }, []);

  // Cập nhật danh sách xe khi chuyển đổi tenant
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVehicles(tenantFleet);
      setSelectedVehicleId((prev) => {
        if (tenantFleet.length === 0) return '';
        return tenantFleet.some((v) => v.id === prev) ? prev : tenantFleet[0].id;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tenantFleet]);

  // Đồng bộ vị trí thực tế, cảnh báo mới nhất và trạng thái đội xe từ Backend API theo thời gian thực
  useEffect(() => {
    let isMounted = true;
    const normalizeKey = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const fetchLiveTelemetry = async () => {
      try {
        if (!hasRealTenantToken()) return;

        const [posRes, alertRes] = await Promise.allSettled([
          trackingService.getPositions(),
          alertService.getAlerts('OPEN')
        ]);

        if (!isMounted) return;

        const posPayload = posRes.status === 'fulfilled' && posRes.value ? (posRes.value.data || posRes.value) : null;
        const positionList: RawTrackingPosition[] = Array.isArray(posPayload)
          ? (posPayload as RawTrackingPosition[])
          : [];

        const alertPayload =
          alertRes.status === 'fulfilled' && alertRes.value && typeof alertRes.value === 'object'
            ? (alertRes.value as { data?: unknown }).data
            : null;
        const activeAlerts: RawLiveAlert[] = Array.isArray(alertPayload)
          ? (alertPayload as RawLiveAlert[])
          : [];

        // Gom trạng thái cảnh báo MỚI NHẤT theo từng biển số xe từ Backend DB (không để cảnh báo cũ ghi đè trạng thái mới)
        const alertByPlate = new Map<string, { status: LiveVehicle['status']; occurredMs: number; list: RawLiveAlert[] }>();

        for (const a of activeAlerts) {
          const plate = a.vehicle?.licensePlate || a.licensePlate || a.vehiclePlate || '';
          const key = normalizeKey(plate);
          if (!key) continue;
          const sev = String(a.severityLevel || '').toUpperCase();
          const typeUpper = String(a.alertType || '').toUpperCase();
          const tierUpper = String(
            (a as RawLiveAlert & { warningTier?: string }).warningTier || ''
          ).toUpperCase();
          const isNoFace =
            typeUpper === 'NO_FACE' ||
            typeUpper === 'UNKNOWN' ||
            typeUpper.includes('KHONG_THAY_KHUON_MAT');
          const status: LiveVehicle['status'] = isNoFace
            ? 'ALERT_UNKNOWN'
            : tierUpper === 'RED' || sev === 'CRITICAL' || sev === 'HIGH' || sev === 'RED'
              ? 'ALERT_RED'
              : tierUpper === 'ORANGE' || sev === 'DANGER' || sev === 'ORANGE'
                ? 'ALERT_ORANGE'
                : 'WARNING_YELLOW';
          const parsedOccurred = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
          const occurredMs = Number.isFinite(parsedOccurred) ? parsedOccurred : 0;
          const existing = alertByPlate.get(key);
          const mergedList = existing ? [...existing.list, a] : [a];
          // API trả DESC (mới nhất trước) -> chỉ cập nhật khi occurredMs LỚN HƠN HẲN để không bị bản ghi cũ ghi đè
          if (!existing || occurredMs > existing.occurredMs) {
            alertByPlate.set(key, { status, occurredMs, list: mergedList });
          } else {
            existing.list = mergedList;
          }
        }

        // Lưu lại mốc cảnh báo mới nhất của từng xe để đồng bộ 1 nguồn chân lý giữa 2 vòng polling
        const latestAlertSnapshot: Record<string, { status: LiveVehicle['status']; occurredMs: number }> = {};
        alertByPlate.forEach((val, key) => {
          latestAlertSnapshot[key] = { status: val.status, occurredMs: val.occurredMs };
        });
        latestAlertByPlateRef.current = latestAlertSnapshot;

        if (posRes.status === 'fulfilled' && positionList.length === 0) {
          setVehicles([]);
          setSelectedVehicleId('');
          return;
        }

        if (positionList.length > 0) {
          setVehicles(prev => {
            const prevByBackendId = new Map<number, LiveVehicle>();
            const prevByKey = new Map<string, LiveVehicle>();
            prev.forEach(item => {
              if (item.backendId) prevByBackendId.set(item.backendId, item);
              prevByKey.set(normalizeKey(item.plate), item);
            });

            const nextList: LiveVehicle[] = positionList.map((p) => {
              const plate = p.plateNumber || String(p.id ?? '');
              const key = normalizeKey(plate);
              const numericVehicleId = typeof p.id === 'number' ? p.id : Number(p.id) || undefined;
              const existing = (numericVehicleId ? prevByBackendId.get(numericVehicleId) : undefined) || prevByKey.get(key);
              const foundAlert = alertByPlate.get(key);
              const parsedSeen = p?.lastSeenAt ? new Date(p.lastSeenAt).getTime() : NaN;
              const now = Date.now();
              const liveHold = liveCameraAlertHoldRef.current[key];
              const hasActiveLiveHold = Boolean(
                liveHold && (now < liveHold.holdUntil || now - liveHold.lastFrameAt < 10000)
              );
              // So sánh mốc thời gian giữa ảnh bằng chứng AI mới nhất và cảnh báo DB để KHÔNG BAO GIỜ nhảy qua nhảy lại Đỏ <-> Vàng
              const latestEv = vehicleLatestEvidenceMapRef.current[key];
              const latestEvCaptureTs = latestEv ? Math.max(latestEv.timestamp || 0, latestEv.mtimeMs || 0) : 0;
              const useEvidenceOverAlert = Boolean(
                latestEv?.status &&
                latestEvCaptureTs > 0 &&
                (!foundAlert || latestEvCaptureTs >= foundAlert.occurredMs - 5000)
              );
              const nextStatus: LiveVehicle['status'] = hasActiveLiveHold && liveHold
                ? liveHold.status
                : useEvidenceOverAlert && latestEv?.status
                  ? latestEv.status
                  : foundAlert
                    ? foundAlert.status
                    : existing?.status || 'NORMAL';
              const statusChanged = Boolean(existing && nextStatus !== existing.status);

              const statusLabel =
                nextStatus === 'ALERT_RED'
                  ? 'Nguy cơ ngủ gật cao'
                  : nextStatus === 'ALERT_ORANGE'
                    ? 'Cảnh báo ngáp liên tục'
                    : nextStatus === 'WARNING_YELLOW'
                      ? 'Mất tập trung nhẹ'
                      : nextStatus === 'ALERT_UNKNOWN'
                        ? 'Không thấy khuôn mặt'
                        : 'Bình thường / An toàn';

              const vehicleAlerts = foundAlert?.list || [];
              const evidences: AiEvidenceItem[] = vehicleAlerts.map((a) => {
                const sevRaw = String(a.severityLevel || '').toUpperCase();
                const typeUpper = String(a.alertType || '').toUpperCase();
                const isNoFace =
                  typeUpper === 'NO_FACE' ||
                  typeUpper === 'UNKNOWN' ||
                  typeUpper === 'DISTRACTION' ||
                  typeUpper.includes('KHONG_THAY_KHUON_MAT');
                const sev = sevRaw === 'CRITICAL' || sevRaw === 'HIGH' ? 'HIGH' : sevRaw === 'DANGER' || sevRaw === 'MEDIUM' ? 'MEDIUM' : 'LOW';
                const aLevel: AiEvidenceItem['alertLevel'] =
                  isNoFace
                    ? 'UNKNOWN'
                    : sev === 'HIGH'
                      ? 'RED'
                      : a.alertType === 'YAWN' || sevRaw === 'DANGER'
                        ? 'ORANGE'
                        : sev === 'MEDIUM' || sevRaw === 'WARNING'
                          ? 'YELLOW'
                          : 'SAFE';
                return {
                  id: String(a.id || a.eventId || Math.random()),
                  image: a.evidenceImageUrl || '',
                  time: a.occurredAt
                    ? new Date(a.occurredAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    : '--:--:--',
                  date: a.occurredAt ? String(a.occurredAt).slice(0, 10) : 'Hôm nay',
                  type: isNoFace ? 'NO_FACE' : a.alertType === 'DROWSINESS' ? 'DROWSY' : a.alertType === 'YAWN' ? 'YAWN' : 'SLOW_BLINK',
                  typeName: isNoFace
                    ? 'Mất tập trung - Không thấy khuôn mặt'
                    : a.alertType === 'DROWSINESS'
                      ? 'Cảnh báo ngủ gật (AI DMS)'
                      : a.alertType === 'YAWN'
                        ? 'Ngáp sâu liên tục'
                        : a.alertType === 'SLOW_BLINK'
                          ? 'Chớp mắt chậm'
                          : (a.alertType || 'Cảnh báo an toàn'),
                  severity: sev,
                  alertLevel: aLevel,
                  ear: isNoFace ? 0 : sev === 'HIGH' ? 0.14 : 0.25,
                  mar: isNoFace ? 0 : a.alertType === 'YAWN' ? 0.72 : 0.24,
                  speed: '',
                  location: p.latitude && p.longitude ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}` : '',
                  actionTaken: a.resolutionNote || a.resolutionStatus || 'Chờ xử lý',
                };
              });

              const recentEv: AiEvidenceItem = evidences[0] || existing?.recentEvidence || {
                ...EMPTY_EVIDENCE,
                id: `EV-${p.id}`,
                speed: `${Number(p.speed || 0)} km/h`,
                location: p.latitude && p.longitude ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}` : 'Đang cập nhật GPS',
              };

              const resolvedModel = [p.make, p.model].filter(Boolean).join(' ') || existing?.model || 'Xe giám sát AI';
              const resolvedDeviceCode = String(
                p.device?.deviceCode || p.device?.serialNumber || existing?.deviceCode || ''
              )
                .trim()
                .toUpperCase();
              // Đồng bộ tuyệt đối tài xế phụ trách từ Fleet Management (bảng vehicles trong DB); chưa phân công thì hiển thị rõ ràng
              const resolvedDriver =
                (p.driverName && p.driverName.trim()) || UNASSIGNED_DRIVER_LABEL;
              const resolvedDriverPhone =
                (p.driverPhone && p.driverPhone.trim()) || '---';

              if (existing) {
                return {
                  ...existing,
                  backendId: numericVehicleId ?? existing.backendId,
                  vehicleStatus: p.status || existing.vehicleStatus,
                  deviceCode: resolvedDeviceCode || existing.deviceCode,
                  model: resolvedModel,
                  driver: resolvedDriver,
                  driverPhone: resolvedDriverPhone,
                  lat: typeof p?.latitude === 'number' ? p.latitude : existing.lat,
                  lng: typeof p?.longitude === 'number' ? p.longitude : existing.lng,
                  speed: typeof p?.speed === 'number' ? p.speed : existing.speed,
                  status: nextStatus,
                  statusLabel,
                  historyEvidences: evidences.length > 0 ? evidences : existing.historyEvidences,
                  recentEvidence: recentEv,
                  lastUpdatedAt: statusChanged ? now : !isNaN(parsedSeen) ? parsedSeen : existing.lastUpdatedAt,
                  justUpdatedUntil: statusChanged ? now + 8000 : existing.justUpdatedUntil,
                };
              }

              return {
                id: plate,
                backendId: numericVehicleId,
                tenantId,
                plate,
                deviceCode: resolvedDeviceCode || undefined,
                model: resolvedModel,
                driver: resolvedDriver,
                driverPhone: resolvedDriverPhone,
                vehicleStatus: p.status || undefined,
                speed: Number(p.speed || 0),
                status: nextStatus,
                statusLabel,
                lat: typeof p.latitude === 'number' ? p.latitude : 0,
                lng: typeof p.longitude === 'number' ? p.longitude : 0,
                currentEar: recentEv.ear ?? 0.3,
                currentMar: recentEv.mar ?? 0.16,
                lastSeen: p.lastSeenAt
                  ? new Date(p.lastSeenAt).toLocaleTimeString('vi-VN', {
                    timeZone: 'Asia/Ho_Chi_Minh',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })
                  : 'Vừa xong',
                lastUpdatedAt: !isNaN(parsedSeen) ? parsedSeen : now,
                recentEvidence: recentEv,
                historyEvidences: evidences,
              };
            });

            if (nextList.length > 0) {
              setSelectedVehicleId(curr => (curr && nextList.some(v => v.id === curr) ? curr : nextList[0].id));
            }
            return nextList;
          });
        }
      } catch (err) {
        console.warn('Live tracking backend sync fallback:', err);
      }
    };

    fetchLiveTelemetry();
    const interval = setInterval(fetchLiveTelemetry, 5000);
    const handleVehicleSync = () => {
      void fetchLiveTelemetry();
    };
    const unsubscribeFleet = subscribeFleetSync(() => handleVehicleSync());
    window.addEventListener('storage', handleVehicleSync);
    return () => {
      isMounted = false;
      clearInterval(interval);
      unsubscribeFleet();
      window.removeEventListener('storage', handleVehicleSync);
    };
  }, [tenantId]);

  // Lọc lịch sử ảnh theo 4 Folder: VÀNG, CAM, ĐỎ, UNKNOWN (hoặc TẤT CẢ)
  const [evidenceFolder, setEvidenceFolder] = useState<'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN' | 'ALL'>('ALL');

  // Bộ lọc lịch sử chụp ảnh theo ngày & khung giờ tự chọn (hỗ trợ lọc nhanh + tự chọn Từ ngày/giờ → Đến ngày/giờ)
  const [evidenceDatePreset, setEvidenceDatePreset] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'CUSTOM'>('ALL');
  const [evidenceStartDate, setEvidenceStartDate] = useState<string>('');
  const [evidenceEndDate, setEvidenceEndDate] = useState<string>('');
  const [evidenceStartTime, setEvidenceStartTime] = useState<string>('00:00');
  const [evidenceEndTime, setEvidenceEndTime] = useState<string>('23:59');

  const applyEvidenceDatePreset = (preset: 'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'CUSTOM') => {
    setEvidenceDatePreset(preset);
    if (preset === 'ALL') {
      setEvidenceStartDate('');
      setEvidenceEndDate('');
      setEvidenceStartTime('00:00');
      setEvidenceEndTime('23:59');
    } else if (preset === 'TODAY') {
      const todayStr = formatVnInputDate(0, nowTick);
      setEvidenceStartDate(todayStr);
      setEvidenceEndDate(todayStr);
      setEvidenceStartTime('00:00');
      setEvidenceEndTime('23:59');
    } else if (preset === 'YESTERDAY') {
      const yestStr = formatVnInputDate(1, nowTick);
      setEvidenceStartDate(yestStr);
      setEvidenceEndDate(yestStr);
      setEvidenceStartTime('00:00');
      setEvidenceEndTime('23:59');
    } else if (preset === 'LAST_7_DAYS') {
      setEvidenceStartDate(formatVnInputDate(6, nowTick));
      setEvidenceEndDate(formatVnInputDate(0, nowTick));
      setEvidenceStartTime('00:00');
      setEvidenceEndTime('23:59');
    } else if (preset === 'CUSTOM') {
      const todayStr = formatVnInputDate(0, nowTick);
      if (!evidenceStartDate) setEvidenceStartDate(todayStr);
      if (!evidenceEndDate) setEvidenceEndDate(todayStr);
    }
  };

  const evidenceTimeRange = useMemo<{
    fromIso?: string;
    toIso?: string;
    fromMs?: number;
    toMs?: number;
    isFiltered: boolean;
    error: string | null;
  }>(() => {
    const hasStartDate = Boolean(evidenceStartDate.trim());
    const hasEndDate = Boolean(evidenceEndDate.trim());
    const hasCustomTime = evidenceStartTime !== '00:00' || evidenceEndTime !== '23:59';

    if (!hasStartDate && !hasEndDate && !hasCustomTime) {
      return { isFiltered: false, error: null };
    }

    const fallbackDate = formatVnInputDate(0, mountTimestamp);
    const resolvedStartDate = hasStartDate ? evidenceStartDate : (hasEndDate ? evidenceEndDate : fallbackDate);
    const resolvedEndDate = hasEndDate ? evidenceEndDate : (hasStartDate ? evidenceStartDate : fallbackDate);
    const safeStartTime = /^\d{2}:\d{2}$/.test(evidenceStartTime) ? evidenceStartTime : '00:00';
    const safeEndTime = /^\d{2}:\d{2}$/.test(evidenceEndTime) ? evidenceEndTime : '23:59';

    const fromDt = new Date(`${resolvedStartDate}T${safeStartTime}:00+07:00`);
    const toDt = new Date(`${resolvedEndDate}T${safeEndTime}:59.999+07:00`);

    if (Number.isNaN(fromDt.getTime()) || Number.isNaN(toDt.getTime())) {
      return {
        isFiltered: true,
        error: language === 'vi' ? 'Định dạng ngày hoặc giờ không hợp lệ.' : 'Invalid date or time format.',
      };
    }

    if (fromDt.getTime() > toDt.getTime()) {
      return {
        isFiltered: true,
        error:
          language === 'vi'
            ? 'Thời điểm bắt đầu phải nhỏ hơn hoặc bằng thời điểm kết thúc.'
            : 'Start date/time must be earlier than or equal to end date/time.',
      };
    }

    return {
      fromIso: fromDt.toISOString(),
      toIso: toDt.toISOString(),
      fromMs: fromDt.getTime(),
      toMs: toDt.getTime(),
      isFiltered: true,
      error: null,
    };
  }, [evidenceStartDate, evidenceEndDate, evidenceStartTime, evidenceEndTime, language, mountTimestamp]);

  // Dữ liệu hình ảnh bằng chứng quét trực tiếp từ 4 thư mục gốc của DriverLinkerAI
  const [realAiEvidence, setRealAiEvidence] = useState<{
    recent: AiEvidenceItem | null;
    items: AiEvidenceItem[];
    counts: { total: number; yellow: number; orange: number; red: number; unknown?: number };
    aiOnline: boolean;
  } | null>(null);

  // Trạng thái tiến trình AI chạy song song độc lập và Telemetry thời gian thực
  const [aiServiceStatus, setAiServiceStatus] = useState<{
    online: boolean;
    pid?: number | null;
    deviceCode?: string;
    vehiclePlate?: string;
    liveAlertLevel?: 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED';
    latestTelemetry?: {
      drowsinessScore: number;
      eyeStatus: 'OPEN' | 'CLOSED';
      headPoseStatus: 'NORMAL' | 'DROPPED';
      alertLevel?: 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED';
      ear?: number;
      mar?: number;
      fps?: number;
      occurredAt: string;
      updatedAt?: number;
    } | null;
    latestAlert?: {
      eventId: string;
      alertType: string;
      severityLevel: 'WARNING' | 'DANGER' | 'CRITICAL';
      alertLevel: 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED';
      reason: string;
      folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown';
      drowsinessScore?: number;
      occurredAt: string;
      updatedAt?: number;
    } | null;
    latestEvidenceUrl?: string | null;
  } | null>(null);

  // Xem ảnh phóng to Lightbox
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Xem trước ảnh sự cố từ Folder trên khung chính
  const [previewEvidence, setPreviewEvidence] = useState<AiEvidenceItem | null>(null);

  // Theo dõi ID, thời gian & trạng thái ảnh vi phạm mới nhất của TỪNG xe để đồng bộ 1 nguồn chân lý giữa 2 vòng polling
  const vehicleLatestEvidenceMapRef = useRef<
    Record<
      string,
      {
        id: string;
        timestamp: number;
        mtimeMs: number;
        status?: LiveVehicle['status'];
        initialized: boolean;
      }
    >
  >({});

  // Lưu mốc cảnh báo OPEN mới nhất theo từng biển số từ fetchLiveTelemetry để tránh giằng co trạng thái
  const latestAlertByPlateRef = useRef<
    Record<string, { status: LiveVehicle['status']; occurredMs: number }>
  >({});

  // Hiệu ứng thông báo nhanh khi có ảnh vi phạm mới vừa tự động đẩy lên khung chính
  const [isNewAlertFlash, setIsNewAlertFlash] = useState<boolean>(false);
  const newAlertFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Trạng thái đang xử lý nút Bật / Tắt Camera phục vụ demo
  const [isTogglingCamera, setIsTogglingCamera] = useState<boolean>(false);

  // Tự động chọn xe & chuyển tab ĐÚNG 1 LẦN khi bấm từ Chuông cảnh báo hoặc trang Tổng quan
  // (không chạy lặp lại mỗi khi danh sách vehicles cập nhật để tránh nhảy lộn xe khi người dùng đã chọn xe khác)
  useEffect(() => {
    if (!plateParam && !viewParam) {
      appliedUrlSelectionRef.current = '';
      return;
    }
    const targetKey = `${plateParam || ''}|${viewParam || ''}`;
    if (appliedUrlSelectionRef.current === targetKey) return;

    const found = plateParam
      ? vehicles.find(
        (v) =>
          v.plate.toLowerCase() === plateParam.toLowerCase() ||
          v.id.toLowerCase() === plateParam.toLowerCase() ||
          matchesPlate(v.plate, plateParam)
      )
      : undefined;

    if (plateParam && !found) return;
    appliedUrlSelectionRef.current = targetKey;

    const timer = window.setTimeout(() => {
      if (found) setSelectedVehicleId(found.id);
      if (viewParam === 'ai') setRightViewMode('AI_MONITOR');
      else if (viewParam === 'route') setRightViewMode('ROUTE_PLAYBACK');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [plateParam, viewParam, vehicles]);

  // Reset ảnh xem trước, ảnh bằng chứng cũ và hiệu ứng cảnh báo mới ngay khi chuyển phương tiện để không lẫn ảnh/địa chỉ giữa các camera
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPreviewEvidence(null);
      setRealAiEvidence(null);
      setIsNewAlertFlash(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedVehicleId]);

  // Xe đang được chọn
  const activeVehicle = useMemo<LiveVehicle | undefined>(() => {
    return vehicles.find(v => v.id === selectedVehicleId) || vehicles[0];
  }, [vehicles, selectedVehicleId]);

  // Bằng chứng hình ảnh đang hiển thị của ĐÚNG xe đang chọn (không bao giờ lấy ảnh từ camera xe khác)
  const currentEvidence = useMemo(() => {
    const plate = activeVehicle?.plate || '';
    const belongsToActive = (ev: AiEvidenceItem | null | undefined) => {
      if (!ev) return false;
      if (!plate || !ev.licensePlate) return true;
      return matchesPlate(ev.licensePlate, plate);
    };
    if (previewEvidence && belongsToActive(previewEvidence)) return previewEvidence;
    if (realAiEvidence?.recent && belongsToActive(realAiEvidence.recent)) return realAiEvidence.recent;
    if (realAiEvidence && (!realAiEvidence.items || realAiEvidence.items.length === 0)) {
      return null;
    }
    return belongsToActive(activeVehicle?.recentEvidence) ? (activeVehicle?.recentEvidence || null) : null;
  }, [previewEvidence, realAiEvidence, activeVehicle]);

  // Tọa độ hiển thị hợp nhất của thanh địa chỉ phía trên:
  // - Nếu đang bấm xem chi tiết 1 ảnh cũ (previewEvidence) -> hiển thị đúng tọa độ bức ảnh đó
  // - Nếu đang ở tab Xem lại lộ trình -> luôn dùng tọa độ mới nhất của xe (khớp điểm Kết thúc trên bản đồ)
  // - Nếu đang ở Giám sát AI -> so sánh thời gian và ưu tiên tọa độ MỚI HƠN giữa xe và ảnh bằng chứng
  const activeHeaderCoords = useMemo<{ lat: number; lng: number } | null>(() => {
    const hasVehCoords = Boolean(activeVehicle && isValidGpsCoords(activeVehicle.lat, activeVehicle.lng));
    const hasEvCoords = Boolean(
      currentEvidence && isValidGpsCoords(currentEvidence.latitude, currentEvidence.longitude)
    );

    if (previewEvidence && hasEvCoords) {
      return { lat: currentEvidence!.latitude as number, lng: currentEvidence!.longitude as number };
    }
    if (rightViewMode === 'ROUTE_PLAYBACK' && hasVehCoords) {
      return { lat: activeVehicle!.lat, lng: activeVehicle!.lng };
    }
    if (hasVehCoords && hasEvCoords) {
      const vehTs = activeVehicle?.lastUpdatedAt || 0;
      const evTs = currentEvidence?.timestamp || 0;
      if (vehTs >= evTs) {
        return { lat: activeVehicle!.lat, lng: activeVehicle!.lng };
      }
      return { lat: currentEvidence!.latitude as number, lng: currentEvidence!.longitude as number };
    }
    if (hasVehCoords) {
      return { lat: activeVehicle!.lat, lng: activeVehicle!.lng };
    }
    if (hasEvCoords) {
      return { lat: currentEvidence!.latitude as number, lng: currentEvidence!.longitude as number };
    }
    return null;
  }, [previewEvidence, rightViewMode, currentEvidence, activeVehicle]);

  // Chuyển đổi tọa độ GPS của ảnh camera / xe đang chọn sang địa chỉ thực tế (có cache RAM + localStorage, không gọi lặp)
  useEffect(() => {
    if (!activeHeaderCoords) return;
    const gridKey = getCoordGridKey(activeHeaderCoords.lat, activeHeaderCoords.lng);
    if (resolvedAddressByGrid[gridKey]) return;

    let active = true;
    const cached = getCachedReverseAddress(activeHeaderCoords.lat, activeHeaderCoords.lng);
    if (cached) {
      const timer = window.setTimeout(() => {
        if (active) {
          setResolvedAddressByGrid((prev) => (prev[gridKey] ? prev : { ...prev, [gridKey]: cached }));
        }
      }, 0);
      return () => {
        active = false;
        window.clearTimeout(timer);
      };
    }

    void reverseGeocodeVietnamese(activeHeaderCoords.lat, activeHeaderCoords.lng).then((addr) => {
      if (active && addr) {
        setResolvedAddressByGrid((prev) => ({ ...prev, [gridKey]: addr }));
      }
    });
    return () => {
      active = false;
    };
  }, [activeHeaderCoords, resolvedAddressByGrid]);

  // Đồng bộ thời gian thực 2 chiều giữa tab Hệ thống (/tracking) và tab Camera giả lập (/camera)
  useEffect(() => {
    const normalizeKey = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const getStatusSeverityRank = (status: LiveVehicle['status']): number => {
      if (status === 'ALERT_RED' || status === 'ALERT_DROWSY') return 4;
      if (status === 'ALERT_ORANGE') return 3;
      if (status === 'WARNING_YELLOW' || status === 'WARNING_YAWN' || status === 'ALERT_DISTRACTED') return 2;
      if (status === 'ALERT_UNKNOWN') return 1;
      return 0;
    };

    const unsubscribe = subscribeCameraSync((msg) => {
      if (msg.type === 'CAMERA_STARTED') {
        const key = normalizeKey(msg.plate || '');
        if (key) {
          const prevHold = liveCameraAlertHoldRef.current[key];
          liveCameraAlertHoldRef.current[key] = {
            status: prevHold?.status || 'NORMAL',
            levelRank: prevHold?.levelRank || 0,
            holdUntil: prevHold?.holdUntil || 0,
            lastFrameAt: Date.now(),
          };
        }
        setAiServiceStatus((prev) => ({
          ...(prev || { online: true }),
          online: true,
          vehiclePlate: msg.plate || prev?.vehiclePlate,
          deviceCode: msg.deviceCode || prev?.deviceCode,
        }));
      } else if (msg.type === 'CAMERA_STOPPED') {
        const key = normalizeKey(msg.plate || '');
        if (key && liveCameraAlertHoldRef.current[key]) {
          liveCameraAlertHoldRef.current[key].lastFrameAt = 0;
        }
        setAiServiceStatus((prev) => {
          if (!prev) return { online: false };
          if (msg.plate && prev.vehiclePlate && !matchesPlate(prev.vehiclePlate, msg.plate)) {
            return prev;
          }
          return { ...prev, online: false };
        });
      } else if (msg.type === 'CAMERA_FRAME') {
        const liveLevel: 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED' =
          msg.alertLevel === 'RED'
            ? 'RED'
            : msg.alertLevel === 'ORANGE'
              ? 'ORANGE'
              : msg.alertLevel === 'YELLOW'
                ? 'YELLOW'
                : msg.alertLevel === 'UNKNOWN'
                  ? 'UNKNOWN'
                  : 'SAFE';
        const nowTs = Date.now();
        const incomingStatus: LiveVehicle['status'] =
          msg.alertLevel === 'RED'
            ? 'ALERT_RED'
            : msg.alertLevel === 'ORANGE'
              ? 'ALERT_ORANGE'
              : msg.alertLevel === 'YELLOW'
                ? 'WARNING_YELLOW'
                : msg.alertLevel === 'UNKNOWN'
                  ? 'ALERT_UNKNOWN'
                  : 'NORMAL';
        const incomingRank = getStatusSeverityRank(incomingStatus);
        const plateKey = normalizeKey(msg.plate || '');

        let effectiveStatus: LiveVehicle['status'] = incomingStatus;
        if (plateKey) {
          const prevHold = liveCameraAlertHoldRef.current[plateKey];
          if (incomingRank > 0) {
            // Giữ cảnh báo mức cao hơn nếu vẫn trong 15s (tránh Đỏ bị hạ ngay xuống Vàng/Unknown/An toàn)
            if (prevHold && nowTs < prevHold.holdUntil && prevHold.levelRank > incomingRank) {
              effectiveStatus = prevHold.status;
              liveCameraAlertHoldRef.current[plateKey] = {
                ...prevHold,
                lastFrameAt: nowTs,
              };
            } else {
              effectiveStatus = incomingStatus;
              liveCameraAlertHoldRef.current[plateKey] = {
                status: incomingStatus,
                levelRank: incomingRank,
                holdUntil: nowTs + 15000,
                lastFrameAt: nowTs,
              };
            }
          } else if (prevHold && nowTs < prevHold.holdUntil) {
            // Tài xế vừa mở mắt ngay sau cảnh báo Đỏ/Cam/Vàng -> giữ hiển thị cảnh báo đủ 15s để khớp ảnh vi phạm vừa chụp
            effectiveStatus = prevHold.status;
            liveCameraAlertHoldRef.current[plateKey] = {
              ...prevHold,
              lastFrameAt: nowTs,
            };
          } else {
            effectiveStatus = 'NORMAL';
            liveCameraAlertHoldRef.current[plateKey] = {
              status: 'NORMAL',
              levelRank: 0,
              holdUntil: 0,
              lastFrameAt: nowTs,
            };
          }
        }

        const effectiveLiveLevel: 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED' =
          effectiveStatus === 'ALERT_RED'
            ? 'RED'
            : effectiveStatus === 'ALERT_ORANGE'
              ? 'ORANGE'
              : effectiveStatus === 'WARNING_YELLOW'
                ? 'YELLOW'
                : effectiveStatus === 'ALERT_UNKNOWN'
                  ? 'UNKNOWN'
                  : liveLevel;

        setAiServiceStatus((prev) => ({
          ...(prev || { online: true }),
          online: true,
          vehiclePlate: msg.plate || prev?.vehiclePlate,
          deviceCode: msg.deviceCode || prev?.deviceCode,
          liveAlertLevel: effectiveLiveLevel,
          latestTelemetry: {
            drowsinessScore: msg.score,
            eyeStatus: msg.ear !== null && msg.ear <= 0.25 ? 'CLOSED' : 'OPEN',
            headPoseStatus: msg.pitch !== null && msg.pitch > 15 ? 'DROPPED' : 'NORMAL',
            alertLevel: effectiveLiveLevel,
            ear: msg.ear ?? undefined,
            mar: msg.mar ?? undefined,
            fps: msg.fps,
            occurredAt: new Date(msg.timestamp).toISOString(),
            updatedAt: msg.timestamp,
          },
        }));

        if (msg.locationAddress && isValidGpsCoords(msg.lat, msg.lng)) {
          const gKey = getCoordGridKey(msg.lat as number, msg.lng as number);
          const addrText = msg.locationAddress;
          setResolvedAddressByGrid((prev) => (prev[gKey] === addrText ? prev : { ...prev, [gKey]: addrText }));
        }

        if (msg.plate) {
          setVehicles((prev) =>
            prev.map((v) => {
              if (!matchesPlate(v.plate, msg.plate)) return v;
              return {
                ...v,
                status: effectiveStatus,
                currentEar: typeof msg.ear === 'number' ? msg.ear : v.currentEar,
                currentMar: typeof msg.mar === 'number' ? msg.mar : v.currentMar,
                lat: isValidGpsCoords(msg.lat, msg.lng) ? (msg.lat as number) : v.lat,
                lng: isValidGpsCoords(msg.lat, msg.lng) ? (msg.lng as number) : v.lng,
                lastSeen: 'Vừa xong',
                lastUpdatedAt: msg.timestamp,
              };
            })
          );
        }
      }
    });

    // Kiểm tra xem tab Camera có đang mở sẵn ở nền không
    broadcastCameraSync({ type: 'COMMAND_PING_CAMERA', sentAt: Date.now() });
    return () => {
      unsubscribe();
    };
  }, []);

  /**
   * Hook đồng bộ hình ảnh thực tế từ 3 thư mục gốc của DriverLinkerAI:
   * - Quét định kỳ mỗi 2 giây để cập nhật tức thời khi AI phát hiện vi phạm và lưu ảnh vào đĩa.
   * - Đồng bộ liên tục thời gian cập nhật (nhảy lên "Vừa xong" ngay khi có ảnh AI mới) và trạng thái
   *   của từng xe trong danh sách bên trái (kể cả khi người giám sát đang xem một xe khác).
   * - Khi có ảnh vi phạm MỚI của xe đang chọn: Tự động thoát chế độ xem ảnh cũ (clear previewEvidence)
   *   và đẩy thẳng ảnh vi phạm mới nhất lên khung chính để người giám sát phát hiện ngay lập tức.
   */
  useEffect(() => {
    let isMounted = true;
    const currentPlate = activeVehicle?.plate || '';
    const currentBackendId = activeVehicle?.backendId;
    const currentDeviceCode = activeVehicle?.deviceCode;

    const normalizePlateKey = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const mapAlertLevelToVehicleStatus = (
      level?: 'RED' | 'ORANGE' | 'YELLOW' | 'UNKNOWN' | 'SAFE'
    ): LiveVehicle['status'] => {
      if (level === 'RED') return 'ALERT_RED';
      if (level === 'ORANGE') return 'ALERT_ORANGE';
      if (level === 'YELLOW') return 'WARNING_YELLOW';
      if (level === 'UNKNOWN') return 'ALERT_UNKNOWN';
      return 'NORMAL';
    };

    const getStatusRank = (status: LiveVehicle['status']): number => {
      if (status === 'ALERT_RED' || status === 'ALERT_DROWSY') return 4;
      if (status === 'ALERT_ORANGE') return 3;
      if (status === 'WARNING_YELLOW' || status === 'WARNING_YAWN' || status === 'ALERT_DISTRACTED') return 2;
      if (status === 'ALERT_UNKNOWN') return 1;
      return 0;
    };

    const syncVehicleCardWithEvidence = (
      targetPlate: string,
      incomingRecent: AiEvidenceItem | null,
      isCurrentSelectedPlate: boolean,
      hasLiveTelemetryForPlate: boolean,
      allowStatusSync = true
    ) => {
      const plateKey = normalizePlateKey(targetPlate);
      if (!plateKey) return;

      const prev = vehicleLatestEvidenceMapRef.current[plateKey];

      if (!incomingRecent) {
        if (!prev) {
          vehicleLatestEvidenceMapRef.current[plateKey] = {
            id: '',
            timestamp: 0,
            mtimeMs: 0,
            initialized: true,
          };
        }
        return;
      }

      const incomingTs = incomingRecent.timestamp || 0;
      const incomingMtime = incomingRecent.mtimeMs || incomingTs;
      const captureTs = Math.max(incomingTs, incomingMtime);
      const evidenceStatus = mapAlertLevelToVehicleStatus(incomingRecent.alertLevel);

      const isBrandNewEvidence =
        allowStatusSync &&
        Boolean(prev?.initialized) &&
        incomingRecent.id !== prev.id &&
        (incomingTs > prev.timestamp ||
          (incomingTs === prev.timestamp && incomingMtime >= prev.mtimeMs));

      const isFirstRealSync = allowStatusSync && !prev?.initialized;

      // Chỉ cập nhật mốc ảnh toàn cục của xe khi không đang bật bộ lọc thư mục / ngày cũ
      if (allowStatusSync) {
        vehicleLatestEvidenceMapRef.current[plateKey] = {
          id: incomingRecent.id,
          timestamp: incomingTs,
          mtimeMs: incomingMtime,
          status: evidenceStatus,
          initialized: true,
        };
      }

      const now = Date.now();
      const evidenceRank = getStatusRank(evidenceStatus);

      if (isBrandNewEvidence && evidenceRank > 0) {
        const prevHold = liveCameraAlertHoldRef.current[plateKey];
        if (!prevHold || now >= prevHold.holdUntil || evidenceRank >= prevHold.levelRank) {
          liveCameraAlertHoldRef.current[plateKey] = {
            status: evidenceStatus,
            levelRank: evidenceRank,
            holdUntil: now + 15000,
            lastFrameAt: prevHold?.lastFrameAt || 0,
          };
        }
      }

      if (!allowStatusSync) return;

      // Kiểm tra xem có cảnh báo DB mới hơn hẳn (> 5s) so với ảnh này không để tránh ghi đè ngược
      const latestDbAlert = latestAlertByPlateRef.current[plateKey];
      const resolvedStatus: LiveVehicle['status'] =
        latestDbAlert && latestDbAlert.occurredMs > captureTs + 5000
          ? latestDbAlert.status
          : evidenceStatus;

      // Cập nhật thẻ xe tương ứng trong danh sách bên trái:
      // - Khi có ảnh AI MỚI: nhảy ngay trạng thái cảnh báo (Đỏ/Cam/Vàng/Unknown) & mốc thời gian "Vừa xong"
      // - Nếu đang có luồng Cam AI trực tiếp từ tab /camera: tôn trọng hold window cảnh báo
      // - Nếu Cam AI đang ngoại tuyến: đồng bộ đúng theo trạng thái mới nhất (ảnh AI hoặc alert DB mới hơn)
      setVehicles(prevList =>
        prevList.map(v => {
          if (normalizePlateKey(v.plate) !== plateKey) return v;

          const nextLastUpdatedAt = isBrandNewEvidence
            ? now
            : isFirstRealSync && captureTs > 0 && !hasLiveTelemetryForPlate
              ? captureTs
              : v.lastUpdatedAt;

          const nextJustUpdatedUntil = isBrandNewEvidence
            ? now + 10000
            : v.justUpdatedUntil;

          const liveHold = liveCameraAlertHoldRef.current[plateKey];
          const hasLiveTabFrame = Boolean(liveHold && now - liveHold.lastFrameAt < 6000);
          const shouldUseEvidenceMetrics = isBrandNewEvidence || (!hasLiveTelemetryForPlate && !hasLiveTabFrame);

          const hasEvidenceCoords = isValidGpsCoords(incomingRecent.latitude, incomingRecent.longitude);

          return {
            ...v,
            status: shouldUseEvidenceMetrics ? resolvedStatus : v.status,
            lat: hasEvidenceCoords ? (incomingRecent.latitude as number) : v.lat,
            lng: hasEvidenceCoords ? (incomingRecent.longitude as number) : v.lng,
            currentEar:
              shouldUseEvidenceMetrics && typeof incomingRecent.ear === 'number'
                ? incomingRecent.ear
                : v.currentEar,
            currentMar:
              shouldUseEvidenceMetrics && typeof incomingRecent.mar === 'number'
                ? incomingRecent.mar
                : v.currentMar,
            lastUpdatedAt: nextLastUpdatedAt,
            justUpdatedUntil: nextJustUpdatedUntil,
          };
        })
      );

      // Nếu là xe đang mở và có ảnh vi phạm mới: tự động đẩy thẳng lên khung chính (thoát xem lại ảnh cũ)
      if (isBrandNewEvidence && isCurrentSelectedPlate) {
        setPreviewEvidence(null);
        setLightboxImage(null);
        setIsNewAlertFlash(true);
        if (newAlertFlashTimerRef.current) {
          clearTimeout(newAlertFlashTimerRef.current);
        }
        newAlertFlashTimerRef.current = setTimeout(() => {
          setIsNewAlertFlash(false);
        }, 5000);
      }
    };

    let isSyncing = false;
    let lastEvidenceFingerprint = '';
    let latestMonitoredPlate = '';
    let latestMonitoredHasLiveTelemetry = false;

    const syncAiData = async () => {
      if (!currentPlate) {
        setRealAiEvidence(null);
        return;
      }
      if (isSyncing) return;
      isSyncing = true;
      try {
        // Truy vấn đúng trạng thái AI của xe ĐANG CHỌN (không lấy nhầm thiết bị đầu tiên của xe khác trong DB)
        const currentPlateKey = normalizePlateKey(currentPlate);
        const statusPromise = trackingService
          .getAiStatus({
            vehicleId: currentBackendId,
            deviceCode: currentDeviceCode,
            plate: currentPlate,
          })
          .then((res) => {
            if (!isMounted || !res?.data) return;
            const statusData = res.data;
            const now = Date.now();
            const activeTabHold = liveCameraAlertHoldRef.current[currentPlateKey];
            const hasFreshTabBroadcast = Boolean(
              activeTabHold && now - activeTabHold.lastFrameAt < 6000
            );

            // Nếu tab /camera cùng trình duyệt đang phát trực tiếp cho ĐÚNG xe này -> không để API status offline ghi đè mất trạng thái LIVE
            setAiServiceStatus((prev) => {
              if (hasFreshTabBroadcast && !statusData.online) {
                return prev && prev.vehiclePlate && normalizePlateKey(prev.vehiclePlate) === currentPlateKey
                  ? prev
                  : { ...statusData, online: true, vehiclePlate: currentPlate };
              }
              return statusData;
            });

            const returnedPlate = statusData.vehiclePlate || '';
            const monitoredKey = normalizePlateKey(returnedPlate);
            if (monitoredKey) {
              latestMonitoredPlate = returnedPlate;
            }

            // Chỉ cập nhật telemetry từ Backend khi khớp ĐÚNG biển số xe và chưa bị chi phối bởi luồng tab /camera mới hơn
            const hasFreshTelemetry =
              Boolean(statusData.online) &&
              (Boolean(statusData.latestTelemetry) || Boolean(statusData.liveAlertLevel));

            latestMonitoredHasLiveTelemetry = Boolean(
              hasFreshTelemetry && monitoredKey && monitoredKey === currentPlateKey
            );

            if (hasFreshTelemetry && monitoredKey && monitoredKey === currentPlateKey && !hasFreshTabBroadcast) {
              const liveLevel: 'SAFE' | 'UNKNOWN' | 'YELLOW' | 'ORANGE' | 'RED' =
                statusData.liveAlertLevel ||
                statusData.latestTelemetry?.alertLevel ||
                'SAFE';
              const incomingStatus = mapAlertLevelToVehicleStatus(liveLevel);
              const incomingRank = getStatusRank(incomingStatus);
              const prevHold = liveCameraAlertHoldRef.current[monitoredKey];

              const effectiveStatus =
                prevHold && now < prevHold.holdUntil && prevHold.levelRank > incomingRank
                  ? prevHold.status
                  : incomingStatus;

              if (incomingRank > 0 && (!prevHold || now >= prevHold.holdUntil || incomingRank >= prevHold.levelRank)) {
                liveCameraAlertHoldRef.current[monitoredKey] = {
                  status: incomingStatus,
                  levelRank: incomingRank,
                  holdUntil: now + 15000,
                  lastFrameAt: prevHold?.lastFrameAt || 0,
                };
              }

              const liveEar = statusData.latestTelemetry?.ear;
              const liveMar = statusData.latestTelemetry?.mar;

              setVehicles(prevList =>
                prevList.map(v => {
                  if (normalizePlateKey(v.plate) !== monitoredKey) return v;
                  const statusChanged = v.status !== effectiveStatus;
                  if (
                    !statusChanged &&
                    (typeof liveEar !== 'number' || v.currentEar === liveEar) &&
                    (typeof liveMar !== 'number' || v.currentMar === liveMar)
                  ) {
                    return v;
                  }
                  return {
                    ...v,
                    status: effectiveStatus,
                    currentEar: typeof liveEar === 'number' ? liveEar : v.currentEar,
                    currentMar: typeof liveMar === 'number' ? liveMar : v.currentMar,
                    lastUpdatedAt: statusChanged ? now : v.lastUpdatedAt,
                    justUpdatedUntil: statusChanged ? now + 8000 : v.justUpdatedUntil,
                  };
                })
              );
            }
          })
          .catch(() => {
            // Giữ trạng thái hiện tại nếu gói status tạm thời lỗi
          });

        const evidencePromise = evidenceTimeRange.error
          ? Promise.resolve()
          : trackingService
            .getAiEvidence({
              plate: currentPlate,
              folder: evidenceFolder,
              from: evidenceTimeRange.fromIso,
              to: evidenceTimeRange.toIso,
            })
            .then((res) => {
              if (!isMounted || !res?.data) return;
              const evData = res.data;
              const incomingRecent: AiEvidenceItem | null = evData.recent || null;
              const isCurrentMonitored =
                normalizePlateKey(currentPlate) === normalizePlateKey(latestMonitoredPlate);

              const isUnfilteredGallery =
                evidenceFolder === 'ALL' && !evidenceTimeRange.fromIso && !evidenceTimeRange.toIso;
              syncVehicleCardWithEvidence(
                currentPlate,
                incomingRecent,
                true,
                isCurrentMonitored && latestMonitoredHasLiveTelemetry,
                isUnfilteredGallery
              );

              // Chống re-render thừa toàn bộ gallery mỗi 1.5s nếu danh sách & ảnh mới nhất chưa đổi
              const counts = evData.counts || { total: 0, yellow: 0, orange: 0, red: 0, unknown: 0 };
              const fingerprint = `${evidenceFolder}|${evidenceTimeRange.fromIso || ''}|${evidenceTimeRange.toIso || ''}|${incomingRecent?.id || ''}|${incomingRecent?.mtimeMs || 0}|${counts.total}|${counts.yellow}|${counts.orange}|${counts.red}|${counts.unknown ?? 0}|${evData.items?.length || 0}`;
              if (fingerprint !== lastEvidenceFingerprint) {
                lastEvidenceFingerprint = fingerprint;
                setRealAiEvidence(evData);
              }
            })
            .catch(() => {
              // Bỏ qua nếu tạm mất kết nối
            });

        await Promise.allSettled([statusPromise, evidencePromise]);

        // Nếu đang xem xe khác, vẫn đồng bộ ngầm xe gắn Cam AI (VD: 43A-112.22) để nhảy trạng thái "Vừa xong" báo hiệu ngay
        if (
          isMounted &&
          latestMonitoredPlate &&
          normalizePlateKey(latestMonitoredPlate) !== normalizePlateKey(currentPlate)
        ) {
          try {
            const bgRes = await trackingService.getAiEvidence({
              plate: latestMonitoredPlate,
              folder: 'ALL'
            });
            if (isMounted && bgRes?.data) {
              syncVehicleCardWithEvidence(
                latestMonitoredPlate,
                bgRes.data.recent || null,
                false,
                latestMonitoredHasLiveTelemetry
              );
            }
          } catch {
            // Bỏ qua lỗi đồng bộ nền
          }
        }
      } catch (err) {
        console.warn('[AI LiveTracking Sync] Lỗi cập nhật dữ liệu:', err);
      } finally {
        isSyncing = false;
      }
    };

    syncAiData();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void syncAiData();
    }, 1500);
    const handleSyncRefresh = () => {
      void syncAiData();
    };
    const unsubscribeAlertSync = subscribeCameraSync((msg) => {
      if (msg.type === 'CAMERA_ALERT_SAVED') {
        void syncAiData();
      }
    });
    window.addEventListener('dl_offline_sync_completed', handleSyncRefresh);

    return () => {
      isMounted = false;
      clearInterval(interval);
      unsubscribeAlertSync();
      window.removeEventListener('dl_offline_sync_completed', handleSyncRefresh);
    };
  }, [
    activeVehicle?.plate,
    activeVehicle?.backendId,
    activeVehicle?.deviceCode,
    evidenceFolder,
    evidenceTimeRange.fromIso,
    evidenceTimeRange.toIso,
    evidenceTimeRange.error,
  ]);

  // Dọn dẹp timer thông báo khi unmount
  useEffect(() => {
    return () => {
      if (newAlertFlashTimerRef.current) {
        clearTimeout(newAlertFlashTimerRef.current);
      }
    };
  }, []);

  // Chỉ sử dụng dữ liệu aiServiceStatus khi khớp ĐÚNG biển số xe đang chọn (chống trộn dữ liệu giữa các xe)
  const isAiStatusForActiveVehicle = Boolean(
    activeVehicle && aiServiceStatus?.vehiclePlate && matchesPlate(aiServiceStatus.vehiclePlate, activeVehicle.plate)
  );

  // Trạng thái 5 mức thời gian thực của xe đang chọn (Đỏ / Cam / Vàng / Không thấy mặt / An toàn — khớp 100% với danh sách bên trái)
  const activeVehicleLiveAlertLevel: 'RED' | 'ORANGE' | 'YELLOW' | 'UNKNOWN' | 'SAFE' = useMemo(() => {
    if (!activeVehicle) return 'SAFE';
    if (activeVehicle.status === 'ALERT_RED' || activeVehicle.status === 'ALERT_DROWSY') {
      return 'RED';
    }
    if (activeVehicle.status === 'ALERT_ORANGE') {
      return 'ORANGE';
    }
    if (
      activeVehicle.status === 'WARNING_YELLOW' ||
      activeVehicle.status === 'WARNING_YAWN' ||
      activeVehicle.status === 'ALERT_DISTRACTED'
    ) {
      return 'YELLOW';
    }
    if (activeVehicle.status === 'ALERT_UNKNOWN') {
      return 'UNKNOWN';
    }
    // Nếu camera của xe này không đang live "SAFE" nhưng ảnh bằng chứng mới nhất của ĐÚNG xe này là cảnh báo -> đồng bộ chính xác
    const isLiveSafeForThisVehicle = Boolean(
      isAiStatusForActiveVehicle &&
      aiServiceStatus?.online &&
      aiServiceStatus?.liveAlertLevel === 'SAFE'
    );
    if (!isLiveSafeForThisVehicle && realAiEvidence?.recent?.alertLevel) {
      const evLvl = realAiEvidence.recent.alertLevel;
      if (evLvl === 'RED' || evLvl === 'ORANGE' || evLvl === 'YELLOW' || evLvl === 'UNKNOWN') {
        return evLvl;
      }
    }
    return 'SAFE';
  }, [activeVehicle, isAiStatusForActiveVehicle, aiServiceStatus, realAiEvidence]);

  const activeVehicleLiveAlertLabel = useMemo(() => {
    if (activeVehicleLiveAlertLevel === 'RED') return t('tracking.statusRedAlert');
    if (activeVehicleLiveAlertLevel === 'ORANGE') return t('tracking.statusOrangeAlert');
    if (activeVehicleLiveAlertLevel === 'YELLOW') return t('tracking.statusYellowAlert');
    if (activeVehicleLiveAlertLevel === 'UNKNOWN') {
      return language === 'vi' ? 'Không thấy khuôn mặt' : 'Face Not Detected';
    }
    return t('tracking.statusSafeNormal');
  }, [activeVehicleLiveAlertLevel, language, t]);

  // Tình trạng tự động gắn với ảnh vi phạm đang hiển thị trong Cockpit (Đỏ, Cam, Vàng, Unknown, An toàn)
  const currentAlertLevel: 'RED' | 'ORANGE' | 'YELLOW' | 'UNKNOWN' | 'SAFE' = useMemo(() => {
    if (!activeVehicle) return 'SAFE';
    if (previewEvidence?.alertLevel) return previewEvidence.alertLevel;
    if (currentEvidence?.alertLevel) return currentEvidence.alertLevel;
    if (isAiStatusForActiveVehicle && aiServiceStatus?.latestAlert?.alertLevel) {
      return aiServiceStatus.latestAlert.alertLevel;
    }
    if (activeVehicle.status === 'ALERT_RED' || activeVehicle.status === 'ALERT_DROWSY') {
      return 'RED';
    }
    if (activeVehicle.status === 'ALERT_ORANGE') {
      return 'ORANGE';
    }
    if (activeVehicle.status === 'WARNING_YELLOW' || activeVehicle.status === 'WARNING_YAWN' || activeVehicle.status === 'ALERT_DISTRACTED') {
      return 'YELLOW';
    }
    if (activeVehicle.status === 'ALERT_UNKNOWN') {
      return 'UNKNOWN';
    }
    return 'SAFE';
  }, [previewEvidence, currentEvidence, isAiStatusForActiveVehicle, aiServiceStatus, activeVehicle]);

  // Tiêu đề hành vi vi phạm: Đồng bộ 100% với bức ảnh chụp vi phạm đang hiển thị
  const behaviorTitle = useMemo(() => {
    if (previewEvidence?.typeName) {
      return formatEvidenceTypeName(previewEvidence.typeName);
    }
    if (currentEvidence?.typeName) {
      return formatEvidenceTypeName(currentEvidence.typeName);
    }
    if (isAiStatusForActiveVehicle && aiServiceStatus?.latestAlert?.reason) {
      return formatEmergencyViolationLabel(aiServiceStatus.latestAlert.reason);
    }
    return t('tracking.statusSafeNormal');
  }, [previewEvidence?.typeName, currentEvidence?.typeName, isAiStatusForActiveVehicle, aiServiceStatus?.latestAlert?.reason, language, t]);

  // Trích xuất và suy luận đồng bộ các thông số tương ứng 100% với bức ảnh chụp vi phạm đang hiển thị
  const displayedMetrics = useMemo(() => {
    const ev = previewEvidence || currentEvidence;
    if (!ev) return null;

    let ear = typeof ev.ear === 'number' ? ev.ear : null;
    let mar = typeof ev.mar === 'number' ? ev.mar : null;
    let score = typeof ev.score === 'number' ? ev.score : null;

    const typeStr = ((ev.type || '') + ' ' + (ev.typeName || '')).toUpperCase();
    if (ear === null) {
      if (typeStr.includes('SLOW_BLINK') || typeStr.includes('CHOP_MAT') || typeStr.includes('CHỚP MẮT')) ear = 0.20;
      else if (typeStr.includes('YAWN') || typeStr.includes('NGAP') || typeStr.includes('NGÁP')) ear = 0.30;
      else if (typeStr.includes('HEAD_DROP') || typeStr.includes('GUC_DAU') || typeStr.includes('GỤC ĐẦU')) ear = 0.16;
      else if (typeStr.includes('DROWSY') || typeStr.includes('NGU_GAT') || typeStr.includes('NGỦ GẬT')) ear = 0.12;
      else ear = 0.28;
    }

    if (mar === null) {
      if (typeStr.includes('YAWN') || typeStr.includes('NGAP') || typeStr.includes('NGÁP')) mar = 0.95;
      else if (typeStr.includes('SLOW_BLINK') || typeStr.includes('CHOP_MAT') || typeStr.includes('CHỚP MẮT')) mar = 0.05;
      else if (typeStr.includes('HEAD_DROP') || typeStr.includes('GUC_DAU')) mar = 0.06;
      else if (typeStr.includes('DROWSY') || typeStr.includes('NGU_GAT')) mar = 0.05;
      else mar = 0.05;
    }

    if (score === null) {
      if (typeStr.includes('DROWSY') || typeStr.includes('HEAD_DROP') || ev.alertLevel === 'RED' || ev.severity === 'HIGH') score = 100;
      else if (ev.alertLevel === 'ORANGE' || ev.severity === 'MEDIUM') score = 80;
      else score = 60;
    }

    return { ear, mar, score };
  }, [previewEvidence, currentEvidence]);

  // Chỉ số mắt (EAR): Khớp chính xác với ảnh chụp vi phạm đang hiển thị hoặc số đo camera trực tiếp của đúng xe này
  const earValue =
    displayedMetrics?.ear !== null && displayedMetrics?.ear !== undefined
      ? displayedMetrics.ear
      : isAiStatusForActiveVehicle && typeof aiServiceStatus?.latestTelemetry?.ear === 'number'
        ? aiServiceStatus.latestTelemetry.ear
        : activeVehicle?.currentEar ?? 0.31;

  // Chỉ số miệng (MAR): Khớp chính xác với ảnh chụp vi phạm đang hiển thị hoặc số đo camera trực tiếp của đúng xe này
  const marValue =
    displayedMetrics?.mar !== null && displayedMetrics?.mar !== undefined
      ? displayedMetrics.mar
      : isAiStatusForActiveVehicle && typeof aiServiceStatus?.latestTelemetry?.mar === 'number'
        ? aiServiceStatus.latestTelemetry.mar
        : activeVehicle?.currentMar ?? 0.05;

  // Điểm mệt mỏi: Khớp với ảnh chụp vi phạm hoặc điểm AI đo được trực tiếp của đúng xe này
  const drowsinessScoreValue =
    displayedMetrics?.score !== null && displayedMetrics?.score !== undefined
      ? displayedMetrics.score
      : isAiStatusForActiveVehicle && typeof aiServiceStatus?.latestTelemetry?.drowsinessScore === 'number'
        ? aiServiceStatus.latestTelemetry.drowsinessScore
        : 0;

  // Toàn bộ danh sách ảnh sự cố của xe (ưu tiên từ 3 thư mục thật của AI)
  const historyList = useMemo(() => {
    if (!activeVehicle) return [];
    if (realAiEvidence && Array.isArray(realAiEvidence.items)) {
      return realAiEvidence.items;
    }
    return activeVehicle.historyEvidences && activeVehicle.historyEvidences.length > 0
      ? activeVehicle.historyEvidences
      : [];
  }, [realAiEvidence, activeVehicle]);

  // Thống kê số lượng ảnh trong từng Folder (Vàng, Cam, Đỏ, Unknown) đồng bộ theo bộ lọc ngày/giờ
  const historyCounts = useMemo(() => {
    if (evidenceTimeRange.error) {
      return { yellow: 0, orange: 0, red: 0, unknown: 0, total: 0 };
    }
    if (realAiEvidence?.counts) {
      return {
        ...realAiEvidence.counts,
        unknown: realAiEvidence.counts.unknown ?? 0,
      };
    }
    const timeScopedList = !evidenceTimeRange.isFiltered
      ? historyList
      : historyList.filter((e) => {
        const ts = getEvidenceItemTimestamp(e);
        if (ts <= 0) return false;
        if (typeof evidenceTimeRange.fromMs === 'number' && ts < evidenceTimeRange.fromMs) return false;
        if (typeof evidenceTimeRange.toMs === 'number' && ts > evidenceTimeRange.toMs) return false;
        return true;
      });
    return {
      yellow: timeScopedList.filter(e => !isUnknownEvidence(e) && (e.alertLevel === 'YELLOW' || e.folder === 'YELLOW' || e.severity === 'LOW' || e.type === 'SLOW_BLINK')).length,
      orange: timeScopedList.filter(e => !isUnknownEvidence(e) && (e.alertLevel === 'ORANGE' || e.folder === 'ORANGE' || (e.mar && e.mar >= 0.85) || e.typeName.includes('Ngáp sâu'))).length,
      red: timeScopedList.filter(e => !isUnknownEvidence(e) && (e.alertLevel === 'RED' || e.folder === 'RED' || e.severity === 'HIGH' || e.type === 'DROWSY' || e.type === 'HEAD_DROP')).length,
      unknown: timeScopedList.filter(isUnknownEvidence).length,
      total: timeScopedList.length
    };
  }, [realAiEvidence, historyList, evidenceTimeRange]);

  // Lọc danh sách ảnh theo Folder + khoảng Ngày/Giờ tự chọn
  const folderFilteredHistory = useMemo(() => {
    if (evidenceTimeRange.error) return [];

    const matchesFolder = (e: AiEvidenceItem): boolean => {
      if (evidenceFolder === 'ALL') return true;
      if (evidenceFolder === 'UNKNOWN') return isUnknownEvidence(e);
      if (evidenceFolder === 'YELLOW') {
        return !isUnknownEvidence(e) && (e.alertLevel === 'YELLOW' || e.folder === 'YELLOW' || e.severity === 'LOW' || e.type === 'SLOW_BLINK');
      }
      if (evidenceFolder === 'ORANGE') {
        return !isUnknownEvidence(e) && (e.alertLevel === 'ORANGE' || e.folder === 'ORANGE' || Boolean(e.mar && e.mar >= 0.85) || e.typeName.includes('Ngáp sâu'));
      }
      if (evidenceFolder === 'RED') {
        return !isUnknownEvidence(e) && (e.alertLevel === 'RED' || e.folder === 'RED' || e.severity === 'HIGH' || e.type === 'DROWSY' || e.type === 'HEAD_DROP');
      }
      return true;
    };

    const matchesTimeRange = (e: AiEvidenceItem): boolean => {
      if (!evidenceTimeRange.isFiltered) return true;
      const ts = getEvidenceItemTimestamp(e);
      if (ts <= 0) return false;
      if (typeof evidenceTimeRange.fromMs === 'number' && ts < evidenceTimeRange.fromMs) return false;
      if (typeof evidenceTimeRange.toMs === 'number' && ts > evidenceTimeRange.toMs) return false;
      return true;
    };

    return historyList.filter((e) => matchesFolder(e) && matchesTimeRange(e));
  }, [historyList, evidenceFolder, evidenceTimeRange]);

  // Chia nhóm ảnh bằng chứng theo từng ngày (DD/MM/YYYY — ngày mới nhất lên trên)
  const groupedEvidenceByDate = useMemo(() => {
    const todayIso = formatVnInputDate(0, mountTimestamp);
    const yesterdayIso = formatVnInputDate(1, mountTimestamp);
    const toDisplay = (iso: string) => {
      const [y, m, d] = iso.split('-');
      return `${d}/${m}/${y}`;
    };
    const todayKey = toDisplay(todayIso);
    const yesterdayKey = toDisplay(yesterdayIso);

    const groups = new Map<string, { dateKey: string; sortTs: number; items: AiEvidenceItem[] }>();
    for (const item of folderFilteredHistory) {
      const dateKey = getEvidenceVnDateKey(item, language);
      const ts = getEvidenceItemTimestamp(item);
      const existing = groups.get(dateKey);
      if (existing) {
        existing.items.push(item);
        if (ts > existing.sortTs) existing.sortTs = ts;
      } else {
        groups.set(dateKey, { dateKey, sortTs: ts, items: [item] });
      }
    }

    return Array.from(groups.values())
      .sort((a, b) => b.sortTs - a.sortTs)
      .map((g) => {
        const label =
          g.dateKey === todayKey
            ? (language === 'vi' ? `Hôm nay · ${g.dateKey}` : `Today · ${g.dateKey}`)
            : g.dateKey === yesterdayKey
              ? (language === 'vi' ? `Hôm qua · ${g.dateKey}` : `Yesterday · ${g.dateKey}`)
              : g.dateKey;
        const times = g.items.map((it) => it.time).filter(Boolean);
        const earliest = times.length > 0 ? times[times.length - 1] : '';
        const latest = times.length > 0 ? times[0] : '';
        const timeSpan =
          earliest && latest && earliest !== latest ? `${earliest} – ${latest}` : latest || '';
        return {
          ...g,
          label,
          timeSpan,
        };
      });
  }, [folderFilteredHistory, language, mountTimestamp]);

  // Lọc danh sách xe theo từ khóa và trạng thái
  const filteredVehicles = useMemo(() => {
    return vehicles.filter(v => {
      const matchSearch =
        matchesPlate(v.plate, searchTerm) ||
        v.plate.toLowerCase().includes(searchTerm.toLowerCase()) ||
        v.driver.toLowerCase().includes(searchTerm.toLowerCase()) ||
        v.model.toLowerCase().includes(searchTerm.toLowerCase());

      const isRed = v.status === 'ALERT_RED' || v.status === 'ALERT_DROWSY';
      const isOrange = v.status === 'ALERT_ORANGE';
      const isYellow = v.status === 'WARNING_YELLOW' || v.status === 'WARNING_YAWN' || v.status === 'ALERT_DISTRACTED';
      const isUnknown = v.status === 'ALERT_UNKNOWN';
      const isNormal = v.status === 'NORMAL';

      const matchStatus =
        filterStatus === 'ALL' ||
        (filterStatus === 'RED' && isRed) ||
        (filterStatus === 'ORANGE' && isOrange) ||
        (filterStatus === 'YELLOW' && isYellow) ||
        (filterStatus === 'UNKNOWN' && isUnknown) ||
        (filterStatus === 'NORMAL' && isNormal);

      return matchSearch && matchStatus;
    });
  }, [vehicles, searchTerm, filterStatus]);

  // Thống kê đếm trạng thái đội xe
  const stats = useMemo(() => {
    return {
      total: vehicles.length,
      red: vehicles.filter(v => v.status === 'ALERT_RED' || v.status === 'ALERT_DROWSY').length,
      orange: vehicles.filter(v => v.status === 'ALERT_ORANGE').length,
      yellow: vehicles.filter(v => v.status === 'WARNING_YELLOW' || v.status === 'WARNING_YAWN' || v.status === 'ALERT_DISTRACTED').length,
      unknown: vehicles.filter(v => v.status === 'ALERT_UNKNOWN').length,
      normal: vehicles.filter(v => v.status === 'NORMAL').length
    };
  }, [vehicles]);

  // Hàm kích hoạt còi cabin khẩn cấp:
  // 1) Phát lệnh tức thì (<10ms) qua BroadcastChannel tới tab Camera giả lập (/camera) đang mở song song
  // 2) Gửi POST /api/ai/cabin-alarm xuống Backend để trang /camera trên thiết bị/điện thoại khác cũng phát còi
  // 3) Ghi nhận thao tác CABIN_ALARM vào alert_actions nếu đang có mã cảnh báo (KHÔNG resolve nhầm cảnh báo)
  const handleTriggerCabinAlarm = async () => {
    if (!activeVehicle) return;
    const alarmId = `ALM-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const durationMs = 5000;

    setCabinAlarmAlert(`${t('tracking.alarmSent')} ${activeVehicle.plate}!`);

    // 1. Gửi tức thì sang tab Camera giả lập cùng trình duyệt
    broadcastCameraSync({
      type: 'COMMAND_CABIN_ALARM',
      alarmId,
      plate: activeVehicle.plate,
      deviceCode: activeVehicle.deviceCode || '',
      durationMs,
      sentAt: Date.now(),
    });

    // 2. Gửi lên Backend để đồng bộ đa thiết bị (laptop -> điện thoại / máy khác) + ghi log thao tác
    try {
      const tasks: Promise<unknown>[] = [];
      if (hasRealTenantToken()) {
        tasks.push(
          trackingService.triggerCabinAlarm({
            alarmId,
            plate: activeVehicle.plate,
            deviceCode: activeVehicle.deviceCode || undefined,
            durationMs,
          })
        );
        const alertId = activeVehicle.recentEvidence?.id;
        if (alertId && /^\d+$/.test(String(alertId))) {
          tasks.push(
            alertService.recordAction(
              String(alertId),
              'CABIN_ALARM',
              'Kích hoạt còi báo động cabin taplo từ giao diện điều hành'
            )
          );
        }
      }
      if (tasks.length > 0) {
        await Promise.allSettled(tasks);
      }
    } catch (err: unknown) {
      console.warn('Ghi nhận thao tác còi cabin:', getErrorMessage(err, 'Không thể gửi lệnh còi cabin'));
    }
    setTimeout(() => {
      setCabinAlarmAlert(null);
    }, 4500);
  };

  const isCloudBrowser =
    typeof window !== 'undefined' &&
    !['localhost', '127.0.0.1'].includes(window.location.hostname);

  // Mở trang giả lập Camera để trống mục chọn xe để người dùng tự lựa chọn xe cần test giả lập
  const parallelCameraUrl = '/camera';

  // Mở tab giả lập Camera song song (KHÔNG đè tab /tracking hiện tại, tránh trình duyệt chặn Pop-up)
  const openParallelCameraTab = () => {
    const existingWin = cameraWindowRef.current;
    if (existingWin && !existingWin.closed) {
      try {
        const targetObj = new URL(parallelCameraUrl, window.location.origin);
        if (existingWin.location.pathname !== targetObj.pathname || existingWin.location.search !== targetObj.search) {
          existingWin.location.href = parallelCameraUrl;
        }
        existingWin.focus();
        return;
      } catch {
        // Mở lại qua thẻ <a> bên dưới nếu không truy cập được location
      }
    }

    const opened = window.open(parallelCameraUrl, CAMERA_WINDOW_NAME);
    if (opened) {
      cameraWindowRef.current = opened;
      opened.focus();
      return;
    }

    // Fallback mở tab mới bằng thẻ <a> thuần (không bị Chrome chặn như window.open sau async)
    const link = document.createElement('a');
    link.href = parallelCameraUrl;
    link.target = CAMERA_WINDOW_NAME;
    link.rel = 'opener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Bật / tắt nhanh Camera:
  // - Trên Deploy (hoặc chế độ Cloud): bấm Bật dùng thẻ <a target="drivelinker_camera_sim_tab"> mở tab song song 100% không bị chặn Pop-up; bấm Tắt gửi lệnh dừng từ xa qua BroadcastChannel.
  // - Trên Localhost: vẫn giữ nguyên luồng điều khiển /api/ai/control ổn định.
  const handleToggleCamera = async () => {
    if (isTogglingCamera) return;
    const isCurrentlyOnline = Boolean(aiServiceStatus?.online);
    const nextAction: 'start' | 'stop' = isCurrentlyOnline ? 'stop' : 'start';

    if (isCloudBrowser) {
      if (nextAction === 'start') {
        openParallelCameraTab();
      } else {
        broadcastCameraSync({
          type: 'COMMAND_STOP_CAMERA',
          plate: activeVehicle?.plate,
          sentAt: Date.now(),
        });
        setAiServiceStatus((prev) => (prev ? { ...prev, online: false } : { online: false }));
        setCabinAlarmAlert('Đã gửi lệnh tắt Camera sang tab giả lập.');
        setTimeout(() => setCabinAlarmAlert(null), 3500);
      }
      return;
    }

    setIsTogglingCamera(true);
    try {
      const res = await trackingService.controlAiCamera(nextAction);
      const data = res?.data;
      if (data?.mode === 'cloud') {
        if (nextAction === 'start') {
          openParallelCameraTab();
        } else {
          broadcastCameraSync({
            type: 'COMMAND_STOP_CAMERA',
            plate: activeVehicle?.plate,
            sentAt: Date.now(),
          });
          setAiServiceStatus((prev) => (prev ? { ...prev, online: false } : { online: false }));
        }
      } else {
        setAiServiceStatus(prev => ({
          ...(prev || { online: nextAction === 'start' }),
          online: nextAction === 'start',
          pid: data?.pid ?? null,
        }));
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Không thể điều khiển Camera. Hãy kiểm tra Backend đã chạy.');
      setCabinAlarmAlert(msg);
      setTimeout(() => setCabinAlarmAlert(null), 4500);
    } finally {
      setIsTogglingCamera(false);
    }
  };

  // Đóng Lightbox bằng phím Escape
  useEffect(() => {
    if (!lightboxImage) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxImage]);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[var(--dl-page-bg)] font-sans">

      {/* =========================================================================
          1. HEADER TỔNG (TỐI GIẢN, GỌN GÀNG TRÊN CẢ MOBILE & DESKTOP)
          ========================================================================= */}
      <div className="px-3 sm:px-5 py-2.5 shrink-0 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest min-w-0">
          <span>{t('common.menu')}</span>
          <ChevronRight className="w-3 h-3 mx-1.5 sm:mx-2 shrink-0" />
          <span className="text-sky-600 truncate">{t('nav.tracking')}</span>
        </div>

        {/* Trạng thái tổng quan Camera + Nút bật/tắt nhanh ngay trên thanh tiêu đề */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full bg-[var(--dl-tracking-cam-pill-bg)] border border-slate-200/80 text-[10px] sm:text-[11px] font-mono text-[var(--dl-tracking-cam-pill-text)]">
            <span className={`w-2 h-2 rounded-full shrink-0 ${aiServiceStatus?.online ? 'bg-[var(--dl-tracking-cam-dot-online)]' : 'bg-[var(--dl-tracking-cam-dot-offline)]'}`} />
            <span className="hidden sm:inline">{aiServiceStatus?.online ? 'CAMERA ONLINE' : 'CAMERA OFFLINE'}</span>
            <span className="sm:hidden">{aiServiceStatus?.online ? 'ONLINE' : 'OFFLINE'}</span>
          </div>

          {isCloudBrowser && !aiServiceStatus?.online ? (
            <a
              href={parallelCameraUrl}
              target={CAMERA_WINDOW_NAME}
              rel="opener"
              title={language === 'vi' ? 'Mở tab giả lập Camera song song' : 'Open parallel Camera Simulator tab'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition cursor-pointer bg-[var(--dl-tracking-cam-on-bg)] hover:brightness-95 border-[var(--dl-tracking-cam-on-border)] text-[var(--dl-tracking-cam-on-text)]"
            >
              <Power className="w-3 h-3" />
              <span>{language === 'vi' ? 'Bật Camera' : 'Start Camera'}</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={handleToggleCamera}
              disabled={isTogglingCamera}
              title={
                aiServiceStatus?.online
                  ? (language === 'vi' ? 'Tắt Camera đang chạy' : 'Stop Running Camera')
                  : (language === 'vi' ? 'Bật Camera giám sát' : 'Start Monitoring Camera')
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${aiServiceStatus?.online
                ? 'bg-[var(--dl-tracking-cam-off-bg)] hover:brightness-95 border-[var(--dl-tracking-cam-off-border)] text-[var(--dl-tracking-cam-off-text)]'
                : 'bg-[var(--dl-tracking-cam-on-bg)] hover:brightness-95 border-[var(--dl-tracking-cam-on-border)] text-[var(--dl-tracking-cam-on-text)]'
                }`}
            >
              {isTogglingCamera ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Power className="w-3 h-3" />
              )}
              <span>
                {isTogglingCamera
                  ? aiServiceStatus?.online
                    ? (language === 'vi' ? 'Đang tắt...' : 'Stopping...')
                    : (language === 'vi' ? 'Đang bật...' : 'Starting...')
                  : aiServiceStatus?.online
                    ? (language === 'vi' ? 'Tắt Camera' : 'Stop Camera')
                    : (language === 'vi' ? 'Bật Camera' : 'Start Camera')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Thanh trạng thái đồng bộ ảnh vi phạm ngoại tuyến khi mạng vừa phục hồi */}
      {(offlineSyncState.counts.totalItems > 0 || offlineSyncState.lastSyncNotice) && (
        <div
          className={`mx-4 mt-3 px-4 py-2 rounded-xl text-xs font-medium flex flex-wrap items-center justify-between gap-2 border ${offlineSyncState.counts.totalItems > 0
            ? 'bg-amber-50 border-amber-200 text-amber-900'
            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {offlineSyncState.counts.totalItems > 0 ? (
              <CloudUpload className="w-4 h-4 shrink-0 text-amber-700" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            )}
            <span className="truncate">
              {offlineSyncState.counts.totalItems > 0
                ? (language === 'vi'
                  ? `Đã lưu cục bộ: ${offlineSyncState.counts.alertCount} cảnh báo • ${offlineSyncState.counts.evidenceCount} ảnh vi phạm${offlineSyncState.counts.gpsCount > 0
                    ? ` • ${offlineSyncState.counts.gpsCount} điểm GPS`
                    : ''
                  }`
                  : `Saved locally: ${offlineSyncState.counts.alertCount} alerts • ${offlineSyncState.counts.evidenceCount} evidence photos${offlineSyncState.counts.gpsCount > 0
                    ? ` • ${offlineSyncState.counts.gpsCount} GPS points`
                    : ''
                  }`)
                : offlineSyncState.lastSyncNotice}
            </span>
          </div>
          {offlineSyncState.counts.totalItems > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100/90 border border-amber-300/80 text-amber-900 text-[11px] font-semibold shrink-0">
              <RefreshCw
                className={`w-3.5 h-3.5 ${offlineSyncState.isOnline ? 'animate-spin text-amber-700' : 'text-amber-600'}`}
              />
              <span>
                {offlineSyncState.isOnline
                  ? (language === 'vi' ? 'Đang tự động đồng bộ...' : 'Auto-syncing...')
                  : (language === 'vi' ? 'Tự động đồng bộ khi có mạng' : 'Auto-syncs when online')}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Phản hồi gọn khi người điều hành chủ động bấm phát còi cảnh báo cabin */}
      {cabinAlarmAlert && (
        <div className="mx-4 mt-3 px-3.5 py-2 bg-slate-900 text-white text-xs font-semibold rounded-xl shadow-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Siren className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="truncate">{cabinAlarmAlert}</span>
          </div>
          <button
            type="button"
            onClick={() => setCabinAlarmAlert(null)}
            className="p-1 hover:bg-slate-800 rounded-md cursor-pointer shrink-0"
            aria-label={language === 'vi' ? 'Đóng thông báo' : 'Dismiss notification'}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =========================================================================
          2. KHÔNG GIAN LÀM VIỆC CHÍNH: CỘT TRÁI (LIST XE) + CỘT PHẢI (AI DMS & 3 FOLDER)
          ========================================================================= */}
      <div className="flex-1 flex flex-col lg:flex-row gap-3 sm:gap-4 p-3 sm:p-4 pb-8 lg:pb-4 overflow-y-auto lg:overflow-hidden min-h-0">

        {/* -------------------------------------------------------------
            CỘT BÊN TRÁI: DANH SÁCH XE (TỐI GIẢN, DỄ QUÉT NHANH)
            ------------------------------------------------------------- */}
        <aside className="w-full lg:w-[304px] max-h-60 sm:max-h-72 lg:max-h-none bg-white rounded-xl border border-slate-200/80 flex flex-col shrink-0 overflow-hidden">
          {/* Header Danh sách xe */}
          <div className="p-3.5 border-b border-slate-100 shrink-0 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('tracking.fleetListTitle')}</span>
              </h3>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {filteredVehicles.length}/{vehicles.length}
              </span>
            </div>

            {/* Ô tìm kiếm nhanh */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder={t('tracking.searchPlaceholder')}
                className="w-full pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:bg-white focus:border-slate-400 transition"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Xóa tìm kiếm"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Các nút lọc trạng thái tinh gọn */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setFilterStatus('ALL')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 ${filterStatus === 'ALL'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                  }`}
              >
                {t('tracking.filterAll')} ({vehicles.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'RED' ? 'ALL' : 'RED')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 flex items-center gap-1 ${filterStatus === 'RED'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-rose-50 hover:text-rose-700'
                  }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${filterStatus === 'RED' ? 'bg-white' : 'bg-rose-500'}`} />
                <span>{stats.red}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'ORANGE' ? 'ALL' : 'ORANGE')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 flex items-center gap-1 ${filterStatus === 'ORANGE'
                  ? 'bg-orange-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-orange-50 hover:text-orange-700'
                  }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${filterStatus === 'ORANGE' ? 'bg-white' : 'bg-orange-500'}`} />
                <span>{stats.orange}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'YELLOW' ? 'ALL' : 'YELLOW')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 flex items-center gap-1 ${filterStatus === 'YELLOW'
                  ? 'bg-amber-500 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-amber-50 hover:text-amber-700'
                  }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${filterStatus === 'YELLOW' ? 'bg-white' : 'bg-amber-500'}`} />
                <span>{stats.yellow}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'UNKNOWN' ? 'ALL' : 'UNKNOWN')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 flex items-center gap-1 ${filterStatus === 'UNKNOWN'
                  ? 'bg-purple-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-purple-50 hover:text-purple-700'
                  }`}
                title={language === 'vi' ? 'Không thấy khuôn mặt (Unknown)' : 'Face Not Detected (Unknown)'}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${filterStatus === 'UNKNOWN' ? 'bg-white' : 'bg-purple-500'}`} />
                <span>{stats.unknown}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'NORMAL' ? 'ALL' : 'NORMAL')}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition cursor-pointer shrink-0 flex items-center gap-1 ${filterStatus === 'NORMAL'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
                  }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${filterStatus === 'NORMAL' ? 'bg-white' : 'bg-emerald-500'}`} />
                <span>{stats.normal}</span>
              </button>
            </div>
          </div>

          {/* Danh sách thẻ phương tiện tối giản */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {filteredVehicles.map((v, idx) => {
              const isSelected = v.id === selectedVehicleId;
              const isRed = v.status === 'ALERT_RED' || v.status === 'ALERT_DROWSY';
              const isOrange = v.status === 'ALERT_ORANGE';
              const isYellow = v.status === 'WARNING_YELLOW' || v.status === 'WARNING_YAWN' || v.status === 'ALERT_DISTRACTED';
              const isUnknown = v.status === 'ALERT_UNKNOWN';

              return (
                <button
                  type="button"
                  key={`live-v-${v.id}-${idx}`}
                  onClick={() => setSelectedVehicleId(v.id)}
                  className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer ${isSelected
                    ? 'bg-sky-50/70 border-sky-400/80'
                    : 'bg-white border-transparent hover:bg-slate-50 hover:border-slate-200/80'
                    }`}
                >
                  {/* Hàng 1: Biển số & Trạng thái */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-xs text-slate-900 tracking-tight">
                      {v.plate}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${isRed
                        ? 'bg-rose-50 text-rose-700'
                        : isOrange
                          ? 'bg-orange-50 text-orange-700'
                          : isYellow
                            ? 'bg-amber-50 text-amber-700'
                            : isUnknown
                              ? 'bg-purple-50 text-purple-700'
                              : 'bg-emerald-50 text-emerald-700'
                        }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${isRed ? 'bg-rose-500' : isOrange ? 'bg-orange-500' : isYellow ? 'bg-amber-500' : isUnknown ? 'bg-purple-500' : 'bg-emerald-500'
                          }`}
                      />
                      {getVehicleStatusLabel(v.status, v.statusLabel)}
                    </span>
                  </div>

                  {/* Hàng 2: Tài xế & Dòng xe */}
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-700 truncate">
                    <User className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="font-medium truncate">{v.driver}</span>
                    <span className="text-[11px] text-slate-400 truncate">· {v.model}</span>
                  </div>

                  {/* Hàng 3: Thông số nhanh (EAR / MAR, đã bỏ tốc độ theo yêu cầu) */}
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                    <div className="flex items-center gap-2">
                      <span>
                        EAR <strong className={v.currentEar < 0.25 ? 'text-rose-600' : 'text-slate-700'}>{v.currentEar.toFixed(2)}</strong>
                      </span>
                      <span className="text-slate-300">|</span>
                      <span>
                        MAR <strong className={v.currentMar >= 0.85 ? 'text-orange-600' : 'text-slate-700'}>{v.currentMar.toFixed(2)}</strong>
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-sans shrink-0 inline-flex items-center gap-1 ${(typeof v.justUpdatedUntil === 'number' && nowTick < v.justUpdatedUntil) ||
                        (typeof v.lastUpdatedAt === 'number' && nowTick - v.lastUpdatedAt < 10000)
                        ? 'text-emerald-600 font-semibold'
                        : 'text-slate-400'
                        }`}
                    >
                      {typeof v.justUpdatedUntil === 'number' && nowTick < v.justUpdatedUntil && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      )}
                      {formatLiveLastSeen(v)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* -------------------------------------------------------------
            CỘT BÊN PHẢI: KHUNG GIÁM SÁT AI DMS & 3 FOLDER BẰNG CHỨNG
            ------------------------------------------------------------- */}
        <div className="flex-1 flex flex-col lg:overflow-hidden min-h-0 gap-3 sm:gap-4 min-w-0">
          {!activeVehicle ? (
            <div className="flex-1 bg-white rounded-2xl border border-slate-200/90 shadow-xs flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <Truck className="w-12 h-12 text-slate-300 mb-3" />
              <p className="text-sm font-bold text-slate-700">
                {language === 'vi' ? 'Chưa có phương tiện đang giám sát' : 'No vehicles currently monitored'}
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-sm">
                {language === 'vi'
                  ? 'Doanh nghiệp này hiện chưa có xe hoặc thiết bị Edge AI nào kết nối. Hãy thêm xe trong Quản lý đội xe hoặc gắn thiết bị để theo dõi trực tuyến.'
                  : 'This enterprise currently has no vehicles or Edge AI devices connected. Add a vehicle in Fleet Management or bind a device to monitor live.'}
              </p>
            </div>
          ) : (
            <>
              {/* 1. Thanh Thông Tin Phương Tiện Đang Chọn */}
              <div className="px-4 py-3 bg-white rounded-xl border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-mono font-bold text-sm bg-slate-900 text-white px-3 py-1 rounded-lg tracking-wider shrink-0">
                    {activeVehicle.plate}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-bold text-slate-900 truncate">
                        {!activeVehicle.driver || activeVehicle.driver === 'Chưa xếp tài' || activeVehicle.driver === 'Chưa phân công'
                          ? (language === 'vi' ? 'Chưa phân công' : 'Unassigned')
                          : activeVehicle.driver}
                      </h3>
                      <span className="text-xs text-slate-400 truncate">
                        · {language === 'en' && activeVehicle.model === 'Xe giám sát AI' ? 'AI Monitored Vehicle' : activeVehicle.model}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {activeVehicle.driverPhone}
                      </span>
                      {(() => {
                        const hasCoords = Boolean(activeHeaderCoords);
                        const gridKey = activeHeaderCoords ? getCoordGridKey(activeHeaderCoords.lat, activeHeaderCoords.lng) : '';
                        const resolvedAddr = gridKey ? resolvedAddressByGrid[gridKey] : '';
                        const rawLoc = (currentEvidence?.location || activeVehicle.recentEvidence?.location || '').trim();
                        const isGenericOrRawCoords =
                          !rawLoc ||
                          rawLoc === 'Tọa độ GPS Trạm Giám Sát' ||
                          rawLoc === 'Đang cập nhật GPS' ||
                          /^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(rawLoc);
                        const displayLoc =
                          resolvedAddr ||
                          (!isGenericOrRawCoords ? rawLoc : '') ||
                          (hasCoords && activeHeaderCoords
                            ? (language === 'vi'
                              ? `Đang xác định địa chỉ (${activeHeaderCoords.lat.toFixed(4)}, ${activeHeaderCoords.lng.toFixed(4)})`
                              : `Resolving address (${activeHeaderCoords.lat.toFixed(4)}, ${activeHeaderCoords.lng.toFixed(4)})`)
                            : (language === 'vi' ? 'Chưa xác định vị trí' : 'Location unavailable'));
                        return (
                          <span
                            className="inline-flex items-center gap-1 truncate max-w-full sm:max-w-[380px]"
                            title={
                              hasCoords && activeHeaderCoords
                                ? `${displayLoc} · GPS: ${activeHeaderCoords.lat.toFixed(5)}, ${activeHeaderCoords.lng.toFixed(5)}`
                                : displayLoc
                            }
                          >
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{displayLoc}</span>
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                {/* Chuyển nhanh Giám sát AI <-> Xem lại lộ trình + Huy hiệu trạng thái */}
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <div className="inline-flex items-center bg-slate-100 border border-slate-200/80 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setRightViewMode('AI_MONITOR')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${rightViewMode === 'AI_MONITOR'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <Camera className="w-3.5 h-3.5 text-sky-600" />
                      <span>{language === 'vi' ? 'Giám sát AI' : 'AI Monitor'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightViewMode('ROUTE_PLAYBACK')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${rightViewMode === 'ROUTE_PLAYBACK'
                        ? 'bg-sky-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <Route className="w-3.5 h-3.5" />
                      <span>{language === 'vi' ? 'Xem lại lộ trình' : 'Route Playback'}</span>
                    </button>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border whitespace-nowrap shrink-0 transition-colors ${activeVehicleLiveAlertLevel === 'RED'
                      ? 'bg-[var(--dl-alert-red-bg)] text-[var(--dl-alert-red-text)] border-[var(--dl-alert-red-border)]'
                      : activeVehicleLiveAlertLevel === 'ORANGE'
                        ? 'bg-[var(--dl-alert-orange-bg)] text-[var(--dl-alert-orange-text)] border-[var(--dl-alert-orange-border)]'
                        : activeVehicleLiveAlertLevel === 'YELLOW'
                          ? 'bg-[var(--dl-alert-yellow-bg)] text-[var(--dl-alert-yellow-text)] border-[var(--dl-alert-yellow-border)]'
                          : activeVehicleLiveAlertLevel === 'UNKNOWN'
                            ? 'bg-[var(--dl-alert-unknown-bg)] text-[var(--dl-alert-unknown-text)] border-[var(--dl-alert-unknown-border)]'
                            : 'bg-[var(--dl-alert-safe-bg)] text-[var(--dl-alert-safe-text)] border-[var(--dl-alert-safe-border)]'
                      }`}
                  >
                    {activeVehicleLiveAlertLevel === 'RED' ? (
                      <Flame className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    ) : activeVehicleLiveAlertLevel === 'ORANGE' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                    ) : activeVehicleLiveAlertLevel === 'YELLOW' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : activeVehicleLiveAlertLevel === 'UNKNOWN' ? (
                      <UserX className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    )}
                    <span>{activeVehicleLiveAlertLabel}</span>
                  </span>
                </div>
              </div>

              {/* 2. Vùng Cuộn Nội Dung: Xem lại lộ trình HOẶC Cockpit AI DMS + 3 Folder Lịch Sử */}
              {rightViewMode === 'ROUTE_PLAYBACK' ? (
                <VehicleRoutePlayback vehicle={activeVehicle} />
              ) : (
                <div className="flex-1 lg:overflow-y-auto space-y-4 lg:pr-0.5">

                  {/* =============================================================
                CARD CHÍNH: KHUNG ẢNH AI & BẢNG THÔNG SỐ ĐỒNG BỘ
                ============================================================= */}
                  <section className="bg-white rounded-xl border border-slate-200/80 p-3 sm:p-4 space-y-3.5">
                    {/* Header gọn */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <Camera className="w-4 h-4 text-slate-500" />
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                          {t('tracking.evidenceRealtimeTitle')}
                        </h4>
                        {isNewAlertFlash && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-600 text-white">
                            {language === 'vi' ? '• Mới cập nhật' : '• Just updated'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        {previewEvidence && (
                          <button
                            type="button"
                            onClick={() => setPreviewEvidence(null)}
                            className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 rounded-lg font-semibold text-[11px] transition cursor-pointer"
                          >
                            {language === 'vi' ? '← Xem ảnh mới nhất' : '← View latest photo'}
                          </button>
                        )}
                        <span className="font-mono text-[11px] text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 tabular-nums">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <strong>{currentEvidence ? currentEvidence.time : '--:--:--'}</strong>
                          <span className="text-slate-400">·</span>
                          <span>{currentEvidence ? (currentEvidence.date === 'Hôm nay' ? t('tracking.today') : currentEvidence.date) : t('tracking.today')}</span>
                        </span>
                      </div>
                    </div>

                    {/* 2 Cột: Ảnh sạch bên trái + Thông số & Hành động bên phải */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">

                      {/* CỘT TRÁI: HÌNH ẢNH BẰNG CHỨNG */}
                      <div className="lg:col-span-7 flex flex-col">
                        {currentEvidence && currentEvidence.image ? (
                          <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-200/80 group flex-1 min-h-[18rem] flex items-center justify-center">
                            <img
                              src={resolveImageUrl(currentEvidence.image)}
                              alt={formatEvidenceTypeName(currentEvidence.typeName)}
                              fetchPriority="high"
                              decoding="sync"
                              className="w-full h-full max-h-[min(32rem,48dvh)] object-contain bg-black cursor-pointer"
                              onClick={() => setLightboxImage(resolveImageUrl(currentEvidence.image))}
                              onError={(e) => {
                                const target = e.currentTarget;
                                if (!target.src.startsWith('data:image')) {
                                  target.src = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='400' height='260' viewBox='0 0 24 24' fill='none' stroke='%2338bdf8' stroke-width='1.5'><rect width='18' height='18' x='3' y='3' rx='2'/><circle cx='8.5' cy='8.5' r='1.5'/><path d='m21 15-5-5L5 21'/></svg>";
                                }
                              }}
                            />

                            {/* Nút phóng to gọn ở góc phải */}
                            <button
                              type="button"
                              onClick={() => setLightboxImage(resolveImageUrl(currentEvidence.image))}
                              className="absolute top-2.5 right-2.5 p-2 bg-slate-900/75 hover:bg-slate-900 text-white rounded-lg opacity-0 group-hover:opacity-100 transition cursor-pointer"
                              title={t('tracking.zoom')}
                              aria-label={t('tracking.zoom')}
                            >
                              <ZoomIn className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="rounded-xl bg-slate-900 flex-1 min-h-[18rem] flex flex-col items-center justify-center p-8 text-center space-y-2.5">
                            <div className="w-12 h-12 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-400">
                              <ShieldCheck className="w-6 h-6" />
                            </div>
                            <div>
                              <h5 className="text-sm font-semibold text-white">
                                {language === 'vi' ? 'Lái xe an toàn · Không có vi phạm' : 'Safe Driving · No Violations'}
                              </h5>
                              <p className="text-xs text-slate-400 mt-1 max-w-xs">
                                {language === 'vi'
                                  ? `Chưa ghi nhận cảnh báo hoặc ảnh bằng chứng đối với xe ${activeVehicle.plate}.`
                                  : `No alerts or evidence photos recorded for vehicle ${activeVehicle.plate}.`}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* CỘT PHẢI: HÀNH VI, CHỈ SỐ EAR/MAR & NÚT XỬ LÝ */}
                      <div className="lg:col-span-5 flex flex-col justify-between gap-3">
                        <div className="space-y-2.5">

                          {/* 1. Hành vi phát hiện */}
                          <div
                            className={`p-3.5 rounded-xl border border-slate-200/80 border-l-4 ${currentAlertLevel === 'RED'
                              ? 'bg-rose-50/40 border-l-rose-500'
                              : currentAlertLevel === 'ORANGE'
                                ? 'bg-orange-50/40 border-l-orange-500'
                                : currentAlertLevel === 'YELLOW'
                                  ? 'bg-amber-50/40 border-l-amber-500'
                                  : currentAlertLevel === 'UNKNOWN'
                                    ? 'bg-slate-100/70 border-l-slate-500'
                                    : 'bg-slate-50/60 border-l-emerald-500'
                              }`}
                          >
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                              {t('tracking.behaviorDetected')}
                            </span>
                            <h4 className="font-bold text-slate-900 text-sm sm:text-[15px] leading-snug mt-0.5">
                              {behaviorTitle}
                            </h4>
                            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1.5 font-mono tabular-nums">
                              <span>
                                {t('tracking.duration')}{' '}
                                <strong className="text-slate-800">
                                  {(() => {
                                    const rawDur = (currentEvidence?.duration || '').trim();
                                    const reasonDurMatch = (currentEvidence?.typeName || '').match(/\((\d+(?:\.\d+)?s)\)/i);
                                    if (reasonDurMatch && (!rawDur || rawDur === '1.0s' || rawDur === '0s')) {
                                      return reasonDurMatch[1];
                                    }
                                    return rawDur || '0s';
                                  })()}
                                </strong>
                              </span>
                              <span>
                                {language === 'vi' ? 'Mệt mỏi:' : 'Fatigue:'}{' '}
                                <strong className="text-slate-800">{drowsinessScoreValue}/100</strong>
                              </span>
                            </div>
                          </div>

                          {/* 2. Chỉ số Mắt (EAR) & Miệng (MAR) */}
                          <div className="grid grid-cols-2 gap-2.5">
                            {/* EAR */}
                            <div className="p-3 bg-white border border-slate-200/80 rounded-xl">
                              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                                {t('tracking.earMetric')}
                              </span>
                              <div className="flex items-baseline gap-1 mt-1 tabular-nums">
                                <span
                                  className={`text-xl font-bold font-mono ${earValue < 0.25
                                    ? 'text-rose-600'
                                    : earValue <= 0.30
                                      ? 'text-amber-600'
                                      : 'text-emerald-600'
                                    }`}
                                >
                                  {earValue.toFixed(2)}
                                </span>
                                <span className="text-[10px] text-slate-400">/ 0.35</span>
                              </div>
                              <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${earValue < 0.25
                                    ? 'bg-rose-500'
                                    : earValue <= 0.30
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-500'
                                    }`}
                                  style={{ width: `${Math.min(100, (earValue / 0.35) * 100)}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-slate-500 block mt-1.5 truncate">
                                {earValue < 0.25
                                  ? t('tracking.earDanger')
                                  : earValue <= 0.30
                                    ? (language === 'vi' ? 'Lờ đờ / Chớp mắt chậm' : 'Fatigued / Slow Blink')
                                    : t('tracking.earNormal')}
                              </span>
                            </div>

                            {/* MAR */}
                            <div className="p-3 bg-white border border-slate-200/80 rounded-xl">
                              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">
                                {t('tracking.marMetric')}
                              </span>
                              <div className="flex items-baseline gap-1 mt-1 tabular-nums">
                                <span
                                  className={`text-xl font-bold font-mono ${marValue >= 0.85
                                    ? 'text-rose-600'
                                    : marValue >= 0.70
                                      ? 'text-amber-600'
                                      : 'text-emerald-600'
                                    }`}
                                >
                                  {marValue.toFixed(2)}
                                </span>
                                <span className="text-[10px] text-slate-400">/ 0.85</span>
                              </div>
                              <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mt-2">
                                <div
                                  className={`h-full rounded-full transition-all duration-300 ${marValue >= 0.85
                                    ? 'bg-rose-500'
                                    : marValue >= 0.70
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-500'
                                    }`}
                                  style={{ width: `${Math.min(100, (marValue / 0.85) * 100)}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-slate-500 block mt-1.5 truncate">
                                {marValue >= 0.85
                                  ? t('tracking.marDanger')
                                  : marValue >= 0.70
                                    ? t('tracking.marWarning')
                                    : t('tracking.marNormal')}
                              </span>
                            </div>
                          </div>

                          {/* 3. Hành động can thiệp cabin */}
                          <div className="p-3 bg-slate-50 border border-slate-200/70 rounded-xl flex items-start gap-2">
                            <BellRing className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <p className="text-[11px] text-slate-600 leading-relaxed">
                              {currentAlertLevel === 'RED'
                                ? (language === 'vi'
                                  ? 'AI kích hoạt còi báo động khẩn cấp Cabin · Đánh thức tài xế tức thì'
                                  : 'AI triggered emergency cabin siren · Immediate driver wake-up')
                                : currentAlertLevel === 'ORANGE'
                                  ? (language === 'vi'
                                    ? 'AI phát giọng nói nhắc nhở qua loa Cabin · Cảnh báo tập trung lái xe'
                                    : 'AI played cabin speaker voice reminder · Stay focused warning')
                                  : currentAlertLevel === 'YELLOW'
                                    ? (language === 'vi'
                                      ? 'AI hiển thị cảnh báo đèn vàng trên màn hình taplo Cabin'
                                      : 'AI displayed yellow caution indicator on cabin dashboard')
                                    : currentAlertLevel === 'UNKNOWN'
                                      ? (language === 'vi'
                                        ? 'AI phát cảnh báo giọng nói: Camera không thấy khuôn mặt tài xế'
                                        : 'AI voice alert: Driver face not visible to camera')
                                      : (formatActionTaken(currentEvidence?.actionTaken || '') || t('tracking.actionSafe'))}
                            </p>
                          </div>
                        </div>

                        {/* 4. Cụm nút xử lý gọn gàng */}
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={handleTriggerCabinAlarm}
                            className={`w-full py-2.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${currentAlertLevel === 'RED'
                              ? 'bg-[var(--dl-tracking-alarm-red-bg)] hover:brightness-95 text-white'
                              : 'bg-[var(--dl-tracking-alarm-bg)] hover:brightness-110 text-white'
                              }`}
                          >
                            <Siren className="w-4 h-4" />
                            <span>{t('tracking.triggerAlarmBtn')}</span>
                          </button>

                          <div className="flex gap-2">
                            {activeVehicle.driverPhone && /\d{6,}/.test(activeVehicle.driverPhone) ? (
                              <a
                                href={`tel:${activeVehicle.driverPhone.replace(/[^\d+]/g, '')}`}
                                className="flex-1 py-2 px-3 bg-[var(--dl-tracking-call-bg)] hover:bg-[var(--dl-tracking-call-hover)] text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>{t('tracking.callDriver')} · {activeVehicle.driverPhone}</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                disabled
                                className="flex-1 py-2 px-3 bg-slate-100 text-slate-400 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>{t('tracking.callDriver')} · ---</span>
                              </button>
                            )}
                            {currentEvidence?.image && (
                              <a
                                href={resolveImageUrl(currentEvidence.image)}
                                download={`BangChung_${activeVehicle.plate}_${currentEvidence.time}.jpg`}
                                className="py-2 px-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium flex items-center justify-center transition cursor-pointer"
                                title={t('tracking.downloadEvidence')}
                                aria-label={t('tracking.downloadEvidence')}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* =============================================================
                CARD 2: LỊCH SỬ CẢNH BÁO: TẤT CẢ, VÀNG, CAM, ĐỎ
                ============================================================= */}
                  <section className="bg-white rounded-xl border border-slate-200/80 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3.5 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2 shrink-0">
                        <History className="w-4 h-4 text-slate-500 shrink-0" />
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide whitespace-nowrap">
                          {t('tracking.historyGalleryTitle')}
                        </h4>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums">
                          {folderFilteredHistory.length}
                        </span>
                      </div>

                      {/* Bộ lọc gọn: Tất cả, Cảnh báo vàng, Cảnh báo cam, Cảnh báo đỏ */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setEvidenceFolder('ALL')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${evidenceFolder === 'ALL'
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                        >
                          <span>{t('tracking.folderAll')}</span>
                          <span className="font-mono text-[11px] opacity-80 tabular-nums">{historyCounts.total}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setEvidenceFolder('YELLOW')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${evidenceFolder === 'YELLOW'
                            ? 'bg-amber-50 border-amber-400 text-amber-900'
                            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                        >
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          <span>{t('tracking.folderYellow')}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">{historyCounts.yellow}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setEvidenceFolder('ORANGE')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${evidenceFolder === 'ORANGE'
                            ? 'bg-orange-50 border-orange-400 text-orange-900'
                            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                        >
                          <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0" />
                          <span>{t('tracking.folderOrange')}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">{historyCounts.orange}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setEvidenceFolder('RED')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${evidenceFolder === 'RED'
                            ? 'bg-rose-50 border-rose-400 text-rose-900'
                            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                        >
                          <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                          <span>{t('tracking.folderRed')}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">{historyCounts.red}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setEvidenceFolder('UNKNOWN')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${evidenceFolder === 'UNKNOWN'
                            ? 'bg-slate-100 border-slate-500 text-slate-900'
                            : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                        >
                          <span className="w-2 h-2 rounded-full bg-slate-500 shrink-0" />
                          <span>{t('tracking.folderUnknown')}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">{historyCounts.unknown ?? 0}</span>
                        </button>
                      </div>
                    </div>

                    {/* Bộ lọc chia ảnh theo Ngày & Khung giờ tự lựa chọn */}
                    <div className="mb-4 p-2.5 sm:p-3 rounded-xl bg-slate-50/90 border border-slate-200/80 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 uppercase tracking-wide mr-1">
                            <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                            <span>{language === 'vi' ? 'Lọc theo ngày:' : 'Filter by date:'}</span>
                          </span>
                          {(
                            [
                              { key: 'ALL', label: language === 'vi' ? 'Tất cả ngày' : 'All dates' },
                              { key: 'TODAY', label: language === 'vi' ? 'Hôm nay' : 'Today' },
                              { key: 'YESTERDAY', label: language === 'vi' ? 'Hôm qua' : 'Yesterday' },
                              { key: 'LAST_7_DAYS', label: language === 'vi' ? '7 ngày' : 'Last 7 days' },
                              { key: 'CUSTOM', label: language === 'vi' ? 'Tự chọn' : 'Custom' },
                            ] as const
                          ).map((preset) => (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() => applyEvidenceDatePreset(preset.key)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${evidenceDatePreset === preset.key
                                ? 'bg-sky-600 border-sky-600 text-white shadow-2xs'
                                : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                                }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-2 ml-auto">
                          <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                            {language === 'vi'
                              ? `${groupedEvidenceByDate.length} ngày · ${folderFilteredHistory.length} ảnh`
                              : `${groupedEvidenceByDate.length} days · ${folderFilteredHistory.length} photos`}
                          </span>

                          {evidenceTimeRange.isFiltered && (
                            <button
                              type="button"
                              onClick={() => applyEvidenceDatePreset('ALL')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-[11px] font-semibold text-slate-600 hover:text-rose-700 transition cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{language === 'vi' ? 'Đặt lại' : 'Reset'}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Chỉ hiển thị khung tự chọn Từ ngày/giờ → Đến ngày/giờ khi ấn nút "Tự chọn" */}
                      {evidenceDatePreset === 'CUSTOM' && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-slate-500 uppercase whitespace-nowrap">
                              {language === 'vi' ? 'Từ:' : 'From:'}
                            </span>
                            <input
                              type="date"
                              value={evidenceStartDate}
                              onChange={(e) => setEvidenceStartDate(e.target.value)}
                              aria-label={language === 'vi' ? 'Từ ngày' : 'From date'}
                              className={`h-8 px-2 rounded-lg border text-xs font-mono font-semibold bg-white focus:outline-none focus:ring-2 cursor-pointer ${evidenceTimeRange.error
                                ? 'border-rose-400 text-rose-700 focus:ring-rose-300'
                                : 'border-slate-200 text-slate-700 focus:ring-sky-400'
                                }`}
                            />
                            <input
                              type="time"
                              value={evidenceStartTime}
                              onChange={(e) => setEvidenceStartTime(e.target.value || '00:00')}
                              aria-label={language === 'vi' ? 'Từ giờ' : 'From time'}
                              className={`h-8 px-2 rounded-lg border text-xs font-mono font-semibold bg-white focus:outline-none focus:ring-2 cursor-pointer ${evidenceTimeRange.error
                                ? 'border-rose-400 text-rose-700 focus:ring-rose-300'
                                : 'border-slate-200 text-slate-700 focus:ring-sky-400'
                                }`}
                            />
                          </div>

                          <span className="text-slate-400 text-xs font-bold select-none">→</span>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-slate-500 uppercase whitespace-nowrap">
                              {language === 'vi' ? 'Đến:' : 'To:'}
                            </span>
                            <input
                              type="date"
                              value={evidenceEndDate}
                              onChange={(e) => setEvidenceEndDate(e.target.value)}
                              aria-label={language === 'vi' ? 'Đến ngày' : 'To date'}
                              className={`h-8 px-2 rounded-lg border text-xs font-mono font-semibold bg-white focus:outline-none focus:ring-2 cursor-pointer ${evidenceTimeRange.error
                                ? 'border-rose-400 text-rose-700 focus:ring-rose-300'
                                : 'border-slate-200 text-slate-700 focus:ring-sky-400'
                                }`}
                            />
                            <input
                              type="time"
                              value={evidenceEndTime}
                              onChange={(e) => setEvidenceEndTime(e.target.value || '23:59')}
                              aria-label={language === 'vi' ? 'Đến giờ' : 'To time'}
                              className={`h-8 px-2 rounded-lg border text-xs font-mono font-semibold bg-white focus:outline-none focus:ring-2 cursor-pointer ${evidenceTimeRange.error
                                ? 'border-rose-400 text-rose-700 focus:ring-rose-300'
                                : 'border-slate-200 text-slate-700 focus:ring-sky-400'
                                }`}
                            />
                          </div>
                        </div>
                      )}

                      {evidenceTimeRange.error && (
                        <div
                          role="alert"
                          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{evidenceTimeRange.error}</span>
                        </div>
                      )}
                    </div>

                    {/* Lưới ảnh bằng chứng chia rõ theo từng ngày */}
                    {folderFilteredHistory.length === 0 ? (
                      <div className="py-10 px-4 flex flex-col items-center justify-center text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                        <Camera className="w-6 h-6 text-slate-400 mb-2" />
                        <h4 className="text-sm font-semibold text-slate-700">
                          {evidenceTimeRange.isFiltered
                            ? (language === 'vi' ? 'Không có ảnh sự cố trong khoảng thời gian đã chọn' : 'No incident photos in selected time range')
                            : t('tracking.emptyFolderTitle')}
                        </h4>
                        <p className="text-xs text-slate-400 max-w-sm mt-1">
                          {evidenceTimeRange.isFiltered
                            ? (language === 'vi' ? 'Hãy mở rộng khoảng ngày/giờ hoặc bấm Đặt lại để xem toàn bộ lịch sử.' : 'Try expanding the date/time range or click Reset to view all history.')
                            : t('tracking.emptyFolderDesc')}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-5">
                        {groupedEvidenceByDate.map((group) => (
                          <div key={`ev-day-${group.dateKey}`} className="space-y-2.5">
                            {/* Thanh phân tách nhóm ảnh theo từng ngày */}
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                              <div className="flex items-center gap-2">
                                <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                <span className="text-xs font-bold text-slate-800">{group.label}</span>
                                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 tabular-nums">
                                  {group.items.length} {language === 'vi' ? 'ảnh' : 'photos'}
                                </span>
                              </div>
                              {group.timeSpan && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 tabular-nums">
                                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span>{group.timeSpan}</span>
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                              {group.items.map((item, idx) => {
                                const isUnknown = isUnknownEvidence(item);
                                const isRed = !isUnknown && (item.alertLevel === 'RED' || item.severity === 'HIGH');
                                const isOrange = !isUnknown && !isRed && (item.alertLevel === 'ORANGE' || (item.mar && item.mar >= 0.85));
                                const isActivePreview = previewEvidence?.id === item.id;

                                return (
                                  <div
                                    key={`evidence-${group.dateKey}-${item.id}-${idx}`}
                                    onClick={() => {
                                      setIsNewAlertFlash(false);
                                      setPreviewEvidence(item);
                                    }}
                                    className={`bg-white rounded-xl border overflow-hidden transition cursor-pointer group flex flex-col ${isActivePreview
                                      ? 'border-sky-500 ring-2 ring-sky-200'
                                      : 'border-slate-200/80 hover:border-slate-300'
                                      }`}
                                  >
                                    <div className="relative h-36 bg-slate-900 overflow-hidden">
                                      <img
                                        src={resolveImageUrl(item.image)}
                                        alt={item.typeName}
                                        loading="lazy"
                                        decoding="async"
                                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                        onError={(e) => {
                                          const target = e.currentTarget;
                                          if (!target.src.startsWith('data:image')) {
                                            target.src = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 24 24' fill='none' stroke='%23475569' stroke-width='1.5'><rect width='18' height='18' x='3' y='3' rx='2'/><circle cx='8.5' cy='8.5' r='1.5'/><path d='m21 15-5-5L5 21'/></svg>";
                                          }
                                        }}
                                      />

                                      {/* Nhãn mức độ nhỏ gọn */}
                                      <span
                                        className={`absolute top-2 left-2 text-[10px] font-semibold px-2 py-0.5 rounded-md ${isUnknown
                                          ? 'bg-slate-600/90 text-white'
                                          : isRed
                                            ? 'bg-rose-600/90 text-white'
                                            : isOrange
                                              ? 'bg-orange-500/90 text-white'
                                              : 'bg-amber-500/90 text-white'
                                          }`}
                                      >
                                        {isUnknown
                                          ? 'Unknown'
                                          : isRed
                                            ? (language === 'vi' ? 'Đỏ' : 'Red')
                                            : isOrange
                                              ? (language === 'vi' ? 'Cam' : 'Orange')
                                              : (language === 'vi' ? 'Vàng' : 'Yellow')}
                                      </span>

                                      {/* Nút phóng to khi hover */}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setIsNewAlertFlash(false);
                                          setPreviewEvidence(item);
                                          setLightboxImage(resolveImageUrl(item.image));
                                        }}
                                        className="absolute top-2 right-2 p-1.5 bg-slate-900/75 hover:bg-slate-900 rounded-md text-white opacity-0 group-hover:opacity-100 transition cursor-pointer"
                                        title={t('tracking.zoom')}
                                        aria-label={t('tracking.zoom')}
                                      >
                                        <ZoomIn className="w-3.5 h-3.5" />
                                      </button>
                                    </div>

                                    <div className="p-2.5 flex flex-col gap-1.5">
                                      <p className="font-semibold text-slate-800 text-xs truncate">
                                        {formatEvidenceTypeName(item.typeName)}
                                      </p>
                                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                                        <span>{item.time}</span>
                                        <span>{item.duration || '—'}</span>
                                      </div>
                                      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                                        {isUnknown ? (
                                          <span className="text-slate-500">
                                            {language === 'vi' ? 'Không phát hiện khuôn mặt' : 'No face detected'}
                                          </span>
                                        ) : (
                                          <>
                                            <span>
                                              EAR <strong className={item.ear && item.ear < 0.25 ? 'text-rose-600' : 'text-slate-700'}>{item.ear?.toFixed(2) || '0.28'}</strong>
                                            </span>
                                            <span>
                                              MAR <strong className={item.mar && item.mar >= 0.85 ? 'text-orange-600' : 'text-slate-700'}>{item.mar?.toFixed(2) || '0.18'}</strong>
                                            </span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                </div>
              )}
            </>
          )}
        </div>

      </div>

      {/* =========================================================================
          3. LIGHTBOX: XEM TOÀN MÀN HÌNH
          ========================================================================= */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('tracking.lightboxTitle')}
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-slate-900 rounded-xl overflow-hidden shadow-2xl border border-slate-800 flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex justify-between items-center text-white">
              <span className="text-xs font-mono font-semibold flex items-center gap-2">
                <Camera className="w-4 h-4 text-sky-400" />
                {t('tracking.lightboxTitle')} · {activeVehicle?.plate || ''}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={resolveImageUrl(lightboxImage)}
                  download="BangChung_ChiTiet.jpg"
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('tracking.downloadEvidence')}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
                  aria-label="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-hidden flex items-center justify-center p-2 bg-black">
              <img
                src={resolveImageUrl(lightboxImage)}
                alt={t('tracking.fullscreenAlt')}
                className="max-w-full max-h-[80vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
