import base64
import logging
import os
import queue
import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import requests

try:
    from dotenv import load_dotenv as _dotenv_load
except ImportError:
    _dotenv_load = None

logger = logging.getLogger("DriverLinkerAI.IoTClient")

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))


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
    Client bất đồng bộ (non-blocking) đẩy kết quả AI, cảnh báo và ảnh bằng chứng
    từ Edge AI về backend-next thông qua bounded Queue chống tràn RAM khi mất mạng.
    """

    def __init__(
        self,
        backend_url: Optional[str] = None,
        device_code: Optional[str] = None,
        device_token: Optional[str] = None,
        maxsize: Optional[int] = None,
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

    def start(self) -> None:
        if not self.is_configured:
            logger.warning("[IoTClient] Bỏ qua start() vì chưa cấu hình đầy đủ BACKEND_URL/DEVICE_CODE/DEVICE_TOKEN.")
            return
        self._stop_event.clear()
        if not (self._worker and self._worker.is_alive()):
            self._worker = threading.Thread(
                target=self._run_worker,
                args=(self._queue, self._session),
                daemon=True,
            )
            self._worker.start()
        if not (self._priority_worker and self._priority_worker.is_alive()):
            self._priority_worker = threading.Thread(
                target=self._run_worker,
                args=(self._priority_queue, self._priority_session),
                daemon=True,
            )
            self._priority_worker.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2.0)
        if self._priority_worker and self._priority_worker.is_alive():
            self._priority_worker.join(timeout=2.0)

    def _enqueue(self, endpoint: str, payload: Dict[str, Any], priority: bool = False) -> bool:
        if not self.is_configured:
            return False
        target_q = self._priority_queue if priority else self._queue
        item = {"endpoint": endpoint, "payload": payload}
        try:
            target_q.put_nowait(item)
            return True
        except queue.Full:
            # Drop oldest item when network is down to prevent OOM
            try:
                target_q.get_nowait()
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
                        self.vehicle_plate = plate
                    return info
            else:
                logger.warning("IoT GET %s failed (%s): %s", url, resp.status_code, resp.text[:200])
        except Exception as exc:
            logger.warning("IoT GET device-info error: %s", exc)
        return None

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

    def _run_worker(self, target_q: "queue.Queue[Dict[str, Any]]", session: requests.Session) -> None:
        while not self._stop_event.is_set():
            try:
                item = target_q.get(timeout=0.3)
            except queue.Empty:
                continue
            try:
                url = f"{self.backend_url}{item['endpoint']}"
                resp = session.post(url, json=item["payload"], timeout=6)
                if resp.status_code >= 400:
                    logger.warning("IoT POST %s failed (%s): %s", url, resp.status_code, resp.text[:200])
            except Exception as exc:
                logger.warning("IoT POST error: %s", exc)
            finally:
                target_q.task_done()

