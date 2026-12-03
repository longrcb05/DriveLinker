import base64
import json
import logging
import os
import queue
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import requests

try:
    from dotenv import load_dotenv as _dotenv_load
except ImportError:
    _dotenv_load = None

logger = logging.getLogger("DriverLinkerAI.IoTClient")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("[%(asctime)s] %(levelname)s %(name)s: %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SPOOL_FILE = os.path.join(_BASE_DIR, ".iot_spool.jsonl")
MAX_SPOOL_ITEMS = 500
RETRYABLE_STATUS_CODES = {408, 429, 500, 502, 503, 504}


def load_ai_env(env_path: Optional[str] = None) -> str:
    """Nạp biến môi trường từ DriverLinkerAI/.env (ưu tiên python-dotenv, có fallback đọc trực tiếp)."""
    target_path = env_path or os.path.join(_BASE_DIR, ".env")
    if _dotenv_load is not None:
        _dotenv_load(dotenv_path=target_path, override=False)
        return target_path

    if os.path.isfile(target_path):
        try:
            with open(target_path, "r", encoding="utf-8") as f:
                for raw_line in f:
                    line = raw_line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, val = line.split("=", 1)
                    key = key.strip()
                    val = val.strip().strip('"').strip("'")
                    if key and key not in os.environ:
                        os.environ[key] = val
        except OSError as exc:
            logger.warning("Không thể đọc file môi trường %s: %s", target_path, exc)
    return target_path


class IoTClient:
    """
    Client bất đồng bộ (non-blocking) tin cậy đẩy kết quả AI, cảnh báo, ảnh bằng chứng và GPS telemetry
    từ Edge AI về backend-next với:
    - Bounded priority/normal Queue chống tràn RAM + task_done() an toàn
    - Exponential backoff retry cho lỗi mạng / HTTP 5xx / 429; không lặp vô hạn với 4xx
    - Disk spool (.iot_spool.jsonl) lưu sự kiện chưa gửi thành công & tự replay khi khởi động lại
    - Shutdown policy lưu toàn bộ tác vụ tồn đọng ra đĩa trước khi dừng
    """

    def __init__(
        self,
        backend_url: Optional[str] = None,
        device_code: Optional[str] = None,
        device_token: Optional[str] = None,
        maxsize: Optional[int] = None,
        spool_path: Optional[str] = None,
        max_retries: int = 3,
        retry_base_delay: float = 0.5,
    ) -> None:
        load_ai_env()

        raw_backend = (backend_url if backend_url is not None else os.getenv("BACKEND_URL", "")).strip()
        raw_device_code = (device_code if device_code is not None else os.getenv("DEVICE_CODE", "")).strip()
        raw_device_token = (
            device_token
            if device_token is not None
            else os.getenv("DEVICE_TOKEN", os.getenv("IOT_API_KEY", ""))
        ).strip()

        if maxsize is None:
            raw_qsize = os.getenv("IOT_QUEUE_MAXSIZE", "100").strip()
            try:
                resolved_maxsize = max(1, int(raw_qsize))
            except ValueError:
                resolved_maxsize = 100
        else:
            resolved_maxsize = max(1, int(maxsize))

        self.backend_url = raw_backend.rstrip("/")
        self.device_code = raw_device_code
        self.device_token = raw_device_token
        self.vehicle_plate = os.getenv("VEHICLE_PLATE", "").strip()
        self.maxsize = resolved_maxsize
        self.spool_path = spool_path or DEFAULT_SPOOL_FILE
        self.max_retries = max(1, int(max_retries))
        self.retry_base_delay = max(0.05, float(retry_base_delay))

        missing = [
            name
            for name, val in (
                ("BACKEND_URL", self.backend_url),
                ("DEVICE_CODE", self.device_code),
                ("DEVICE_TOKEN", self.device_token),
            )
            if not val
        ]
        self.is_configured = len(missing) == 0
        if not self.is_configured:
            logger.error(
                "[IoTClient] Thiếu biến cấu hình bắt buộc (%s) trong DriverLinkerAI/.env. "
                "Không sử dụng mật khẩu mặc định; đồng bộ IoT sẽ tạm ngưng cho đến khi cấu hình đầy đủ.",
                ", ".join(missing),
            )

        self._queue: queue.Queue[Dict[str, Any]] = queue.Queue(maxsize=resolved_maxsize)
        # Hàng đợi ưu tiên riêng cho ảnh bằng chứng & cảnh báo để không bao giờ bị nghẽn sau nhịp tim ai-results
        self._priority_queue: queue.Queue[Dict[str, Any]] = queue.Queue(maxsize=resolved_maxsize)
        self._stop_event = threading.Event()
        self._state_lock = threading.Lock()
        self._spool_lock = threading.Lock()

        base_headers = {
            "Content-Type": "application/json",
            "X-Device-Code": self.device_code,
            "X-Device-Token": self.device_token,
        }
        self._session = requests.Session()
        self._session.headers.update(base_headers)
        self._priority_session = requests.Session()
        self._priority_session.headers.update(base_headers)
        self._worker: Optional[threading.Thread] = None
        self._priority_worker: Optional[threading.Thread] = None

    # ==========================================================
    # Disk Spool (AI-H3): Lưu & nạp lại sự kiện khi mất mạng/shutdown
    # ==========================================================

    def _persist_to_spool(self, items: List[Dict[str, Any]]) -> None:
        if not items:
            return
        with self._spool_lock:
            existing: List[str] = []
            if os.path.isfile(self.spool_path):
                try:
                    with open(self.spool_path, "r", encoding="utf-8") as f:
                        existing = [line.strip() for line in f if line.strip()]
                except OSError as exc:
                    logger.warning("[IoTClient] Không thể đọc spool %s: %s", self.spool_path, exc)

            for item in items:
                try:
                    existing.append(json.dumps(item, ensure_ascii=False))
                except TypeError:
                    continue

            if len(existing) > MAX_SPOOL_ITEMS:
                existing = existing[-MAX_SPOOL_ITEMS:]

            try:
                os.makedirs(os.path.dirname(self.spool_path) or _BASE_DIR, exist_ok=True)
                tmp_path = f"{self.spool_path}.tmp"
                with open(tmp_path, "w", encoding="utf-8") as f:
                    f.write("\n".join(existing) + ("\n" if existing else ""))
                os.replace(tmp_path, self.spool_path)
            except OSError as exc:
                logger.warning("[IoTClient] Không thể ghi spool %s: %s", self.spool_path, exc)

    def _replay_spool(self) -> int:
        with self._spool_lock:
            if not os.path.isfile(self.spool_path):
                return 0
            try:
                with open(self.spool_path, "r", encoding="utf-8") as f:
                    lines = [line.strip() for line in f if line.strip()]
                os.remove(self.spool_path)
            except OSError as exc:
                logger.warning("[IoTClient] Lỗi nạp lại spool %s: %s", self.spool_path, exc)
                return 0

        replayed = 0
        for raw in lines:
            try:
                item = json.loads(raw)
                if isinstance(item, dict) and "endpoint" in item and "payload" in item:
                    is_prio = bool(item.get("priority", item["endpoint"] != "/api/iot/ai-results"))
                    self._enqueue(item["endpoint"], item["payload"], priority=is_prio)
                    replayed += 1
            except Exception:
                continue
        if replayed > 0:
            logger.info("[IoTClient] Đã nạp lại %d sự kiện tồn đọng từ disk spool.", replayed)
        return replayed

    def _drain_queue_items(self, target_q: "queue.Queue[Dict[str, Any]]") -> List[Dict[str, Any]]:
        drained: List[Dict[str, Any]] = []
        while True:
            try:
                item = target_q.get_nowait()
                drained.append(item)
                target_q.task_done()
            except queue.Empty:
                break
        return drained

    def start(self) -> None:
        if not self.is_configured:
            logger.warning("[IoTClient] Bỏ qua start() vì chưa cấu hình đầy đủ BACKEND_URL/DEVICE_CODE/DEVICE_TOKEN.")
            return
        with self._state_lock:
            self._stop_event.clear()
            if not (self._worker and self._worker.is_alive()):
                self._worker = threading.Thread(
                    target=self._run_worker,
                    args=(self._queue, self._session),
                    daemon=True,
                    name="IoT-Worker-Normal",
                )
                self._worker.start()
            if not (self._priority_worker and self._priority_worker.is_alive()):
                self._priority_worker = threading.Thread(
                    target=self._run_worker,
                    args=(self._priority_queue, self._priority_session),
                    daemon=True,
                    name="IoT-Worker-Priority",
                )
                self._priority_worker.start()
        self._replay_spool()

    def stop(self, flush_timeout: float = 2.0) -> None:
        """
        Shutdown policy an toàn (AI-H3):
        1. Chờ worker gửi nốt trong thời gian ngắn (flush_timeout).
        2. Đặt cờ dừng và chờ worker kết thúc.
        3. Lưu toàn bộ sự kiện quan trọng còn tồn đọng trong hàng đợi ra disk spool để không mất dữ liệu.
        """
        deadline = time.monotonic() + max(0.0, flush_timeout)
        while time.monotonic() < deadline:
            if self._priority_queue.empty() and self._queue.empty():
                break
            time.sleep(0.05)

        self._stop_event.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2.0)
        if self._priority_worker and self._priority_worker.is_alive():
            self._priority_worker.join(timeout=2.0)

        remaining_priority = self._drain_queue_items(self._priority_queue)
        remaining_normal = [
            it for it in self._drain_queue_items(self._queue)
            if it.get("endpoint") != "/api/iot/ai-results"
        ]
        unsent = remaining_priority + remaining_normal
        if unsent:
            self._persist_to_spool(unsent)
            logger.info("[IoTClient] Đã lưu %d sự kiện tồn đọng xuống disk spool khi dừng.", len(unsent))

    def _enqueue(self, endpoint: str, payload: Dict[str, Any], priority: bool = False) -> bool:
        if not self.is_configured:
            return False
        target_q = self._priority_queue if priority else self._queue
        item = {"endpoint": endpoint, "payload": payload, "priority": priority}
        try:
            target_q.put_nowait(item)
            return True
        except queue.Full:
            # Giải phóng phần tử cũ nhất đúng quy chuẩn task_done(); nếu là sự kiện ưu tiên -> lưu ra disk spool
            try:
                dropped = target_q.get_nowait()
                target_q.task_done()
                if priority or dropped.get("endpoint") in ("/api/iot/alerts", "/api/iot/evidence", "/api/iot/telemetry"):
                    self._persist_to_spool([dropped])
                target_q.put_nowait(item)
                return True
            except queue.Empty:
                return False

    def fetch_device_info(self, timeout: float = 4.0) -> Optional[Dict[str, Any]]:
        """Truy vấn GET /api/iot/device-info để đồng bộ biển số xe thực tế đang gắn với thiết bị."""
        if not self.is_configured:
            return None
        try:
            url = f"{self.backend_url}/api/iot/device-info"
            resp = self._session.get(url, timeout=timeout)
            if resp.status_code == 200:
                body = resp.json()
                info = body.get("data") if isinstance(body, dict) and isinstance(body.get("data"), dict) else body
                if isinstance(info, dict):
                    plate = str(info.get("licensePlate") or "").strip()
                    if plate:
                        with self._state_lock:
                            self.vehicle_plate = plate
                    return info
            else:
                logger.warning("IoT GET %s failed (%s): %s", url, resp.status_code, resp.text[:200])
        except Exception as exc:
            logger.warning("IoT GET device-info error: %s", exc)
        return None

    def enqueue_telemetry(
        self,
        latitude: float,
        longitude: float,
        speed: float = 0.0,
        event_id: Optional[str] = None,
        recorded_at: Optional[str] = None,
    ) -> Optional[str]:
        """Đẩy tọa độ GPS & tốc độ lên POST /api/iot/telemetry (AI-H3)."""
        try:
            lat_f = float(latitude)
            lon_f = float(longitude)
            spd_f = max(0.0, float(speed))
        except (TypeError, ValueError):
            return None
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0) or (lat_f == 0.0 and lon_f == 0.0):
            return None

        eid = event_id or f"GPS-{uuid.uuid4().hex[:16]}"
        payload: Dict[str, Any] = {
            "eventId": eid,
            "latitude": round(lat_f, 6),
            "longitude": round(lon_f, 6),
            "speed": round(spd_f, 1),
            "movementStatus": "MOVING",
            "recordedAt": recorded_at or datetime.now(timezone.utc).isoformat(),
        }
        if self.vehicle_plate and self.vehicle_plate != "CHUA_GAN_XE":
            payload["vehiclePlate"] = self.vehicle_plate[:30]
        self._enqueue("/api/iot/telemetry", payload, priority=False)
        return eid

    def enqueue_ai_result(
        self,
        drowsiness_score: int,
        eye_status: str,
        head_pose_status: str,
        event_id: Optional[str] = None,
        ear: Optional[float] = None,
        mar: Optional[float] = None,
        fps: Optional[float] = None,
        alert_level: Optional[str] = None,
        vehicle_plate: Optional[str] = None,
    ) -> str:
        eid = event_id or f"AI-{uuid.uuid4().hex[:16]}"
        clamped_score = max(0, min(100, int(drowsiness_score)))
        payload: Dict[str, Any] = {
            "eventId": eid,
            "drowsinessScore": clamped_score,
            "eyeStatus": eye_status[:20],
            "headPoseStatus": head_pose_status[:50],
            "occurredAt": datetime.now(timezone.utc).isoformat(),
        }
        resolved_plate = (vehicle_plate or self.vehicle_plate or "").strip()
        if resolved_plate and resolved_plate != "CHUA_GAN_XE":
            payload["vehiclePlate"] = resolved_plate[:30]
        if alert_level:
            payload["alertLevel"] = str(alert_level).upper()[:20]
        if ear is not None:
            try:
                if isinstance(ear, (tuple, list)):
                    ear_val = ear[2] if len(ear) > 2 else ear[0]
                else:
                    ear_val = ear
                payload["ear"] = round(float(ear_val), 3)
            except Exception:
                pass
        if mar is not None:
            try:
                if isinstance(mar, (tuple, list)):
                    mar_val = mar[0] if len(mar) > 0 else 0.0
                else:
                    mar_val = mar
                payload["mar"] = round(float(mar_val), 3)
            except Exception:
                pass
        if fps is not None:
            try:
                payload["fps"] = round(float(fps), 1)
            except Exception:
                pass

        self._enqueue("/api/iot/ai-results", payload)
        return eid

    def enqueue_alert(
        self,
        alert_type: str,
        severity_level: str,
        drowsiness_score: Optional[int] = None,
        event_id: Optional[str] = None,
        reason: Optional[str] = None,
        folder: Optional[str] = None,
        ear: Optional[float] = None,
        mar: Optional[float] = None,
        vehicle_plate: Optional[str] = None,
        latitude: Optional[float] = None,
        longitude: Optional[float] = None,
        is_driving: Optional[bool] = None,
        movement_status: Optional[str] = None,
    ) -> str:
        eid = event_id or f"ALT-{uuid.uuid4().hex[:16]}"
        payload: Dict[str, Any] = {
            "eventId": eid,
            "alertType": alert_type,
            "severityLevel": severity_level,
            "occurredAt": datetime.now(timezone.utc).isoformat(),
        }
        if drowsiness_score is not None:
            payload["drowsinessScore"] = max(0, min(100, int(drowsiness_score)))
        if reason:
            payload["reason"] = str(reason)[:100]
        if folder:
            payload["folder"] = str(folder)[:50]
        if ear is not None:
            try:
                payload["ear"] = round(float(ear), 2)
            except Exception:
                pass
        if mar is not None:
            try:
                payload["mar"] = round(float(mar), 2)
            except Exception:
                pass
        resolved_plate = (vehicle_plate or self.vehicle_plate or "").strip()
        if resolved_plate and resolved_plate != "CHUA_GAN_XE":
            payload["vehiclePlate"] = resolved_plate[:30]
        if latitude is not None and longitude is not None:
            try:
                lat_f, lon_f = float(latitude), float(longitude)
                if -90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0 and not (lat_f == 0.0 and lon_f == 0.0):
                    payload["latitude"] = round(lat_f, 6)
                    payload["longitude"] = round(lon_f, 6)
            except Exception:
                pass
        if is_driving is not None:
            payload["isDriving"] = bool(is_driving)
        if movement_status:
            payload["movementStatus"] = str(movement_status).upper()

        self._enqueue("/api/iot/alerts", payload, priority=True)
        return eid

    def enqueue_evidence_bytes(
        self,
        image_bytes: bytes,
        file_name: str,
        alert_event_id: Optional[str] = None,
        folder: Optional[str] = None,
        reason: Optional[str] = None,
        drowsiness_score: Optional[int] = None,
        ear: Optional[float] = None,
        mar: Optional[float] = None,
        duration: Optional[str] = None,
        vehicle_plate: Optional[str] = None,
    ) -> bool:
        if not image_bytes or len(image_bytes) > 3 * 1024 * 1024:
            return False
        encoded = base64.b64encode(image_bytes).decode("ascii")
        payload: Dict[str, Any] = {
            "imageBase64": f"data:image/jpeg;base64,{encoded}",
            "fileName": os.path.basename(file_name),
            "deviceCode": self.device_code,
        }
        if alert_event_id:
            payload["alertEventId"] = alert_event_id
        if folder:
            payload["folder"] = str(folder)[:30]
        if reason:
            payload["reason"] = str(reason)[:255]
        if drowsiness_score is not None:
            payload["drowsinessScore"] = max(0, min(100, int(drowsiness_score)))
        if ear is not None:
            try:
                payload["ear"] = round(float(ear), 2)
            except Exception:
                pass
        if mar is not None:
            try:
                payload["mar"] = round(float(mar), 2)
            except Exception:
                pass
        if duration:
            payload["duration"] = str(duration)[:30]
        resolved_plate = (vehicle_plate or self.vehicle_plate or "").strip()
        if resolved_plate and resolved_plate != "CHUA_GAN_XE":
            payload["vehiclePlate"] = resolved_plate[:30]
        return self._enqueue("/api/iot/evidence", payload, priority=True)

    def enqueue_evidence_file(
        self,
        image_path: str,
        alert_event_id: Optional[str] = None,
        folder: Optional[str] = None,
        reason: Optional[str] = None,
        drowsiness_score: Optional[int] = None,
        ear: Optional[float] = None,
        mar: Optional[float] = None,
        duration: Optional[str] = None,
        vehicle_plate: Optional[str] = None,
    ) -> bool:
        if not os.path.isfile(image_path):
            return False
        with open(image_path, "rb") as f:
            raw = f.read()
        return self.enqueue_evidence_bytes(
            raw,
            file_name=os.path.basename(image_path),
            alert_event_id=alert_event_id,
            folder=folder,
            reason=reason,
            drowsiness_score=drowsiness_score,
            ear=ear,
            mar=mar,
            duration=duration,
            vehicle_plate=vehicle_plate,
        )

    def _send_with_retry(self, session: requests.Session, item: Dict[str, Any]) -> bool:
        url = f"{self.backend_url}{item['endpoint']}"
        is_important = bool(item.get("priority")) or item["endpoint"] != "/api/iot/ai-results"

        for attempt in range(self.max_retries):
            try:
                resp = session.post(url, json=item["payload"], timeout=6)
                if 200 <= resp.status_code < 300:
                    return True

                if resp.status_code in RETRYABLE_STATUS_CODES:
                    logger.warning(
                        "IoT POST %s tạm lỗi (%s, lần %d/%d): %s",
                        url,
                        resp.status_code,
                        attempt + 1,
                        self.max_retries,
                        resp.text[:160],
                    )
                else:
                    # Lỗi 4xx cố định (400/401/403/404) -> không retry vô ích, log rõ ràng
                    logger.error(
                        "IoT POST %s bị từ chối (%s, không retry): %s",
                        url,
                        resp.status_code,
                        resp.text[:200],
                    )
                    return False
            except requests.RequestException as exc:
                logger.warning(
                    "IoT POST %s lỗi kết nối (lần %d/%d): %s",
                    url,
                    attempt + 1,
                    self.max_retries,
                    exc,
                )
            except Exception as exc:
                logger.warning("IoT POST %s lỗi không mong muốn: %s", url, exc)
                break

            if attempt + 1 < self.max_retries:
                backoff = self.retry_base_delay * (2 ** attempt)
                if self._stop_event.wait(timeout=backoff):
                    break

        # Sau khi hết số lần retry: lưu các sự kiện quan trọng xuống đĩa để gửi lại sau
        if is_important:
            self._persist_to_spool([item])
        return False

    def _run_worker(self, target_q: "queue.Queue[Dict[str, Any]]", session: requests.Session) -> None:
        while not self._stop_event.is_set():
            try:
                item = target_q.get(timeout=0.3)
            except queue.Empty:
                continue
            try:
                self._send_with_retry(session, item)
            finally:
                target_q.task_done()
