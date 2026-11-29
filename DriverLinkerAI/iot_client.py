import base64
import logging
import os
import queue
import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import requests

logger = logging.getLogger("DriverLinkerAI.IoTClient")


class IoTClient:
    """
    Client bất đồng bộ (non-blocking) đẩy kết quả AI, cảnh báo và ảnh bằng chứng
    từ Edge AI về backend-next thông qua bounded Queue(maxsize=100) chống tràn RAM khi mất mạng.
    """

    def __init__(
        self,
        backend_url: Optional[str] = None,
        device_code: Optional[str] = None,
        device_token: Optional[str] = None,
        maxsize: int = 100,
    ) -> None:
        self.backend_url = (backend_url or os.getenv("BACKEND_URL", "http://localhost:3000")).rstrip("/")
        self.device_code = device_code or os.getenv("DEVICE_CODE", "PI-001")
        self.device_token = device_token or os.getenv("DEVICE_TOKEN", "123456")
        self._queue: queue.Queue[Dict[str, Any]] = queue.Queue(maxsize=max(1, maxsize))
        self._stop_event = threading.Event()
        self._session = requests.Session()
        self._session.headers.update(
            {
                "Content-Type": "application/json",
                "X-Device-Code": self.device_code,
                "X-Device-Token": self.device_token,
            }
        )
        self._worker: Optional[threading.Thread] = None

    def start(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        self._stop_event.clear()
        self._worker = threading.Thread(target=self._run_worker, daemon=True)
        self._worker.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2.0)

    def _enqueue(self, endpoint: str, payload: Dict[str, Any]) -> bool:
        item = {"endpoint": endpoint, "payload": payload}
        try:
            self._queue.put_nowait(item)
            return True
        except queue.Full:
            # Drop oldest item when network is down to prevent OOM
            try:
                self._queue.get_nowait()
                self._queue.put_nowait(item)
                return True
            except queue.Empty:
                return False

    def enqueue_ai_result(
        self,
        drowsiness_score: int,
        eye_status: str,
        head_pose_status: str,
        event_id: Optional[str] = None,
    ) -> str:
        eid = event_id or f"AI-{uuid.uuid4().hex[:16]}"
        clamped_score = max(0, min(100, int(drowsiness_score)))
        self._enqueue(
            "/api/iot/ai-results",
            {
                "eventId": eid,
                "drowsinessScore": clamped_score,
                "eyeStatus": eye_status[:20],
                "headPoseStatus": head_pose_status[:50],
                "occurredAt": datetime.now(timezone.utc).isoformat(),
            },
        )
        return eid

    def enqueue_alert(
        self,
        alert_type: str,
        severity_level: str,
        drowsiness_score: Optional[int] = None,
        event_id: Optional[str] = None,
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
        self._enqueue("/api/iot/alerts", payload)
        return eid

    def enqueue_evidence_file(self, image_path: str, alert_event_id: Optional[str] = None) -> bool:
        if not os.path.isfile(image_path):
            return False
        with open(image_path, "rb") as f:
            raw = f.read()
        if len(raw) == 0 or len(raw) > 3 * 1024 * 1024:
            return False
        encoded = base64.b64encode(raw).decode("ascii")
        payload: Dict[str, Any] = {
            "imageBase64": f"data:image/jpeg;base64,{encoded}",
        }
        if alert_event_id:
            payload["alertEventId"] = alert_event_id
        return self._enqueue("/api/iot/evidence", payload)

    def _run_worker(self) -> None:
        while not self._stop_event.is_set():
            try:
                item = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                url = f"{self.backend_url}{item['endpoint']}"
                resp = self._session.post(url, json=item["payload"], timeout=5)
                if resp.status_code >= 400:
                    logger.warning("IoT POST %s failed (%s): %s", url, resp.status_code, resp.text[:200])
            except Exception as exc:
                logger.warning("IoT POST error: %s", exc)
            finally:
                self._queue.task_done()

