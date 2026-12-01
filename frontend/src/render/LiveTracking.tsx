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
import { useLanguage } from '../context/LanguageContext';
import { matchesPlate } from '../services/vehicleService';
import { trackingService, type LiveVehiclePosition } from '../api/trackingService';
import { alertService } from '../api/dashboardService';
import { hasRealTenantToken, isKnownDemoTenant } from '../api/axiosClient';
import {
  ChevronRight, Search, Camera,
  AlertTriangle, CheckCircle2, Clock, X,
  ZoomIn, Download, Truck, User,
  History, MapPin, Eye, Phone, BellRing,
  Flame, ShieldCheck, Siren, ExternalLink,
  Folder, FolderOpen
} from 'lucide-react';

// === KIỂU DỮ LIỆU BẰNG CHỨNG AI DMS ===
export interface AiEvidenceItem {
  id: string;
  image: string;
  time: string;
  date: string;
  type: 'DROWSY' | 'YAWN' | 'HEAD_DROP' | 'SLOW_BLINK';
  typeName: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  alertLevel?: 'RED' | 'ORANGE' | 'YELLOW' | 'SAFE';
  ear?: number;
  mar?: number;
  pitch?: number;
  speed: string;
  location: string;
  duration?: string;
  actionTaken: string;
}

// === KIỂU DỮ LIỆU PHƯƠNG TIỆN LIVE TRACKING ===
export interface LiveVehicle {
  id: string;
  tenantId?: string;
  plate: string;
  model: string;
  driver: string;
  driverPhone: string;
  speed: number;
  status: 'ALERT_RED' | 'ALERT_ORANGE' | 'WARNING_YELLOW' | 'NORMAL' | 'ALERT_DROWSY' | 'WARNING_YAWN' | 'ALERT_DISTRACTED';
  statusLabel: string;
  lat: number;
  lng: number;
  currentEar: number;
  currentMar: number;
  lastSeen: string;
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

export default function LiveTracking() {
  const { language, t } = useLanguage();
  const [searchParams] = useSearchParams();
  const plateParam = searchParams.get('plate');

  const getVehicleStatusLabel = (status: string, fallback: string) => {
    if (status === 'NORMAL') return t('tracking.statusSafeNormal');
    if (status === 'ALERT_RED' || status === 'ALERT_DROWSY') return t('tracking.statusRedAlert');
    if (status === 'ALERT_ORANGE') return t('tracking.statusOrangeAlert');
    if (status === 'WARNING_YELLOW' || status === 'WARNING_YAWN' || status === 'ALERT_DISTRACTED') return t('tracking.statusYellowAlert');
    return fallback;
  };

  const formatLastSeen = (lastSeen: string) => {
    if (!lastSeen) return '';
    if (language === 'en') {
      if (lastSeen === 'Vừa xong') return t('tracking.justNow');
      return lastSeen.replace(' giây trước', 's ago').replace(' phút trước', 'm ago');
    }
    return lastSeen;
  };

  const formatEvidenceTypeName = (typeName: string) => {
    if (!typeName) return '';
    if (typeName.includes('Lái xe an toàn') || typeName.includes('Tỉnh táo') || typeName.includes('Bình thường')) {
      return t('tracking.statusSafeNormal');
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
    return typeName;
  };

  const formatActionTaken = (action: string) => {
    if (!action) return '';
    if (action.includes('an toàn') && action.includes('Không có vi phạm')) {
      return t('tracking.actionSafe');
    }
    return action;
  };

  const EMPTY_EVIDENCE: AiEvidenceItem = {
    id: 'EV-NONE',
    image: '/bang_chung/BINH_THUONG.jpg',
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

  const tenantId = localStorage.getItem('tenantId') || 'COMPANY_A';
  const isStrictLiveOrCustom = hasRealTenantToken() || !isKnownDemoTenant(tenantId);

  const tenantFleet = useMemo(() => {
    if (isStrictLiveOrCustom) return [];
    return MOCK_LIVE_FLEET.filter(v => v.tenantId === tenantId);
  }, [tenantId, isStrictLiveOrCustom]);

  const [vehicles, setVehicles] = useState<LiveVehicle[]>(tenantFleet);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(tenantFleet[0]?.id || '');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'RED' | 'ORANGE' | 'YELLOW' | 'NORMAL'>('ALL');

  // Cập nhật danh sách xe khi chuyển đổi tenant
  useEffect(() => {
    setVehicles(tenantFleet);
    if (tenantFleet.length > 0 && !tenantFleet.some(v => v.id === selectedVehicleId)) {
      setSelectedVehicleId(tenantFleet[0].id);
    } else if (tenantFleet.length === 0) {
      setSelectedVehicleId('');
    }
  }, [tenantFleet]);

  // Đồng bộ vị trí thực tế và telemetry từ Backend API
  useEffect(() => {
    const fetchLiveTelemetry = async () => {
      try {
        if (hasRealTenantToken()) {
          const [posRes, , alertsRes] = await Promise.allSettled([
            trackingService.getPositions(),
            trackingService.getKpi(),
            alertService.getAlerts()
          ]);

          if (posRes.status === 'fulfilled' && posRes.value) {
            const list = posRes.value.data || posRes.value;
            const alertList: any[] =
              alertsRes.status === 'fulfilled' && alertsRes.value
                ? (alertsRes.value.data || alertsRes.value || [])
                : [];

            if (Array.isArray(list)) {
              const mapped: LiveVehicle[] = list.map((p: any) => {
                const plate = p.plateNumber || String(p.id);
                const vehicleAlerts = Array.isArray(alertList)
                  ? alertList.filter(
                      (a: any) =>
                        a.vehicleId === p.id ||
                        a.vehiclePlate === plate ||
                        a.vehicle?.licensePlate === plate
                    )
                  : [];

                const latestAlert = vehicleAlerts[0];
                const isHigh = latestAlert && (latestAlert.severityLevel === 'HIGH' || latestAlert.alertType === 'DROWSINESS');
                const isOrange = latestAlert && latestAlert.alertType === 'YAWN';
                const isYellow = latestAlert && !isHigh && !isOrange;

                const status: LiveVehicle['status'] = isHigh
                  ? 'ALERT_RED'
                  : isOrange
                    ? 'ALERT_ORANGE'
                    : isYellow
                      ? 'WARNING_YELLOW'
                      : 'NORMAL';

                const statusLabel = isHigh
                  ? 'Nguy cơ ngủ gật cao'
                  : isOrange
                    ? 'Cảnh báo ngáp liên tục'
                    : isYellow
                      ? 'Mất tập trung nhẹ'
                      : 'Bình thường / An toàn';

                const evidences: AiEvidenceItem[] = vehicleAlerts.map((a: any) => {
                  const sev = a.severityLevel === 'HIGH' ? 'HIGH' : a.severityLevel === 'MEDIUM' ? 'MEDIUM' : 'LOW';
                  const aLevel: AiEvidenceItem['alertLevel'] =
                    sev === 'HIGH' ? 'RED' : a.alertType === 'YAWN' ? 'ORANGE' : sev === 'MEDIUM' ? 'YELLOW' : 'SAFE';
                  return {
                    id: String(a.id || a.eventId || Math.random()),
                    image: a.evidenceImageUrl || (sev === 'HIGH' ? '/bang_chung/NGU_GAT_1.5s_20261029_100605.jpg' : '/bang_chung/NGAP_20261029_100612.jpg'),
                    time: a.occurredAt
                      ? new Date(a.occurredAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                      : '--:--:--',
                    date: a.occurredAt ? String(a.occurredAt).slice(0, 10) : 'Hôm nay',
                    type: a.alertType === 'DROWSINESS' ? 'DROWSY' : a.alertType === 'YAWN' ? 'YAWN' : 'SLOW_BLINK',
                    typeName:
                      a.alertType === 'DROWSINESS'
                        ? 'Cảnh báo ngủ gật (AI DMS)'
                        : a.alertType === 'YAWN'
                          ? 'Ngáp sâu liên tục'
                          : (a.alertType || 'Cảnh báo an toàn'),
                    severity: sev,
                    alertLevel: aLevel,
                    ear: sev === 'HIGH' ? 0.14 : 0.25,
                    mar: a.alertType === 'YAWN' ? 0.72 : 0.24,
                    speed: `${Number(p.speed || 0)} km/h`,
                    location: p.latitude && p.longitude ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}` : 'Đang cập nhật GPS',
                    actionTaken: a.resolutionNote || a.resolutionStatus || 'Chờ xử lý',
                  };
                });

                const recentEv: AiEvidenceItem = evidences[0] || {
                  ...EMPTY_EVIDENCE,
                  id: `EV-${p.id}`,
                  speed: `${Number(p.speed || 0)} km/h`,
                  location: p.latitude && p.longitude ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}` : 'Đang cập nhật GPS',
                };

                return {
                  id: plate,
                  tenantId,
                  plate,
                  model: [p.make, p.model].filter(Boolean).join(' ') || 'Xe giám sát AI',
                  driver: p.currentContract?.customerName || (p.status === 'RENTED' ? 'Đang vận hành' : 'Chưa xếp tài'),
                  driverPhone: p.currentContract?.customerPhone || '---',
                  speed: Number(p.speed || 0),
                  status,
                  statusLabel,
                  lat: Number(p.latitude || 10.7769),
                  lng: Number(p.longitude || 106.7009),
                  currentEar: recentEv.ear ?? 0.3,
                  currentMar: recentEv.mar ?? 0.16,
                  lastSeen: p.lastSeenAt ? new Date(p.lastSeenAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong',
                  recentEvidence: recentEv,
                  historyEvidences: evidences,
                };
              });

              setVehicles(mapped);
              setSelectedVehicleId(mapped[0]?.id || '');
            }
          }
        }
      } catch (err) {
        console.warn('Live tracking backend sync fallback:', err);
      }
    };

    fetchLiveTelemetry();
  }, [tenantId]);

  // Lọc lịch sử ảnh theo 3 Folder: VÀNG, CAM, ĐỎ (hoặc TẤT CẢ)
  const [evidenceFolder, setEvidenceFolder] = useState<'YELLOW' | 'ORANGE' | 'RED' | 'ALL'>('ALL');

  // Xem ảnh phóng to Lightbox
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Xem trước ảnh sự cố từ Folder trên khung chính
  const [previewEvidence, setPreviewEvidence] = useState<AiEvidenceItem | null>(null);

  // Trạng thái báo động còi cabin khẩn cấp
  const [cabinAlarmAlert, setCabinAlarmAlert] = useState<string | null>(null);

  // Tự động chọn xe khi có query param từ trang Tổng quan
  useEffect(() => {
    if (plateParam) {
      const found = vehicles.find(
        v => v.plate.toLowerCase() === plateParam.toLowerCase() || v.id.toLowerCase() === plateParam.toLowerCase()
      );
      if (found) {
        setSelectedVehicleId(found.id);
      }
    }
  }, [plateParam, vehicles]);

  // Reset ảnh xem trước khi chuyển phương tiện
  useEffect(() => {
    setPreviewEvidence(null);
  }, [selectedVehicleId]);

  // Xe đang được chọn
  const activeVehicle = useMemo<LiveVehicle | undefined>(() => {
    return vehicles.find(v => v.id === selectedVehicleId) || vehicles[0];
  }, [vehicles, selectedVehicleId]);

  // Bằng chứng hình ảnh đang hiển thị (mặc định là mới nhất, hoặc ảnh được chọn từ folder)
  const currentEvidence = useMemo(() => {
    return previewEvidence || activeVehicle?.recentEvidence || EMPTY_EVIDENCE;
  }, [previewEvidence, activeVehicle]);

  // 4 Tình trạng tự động do Camera AI trả về (Đỏ, Cam, Vàng, An toàn)
  const currentAlertLevel: 'RED' | 'ORANGE' | 'YELLOW' | 'SAFE' = useMemo(() => {
    if (!activeVehicle) return 'SAFE';
    if (currentEvidence.alertLevel) return currentEvidence.alertLevel;
    if (currentEvidence.severity === 'HIGH' || activeVehicle.status === 'ALERT_RED' || activeVehicle.status === 'ALERT_DROWSY') {
      return 'RED';
    }
    if (activeVehicle.status === 'ALERT_ORANGE' || currentEvidence.typeName.includes('Ngáp sâu') || (currentEvidence.mar && currentEvidence.mar >= 0.85)) {
      return 'ORANGE';
    }
    if (currentEvidence.severity === 'MEDIUM' || activeVehicle.status === 'WARNING_YELLOW' || activeVehicle.status === 'WARNING_YAWN' || activeVehicle.status === 'ALERT_DISTRACTED') {
      return 'YELLOW';
    }
    return 'SAFE';
  }, [currentEvidence, activeVehicle]);

  const currentAlertLabel = useMemo(() => {
    if (currentAlertLevel === 'RED') return t('tracking.statusRedAlert');
    if (currentAlertLevel === 'ORANGE') return t('tracking.statusOrangeAlert');
    if (currentAlertLevel === 'YELLOW') return t('tracking.statusYellowAlert');
    return t('tracking.statusSafeNormal');
  }, [currentAlertLevel, t]);

  // Chỉ số mắt (EAR) và Chỉ số miệng (MAR) do Cam AI trả về
  const earValue = useMemo(() => {
    return currentEvidence.ear ?? activeVehicle?.currentEar ?? 0.30;
  }, [currentEvidence, activeVehicle]);

  const marValue = useMemo(() => {
    return currentEvidence.mar ?? activeVehicle?.currentMar ?? 0.16;
  }, [currentEvidence, activeVehicle]);

  // Toàn bộ danh sách ảnh sự cố của xe (từ historyEvidences hoặc bộ ảnh mẫu thực tế khi chạy demo offline)
  const historyList = useMemo(() => {
    if (!activeVehicle) return [];
    if (activeVehicle.historyEvidences && activeVehicle.historyEvidences.length > 0) {
      return activeVehicle.historyEvidences;
    }
    return isStrictLiveOrCustom ? [] : SAMPLE_HISTORY_EVIDENCES;
  }, [activeVehicle, isStrictLiveOrCustom]);

  // Thống kê số lượng ảnh trong từng Folder
  const historyCounts = useMemo(() => {
    return {
      yellow: historyList.filter(e => e.alertLevel === 'YELLOW' || e.severity === 'LOW' || e.type === 'SLOW_BLINK').length,
      orange: historyList.filter(e => e.alertLevel === 'ORANGE' || (e.mar && e.mar >= 0.85) || e.typeName.includes('Ngáp sâu')).length,
      red: historyList.filter(e => e.alertLevel === 'RED' || e.severity === 'HIGH' || e.type === 'DROWSY' || e.type === 'HEAD_DROP').length,
      total: historyList.length
    };
  }, [historyList]);

  // Lọc danh sách ảnh theo Folder được chọn
  const folderFilteredHistory = useMemo(() => {
    if (evidenceFolder === 'ALL') return historyList;
    if (evidenceFolder === 'YELLOW') {
      return historyList.filter(e => e.alertLevel === 'YELLOW' || e.severity === 'LOW' || e.type === 'SLOW_BLINK');
    }
    if (evidenceFolder === 'ORANGE') {
      return historyList.filter(e => e.alertLevel === 'ORANGE' || (e.mar && e.mar >= 0.85) || e.typeName.includes('Ngáp sâu'));
    }
    if (evidenceFolder === 'RED') {
      return historyList.filter(e => e.alertLevel === 'RED' || e.severity === 'HIGH' || e.type === 'DROWSY' || e.type === 'HEAD_DROP');
    }
    return historyList;
  }, [historyList, evidenceFolder]);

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
      const isNormal = v.status === 'NORMAL';

      const matchStatus =
        filterStatus === 'ALL' ||
        (filterStatus === 'RED' && isRed) ||
        (filterStatus === 'ORANGE' && isOrange) ||
        (filterStatus === 'YELLOW' && isYellow) ||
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
      normal: vehicles.filter(v => v.status === 'NORMAL').length
    };
  }, [vehicles]);

  // Hàm kích hoạt còi cabin khẩn cấp
  const handleTriggerCabinAlarm = async () => {
    if (!activeVehicle) return;
    setCabinAlarmAlert(`${t('tracking.alarmSent')} ${activeVehicle.plate}!`);
    try {
      const token = localStorage.getItem('token');
      const alertId = activeVehicle.recentEvidence?.id;
      if (token && alertId && /^\d+$/.test(String(alertId))) {
        await alertService.resolveAlert(String(alertId), 'CABIN_ALARM', 'Kích hoạt còi báo động cabin taplo từ giao diện');
      }
    } catch {
      // Offline fallback
    }
    setTimeout(() => {
      setCabinAlarmAlert(null);
    }, 4500);
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#F8FAFC] font-sans">

      {/* =========================================================================
          1. HEADER TỔNG (GỌN GÀNG, TINH TẾ)
          ========================================================================= */}
      <div className="px-6 py-3.5 shrink-0 bg-white border-b border-slate-200/80 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">
              <span className="hover:text-slate-800 cursor-pointer">{t('overview.breadcrumbHome')}</span>
              <ChevronRight className="w-3 h-3 mx-1 text-slate-400" />
              <span className="text-sky-600 font-extrabold">{t('nav.tracking')}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              {t('tracking.title')}
            </h2>
          </div>
        </div>
      </div>

      {/* Thông báo còi báo động cabin */}
      {cabinAlarmAlert && (
        <div className="mx-6 mt-3 px-4 py-2.5 bg-rose-600 text-white text-xs font-bold rounded-xl shadow-lg flex items-center justify-between animate-in slide-in-from-top duration-300">
          <div className="flex items-center gap-2">
            <Siren className="w-4 h-4 animate-bounce" />
            <span>{cabinAlarmAlert}</span>
          </div>
          <button onClick={() => setCabinAlarmAlert(null)} className="p-1 hover:bg-rose-700 rounded-md">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =========================================================================
          2. KHÔNG GIAN LÀM VIỆC CHÍNH: CỘT TRÁI (LIST XE) + CỘT PHẢI (FULL Ô AI DMS & TUA THỜI GIAN)
          ========================================================================= */}
      <div className="flex-1 flex gap-4 p-5 overflow-hidden min-h-0">

        {/* -------------------------------------------------------------
            CỘT BÊN TRÁI: DANH SÁCH XE & NÚT CHI TIẾT
            ------------------------------------------------------------- */}
        <div className="w-80 lg:w-[340px] bg-white rounded-2xl border border-slate-200/90 shadow-xs flex flex-col shrink-0 overflow-hidden">
          {/* Header Danh sách xe */}
          <div className="p-4 border-b border-slate-100 bg-slate-50/70 shrink-0">
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                <Truck className="w-4 h-4 text-sky-600" />
                <span>{t('tracking.fleetListTitle')}</span>
              </h3>
            </div>

            {/* Ô tìm kiếm nhanh */}
            <div className="relative mb-2.5">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder={t('tracking.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:ring-2 focus:ring-sky-500 transition shadow-2xs"
              />
            </div>

            {/* Các nút Tab lọc trạng thái */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setFilterStatus('ALL')}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${filterStatus === 'ALL'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200/70 hover:bg-slate-100'
                  }`}
              >
                {t('tracking.filterAll')} • {vehicles.length}
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'RED' ? 'ALL' : 'RED')}
                className={`px-2 py-1 text-[10.5px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${filterStatus === 'RED'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'bg-white text-rose-600 border border-rose-200/80 hover:bg-rose-50'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                <span>Đỏ • {stats.red}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'ORANGE' ? 'ALL' : 'ORANGE')}
                className={`px-2 py-1 text-[10.5px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${filterStatus === 'ORANGE'
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'bg-white text-orange-600 border border-orange-200/80 hover:bg-orange-50'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                <span>Cam • {stats.orange}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'YELLOW' ? 'ALL' : 'YELLOW')}
                className={`px-2 py-1 text-[10.5px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${filterStatus === 'YELLOW'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-white text-amber-600 border border-amber-200/80 hover:bg-amber-50'
                  }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                <span>Vàng • {stats.yellow}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilterStatus(filterStatus === 'NORMAL' ? 'ALL' : 'NORMAL')}
                className={`px-2 py-1 text-[10.5px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1 ${filterStatus === 'NORMAL'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white text-emerald-600 border border-emerald-200/80 hover:bg-emerald-50'
                  }`}
              >
                {t('tracking.filterSafe')} • {stats.normal}
              </button>
            </div>
          </div>

          {/* Danh sách thẻ phương tiện */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/40">
            {filteredVehicles.map((v, idx) => {
              const isSelected = v.id === selectedVehicleId;
              const isRed = v.status === 'ALERT_RED' || v.status === 'ALERT_DROWSY';
              const isOrange = v.status === 'ALERT_ORANGE';
              const isYellow = v.status === 'WARNING_YELLOW' || v.status === 'WARNING_YAWN' || v.status === 'ALERT_DISTRACTED';

              return (
                <div
                  key={`live-v-${v.id}-${idx}`}
                  onClick={() => setSelectedVehicleId(v.id)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer relative select-none ${isSelected
                    ? 'bg-sky-50/20 border-sky-500 shadow-sm ring-1 ring-sky-300'
                    : 'bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/40'
                    }`}
                >
                  {/* Hàng 1: Biển số & Huy hiệu trạng thái */}
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-mono font-extrabold text-sm text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 shadow-2xs">
                      {v.plate}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isRed
                          ? 'bg-rose-50 text-rose-700 animate-pulse border border-rose-200'
                          : isOrange
                            ? 'bg-orange-50 text-orange-700 border border-orange-200'
                            : isYellow
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${isRed ? 'bg-rose-500' : isOrange ? 'bg-orange-500' : isYellow ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                      {getVehicleStatusLabel(v.status, v.statusLabel)}
                    </span>
                  </div>

                  {/* Hàng 2: Thông tin tài xế & Dòng xe */}
                  <div className="text-xs text-slate-600 mb-2">
                    <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      {v.driver}
                      <span className="text-[10px] font-normal text-slate-400">• {v.model}</span>
                    </p>
                    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500 font-mono">
                      <span>⚡ {v.speed} km/h</span>
                      <span>EAR: <strong className={v.currentEar < 0.25 ? 'text-rose-600 font-bold' : 'text-emerald-600'}>{v.currentEar.toFixed(2)}</strong></span>
                      <span>MAR: <strong className={v.currentMar >= 0.85 ? 'text-orange-600 font-bold' : 'text-slate-600'}>{v.currentMar.toFixed(2)}</strong></span>
                      <span className="text-[10px] text-slate-400">{formatLastSeen(v.lastSeen)}</span>
                    </div>
                  </div>

                  {/* Hàng 3: Nút Xem Chi Tiết */}
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Camera className="w-3 h-3 text-slate-400" />
                      {v.historyEvidences.length + 1} {t('tracking.aiSnapshots')}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVehicleId(v.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-white bg-gradient-to-r from-sky-500 to-sky-600 hover:from-sky-600 hover:to-sky-700 rounded-lg shadow-xs shadow-sky-500/30 transition-all cursor-pointer active:scale-95"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{t('tracking.viewDetails')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* -------------------------------------------------------------
            CỘT BÊN PHẢI: KHUNG CHỨA ẢNH & THÔNG TIN AI DMS (FORMAT GỌN GÀNG + TUA THỜI GIAN)
            ------------------------------------------------------------- */}
        <div className="flex-1 bg-white rounded-2xl border border-slate-200/90 shadow-xs flex flex-col overflow-hidden min-h-0">
          {!activeVehicle ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <Truck className="w-12 h-12 text-slate-300 mb-3" />
              <p className="text-sm font-bold text-slate-700">Chưa có phương tiện đang giám sát</p>
              <p className="text-xs text-slate-400 mt-1 max-w-sm">
                Doanh nghiệp này hiện chưa có xe hoặc thiết bị Edge AI nào kết nối. Hãy thêm xe trong Quản lý đội xe hoặc gắn thiết bị để theo dõi trực tuyến.
              </p>
            </div>
          ) : (
            <>
          {/* 1. Thanh Tiêu Đề Xe (Header Thông Tin) */}
          <div className="px-6 py-3.5 border-b border-slate-200/80 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3.5 min-w-0">
              {/* Biển số xe */}
              <div className="font-mono font-black text-sm sm:text-base bg-slate-900 text-white px-3.5 py-1.5 rounded-xl shadow-xs whitespace-nowrap shrink-0 tracking-wider">
                {activeVehicle.plate}
              </div>

              {/* Thông tin tài xế & xe */}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900 truncate">
                    {activeVehicle.driver}
                  </h3>
                  <span className="text-xs text-slate-500 font-medium truncate">
                    • {activeVehicle.model}
                  </span>
                </div>

                <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="inline-flex items-center gap-1 font-mono text-slate-600 whitespace-nowrap">
                    📞 {activeVehicle.driverPhone}
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="inline-flex items-center gap-1 font-mono text-slate-600 whitespace-nowrap">
                    ⚡ {activeVehicle.speed} km/h
                  </span>
                  <span className="text-slate-300">•</span>
                  <span className="inline-flex items-center gap-1 text-slate-600 whitespace-nowrap">
                    <MapPin className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <span>{activeVehicle.recentEvidence.location}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Các nút hành động bên phải */}
            <div className="flex items-center gap-2.5 shrink-0">
              {/* Badge 4 Trạng thái hiện tại của xe do Cam AI trả về */}
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl border whitespace-nowrap shrink-0 ${
                  currentAlertLevel === 'RED'
                    ? 'bg-rose-50 text-rose-700 border-rose-300 animate-pulse'
                    : currentAlertLevel === 'ORANGE'
                      ? 'bg-orange-50 text-orange-800 border-orange-300'
                      : currentAlertLevel === 'YELLOW'
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {currentAlertLevel === 'RED' ? (
                  <Flame className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                ) : currentAlertLevel === 'ORANGE' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                ) : currentAlertLevel === 'YELLOW' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span>{currentAlertLabel}</span>
              </span>

              {/* Phím tắt Gọi tài xế */}
              <a
                href={`tel:${activeVehicle.driverPhone}`}
                className="py-1.5 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-2xs cursor-pointer active:scale-95 whitespace-nowrap shrink-0"
              >
                <Phone className="w-3.5 h-3.5 shrink-0" />
                <span>{t('tracking.callDriver')}</span>
              </a>
            </div>
          </div>

          {/* 2. Thân Khung Cuộn (Nội dung bằng chứng + Thanh tua thời gian) */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#F8FAFC]">

            {/* =============================================================
                CARD CHÍNH: KHUNG HÌNH ẢNH RÕ RÀNG & THÔNG TIN DỄ THẤY CHO GIÁM SÁT
                ============================================================= */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5 space-y-4">

              {/* Header của Khung Bằng Chứng */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-sky-50 text-sky-600 rounded-lg">
                    <Camera className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-2">
                      <span>{t('tracking.evidenceRealtimeTitle')}</span>
                      {currentAlertLevel === 'RED' ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 animate-pulse">
                          Cảnh báo đỏ
                        </span>
                      ) : currentAlertLevel === 'ORANGE' ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 border border-orange-200">
                          Cảnh báo cam
                        </span>
                      ) : currentAlertLevel === 'YELLOW' ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                          Cảnh báo vàng
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                          {t('tracking.badgeSafeLive')}
                        </span>
                      )}
                    </h4>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  {previewEvidence && (
                    <button
                      type="button"
                      onClick={() => setPreviewEvidence(null)}
                      className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 rounded-lg font-bold text-[11px] transition cursor-pointer"
                    >
                      ← Xem Camera Trực Tiếp
                    </button>
                  )}
                  <span className="font-mono font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-600" />
                    <span>{t('tracking.recordedTime')} <strong>{currentEvidence.time}</strong> • {currentEvidence.date === 'Hôm nay' ? t('tracking.today') : currentEvidence.date}</span>
                  </span>
                </div>
              </div>

              {/* Bố cục 2 Cột: Hình ảnh sạch sẽ bên trái + Bảng thông số dễ thấy bên phải */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">

                {/* CỘT TRÁI: HÌNH ẢNH BẰNG CHỨNG THỰC TẾ (SẮC NÉT, KHÔNG BỊ CSS GIẢ CHE MẶT) */}
                <div className="lg:col-span-7 flex flex-col">
                  <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 shadow-md group flex-1 min-h-[300px] flex items-center justify-center">
                    <img
                      src={currentEvidence.image}
                      alt={formatEvidenceTypeName(currentEvidence.typeName)}
                      className="w-full h-full max-h-[360px] object-contain bg-black group-hover:scale-[1.01] transition-transform duration-300 cursor-pointer"
                      onClick={() => setLightboxImage(currentEvidence.image)}
                    />

                    {/* Huy hiệu loại vi phạm tinh tế ở góc trên */}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-lg shadow-sm flex items-center gap-1.5 backdrop-blur-xs ${
                          currentAlertLevel === 'RED'
                            ? 'bg-rose-600/90 text-white animate-pulse'
                            : currentAlertLevel === 'ORANGE'
                              ? 'bg-orange-600/90 text-white'
                              : currentAlertLevel === 'YELLOW'
                                ? 'bg-amber-500/90 text-white'
                                : 'bg-emerald-600/90 text-white'
                        }`}
                      >
                        {currentAlertLevel === 'RED' || currentAlertLevel === 'ORANGE' || currentAlertLevel === 'YELLOW' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-200" />
                        )}
                        <span>{formatEvidenceTypeName(currentEvidence.typeName)}</span>
                      </span>
                    </div>

                    {/* Huy hiệu Cam AI Active ở góc trên bên phải */}
                    <div className="absolute top-3 right-12 flex items-center gap-1.5 bg-slate-900/85 backdrop-blur-xs text-white px-2.5 py-1 rounded-lg text-[10px] font-mono border border-slate-700 shadow-xs">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                      <span>CAM AI ACTIVE</span>
                    </div>

                    {/* Nhãn địa điểm và vận tốc nhẹ nhàng ở góc dưới */}
                    <div className="absolute bottom-3 left-3 right-3 bg-slate-950/80 backdrop-blur-xs text-white px-3 py-1.5 rounded-xl border border-slate-800 text-[11px] font-mono flex justify-between items-center">
                      <span className="flex items-center gap-1 text-slate-300 truncate max-w-[280px]">
                        <MapPin className="w-3 h-3 text-sky-400 shrink-0" />
                        <span className="truncate">{currentEvidence.location}</span>
                      </span>
                      <span className="text-sky-400 font-bold shrink-0">{currentEvidence.speed}</span>
                    </div>

                    {/* Nút phóng to Lightbox */}
                    <button
                      type="button"
                      onClick={() => setLightboxImage(currentEvidence.image)}
                      className="absolute top-3 right-3 p-2 bg-slate-900/80 hover:bg-slate-900 text-white rounded-xl opacity-0 group-hover:opacity-100 transition cursor-pointer shadow"
                      title={t('tracking.zoom')}
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* CỘT PHẢI: KHUNG ĐỎ THEO YÊU CẦU - 4 TÌNH TRẠNG DO CAM AI TRẢ VỀ, CHỈ SỐ MẮT & CHỈ SỐ MIỆNG */}
                <div className="lg:col-span-5 flex flex-col justify-between space-y-3">
                  <div className="space-y-3 text-xs">

                    {/* 1. Tên hành vi vi phạm & 4 Trạng thái tự động do cam AI trả về */}
                    <div
                      className={`p-3.5 rounded-xl border transition-all ${
                        currentAlertLevel === 'RED'
                          ? 'bg-rose-50/90 border-rose-300 text-rose-900 shadow-2xs'
                          : currentAlertLevel === 'ORANGE'
                            ? 'bg-orange-50/90 border-orange-300 text-orange-900 shadow-2xs'
                            : currentAlertLevel === 'YELLOW'
                              ? 'bg-amber-50/90 border-amber-300 text-amber-900 shadow-2xs'
                              : 'bg-slate-50/70 border-slate-200/80 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {t('tracking.behaviorDetected')}
                        </span>
                        {/* Badge 4 tình trạng tự động do cam AI trả về */}
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                            currentAlertLevel === 'RED'
                              ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
                              : currentAlertLevel === 'ORANGE'
                                ? 'bg-orange-500 text-white border-orange-600'
                                : currentAlertLevel === 'YELLOW'
                                  ? 'bg-amber-500 text-white border-amber-600'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            currentAlertLevel === 'RED' || currentAlertLevel === 'ORANGE' || currentAlertLevel === 'YELLOW'
                              ? 'bg-white'
                              : 'bg-emerald-500'
                          }`} />
                          {currentAlertLabel}
                        </span>
                      </div>

                      {/* Hành vi phát hiện sẽ đọc kết quả từ cam AI và trả về */}
                      <h4 className="font-extrabold text-slate-900 text-base leading-tight mt-0.5">
                        {formatEvidenceTypeName(currentEvidence.typeName)}
                      </h4>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                        <p>
                          {t('tracking.duration')} <strong className="text-slate-800 font-semibold">{currentEvidence.duration || '0s'}</strong>
                        </p>
                        <span className="text-[10px] font-mono text-slate-400">AI DMS Vision</span>
                      </div>
                    </div>

                    {/* 2. Lưới 2 Chỉ số: CHỈ SỐ MẮT & CHỈ SỐ MIỆNG (Thay thế vận tốc xe) */}
                    <div className="grid grid-cols-2 gap-2.5">
                      {/* Thẻ 1: CHỈ SỐ MẮT (EAR) */}
                      <div className="p-3 bg-slate-50/70 border border-slate-200/80 rounded-xl">
                        <span className="text-[10px] font-bold text-slate-400 block uppercase tracking-wider">
                          {t('tracking.earMetric')}
                        </span>
                        <div className="flex items-baseline gap-1 mt-0.5">
                          <span
                            className={`text-2xl font-black font-mono ${
                              earValue < 0.25
                                ? 'text-rose-600'
                                : earValue <= 0.30
                                  ? 'text-amber-600'
                                  : 'text-emerald-600'
                            }`}
                          >
                            {earValue.toFixed(2)}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">/ 0.35</span>
                        </div>
                        {/* Thanh đo trực quan EAR */}
                        <div className="w-full bg-slate-200/70 h-1.5 rounded-full overflow-hidden mt-1.5">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              earValue < 0.25
                                ? 'bg-rose-500'
                                : earValue <= 0.30
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, (earValue / 0.35) * 100)}%` }}
                          />
                        </div>
                        <span className="text-[9px] text-slate-400 block mt-1 truncate">
                          {earValue < 0.25
                            ? t('tracking.earDanger')
                            : earValue <= 0.30
                              ? 'Lờ đờ / Chớp mắt chậm'
                              : t('tracking.earNormal')}
                        </span>
                      </div>

                      {/* Thẻ 2: CHỈ SỐ MIỆNG (MAR) - Sửa lại theo yêu cầu */}
                      <div className="p-3 bg-slate-50/70 border border-slate-200/80 rounded-xl">
                        <span className="text-[10px] font-bold text-slate-400 block uppercase tracking-wider">
                          {t('tracking.marMetric')}
                        </span>
                        <div className="flex items-baseline gap-1 mt-0.5">
                          <span
                            className={`text-2xl font-black font-mono ${
                              marValue >= 0.85
                                ? 'text-rose-600'
                                : marValue >= 0.70
                                  ? 'text-amber-600'
                                  : 'text-emerald-600'
                            }`}
                          >
                            {marValue.toFixed(2)}
                          </span>
                          <span className="text-[10px] text-slate-400 font-medium">/ 0.85</span>
                        </div>
                        {/* Thanh đo trực quan MAR */}
                        <div className="w-full bg-slate-200/70 h-1.5 rounded-full overflow-hidden mt-1.5">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              marValue >= 0.85
                                ? 'bg-rose-500'
                                : marValue >= 0.70
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, (marValue / 0.85) * 100)}%` }}
                          />
                        </div>
                        <span className="text-[9px] text-slate-400 block mt-1 truncate">
                          {marValue >= 0.85
                            ? t('tracking.marDanger')
                            : marValue >= 0.70
                              ? t('tracking.marWarning')
                              : t('tracking.marNormal')}
                        </span>
                      </div>
                    </div>

                    {/* 3. Hành động can thiệp đã kích hoạt */}
                    <div className="p-3 bg-slate-50/70 border border-slate-200/80 rounded-xl">
                      <span className="text-[10px] font-bold uppercase tracking-wider block mb-1 text-slate-400 flex items-center gap-1.5">
                        <BellRing className="w-3.5 h-3.5 text-amber-500" />
                        {t('tracking.cabinIntervention')}
                      </span>
                      <p className="font-semibold text-[11px] text-slate-700 leading-relaxed">
                        {currentAlertLevel === 'RED'
                          ? 'Hệ thống AI kích hoạt còi báo động khẩn cấp Cabin • Đánh thức tài xế tức thì'
                          : currentAlertLevel === 'ORANGE'
                            ? 'Hệ thống AI phát giọng nói nhắc nhở qua loa Cabin • Cảnh báo tập trung lái xe'
                            : currentAlertLevel === 'YELLOW'
                              ? 'Hệ thống AI hiển thị cảnh báo đèn vàng trên màn hình taplo Cabin'
                              : (formatActionTaken(currentEvidence.actionTaken) || t('tracking.actionSafe'))}
                      </p>
                    </div>
                  </div>

                  {/* 4. Cụm nút xử lý dành cho Nhân viên giám sát */}
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={handleTriggerCabinAlarm}
                      className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition shadow-xs cursor-pointer active:scale-95 ${
                        currentAlertLevel === 'RED'
                          ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <Siren className={`w-4 h-4 ${currentAlertLevel === 'RED' ? 'text-white' : 'text-amber-400'}`} />
                      <span>{t('tracking.triggerAlarmBtn')}</span>
                    </button>

                    <div className="flex gap-2">
                      <a
                        href={`tel:${activeVehicle.driverPhone}`}
                        className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-2xs cursor-pointer"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{t('tracking.callDriver')} • {activeVehicle.driverPhone}</span>
                      </a>
                      <a
                        href={currentEvidence.image}
                        download={`BangChung_${activeVehicle.plate}_${currentEvidence.time}.jpg`}
                        className="py-2 px-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                        title={t('tracking.downloadEvidence')}
                      >
                        <Download className="w-3.5 h-3.5 text-slate-500" />
                      </a>
                    </div>
                  </div>
                </div>
              </div>

            </div>

            {/* =============================================================
                CARD 2: 3 FOLDER CẢNH BÁO: VÀNG, CAM, ĐỎ (KHUNG MÀU VÀNG THEO YÊU CẦU)
                ============================================================= */}
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-600" />
                    <span>{t('tracking.historyGalleryTitle')}</span>
                    <span className="text-xs font-bold font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      {folderFilteredHistory.length} {t('tracking.historyImagesCount')}
                    </span>
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {t('tracking.historyHint')}
                  </p>
                </div>

                {/* 3 Folder Cảnh báo: Vàng, Cam, Đỏ & Tất cả */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Folder Cảnh báo vàng */}
                  <button
                    type="button"
                    onClick={() => setEvidenceFolder('YELLOW')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      evidenceFolder === 'YELLOW'
                        ? 'bg-amber-50 border-amber-400 text-amber-900 ring-2 ring-amber-300 shadow-2xs'
                        : 'bg-white hover:bg-amber-50/50 border-slate-200 text-slate-600'
                    }`}
                  >
                    {evidenceFolder === 'YELLOW' ? <FolderOpen className="w-4 h-4 text-amber-600 shrink-0" /> : <Folder className="w-4 h-4 text-amber-500 shrink-0" />}
                    <span>{t('tracking.folderYellow')}</span>
                    <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                      evidenceFolder === 'YELLOW' ? 'bg-amber-200 text-amber-900' : 'bg-slate-100 text-slate-600'
                    }`}>
                      {historyCounts.yellow}
                    </span>
                  </button>

                  {/* Folder Cảnh báo cam */}
                  <button
                    type="button"
                    onClick={() => setEvidenceFolder('ORANGE')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      evidenceFolder === 'ORANGE'
                        ? 'bg-orange-50 border-orange-400 text-orange-900 ring-2 ring-orange-300 shadow-2xs'
                        : 'bg-white hover:bg-orange-50/50 border-slate-200 text-slate-600'
                    }`}
                  >
                    {evidenceFolder === 'ORANGE' ? <FolderOpen className="w-4 h-4 text-orange-600 shrink-0" /> : <Folder className="w-4 h-4 text-orange-500 shrink-0" />}
                    <span>{t('tracking.folderOrange')}</span>
                    <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                      evidenceFolder === 'ORANGE' ? 'bg-orange-200 text-orange-900' : 'bg-slate-100 text-slate-600'
                    }`}>
                      {historyCounts.orange}
                    </span>
                  </button>

                  {/* Folder Cảnh báo đỏ */}
                  <button
                    type="button"
                    onClick={() => setEvidenceFolder('RED')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      evidenceFolder === 'RED'
                        ? 'bg-rose-50 border-rose-400 text-rose-900 ring-2 ring-rose-300 shadow-2xs'
                        : 'bg-white hover:bg-rose-50/50 border-slate-200 text-slate-600'
                    }`}
                  >
                    {evidenceFolder === 'RED' ? <FolderOpen className="w-4 h-4 text-rose-600 shrink-0" /> : <Folder className="w-4 h-4 text-rose-500 shrink-0" />}
                    <span>{t('tracking.folderRed')}</span>
                    <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                      evidenceFolder === 'RED' ? 'bg-rose-200 text-rose-900' : 'bg-slate-100 text-slate-600'
                    }`}>
                      {historyCounts.red}
                    </span>
                  </button>

                  {/* Tất cả Folder */}
                  <button
                    type="button"
                    onClick={() => setEvidenceFolder('ALL')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      evidenceFolder === 'ALL'
                        ? 'bg-slate-900 border-slate-900 text-white shadow-2xs'
                        : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    <span>{t('tracking.folderAll')}</span>
                    <span className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold ${
                      evidenceFolder === 'ALL' ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      {historyCounts.total}
                    </span>
                  </button>
                </div>
              </div>

              {/* Lưới ảnh bằng chứng trong Folder */}
              {folderFilteredHistory.length === 0 ? (
                <div className="py-12 px-4 flex flex-col items-center justify-center text-center bg-slate-50/60 rounded-2xl border-2 border-dashed border-slate-200">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mb-3 shadow-inner ring-1 ring-amber-200/60">
                    <Folder className="w-7 h-7" />
                  </div>
                  <h4 className="text-sm font-extrabold text-slate-800">
                    {t('tracking.emptyFolderTitle')}
                  </h4>
                  <p className="text-xs text-slate-400 max-w-sm mt-1 leading-relaxed">
                    {t('tracking.emptyFolderDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {folderFilteredHistory.map((item, idx) => {
                    const isRed = item.alertLevel === 'RED' || item.severity === 'HIGH';
                    const isOrange = item.alertLevel === 'ORANGE' || (item.mar && item.mar >= 0.85);
                    const isYellow = item.alertLevel === 'YELLOW' || (!isRed && !isOrange);

                    return (
                      <div
                        key={`evidence-${item.id}-${idx}`}
                        onClick={() => {
                          setPreviewEvidence(item);
                          setLightboxImage(item.image);
                        }}
                        className={`bg-slate-50 rounded-xl border overflow-hidden shadow-2xs hover:shadow-md transition-all cursor-pointer group flex flex-col justify-between ${
                          isRed
                            ? 'hover:border-rose-300'
                            : isOrange
                              ? 'hover:border-orange-300'
                              : 'hover:border-amber-300'
                        }`}
                      >
                        <div className="relative h-44 bg-slate-900 overflow-hidden">
                          <img
                            src={item.image}
                            alt={item.typeName}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent opacity-80" />

                          {/* Huy hiệu Folder Cảnh báo trên ảnh */}
                          <div className="absolute top-2 left-2">
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded shadow flex items-center gap-1 ${
                                isRed
                                  ? 'bg-rose-600 text-white'
                                  : isOrange
                                    ? 'bg-orange-500 text-white'
                                    : 'bg-amber-500 text-white'
                              }`}
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-white" />
                              {isRed ? 'CẢNH BÁO ĐỎ' : isOrange ? 'CẢNH BÁO CAM' : 'CẢNH BÁO VÀNG'}
                            </span>
                          </div>

                          <div className="absolute top-2 right-2 p-1.5 bg-slate-900/80 rounded-lg text-white opacity-0 group-hover:opacity-100 transition shadow">
                            <ZoomIn className="w-3.5 h-3.5" />
                          </div>

                          {/* Thời gian và Tốc độ */}
                          <div className="absolute bottom-2 left-2 right-2 text-white text-[11px] font-mono flex justify-between items-center">
                            <span>🕒 {item.time}</span>
                            <span className="text-sky-300">⚡ {item.speed}</span>
                          </div>
                        </div>

                        <div className="p-3 text-xs flex flex-col justify-between flex-1 space-y-2">
                          <div>
                            <p className="font-bold text-slate-800 text-[11px] line-clamp-1">
                              {formatEvidenceTypeName(item.typeName)}
                            </p>
                            <p className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                              📍 {item.location}
                            </p>
                          </div>

                          {/* Chỉ số sinh trắc học ghi nhận: EAR và MAR */}
                          <div className="grid grid-cols-2 gap-1.5 py-1 px-1.5 bg-white rounded-lg border border-slate-100 text-[10px] font-mono">
                            <div>
                              <span className="text-slate-400 block text-[9px]">EAR (Mắt)</span>
                              <strong className={item.ear && item.ear < 0.25 ? 'text-rose-600' : 'text-emerald-600'}>
                                {item.ear?.toFixed(2) || '0.28'}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block text-[9px]">MAR (Miệng)</span>
                              <strong className={item.mar && item.mar >= 0.85 ? 'text-orange-600' : 'text-slate-700'}>
                                {item.mar?.toFixed(2) || '0.18'}
                              </strong>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-slate-200/60 flex justify-between items-center text-[10px] text-slate-400">
                            <span className="truncate max-w-[150px]">{item.duration ? `Thời lượng: ${item.duration}` : item.actionTaken}</span>
                            <span className="text-sky-600 font-bold group-hover:underline flex items-center gap-0.5 shrink-0">
                              {t('tracking.zoom')} <ExternalLink className="w-2.5 h-2.5" />
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
            </>
          )}
        </div>

      </div>

      {/* =========================================================================
          3. LIGHTBOX: XEM TOÀN MÀN HÌNH KHI BẤM VÀO BẤT KỲ ẢNH NÀO
          ========================================================================= */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-700 flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-3 bg-slate-950/80 border-b border-slate-800 flex justify-between items-center text-white">
              <span className="text-xs font-mono font-bold flex items-center gap-2">
                <Camera className="w-4 h-4 text-sky-400" />
                {t('tracking.lightboxTitle')} • {activeVehicle?.plate || ''}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxImage}
                  download="BangChung_ChiTiet.jpg"
                  className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('tracking.downloadEvidence')}
                </a>
                <button
                  onClick={() => setLightboxImage(null)}
                  className="p-1 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-hidden flex items-center justify-center p-2 bg-slate-950">
              <img
                src={lightboxImage}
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
