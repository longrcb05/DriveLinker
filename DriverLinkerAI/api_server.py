"""
DriverLinkerAI/api_server.py

Cloud Edge AI Server cho Hugging Face Spaces — đồng bộ 100% engine với localhost `main.py`:
- Nạp đúng mô hình YOLO (best.pt, fallback yolov8n.pt) + MediaPipe FaceLandmarker (face_landmarker.task).
- Dùng trực tiếp `Config`, `FatigueManager`, `WarningLogger`, `calculate_ear`, `calculate_mar`,
  `calculate_head_pitch`, `SmoothBox`, `format_vietnamese_label`, `draw_smart_face_box`.
- Hỗ trợ đầy đủ 4 mức cảnh báo (Normal / Warning / Orange / Danger) + Unknown (không thấy khuôn mặt >= 2s),
  Peak Frame Buffer, chụp ảnh bằng chứng có HUD + 6 dòng metadata, state machine âm thanh
  (EMERGENCY / ORANGE_VOICE / POST_RED_VOICE / YAWN / FACE_MISSING / NONE), bộ đếm vi phạm đầy đủ.
- Đẩy bất đồng bộ kết quả AI (/api/iot/ai-results), cảnh báo (/api/iot/alerts), ảnh bằng chứng JSON base64
  (/api/iot/evidence) và tọa độ GPS (/api/iot/telemetry) sang Render backend-next theo đúng schema IoTClient.
"""

import asyncio
import base64
import json
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import cv2
import mediapipe as mp
import numpy as np
import requests
from fastapi import FastAPI, File, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision as mp_vision
from PIL import Image, ImageDraw, ImageFont
from ultralytics import YOLO

from canhbao import WarningLogger
from config import BASE_DIR, Config, resolve_ai_path
from fatigue_manager import FatigueManager
from gps_locator import reverse_geocode_address
from iot_client import load_ai_env
from utils import calculate_ear, calculate_head_pitch, calculate_mar

load_ai_env()

# Tối ưu số luồng OpenCV trên môi trường container CPU (tránh thread contention trên HF Spaces)
try:
    cv2.setNumThreads(2)
except Exception:
    pass

# Nguồn thời gian thống nhất múi giờ Việt Nam (UTC+7) cho toàn bộ ảnh bằng chứng, tên file & API
VN_TZ = timezone(timedelta(hours=7))
STANDARD_EVIDENCE_WIDTH = 640
STANDARD_EVIDENCE_HEIGHT = 480


def now_vn() -> datetime:
    """Trả về datetime hiện tại chuẩn múi giờ Việt Nam (UTC+7) bất kể server container đặt UTC+0."""
    return datetime.now(VN_TZ)


def format_vn_display(dt: datetime) -> str:
    return dt.astimezone(VN_TZ).strftime("%d/%m/%Y %H:%M:%S")


def format_vn_filename(dt: datetime) -> str:
    return dt.astimezone(VN_TZ).strftime("%Y%m%d_%H%M%S")


def to_utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()

# ============================================================
# Cấu hình kết nối Backend (Render) & Font tiếng Việt
# ============================================================
BACKEND_API_URL = (
    os.getenv("BACKEND_API_URL")
    or os.getenv("BACKEND_URL")
    or "https://drivelinker-2hyz.onrender.com"
).strip().rstrip("/")
IOT_API_KEY = (os.getenv("IOT_API_KEY") or os.getenv("DEVICE_TOKEN") or "").strip()
DEFAULT_DEVICE_CODE = os.getenv("DEVICE_CODE", "").strip()
SESSION_TTL_SECONDS = 900  # 15 phút không hoạt động tự dọn session
SESSION_LOG_ROOT = os.path.join("/tmp" if os.name != "nt" else BASE_DIR, "dl_cloud_sessions")
os.makedirs(SESSION_LOG_ROOT, exist_ok=True)


def _load_vietnamese_font(size: int = 16) -> ImageFont.ImageFont:
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    ]
    for fp in candidates:
        if os.path.isfile(fp):
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                continue
    return ImageFont.load_default()


VIETNAMESE_FONT = _load_vietnamese_font(15)
EVIDENCE_META_FONT = _load_vietnamese_font(14)


# ============================================================
# Khởi tạo mô hình AI giống 100% localhost main.py
# ============================================================
_model_lock = threading.Lock()
_yolo_model: Optional[YOLO] = None
_yolo_model_name = "none"
_face_landmarker: Optional[mp_vision.FaceLandmarker] = None


def _init_models() -> None:
    global _yolo_model, _yolo_model_name, _face_landmarker

    yolo_candidates = [
        getattr(Config, "YOLO_MODEL_PATH", resolve_ai_path("runs", "detect", "train", "weights", "best.pt")),
        resolve_ai_path("best.pt"),
        resolve_ai_path("yolov8n.pt"),
    ]
    for candidate in yolo_candidates:
        if candidate and os.path.isfile(candidate):
            try:
                _yolo_model = YOLO(candidate)
                _yolo_model_name = os.path.basename(candidate)
                # Warmup 1 khung ảnh rỗng ở đúng chuẩn 640x480 giống localhost main.py
                try:
                    _yolo_model(np.zeros((Config.FRAME_HEIGHT, Config.FRAME_WIDTH, 3), dtype=np.uint8), conf=getattr(Config, "YOLO_CONF_THRESHOLD", 0.45), max_det=1, verbose=False, device="cpu")
                except Exception:
                    pass
                print(f"✅ [CloudAI] Đã nạp & warmup YOLO model (chuẩn 640x480 giống localhost main.py): {candidate}")
                break
            except Exception as exc:
                print(f"⚠️ [CloudAI] Lỗi nạp YOLO {candidate}: {exc}")

    landmarker_path = getattr(Config, "FACE_LANDMARKER_PATH", resolve_ai_path("face_landmarker.task"))
    if os.path.isfile(landmarker_path):
        try:
            base_options = mp_python.BaseOptions(model_asset_path=landmarker_path)
            options = mp_vision.FaceLandmarkerOptions(
                base_options=base_options,
                num_faces=1,
                min_face_detection_confidence=Config.MIN_FACE_CONFIDENCE,
                min_face_presence_confidence=Config.MIN_FACE_CONFIDENCE,
                min_tracking_confidence=Config.MIN_LANDMARK_CONFIDENCE,
            )
            _face_landmarker = mp_vision.FaceLandmarker.create_from_options(options)
            print(f"✅ [CloudAI] Đã nạp MediaPipe FaceLandmarker: {landmarker_path}")
        except Exception as exc:
            print(f"❌ [CloudAI] Lỗi nạp FaceLandmarker {landmarker_path}: {exc}")
    else:
        print(f"❌ [CloudAI] Không tìm thấy file {landmarker_path}")


_init_models()


# ============================================================
# Helper đồ họa & định dạng (đồng bộ 1:1 với main.py)
# ============================================================
class SmoothBox:
    """Bộ lọc EMA làm mịn tọa độ bounding box chống rung giật (y hệt main.py)."""

    def __init__(self, alpha: float = 0.35):
        self.alpha = alpha
        self.current_box: Optional[List[float]] = None

    def update(self, new_box: Optional[List[int]]) -> Optional[List[int]]:
        if new_box is None:
            self.current_box = None
            return None
        if self.current_box is None:
            self.current_box = [float(c) for c in new_box]
        else:
            for i in range(4):
                self.current_box[i] = self.alpha * new_box[i] + (1.0 - self.alpha) * self.current_box[i]
        return [int(round(c)) for c in self.current_box]

    def reset(self) -> None:
        self.current_box = None


def format_vietnamese_label(text_or_reason: Any, status: Optional[str] = None, conf: Optional[float] = None) -> str:
    raw = str(text_or_reason or "").strip()
    if ":" in raw:
        raw = raw.split(":", 1)[1].strip()
    r = raw.upper()

    if "KHONG_THAY_KHUON_MAT" in r or "KHONG THAY KHUON MAT" in r or "NO_FACE" in r:
        label_vn = "Không thấy khuôn mặt"
    elif "NGU GAT" in r or "NGU" in r or "MICROSLEEP" in r:
        label_vn = "Ngủ gật"
    elif "NGAP SAU" in r:
        label_vn = "Ngáp sâu"
    elif "NGAP NHE" in r or "NGAP" in r or "YAWN" in r:
        label_vn = "Ngáp"
    elif "CHOP MAT" in r or "CHOP" in r:
        label_vn = "Chớp mắt chậm"
    elif "GUC DAU" in r:
        label_vn = "Gục đầu"
    elif "CUI DAU" in r:
        label_vn = "Cúi đầu"
    elif "NHAM MAT" in r:
        label_vn = "Nhắm mắt"
    elif "ALERT" in r or "TINH TAO" in r or r == "NORMAL":
        label_vn = "Tỉnh táo"
    elif status == "Danger":
        label_vn = "Ngủ gật"
    elif status == "Orange":
        label_vn = "Buồn ngủ"
    elif status == "Warning":
        label_vn = "Mệt mỏi"
    elif status == "Unknown":
        label_vn = "Mất tập trung"
    elif status == "Normal":
        label_vn = "Tỉnh táo"
    else:
        label_vn = raw if raw else "Tỉnh táo"

    if conf is not None:
        label_vn = f"{label_vn} {int(conf * 100)}%"
    return label_vn


def classify_alert_type(reason_text: Any, warning_level: str = "") -> str:
    """
    Phân loại chính xác alertType gửi về Backend/DB/Analytics để không gộp nhầm
    cảnh báo vàng (SLOW_BLINK, YAWN) hay mất tập trung (HEAD_DROP, NO_FACE) vào DROWSINESS.
    """
    r = str(reason_text or "").upper()
    lvl = str(warning_level or "").strip().lower()
    if (
        lvl == "unknown"
        or "KHONG_THAY_KHUON_MAT" in r
        or "KHONG THAY KHUON MAT" in r
        or "KHÔNG THẤY KHUÔN MẶT" in r
        or "NO_FACE" in r
    ):
        return "NO_FACE"
    if "CHOP MAT" in r or "CHOP_MAT" in r or "SLOW_BLINK" in r:
        return "SLOW_BLINK"
    if "NGAP" in r or "YAWN" in r:
        return "YAWN"
    if ("GUC DAU" in r or "GUC_DAU" in r or "CUI DAU" in r or "CUI_DAU" in r or "HEAD_DROP" in r) and (
        "NHAM MAT" not in r and "NGU GAT" not in r
    ):
        return "HEAD_DROP"
    if "5 LAN VANG" in r or "5_LAN_VANG" in r or "CANH BAO CAM" in r:
        return "DROWSINESS"
    return "DROWSINESS"


def draw_smart_face_box(
    img: np.ndarray,
    box: Optional[List[int]],
    label: str,
    color: tuple[int, int, int] = (0, 255, 0),
    corner_len: int = 18,
    thickness: int = 2,
) -> None:
    """Vẽ khung mặt 4 góc vuông + nhãn tiếng Việt có dấu giống 100% main.py."""
    if box is None:
        return
    x1, y1, x2, y2 = box
    w, h = x2 - x1, y2 - y1
    if w <= 10 or h <= 10:
        return

    cv2.rectangle(img, (x1, y1), (x2, y2), color, 1, cv2.LINE_AA)
    cl = min(corner_len, max(6, w // 4), max(6, h // 4))
    cv2.line(img, (x1, y1), (x1 + cl, y1), color, thickness + 1)
    cv2.line(img, (x1, y1), (x1, y1 + cl), color, thickness + 1)
    cv2.line(img, (x2, y1), (x2 - cl, y1), color, thickness + 1)
    cv2.line(img, (x2, y1), (x2, y1 + cl), color, thickness + 1)
    cv2.line(img, (x1, y2), (x1 + cl, y2), color, thickness + 1)
    cv2.line(img, (x1, y2), (x1, y2 - cl), color, thickness + 1)
    cv2.line(img, (x2, y2), (x2 - cl, y2), color, thickness + 1)
    cv2.line(img, (x2, y2), (x2, y2 - cl), color, thickness + 1)

    if label:
        clean_label = format_vietnamese_label(label)
        bbox = VIETNAMESE_FONT.getbbox(clean_label)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        badge_h = max(th + 8, 22)
        badge_y1 = max(0, y1 - badge_h)
        badge_y2 = y1
        badge_x2 = min(img.shape[1], x1 + tw + 16)

        cv2.rectangle(img, (x1, badge_y1), (badge_x2, badge_y2), (20, 20, 20), -1)
        cv2.rectangle(img, (x1, badge_y1), (badge_x2, badge_y2), color, 1)

        roi_w = badge_x2 - x1
        roi_h = badge_y2 - badge_y1
        if roi_w > 0 and roi_h > 0:
            badge_roi = img[badge_y1:badge_y2, x1:badge_x2]
            pil_img = Image.fromarray(cv2.cvtColor(badge_roi, cv2.COLOR_BGR2RGB))
            draw = ImageDraw.Draw(pil_img)
            draw.text((8, max(0, (roi_h - th) // 2 - 1)), clean_label, font=VIETNAMESE_FONT, fill=(255, 255, 255))
            img[badge_y1:badge_y2, x1:badge_x2] = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)


def build_evidence_jpeg(
    frame_bgr: np.ndarray,
    reason_text: str,
    warning_level: str,
    display_time: str,
    plate: str,
    location_text: str,
    face_box: Optional[List[int]] = None,
    box_label: Optional[str] = None,
    event_dt: Optional[datetime] = None,
) -> tuple[bytes, str, str]:
    """
    Tạo ảnh bằng chứng chuẩn kích thước 640x480 giống hệt Localhost main.py:
    - Bảo đảm độ phân giải đầu ra luôn đúng 640x480 (không bị thu nhỏ trên Deploy).
    - Vẽ khung mặt góc chữ L + nhãn tiếng Việt có dấu + 5 dòng metadata (đã bỏ dòng tốc độ, giữ nguyên định vị GPS).
    - Tên file và thời gian dùng đúng múi giờ Việt Nam (UTC+7).
    """
    if warning_level == "Warning":
        folder_name = "CanhBaoVang"
        level_lbl = "VANG"
        lbl_color_bgr = (0, 255, 255)
        lbl_color_rgb = (255, 255, 0)
    elif warning_level == "Orange":
        folder_name = "CanhBaoCam"
        level_lbl = "CAM"
        lbl_color_bgr = (0, 165, 255)
        lbl_color_rgb = (255, 165, 0)
    elif warning_level == "Unknown":
        folder_name = "Unknown"
        level_lbl = "UNKNOWN"
        lbl_color_bgr = (220, 140, 255)
        lbl_color_rgb = (255, 140, 220)
    else:
        folder_name = "CanhBaoDo"
        level_lbl = "DO"
        lbl_color_bgr = (0, 0, 255)
        lbl_color_rgb = (255, 59, 69)

    src_h, src_w = frame_bgr.shape[:2]
    scaled_box = list(face_box) if face_box is not None else None
    if src_w != STANDARD_EVIDENCE_WIDTH or src_h != STANDARD_EVIDENCE_HEIGHT:
        interp = cv2.INTER_CUBIC if src_w < STANDARD_EVIDENCE_WIDTH else cv2.INTER_AREA
        evidence_frame = cv2.resize(
            frame_bgr,
            (STANDARD_EVIDENCE_WIDTH, STANDARD_EVIDENCE_HEIGHT),
            interpolation=interp,
        )
        if scaled_box is not None and src_w > 0 and src_h > 0:
            sx = STANDARD_EVIDENCE_WIDTH / float(src_w)
            sy = STANDARD_EVIDENCE_HEIGHT / float(src_h)
            scaled_box = [
                int(round(scaled_box[0] * sx)),
                int(round(scaled_box[1] * sy)),
                int(round(scaled_box[2] * sx)),
                int(round(scaled_box[3] * sy)),
            ]
    else:
        evidence_frame = frame_bgr.copy()

    if scaled_box is not None:
        draw_smart_face_box(
            evidence_frame,
            scaled_box,
            label=box_label or format_vietnamese_label(reason_text, warning_level),
            color=lbl_color_bgr,
        )

    lines = [
        f"MUC CANH BAO : {level_lbl}",
        f"VI PHAM      : {reason_text}",
        f"THOI GIAN    : {display_time}",
        f"BIEN SO XE   : {plate or 'CHUA_GAN_XE'}",
        f"DINH VI      : {location_text}",
    ]

    # Vẽ 5 dòng metadata bằng Pillow TrueType để hiển thị đầy đủ tiếng Việt có dấu (địa chỉ phường/xã/thành phố)
    pil_img = Image.fromarray(cv2.cvtColor(evidence_frame, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(pil_img)
    for i, line in enumerate(lines):
        y = 10 + 22 * i
        fill_rgb = lbl_color_rgb if i == 0 else (255, 255, 255)
        draw.text((10, y), line, font=EVIDENCE_META_FONT, fill=fill_rgb, stroke_width=1, stroke_fill=(0, 0, 0))
    evidence_frame = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)

    ok, buf = cv2.imencode(".jpg", evidence_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 86])
    jpeg_bytes = buf.tobytes() if ok else b""

    safe_name = (
        reason_text.replace(" ", "_")
        .replace("/", "_")
        .replace("(", "")
        .replace(")", "")
        .replace("|", "_")
    )
    ts_str = format_vn_filename(event_dt or now_vn())
    file_name = f"{level_lbl}_{safe_name}_{ts_str}.jpg"
    return jpeg_bytes, folder_name, file_name


# ============================================================
# Đẩy bất đồng bộ sang Render backend-next (chuẩn 100% IoTClient)
# ============================================================
_http_session = requests.Session()


def _iot_headers(device_code: str) -> Dict[str, str]:
    resolved_code = (device_code or DEFAULT_DEVICE_CODE or "PI-001").strip()
    return {
        "Content-Type": "application/json",
        "X-Device-Code": resolved_code,
        "X-Device-Token": IOT_API_KEY,
        "x-api-key": IOT_API_KEY,
    }


def _post_iot_sync(endpoint: str, device_code: str, payload: Dict[str, Any], timeout: float = 8.0) -> None:
    if not BACKEND_API_URL or not IOT_API_KEY:
        return
    try:
        url = f"{BACKEND_API_URL}{endpoint}"
        resp = _http_session.post(url, json=payload, headers=_iot_headers(device_code), timeout=timeout)
        if resp.status_code >= 400:
            print(f"⚠️ [CloudIoT] POST {endpoint} -> {resp.status_code}: {resp.text[:180]}")
    except Exception as exc:
        print(f"⚠️ [CloudIoT] POST {endpoint} error: {exc}")


def _dispatch_iot_async(endpoint: str, device_code: str, payload: Dict[str, Any], timeout: float = 8.0) -> None:
    threading.Thread(
        target=_post_iot_sync,
        args=(endpoint, device_code, payload, timeout),
        daemon=True,
    ).start()


# ============================================================
# Quản lý trạng thái phiên CloudCameraSession (đồng bộ 1:1 main.py)
# ============================================================
class CloudCameraSession:
    def __init__(self, session_id: str, plate: str, device_code: str):
        self.session_id = session_id
        self.plate = plate.strip().upper()
        self.device_code = device_code.strip().upper() or DEFAULT_DEVICE_CODE
        self.last_active = time.time()
        self.lock = threading.Lock()

        # Logger in-memory riêng cho từng session (disable_disk_io=True để không rò rỉ OS thread / đĩa trên Cloud)
        safe_sid = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in session_id)[:48]
        session_dir = os.path.join(SESSION_LOG_ROOT, safe_sid)
        self.warning_logger = WarningLogger(
            log_file=os.path.join(session_dir, "canh_bao_log.json"),
            text_log_file=os.path.join(session_dir, "canh_bao_log.txt"),
            disable_disk_io=True,
        )
        self.fatigue_manager = FatigueManager(warning_logger=self.warning_logger)
        self.face_box_smoother = SmoothBox(alpha=getattr(Config, "YOLO_SMOOTH_ALPHA", 0.35))

        # Trạng thái cảnh báo âm thanh & phục hồi (giống main.py)
        self.is_alerting = False
        self.alert_start_time = 0.0
        self.alert_reason_type: Optional[str] = None
        self.last_alert_stop_time = 0.0
        self.last_evidence_time = 0.0
        self.prev_status = "Normal"

        self.last_face_seen_time = time.time()
        self.is_face_missing_alerting = False
        self.last_face_missing_sound_time = 0.0
        self.last_face_missing_evidence_time = 0.0
        self.face_was_lost = False
        self.distraction_count = 0

        # Peak Frame Buffer (giống main.py) — lưu kèm chính xác bộ chỉ số EAR/MAR đo được tại đúng khung hình đỉnh điểm
        self.best_eye_frame: Optional[np.ndarray] = None
        self.best_eye_box: Optional[List[int]] = None
        self.min_ear_val = 999.0
        self.best_eye_ear: Optional[float] = None
        self.best_eye_mar: Optional[float] = None

        self.best_mouth_frame: Optional[np.ndarray] = None
        self.best_mouth_box: Optional[List[int]] = None
        self.max_mar_val = -1.0
        self.best_mouth_ear: Optional[float] = None
        self.best_mouth_mar: Optional[float] = None

        self.best_head_frame: Optional[np.ndarray] = None
        self.best_head_box: Optional[List[int]] = None
        self.max_pitch_val = -999.0
        self.best_head_ear: Optional[float] = None
        self.best_head_mar: Optional[float] = None

        # FPS thực tế (EMA), bộ đếm cadence YOLO & đồng bộ IoT định kỳ
        self.prev_mono = time.monotonic()
        self.fps = 0.0
        self.frame_seq = 0
        # Mặc định chạy YOLO ở MỌI khung hình (yolo_every_n=1) giống 100% localhost main.py
        self.yolo_every_n = max(1, int(os.getenv("YOLO_EVERY_N_FRAMES", "1")))
        self.cached_yolo_box: Optional[List[int]] = None
        self.cached_yolo_label: Optional[str] = None
        self.cached_yolo_conf = 0.0
        self.last_iot_ai_sync = 0.0
        self.last_iot_gps_sync = 0.0
        self.last_lat: Optional[float] = None
        self.last_lng: Optional[float] = None
        self.last_address: str = ""
        self._last_geocoded_grid: str = ""
        # Trạng thái vận hành xe: True = đang lái xe (MOVING), False = dừng xe (STOPPED)
        # Mất tập trung (không thấy khuôn mặt) chỉ tính khi xe đang lái, không tính khi dừng xe.
        self.is_driving: bool = True

    def set_driving_state(self, is_driving: bool) -> None:
        next_state = bool(is_driving)
        changed = next_state != self.is_driving
        self.is_driving = next_state
        if not self.is_driving:
            self.is_face_missing_alerting = False
        if changed and self.last_lat is not None and self.last_lng is not None:
            telemetry_payload: Dict[str, Any] = {
                "eventId": f"GPS-{uuid.uuid4().hex[:16]}",
                "latitude": self.last_lat,
                "longitude": self.last_lng,
                "movementStatus": "MOVING" if self.is_driving else "STOPPED",
                "recordedAt": to_utc_iso(now_vn()),
            }
            if self.plate:
                telemetry_payload["vehiclePlate"] = self.plate[:30]
            _dispatch_iot_async("/api/iot/telemetry", self.device_code, telemetry_payload)

    def update_gps(self, lat: float, lng: float, address_hint: str = "") -> None:
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0) or (lat == 0.0 and lng == 0.0):
            return
        self.last_lat = round(float(lat), 6)
        self.last_lng = round(float(lng), 6)
        if address_hint and address_hint.strip():
            self.last_address = address_hint.strip()[:240]

        # Chuyển đổi tọa độ GPS sang địa chỉ thực tế trong luồng nền (kèm cache ô lưới ~11m)
        grid_key = f"{self.last_lat:.4f},{self.last_lng:.4f}"
        grid_changed = grid_key != self._last_geocoded_grid
        if grid_changed:
            self._last_geocoded_grid = grid_key
            lat_snap, lng_snap = self.last_lat, self.last_lng

            def _resolve_addr() -> None:
                addr = reverse_geocode_address(lat_snap, lng_snap)
                if addr:
                    self.last_address = addr

            threading.Thread(target=_resolve_addr, daemon=True).start()

        now = time.time()
        # Đẩy GPS ngay lần đầu / khi dịch chuyển ô lưới hoặc định kỳ mỗi 10s (kèm vehiclePlate & movementStatus)
        if grid_changed or (now - self.last_iot_gps_sync >= 10.0):
            self.last_iot_gps_sync = now
            telemetry_payload: Dict[str, Any] = {
                "eventId": f"GPS-{uuid.uuid4().hex[:16]}",
                "latitude": self.last_lat,
                "longitude": self.last_lng,
                "movementStatus": "MOVING" if self.is_driving else "STOPPED",
                "recordedAt": to_utc_iso(now_vn()),
            }
            if self.plate:
                telemetry_payload["vehiclePlate"] = self.plate[:30]
            _dispatch_iot_async("/api/iot/telemetry", self.device_code, telemetry_payload)

    def reset(self) -> None:
        with self.lock:
            now = time.time()
            self.fatigue_manager = FatigueManager(warning_logger=self.warning_logger)
            self.warning_logger.reset_yellow_counter(now)
            self.face_box_smoother.reset()
            self.is_alerting = False
            self.alert_reason_type = None
            self.prev_status = "Normal"
            self.last_face_seen_time = now
            self.is_face_missing_alerting = False
            self.face_was_lost = False
            self.distraction_count = 0
            self.best_eye_frame = self.best_mouth_frame = self.best_head_frame = None
            self.best_eye_box = self.best_mouth_box = self.best_head_box = None
            self.min_ear_val = 999.0
            self.best_eye_ear = self.best_eye_mar = None
            self.max_mar_val = -1.0
            self.best_mouth_ear = self.best_mouth_mar = None
            self.max_pitch_val = -999.0
            self.best_head_ear = self.best_head_mar = None
            self.frame_seq = 0
            self.cached_yolo_box = None
            self.cached_yolo_label = None
            self.cached_yolo_conf = 0.0

    def process_frame(self, frame: np.ndarray, plate_override: str = "", device_override: str = "") -> Dict[str, Any]:
        with self.lock:
            t_proc_start = time.monotonic()
            if plate_override.strip():
                self.plate = plate_override.strip().upper()
            if device_override.strip():
                self.device_code = device_override.strip().upper()

            event_dt = now_vn()
            current_loop_time = event_dt.timestamp()
            self.last_active = current_loop_time
            self.frame_seq += 1
            now_mono = time.monotonic()
            dt_mono = now_mono - self.prev_mono
            if dt_mono > 0.0005:
                inst_fps = 1.0 / dt_mono
                self.fps = inst_fps if self.fps <= 0.0 else (0.85 * self.fps + 0.15 * inst_fps)
            self.prev_mono = now_mono

            # Nếu kết nối mạng bị treo hoặc reconnect sau > 1.5s -> reset bộ đếm thời gian tạm để tránh báo Đỏ giả
            if self.frame_seq > 1 and dt_mono > 1.5:
                self.fatigue_manager.reset_transient_timers(current_loop_time)
                self.last_face_seen_time = current_loop_time

            fh, fw = frame.shape[:2]
            ear = None
            ear_val_float: Optional[float] = None
            mar: Optional[float] = None
            pitch_val: Optional[float] = None
            face_detected = False
            face_missing = False
            missing_duration = 0.0
            evidence_captured: Optional[Dict[str, str]] = None

            best_yolo_box: Optional[List[int]] = None
            best_yolo_label: Optional[str] = None
            best_yolo_conf = 0.0
            yolo_conf_thresh = getattr(Config, "YOLO_CONF_THRESHOLD", 0.45)

            # Đồng bộ 100% pipeline nhận diện gốc của localhost main.py:
            # 1. Không thu nhỏ khung hình về 320x240 — giữ nguyên khung gốc 640x480 cho cả YOLO và MediaPipe FaceLandmarker
            #    để bảo toàn độ nhạy nhận diện mắt/miệng/khuôn mặt trong điều kiện thiếu sáng hoặc đeo kính.
            rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            with _model_lock:
                # 1. Pipeline YOLO (y hệt main.py: chạy trực tiếp trên frame gốc, không ép imgsz=320)
                should_run_yolo = (
                    _yolo_model is not None
                    and (self.yolo_every_n <= 1 or (self.frame_seq % self.yolo_every_n == 1))
                )
                if should_run_yolo and _yolo_model is not None:
                    try:
                        results = _yolo_model(
                            frame,
                            conf=yolo_conf_thresh,
                            max_det=1,
                            verbose=False,
                            device="cpu",
                        )
                        max_w = fw * getattr(Config, "MAX_BOX_WIDTH_RATIO", 0.70)
                        max_h = fh * getattr(Config, "MAX_BOX_HEIGHT_RATIO", 0.80)
                        found_box = None
                        found_label = None
                        found_conf = 0.0
                        for r in results:
                            if len(r.boxes) > 0:
                                b = r.boxes[0]
                                bx1, by1, bx2, by2 = map(int, b.xyxy[0])
                                bw, bh = bx2 - bx1, by2 - by1
                                if 30 < bw < max_w and 30 < bh < max_h:
                                    found_box = [bx1, by1, bx2, by2]
                                    found_label = _yolo_model.names[int(b.cls[0])]
                                    found_conf = float(b.conf[0])
                        self.cached_yolo_box = found_box
                        self.cached_yolo_label = found_label
                        self.cached_yolo_conf = found_conf
                    except Exception as yolo_exc:
                        print(f"⚠️ [CloudAI] YOLO frame inference skipped: {yolo_exc}")

                best_yolo_box = self.cached_yolo_box
                best_yolo_label = self.cached_yolo_label
                best_yolo_conf = self.cached_yolo_conf

                # 2. Pipeline MediaPipe FaceLandmarker trên nguyên ảnh gốc 640x480 (y hệt main.py)
                results_mp = None
                if _face_landmarker is not None:
                    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb_frame)
                    results_mp = _face_landmarker.detect(mp_image)

            raw_face_box: Optional[List[int]] = None
            fm = self.fatigue_manager
            if self.last_address:
                location_text = self.last_address
            elif self.last_lat is not None and self.last_lng is not None:
                location_text = f"{self.last_lat:.5f}, {self.last_lng:.5f}"
            else:
                location_text = "Chưa xác định vị trí"

            if results_mp and results_mp.face_landmarks:
                face_detected = True
                landmarks = results_mp.face_landmarks[0]
                self.last_face_seen_time = current_loop_time

                xs = [lm.x for lm in landmarks]
                ys = [lm.y for lm in landmarks]
                min_x, max_x = int(min(xs) * fw), int(max(xs) * fw)
                min_y, max_y = int(min(ys) * fh), int(max(ys) * fh)
                face_w = max_x - min_x
                face_h = max_y - min_y
                pad_x = int(face_w * 0.12)
                pad_y_top = int(face_h * 0.20)
                pad_y_bot = int(face_h * 0.08)
                raw_face_box = [
                    max(0, min_x - pad_x),
                    max(0, min_y - pad_y_top),
                    min(fw, max_x + pad_x),
                    min(fh, max_y + pad_y_bot),
                ]
                smoothed_face_box = self.face_box_smoother.update(raw_face_box)

                if self.is_face_missing_alerting:
                    self.is_face_missing_alerting = False

                # Tính đồng thời cả EAR, MAR, Pitch trên cùng 1 khung hình trước khi lưu Peak Frame Buffer
                # để mỗi ảnh đỉnh điểm lưu trọn vẹn đúng cặp (EAR, MAR) thật đo được tại đúng khoảnh khắc chụp ảnh
                if Config.ENABLE_EYE_DETECTION:
                    ear = calculate_ear(landmarks)
                    ear_val_float = float(ear[2] if isinstance(ear, (tuple, list)) else ear)
                if Config.ENABLE_YAWN_DETECTION:
                    mar = float(calculate_mar(landmarks))
                if Config.ENABLE_HEAD_DETECTION:
                    pitch_val = float(calculate_head_pitch(landmarks))

                if Config.ENABLE_EYE_DETECTION and ear is not None and ear_val_float is not None:
                    if ear_val_float <= Config.EAR_CLOSED:
                        if self.best_eye_frame is None or ear_val_float < self.min_ear_val:
                            self.min_ear_val = ear_val_float
                            self.best_eye_frame = frame.copy()
                            self.best_eye_box = list(smoothed_face_box) if smoothed_face_box else None
                            self.best_eye_ear = ear_val_float
                            self.best_eye_mar = mar
                    fm.update_eyes(ear, current_loop_time)

                if Config.ENABLE_YAWN_DETECTION and mar is not None:
                    if mar >= getattr(Config, "MAR_LIGHT_YAWN", 0.70):
                        if self.best_mouth_frame is None or mar > self.max_mar_val:
                            self.max_mar_val = mar
                            self.best_mouth_frame = frame.copy()
                            self.best_mouth_box = list(smoothed_face_box) if smoothed_face_box else None
                            self.best_mouth_ear = ear_val_float
                            self.best_mouth_mar = mar
                    fm.update_mouth(mar, current_loop_time)

                if Config.ENABLE_HEAD_DETECTION and pitch_val is not None:
                    if pitch_val > Config.HEAD_DROP_ANGLE:
                        if self.best_head_frame is None or pitch_val > self.max_pitch_val:
                            self.max_pitch_val = pitch_val
                            self.best_head_frame = frame.copy()
                            self.best_head_box = list(smoothed_face_box) if smoothed_face_box else None
                            self.best_head_ear = ear_val_float
                            self.best_head_mar = mar
                    fm.update_head(pitch_val, current_loop_time)

                fm.apply_decay(current_loop_time)

                # Phục hồi nhanh (bảo toàn ORANGE_VOICE / POST_RED_VOICE theo AI-H4)
                if self.face_was_lost:
                    if fm.is_driver_alert:
                        is_voice_speaking = self.alert_reason_type in ("ORANGE_VOICE", "POST_RED_VOICE")
                        if not is_voice_speaking and (getattr(fm, "red_alert_face_lost", False) or self.is_alerting):
                            self.is_alerting = False
                            self.alert_reason_type = None
                            self.last_alert_stop_time = current_loop_time
                            fm.red_alert_face_lost = False
                            fm.score = 0
                            fm.violation_reason = ""
                            fm.reset_all_penalties(current_loop_time)
                    self.face_was_lost = False
            else:
                self.face_was_lost = True
                self.face_box_smoother.reset()
                raw_face_box = best_yolo_box if best_yolo_box else None
                smoothed_face_box = self.face_box_smoother.update(raw_face_box)
                missing_duration = current_loop_time - self.last_face_seen_time
                fm.on_face_lost(current_loop_time, missing_duration=missing_duration)

                if Config.ALERT_ON_FACE_MISSING and missing_duration >= Config.FACE_MISSING_TIME:
                    if self.is_driving:
                        face_missing = True
                        self.is_face_missing_alerting = True
                        if current_loop_time - self.last_face_missing_evidence_time >= 5.0:
                            self.last_face_missing_evidence_time = current_loop_time
                            self.distraction_count += 1
                            disp_missing = format_vn_display(event_dt)
                            missing_reason = f"KHONG_THAY_KHUON_MAT_{missing_duration:.1f}s"
                            reason_vn = f"Mất tập trung - Không thấy khuôn mặt khi đang lái ({missing_duration:.1f}s)"
                            eid = self._push_alert_to_backend(
                                alert_type="NO_FACE",
                                severity_level="WARNING",
                                drowsiness_score=0,
                                reason=reason_vn,
                                folder="Unknown",
                                ear=0.0,
                                mar=0.0,
                                event_dt=event_dt,
                            )
                            evidence_captured = self._dispatch_evidence_render_async(
                                frame_bgr=frame.copy(),
                                reason_text=missing_reason,
                                backend_reason=reason_vn,
                                warning_level="Unknown",
                                display_time=disp_missing,
                                location_text=location_text,
                                face_box=None,
                                box_label=None,
                                drowsiness_score=0,
                                ear=0.0,
                                mar=0.0,
                                alert_event_id=eid,
                                event_dt=event_dt,
                                duration=f"{missing_duration:.1f}s",
                            )
                    else:
                        # Xe đang dừng: không tính lỗi mất tập trung và không gửi cảnh báo NO_FACE lên hệ thống
                        face_missing = False
                        self.is_face_missing_alerting = False

            # 3. Quản lý trạng thái & âm thanh cảnh báo (y hệt main.py dòng 729-855)
            status, _color, should_alert, violation_reason = fm.get_status(current_loop_time)

            if self.is_alerting:
                alert_elapsed = current_loop_time - self.alert_start_time
                if fm.is_active_hazard and self.alert_reason_type != "EMERGENCY":
                    self.alert_reason_type = "EMERGENCY"
                    self.alert_start_time = current_loop_time

                dismiss_alert = False
                if self.alert_reason_type == "YAWN":
                    if (not fm.is_yawning) or (alert_elapsed >= Config.YAWN_ALERT_DURATION):
                        dismiss_alert = True
                elif self.alert_reason_type == "ORANGE_VOICE":
                    voice_dur = getattr(Config, "ORANGE_VOICE_DURATION", getattr(Config, "DROWSY_VOICE_DURATION", 4.5))
                    if alert_elapsed >= voice_dur:
                        dismiss_alert = True
                        fm.reset_all_penalties(current_loop_time)
                elif self.alert_reason_type == "POST_RED_VOICE":
                    if fm.is_active_hazard:
                        self.alert_reason_type = "EMERGENCY"
                        self.alert_start_time = current_loop_time
                    else:
                        voice_dur = getattr(Config, "ORANGE_VOICE_DURATION", getattr(Config, "DROWSY_VOICE_DURATION", 6.3))
                        if alert_elapsed >= voice_dur:
                            dismiss_alert = True
                            fm.reset_all_penalties(current_loop_time)
                elif self.alert_reason_type == "EMERGENCY":
                    # Không tắt còi khẩn cấp nếu tài xế vẫn đang ngủ/gục hoặc vừa gục mặt ra ngoài khung hình
                    is_red_still_missing = (not face_detected) and getattr(fm, "red_alert_face_lost", False)
                    siren_dismiss = (
                        (not fm.is_active_hazard and not fm.is_yawning and status != "Danger" and not is_red_still_missing)
                        or (alert_elapsed >= Config.ALERT_MAX_DURATION and not fm.is_active_hazard and not is_red_still_missing)
                    )
                    if siren_dismiss:
                        if face_detected and (getattr(fm, "red_alert_face_lost", False) or self.face_was_lost) and fm.is_driver_alert:
                            dismiss_alert = True
                            fm.red_alert_face_lost = False
                            fm.reset_all_penalties(current_loop_time)
                        elif not fm.is_active_hazard:
                            self.alert_reason_type = "POST_RED_VOICE"
                            self.alert_start_time = current_loop_time
                elif not should_alert:
                    dismiss_alert = True

                if dismiss_alert:
                    self.is_alerting = False
                    self.alert_reason_type = None
                    self.last_alert_stop_time = current_loop_time
            else:
                is_emergency_event = fm.is_active_hazard or (status in ("Danger", "Orange"))
                can_alert = is_emergency_event or (current_loop_time - self.last_alert_stop_time >= Config.ALERT_COOLDOWN)
                if should_alert and can_alert:
                    self.is_alerting = True
                    self.alert_start_time = current_loop_time
                    if status == "Orange" or fm.is_orange_alert:
                        self.alert_reason_type = "ORANGE_VOICE"
                    elif fm.is_active_hazard or status == "Danger":
                        self.alert_reason_type = "EMERGENCY"
                    elif fm.is_yawning:
                        self.alert_reason_type = "YAWN"
                    else:
                        self.alert_reason_type = "GENERAL"

            # 4. Chụp ảnh bằng chứng Peak Frame khi kết thúc vi phạm (giống hệt main.py)
            completed_violations = fm.pop_completed_violations()
            for cv_item in completed_violations:
                v_level = cv_item["warning_level"]
                v_reason = cv_item["reason"]
                v_cat = cv_item.get("category", "eye")
                v_dur = cv_item.get("duration", 0.0)
                ev_duration_str = f"{float(v_dur):.1f}s" if isinstance(v_dur, (int, float)) and v_dur > 0 else "1.0s"

                target_frame = None
                target_box = None
                ev_ear: Optional[float] = None
                ev_mar: Optional[float] = None
                if v_cat == "eye" and self.best_eye_frame is not None:
                    target_frame, target_box = self.best_eye_frame, self.best_eye_box or smoothed_face_box
                    ev_ear, ev_mar = self.best_eye_ear, self.best_eye_mar
                elif v_cat == "mouth" and self.best_mouth_frame is not None:
                    target_frame, target_box = self.best_mouth_frame, self.best_mouth_box or smoothed_face_box
                    ev_ear, ev_mar = self.best_mouth_ear, self.best_mouth_mar
                elif v_cat == "head" and self.best_head_frame is not None:
                    target_frame, target_box = self.best_head_frame, self.best_head_box or smoothed_face_box
                    ev_ear, ev_mar = self.best_head_ear, self.best_head_mar
                elif v_cat == "orange_threshold":
                    if self.best_eye_frame is not None:
                        target_frame, target_box = self.best_eye_frame, self.best_eye_box or smoothed_face_box
                        ev_ear, ev_mar = self.best_eye_ear, self.best_eye_mar
                    elif self.best_mouth_frame is not None:
                        target_frame, target_box = self.best_mouth_frame, self.best_mouth_box or smoothed_face_box
                        ev_ear, ev_mar = self.best_mouth_ear, self.best_mouth_mar
                    elif self.best_head_frame is not None:
                        target_frame, target_box = self.best_head_frame, self.best_head_box or smoothed_face_box
                        ev_ear, ev_mar = self.best_head_ear, self.best_head_mar

                if target_frame is None:
                    target_frame = frame
                if target_box is None:
                    target_box = smoothed_face_box
                if ev_ear is None:
                    ev_ear = ear_val_float
                if ev_mar is None:
                    ev_mar = mar

                # Điểm mệt mỏi chuẩn của chính vi phạm (vì khi tài xế mở mắt kết thúc vi phạm, fm.score đã tự hồi về 0)
                ev_score = (
                    100
                    if v_level == "Danger"
                    else (80 if v_level == "Orange" else (0 if v_level == "Unknown" else 60))
                )

                disp_time = format_vn_display(event_dt)
                box_vn = format_vietnamese_label(v_reason, v_level)
                folder_name = (
                    "CanhBaoVang"
                    if v_level == "Warning"
                    else ("CanhBaoCam" if v_level == "Orange" else ("Unknown" if v_level == "Unknown" else "CanhBaoDo"))
                )
                sev = "CRITICAL" if v_level == "Danger" else ("DANGER" if v_level == "Orange" else "WARNING")
                atype = classify_alert_type(v_reason, v_level)
                eid = self._push_alert_to_backend(
                    alert_type=atype,
                    severity_level=sev,
                    drowsiness_score=ev_score,
                    reason=v_reason,
                    folder=folder_name,
                    ear=ev_ear,
                    mar=ev_mar,
                    event_dt=event_dt,
                )
                evidence_captured = self._dispatch_evidence_render_async(
                    frame_bgr=target_frame.copy(),
                    reason_text=v_reason,
                    backend_reason=v_reason,
                    warning_level=v_level,
                    display_time=disp_time,
                    location_text=location_text,
                    face_box=list(target_box) if target_box else None,
                    box_label=box_vn,
                    drowsiness_score=ev_score,
                    ear=ev_ear,
                    mar=ev_mar,
                    alert_event_id=eid,
                    event_dt=event_dt,
                    duration=ev_duration_str,
                )
                self.last_evidence_time = current_loop_time

            # Dự phòng khẩn cấp tại mốc vừa lên Danger (1.5s ngủ gật / 0.7s gục đầu)
            if (
                status == "Danger"
                and status != self.prev_status
                and violation_reason
                and (current_loop_time - self.last_evidence_time > 2.0)
            ):
                disp_time = format_vn_display(event_dt)
                is_head_drop_danger = "GUC DAU" in violation_reason.upper()
                if is_head_drop_danger and self.best_head_frame is not None:
                    target_frame = self.best_head_frame
                    target_box = self.best_head_box if self.best_head_box is not None else smoothed_face_box
                    danger_ear = self.best_head_ear if self.best_head_ear is not None else ear_val_float
                    danger_mar = self.best_head_mar if self.best_head_mar is not None else mar
                else:
                    target_frame = self.best_eye_frame if self.best_eye_frame is not None else frame
                    target_box = self.best_eye_box if self.best_eye_box is not None else smoothed_face_box
                    danger_ear = self.best_eye_ear if (self.best_eye_frame is not None and self.best_eye_ear is not None) else ear_val_float
                    danger_mar = self.best_eye_mar if (self.best_eye_frame is not None and self.best_eye_mar is not None) else mar
                box_vn = format_vietnamese_label(violation_reason, status)
                danger_atype = classify_alert_type(violation_reason, status)
                danger_dur = f"{Config.HEAD_EYES_CLOSED_TIME:.1f}s" if is_head_drop_danger else f"{Config.MICROSLEEP_TIME:.1f}s"
                eid = self._push_alert_to_backend(
                    alert_type=danger_atype,
                    severity_level="CRITICAL",
                    drowsiness_score=100,
                    reason=violation_reason,
                    folder="CanhBaoDo",
                    ear=danger_ear,
                    mar=danger_mar,
                    event_dt=event_dt,
                )
                evidence_captured = self._dispatch_evidence_render_async(
                    frame_bgr=target_frame.copy(),
                    reason_text=violation_reason,
                    backend_reason=violation_reason,
                    warning_level=status,
                    display_time=disp_time,
                    location_text=location_text,
                    face_box=list(target_box) if target_box else None,
                    box_label=box_vn,
                    drowsiness_score=100,
                    ear=danger_ear,
                    mar=danger_mar,
                    alert_event_id=eid,
                    event_dt=event_dt,
                    duration=danger_dur,
                )
                self.last_evidence_time = current_loop_time

            # 5. Đẩy AI results định kỳ 1s hoặc khi đổi trạng thái lên Render /api/iot/ai-results
            status_changed = status != self.prev_status
            live_level = (
                "RED"
                if status == "Danger"
                else (
                    "ORANGE"
                    if status == "Orange"
                    else (
                        "YELLOW"
                        if status == "Warning"
                        else ("UNKNOWN" if face_missing else "SAFE")
                    )
                )
            )
            if status_changed or (current_loop_time - self.last_iot_ai_sync >= 1.0):
                self.last_iot_ai_sync = current_loop_time
                eye_st = "UNKNOWN" if not face_detected else ("CLOSED" if fm.is_eye_closed else "OPEN")
                head_st = "NO_FACE" if not face_detected else ("DROPPED" if fm.is_head_dropped else "NORMAL")
                ai_payload: Dict[str, Any] = {
                    "eventId": f"AI-{uuid.uuid4().hex[:16]}",
                    "drowsinessScore": max(0, min(100, int(fm.score))),
                    "eyeStatus": eye_st,
                    "headPoseStatus": head_st,
                    "alertLevel": live_level,
                    "fps": round(self.fps, 1) if self.fps > 0 else None,
                    "occurredAt": to_utc_iso(event_dt),
                }
                if self.plate:
                    ai_payload["vehiclePlate"] = self.plate[:30]
                if face_detected and ear_val_float is not None:
                    ai_payload["ear"] = round(ear_val_float, 3)
                if face_detected and mar is not None:
                    ai_payload["mar"] = round(mar, 3)
                _dispatch_iot_async("/api/iot/ai-results", self.device_code, ai_payload, timeout=5.0)

            # Reset Peak Frame Buffer khi kết thúc hành vi
            if not fm.is_eye_closed:
                self.best_eye_frame, self.best_eye_box, self.min_ear_val = None, None, 999.0
                self.best_eye_ear, self.best_eye_mar = None, None
            if fm.yawn_candidate_start == 0:
                self.best_mouth_frame, self.best_mouth_box, self.max_mar_val = None, None, -1.0
                self.best_mouth_ear, self.best_mouth_mar = None, None
            if not fm.is_head_dropped:
                self.best_head_frame, self.best_head_box, self.max_pitch_val = None, None, -999.0
                self.best_head_ear, self.best_head_mar = None, None

            self.prev_status = status

            # 6. Chuẩn bị nhãn khung mặt & gói JSON đồng bộ 100% với HUD localhost
            if best_yolo_label and best_yolo_conf >= yolo_conf_thresh:
                box_label = format_vietnamese_label(best_yolo_label, conf=best_yolo_conf)
            else:
                box_label = format_vietnamese_label(violation_reason or status, status=status)

            face_box_xywh: Optional[List[int]] = None
            if smoothed_face_box is not None:
                x1, y1, x2, y2 = smoothed_face_box
                face_box_xywh = [x1, y1, max(0, x2 - x1), max(0, y2 - y1)]

            behaviors = fm.get_all_behaviors(current_loop_time)
            alert_level_fe = (
                "RED"
                if status == "Danger"
                else (
                    "ORANGE"
                    if status == "Orange"
                    else (
                        "YELLOW"
                        if status == "Warning"
                        else ("UNKNOWN" if face_missing else "NORMAL")
                    )
                )
            )

            # Xác định loại âm thanh chính xác theo đúng thứ tự ưu tiên của main.py
            sound_type = "NONE"
            if self.is_alerting and self.alert_reason_type in (
                "EMERGENCY",
                "ORANGE_VOICE",
                "POST_RED_VOICE",
                "YAWN",
                "GENERAL",
            ):
                sound_type = self.alert_reason_type
            elif face_missing:
                sound_type = "FACE_MISSING"

            yellow_threshold = getattr(Config, "YELLOW_TO_ORANGE_COUNT", getattr(Config, "YELLOW_TO_RED_COUNT", 5))

            return {
                "status": "ok",
                "state": status,
                "alertLevel": alert_level_fe,
                "score": int(fm.score),
                "ear": round(ear_val_float, 3) if (face_detected and ear_val_float is not None) else None,
                "mar": round(mar, 3) if (face_detected and mar is not None) else None,
                "pitch": round(pitch_val, 1) if (face_detected and pitch_val is not None) else None,
                "fps": round(self.fps, 1),
                "faceDetected": face_detected,
                "faceMissing": face_missing,
                "missingDuration": round(missing_duration, 1) if not face_detected else 0.0,
                "faceBox": face_box_xywh,
                "boxLabel": box_label,
                "reason": violation_reason
                or (
                    f"KHONG THAY KHUON MAT! ({missing_duration:.1f}s)"
                    if face_missing
                    else ("Xe đang dừng — Không tính Mất tập trung" if (not face_detected and not self.is_driving) else "Tỉnh táo")
                ),
                "isDriving": self.is_driving,
                "soundType": sound_type,
                "playSound": sound_type != "NONE",
                "behaviors": {
                    "microsleepCount": int(behaviors["microsleep_count"]),
                    "lightYawnCount": int(behaviors["light_yawn_count"]),
                    "deepYawnCount": int(behaviors["deep_yawn_count"]),
                    "yawnCount": int(behaviors["light_yawn_count"] + behaviors["deep_yawn_count"]),
                    "slowBlinkCount": int(behaviors["slow_blink_count"]),
                    "headDropCount": int(behaviors["head_drop_count"]),
                    "distractionCount": int(self.distraction_count),
                    "yellowCount": int(behaviors["yellow_count"]),
                    "yellowThreshold": int(yellow_threshold),
                },
                "evidenceCaptured": evidence_captured,
                "plate": self.plate,
                "deviceCode": self.device_code,
                "locationAddress": self.last_address or None,
                "lat": self.last_lat,
                "lng": self.last_lng,
                "displayTimeVN": format_vn_display(event_dt),
                "serverMs": round((time.monotonic() - t_proc_start) * 1000.0, 1),
                "timestamp": int(current_loop_time * 1000),
            }

    def _dispatch_evidence_render_async(
        self,
        frame_bgr: np.ndarray,
        reason_text: str,
        backend_reason: str,
        warning_level: str,
        display_time: str,
        location_text: str,
        face_box: Optional[List[int]],
        box_label: Optional[str],
        drowsiness_score: int,
        ear: Optional[float],
        mar: Optional[float],
        alert_event_id: Optional[str],
        event_dt: Optional[datetime] = None,
        duration: str = "1.0s",
    ) -> Dict[str, Any]:
        """Vẽ ảnh bằng chứng 640x480 + mã hóa JPEG + đẩy lên Render ở luồng nền để không làm khựng WebSocket realtime."""
        if warning_level == "Warning":
            folder_name, level_lbl = "CanhBaoVang", "VANG"
        elif warning_level == "Orange":
            folder_name, level_lbl = "CanhBaoCam", "CAM"
        elif warning_level == "Unknown":
            folder_name, level_lbl = "Unknown", "UNKNOWN"
        else:
            folder_name, level_lbl = "CanhBaoDo", "DO"

        safe_name = (
            reason_text.replace(" ", "_")
            .replace("/", "_")
            .replace("(", "")
            .replace(")", "")
            .replace("|", "_")
        )
        captured_dt = event_dt or now_vn()
        file_name = f"{level_lbl}_{safe_name}_{format_vn_filename(captured_dt)}.jpg"
        plate_snapshot = self.plate
        lat_snapshot = self.last_lat
        lng_snapshot = self.last_lng
        addr_snapshot = self.last_address or (location_text if location_text != "Chưa xác định vị trí" else "")

        def _worker() -> None:
            try:
                jpg_bytes, rendered_folder, _ = build_evidence_jpeg(
                    frame_bgr=frame_bgr,
                    reason_text=reason_text,
                    warning_level=warning_level,
                    display_time=display_time,
                    plate=plate_snapshot,
                    location_text=location_text,
                    face_box=face_box,
                    box_label=box_label,
                    event_dt=captured_dt,
                )
                if jpg_bytes:
                    self._push_evidence_to_backend(
                        jpg_bytes=jpg_bytes,
                        file_name=file_name,
                        folder=rendered_folder,
                        reason=backend_reason,
                        drowsiness_score=drowsiness_score,
                        ear=ear,
                        mar=mar,
                        alert_event_id=alert_event_id,
                        latitude=lat_snapshot,
                        longitude=lng_snapshot,
                        location_address=addr_snapshot,
                        duration=duration,
                        event_dt=captured_dt,
                    )
            except Exception as exc:
                print(f"⚠️ [CloudAI] Async evidence worker error: {exc}")

        threading.Thread(target=_worker, daemon=True).start()
        return {
            "folder": folder_name,
            "reason": backend_reason,
            "fileName": file_name,
            "alertEventId": alert_event_id or "",
            "alertType": classify_alert_type(reason_text, warning_level),
            "severityLevel": "CRITICAL" if warning_level == "Danger" else ("DANGER" if warning_level == "Orange" else "WARNING"),
            "drowsinessScore": int(drowsiness_score),
            "ear": round(float(ear), 2) if ear is not None else None,
            "mar": round(float(mar), 2) if mar is not None else None,
            "duration": duration,
        }

    def _push_alert_to_backend(
        self,
        alert_type: str,
        severity_level: str,
        drowsiness_score: int,
        reason: str,
        folder: str,
        ear: Optional[float],
        mar: Optional[float],
        event_dt: Optional[datetime] = None,
    ) -> str:
        eid = f"ALT-{uuid.uuid4().hex[:16]}"
        payload: Dict[str, Any] = {
            "eventId": eid,
            "alertType": alert_type,
            "severityLevel": severity_level,
            "drowsinessScore": max(0, min(100, int(drowsiness_score))),
            "reason": str(reason)[:100],
            "folder": str(folder)[:50],
            "isDriving": self.is_driving,
            "movementStatus": "MOVING" if self.is_driving else "STOPPED",
            "occurredAt": to_utc_iso(event_dt or now_vn()),
        }
        if self.plate:
            payload["vehiclePlate"] = self.plate[:30]
        if self.last_lat is not None and self.last_lng is not None:
            payload["latitude"] = self.last_lat
            payload["longitude"] = self.last_lng
        if ear is not None:
            payload["ear"] = round(float(ear), 2)
        if mar is not None:
            payload["mar"] = round(float(mar), 2)
        _dispatch_iot_async("/api/iot/alerts", self.device_code, payload, timeout=6.0)
        return eid

    def _push_evidence_to_backend(
        self,
        jpg_bytes: bytes,
        file_name: str,
        folder: str,
        reason: str,
        drowsiness_score: int,
        ear: Optional[float],
        mar: Optional[float],
        alert_event_id: Optional[str] = None,
        latitude: Optional[float] = None,
        longitude: Optional[float] = None,
        location_address: str = "",
        duration: str = "1.0s",
        event_dt: Optional[datetime] = None,
    ) -> None:
        if not jpg_bytes or len(jpg_bytes) > 3 * 1024 * 1024:
            return
        encoded = base64.b64encode(jpg_bytes).decode("ascii")
        payload: Dict[str, Any] = {
            "imageBase64": f"data:image/jpeg;base64,{encoded}",
            "fileName": os.path.basename(file_name),
            "deviceCode": self.device_code or "PI-001",
            "folder": str(folder)[:30],
            "reason": str(reason)[:255],
            "duration": str(duration or "1.0s")[:30],
            "drowsinessScore": max(0, min(100, int(drowsiness_score))),
            "occurredAt": to_utc_iso(event_dt or now_vn()),
        }
        if alert_event_id:
            payload["alertEventId"] = alert_event_id
        if ear is not None:
            payload["ear"] = round(float(ear), 2)
        if mar is not None:
            payload["mar"] = round(float(mar), 2)
        if self.plate:
            payload["vehiclePlate"] = self.plate[:30]
        if latitude is not None and longitude is not None:
            payload["latitude"] = latitude
            payload["longitude"] = longitude
        if location_address:
            payload["locationAddress"] = location_address[:240]
        _dispatch_iot_async("/api/iot/evidence", self.device_code, payload, timeout=10.0)


# ============================================================
# FastAPI App & Session Registry
# ============================================================
app = FastAPI(title="DriveLinker Cloud Edge AI Server", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_sessions_lock = threading.Lock()
sessions: Dict[str, CloudCameraSession] = {}


MAX_ACTIVE_SESSIONS = 200


def get_or_create_session(session_id: str, plate: str = "", device_code: str = "") -> CloudCameraSession:
    now = time.time()
    with _sessions_lock:
        expired = [sid for sid, sess in sessions.items() if now - sess.last_active > SESSION_TTL_SECONDS]
        for sid in expired:
            old_sess = sessions.pop(sid, None)
            if old_sess is not None:
                old_sess.warning_logger.stop()

        if session_id not in sessions:
            while len(sessions) >= MAX_ACTIVE_SESSIONS:
                oldest_sid = min(sessions.items(), key=lambda kv: kv[1].last_active)[0]
                old_sess = sessions.pop(oldest_sid, None)
                if old_sess is not None:
                    old_sess.warning_logger.stop()
            sessions[session_id] = CloudCameraSession(session_id, plate, device_code)
        else:
            sessions[session_id].last_active = now
        return sessions[session_id]


def process_frame_bytes(jpeg_bytes: bytes, session_id: str, plate: str, device_code: str) -> Dict[str, Any]:
    try:
        np_arr = np.frombuffer(jpeg_bytes, np.uint8)
        frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
        if frame is None:
            return {"status": "error", "error": "Invalid frame"}

        session = get_or_create_session(session_id, plate, device_code)
        return session.process_frame(frame, plate_override=plate, device_override=device_code)
    except Exception as exc:
        print(f"❌ [CloudAI] process_frame_bytes error: {exc}")
        return {"status": "error", "error": str(exc)}


SOUND_FILES = {
    "am_thanh_canh_bao.wav": ("am_thanh_canh_bao.wav", "audio/wav"),
    "nhac_nho_tap_trung.mp3": ("nhac_nho_tap_trung.mp3", "audio/mpeg"),
    "canh_bao_mat_mat.mp3": ("canh_bao_mat_mat.mp3", "audio/mpeg"),
}


@app.get("/", response_class=HTMLResponse)
def root_status_page():
    return f"""
    <!doctype html>
    <html lang="vi">
      <head><meta charset="utf-8"><title>DriveLinker Edge AI — Cloud Engine</title></head>
      <body style="font-family:system-ui,sans-serif;background:#020617;color:#e2e8f0;padding:32px;max-width:720px;margin:0 auto;">
        <h1 style="color:#38bdf8;margin-bottom:8px;">DriveLinker Edge AI — Cloud Service</h1>
        <p style="color:#94a3b8;">Phiên bản đồng bộ 100% engine với localhost <code>DriverLinkerAI/main.py</code> (YOLO + MediaPipe FaceLandmarker + FatigueManager + Peak Frame Evidence).</p>
        <ul>
          <li>YOLO Model: <strong>{_yolo_model_name}</strong></li>
          <li>FaceLandmarker: <strong>{'LOADED' if _face_landmarker is not None else 'MISSING'}</strong></li>
          <li>Backend Sync: <strong>{'CONFIGURED' if (BACKEND_API_URL and IOT_API_KEY) else 'PENDING IOT_API_KEY'}</strong></li>
          <li>Active Sessions: <strong>{len(sessions)}</strong></li>
        </ul>
        <p>Mở giao diện Camera Cabin đầy đủ tại <a href="https://drive-linker-update.vercel.app/camera" style="color:#38bdf8;">https://drive-linker-update.vercel.app/camera</a></p>
      </body>
    </html>
    """


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "models_loaded": _face_landmarker is not None,
        "yolo_model": _yolo_model_name,
        "face_landmarker_loaded": _face_landmarker is not None,
        "backend_configured": bool(BACKEND_API_URL and IOT_API_KEY),
        "active_sessions": len(sessions),
    }


@app.get("/sounds/{file_name}")
def get_sound_file(file_name: str):
    if file_name not in SOUND_FILES:
        return JSONResponse({"error": "Sound file not found"}, status_code=404)
    local_name, media_type = SOUND_FILES[file_name]
    full_path = resolve_ai_path(local_name)
    if not os.path.isfile(full_path):
        return JSONResponse({"error": "Sound asset missing"}, status_code=404)
    return FileResponse(full_path, media_type=media_type)


@app.post("/api/session/reset")
def reset_session(sessionId: str = Query(...)):
    with _sessions_lock:
        sess = sessions.get(sessionId)
    if sess:
        sess.reset()
        return {"status": "ok", "reset": True}
    return {"status": "ok", "reset": False}


@app.websocket("/ws/detect")
async def websocket_detect(
    websocket: WebSocket,
    plate: str = Query(""),
    deviceCode: str = Query(""),
    sessionId: Optional[str] = Query(None),
):
    """
    WebSocket realtime áp dụng cơ chế Latest-Frame-Wins (chống dồn ứ hàng đợi):
    - Một task đọc liên tục từ socket và chỉ giữ lại khung hình mới nhất nếu worker đang bận.
    - Xử lý lệnh JSON (gps, reset) tức thì song song mà không bị nghẽn bởi khung hình cũ.
    """
    await websocket.accept()
    sid = (sessionId or "").strip() or str(uuid.uuid4())
    session = get_or_create_session(sid, plate, deviceCode)

    latest_frame: List[Optional[bytes]] = [None]
    frame_ready = asyncio.Event()
    disconnected = asyncio.Event()
    send_lock = asyncio.Lock()

    async def _safe_send_json(payload: Dict[str, Any]) -> None:
        async with send_lock:
            if not disconnected.is_set():
                await websocket.send_json(payload)

    async def _receiver() -> None:
        try:
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                if msg.get("bytes"):
                    # Ghi đè khung cũ chưa kịp xử lý -> luôn xử lý khung tươi nhất (giảm tối đa độ trễ)
                    latest_frame[0] = msg["bytes"]
                    frame_ready.set()
                elif msg.get("text"):
                    try:
                        cmd = json.loads(msg["text"])
                        if isinstance(cmd, dict):
                            cmd_type = cmd.get("type")
                            if cmd_type == "gps":
                                session.update_gps(
                                    float(cmd.get("lat", 0)),
                                    float(cmd.get("lng", 0)),
                                    str(cmd.get("address", "") or ""),
                                )
                            elif cmd_type == "driving_state":
                                session.set_driving_state(bool(cmd.get("isDriving", True)))
                            elif cmd_type == "reset":
                                await asyncio.to_thread(session.reset)
                                await _safe_send_json({"status": "reset_ok"})
                    except Exception:
                        pass
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            disconnected.set()
            frame_ready.set()

    async def _processor() -> None:
        while not disconnected.is_set():
            await frame_ready.wait()
            frame_ready.clear()
            frame_bytes = latest_frame[0]
            latest_frame[0] = None
            if frame_bytes is None or disconnected.is_set():
                continue
            result = await asyncio.to_thread(
                process_frame_bytes, frame_bytes, sid, plate, deviceCode
            )
            if disconnected.is_set():
                break
            try:
                await _safe_send_json(result)
            except (WebSocketDisconnect, RuntimeError):
                disconnected.set()
                break

    recv_task = asyncio.create_task(_receiver())
    proc_task = asyncio.create_task(_processor())
    try:
        await asyncio.gather(recv_task, proc_task)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        disconnected.set()
        frame_ready.set()
        for t in (recv_task, proc_task):
            if not t.done():
                t.cancel()


@app.post("/api/analyze-frame")
async def analyze_frame_http(
    file: UploadFile = File(...),
    plate: str = Query(""),
    deviceCode: str = Query(""),
    sessionId: str = Query("default"),
):
    frame_bytes = await file.read()
    return await asyncio.to_thread(process_frame_bytes, frame_bytes, sessionId, plate, deviceCode)
