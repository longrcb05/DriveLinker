import base64
import json
import logging
import os
import queue
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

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
# Thứ tự ưu tiên khi 2 bản ghi trùng chính xác cùng 1 mili-giây: Alert trước -> Evidence -> Telemetry -> AI heartbeat
ENDPOINT_SYNC_ORDER = {
    "/api/iot/alerts": 0,
    "/api/iot/evidence": 1,
    "/api/iot/telemetry": 2,
    "/api/iot/ai-results": 3,
}


def _iso_to_epoch_ms(iso_str: Optional[str]) -> Optional[int]:
    if not iso_str or not isinstance(iso_str, str):
        return None
    try:
        normalized = iso_str.strip()
        if normalized.endswith("Z"):
            normalized = normalized[:-1] + "+00:00"
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    except Exception:
        return None


def _extract_client_timestamp_ms(item: Dict[str, Any]) -> int:
    raw_ms = item.get("clientTimestampMs")
    if isinstance(raw_ms, (int, float)) and raw_ms > 0:
        return int(raw_ms)
    payload = item.get("payload")
    if isinstance(payload, dict):
        for key in ("occurredAt", "recordedAt"):
            parsed = _iso_to_epoch_ms(payload.get(key))
            if parsed is not None:
                return parsed
    return 0


def _spool_item_identity(item: Dict[str, Any]) -> Optional[Tuple[str, str]]:
    endpoint = str(item.get("endpoint") or "")
    payload = item.get("payload")
    if not isinstance(payload, dict):
        return None
    event_id = payload.get("eventId")
    if event_id:
        return (endpoint, str(event_id))
    alert_eid = payload.get("alertEventId")
    file_name = payload.get("fileName")
    if alert_eid or file_name:
        return (endpoint, f"{alert_eid or ''}:{file_name or ''}")
    return None


def _sort_spool_items(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Sắp xếp tăng dần tuyệt đối theo dấu thời gian phía client (clientTimestampMs) -> loại endpoint -> thứ tự seq."""
    return sorted(
        items,
        key=lambda it: (
            _extract_client_timestamp_ms(it),
            ENDPOINT_SYNC_ORDER.get(str(it.get("endpoint") or ""), 99),
            int(it.get("seq", 0)),
        ),
    )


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
    từ Edge AI về backend-next với cơ chế Offline-First (AI_07):
    - Bounded priority/normal Queue chống tràn RAM + task_done() an toàn
    - Exponential backoff retry cho lỗi mạng / HTTP 5xx / 429; không lặp vô hạn với 4xx
    - Disk spool (.iot_spool.jsonl) lưu cục bộ sự kiện khi mất mạng kèm chính xác dấu thời gian phía client
      (`occurredAt` + `clientTimestampMs`)
    - Tự động phát hiện kết nối mạng phục hồi khi đang chạy (không cần khởi động lại tiến trình) và đồng bộ
      tuần tự từng sự kiện theo ĐÚNG thứ tự thời gian client tăng dần (t1 -> t2 -> t3)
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
        spool_retry_interval: float = 2.0,
        request_timeout: float = 6.0,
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
        self.spool_retry_interval = max(0.2, float(spool_retry_interval))
        self.request_timeout = max(0.5, float(request_timeout))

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
        self._spool_wake_event = threading.Event()
        self._state_lock = threading.Lock()
        self._spool_lock = threading.Lock()
        self._spool_flush_lock = threading.Lock()
        self._seq_lock = threading.Lock()
        self._seq_counter = 0
        self._offline_mode = False
        self._spool_count = 0

        base_headers = {
            "Content-Type": "application/json",
            "X-Device-Code": self.device_code,
            "X-Device-Token": self.device_token,
        }
        self._session = requests.Session()
        self._session.headers.update(base_headers)
        self._priority_session = requests.Session()
        self._priority_session.headers.update(base_headers)
        self._spool_session = requests.Session()
        self._spool_session.headers.update(base_headers)
        self._worker: Optional[threading.Thread] = None
        self._priority_worker: Optional[threading.Thread] = None
        self._spool_worker: Optional[threading.Thread] = None

        # Khởi tạo số lượng bản ghi ngoại tuyến đang lưu sẵn trên đĩa (nếu có từ phiên trước)
        with self._spool_lock:
            self._spool_count = len(self._load_spool_items_unlocked())
            if self._spool_count > 0:
                self._offline_mode = True

    def _next_seq(self) -> int:
        with self._seq_lock:
            self._seq_counter += 1
            return self._seq_counter

    def get_offline_spool_count(self) -> int:
        with self._spool_lock:
            return self._spool_count

    def is_offline(self) -> bool:
        with self._state_lock:
            return self._offline_mode or self._spool_count > 0

    def _set_offline(self, offline: bool) -> None:
        with self._state_lock:
            self._offline_mode = offline

    # ==========================================================
    # Disk Spool (AI-H3 & AI_07): Lưu cục bộ & đồng bộ tuần tự theo client timestamp
    # ==========================================================

    def _load_spool_items_unlocked(self) -> List[Dict[str, Any]]:
        if not os.path.isfile(self.spool_path):
            return []
        loaded: List[Dict[str, Any]] = []
        try:
            with open(self.spool_path, "r", encoding="utf-8") as f:
                for raw_line in f:
                    line = raw_line.strip()
                    if not line:
                        continue
                    try:
                        parsed = json.loads(line)
                        if isinstance(parsed, dict) and "endpoint" in parsed and "payload" in parsed:
                            if "clientTimestampMs" not in parsed:
                                parsed["clientTimestampMs"] = _extract_client_timestamp_ms(parsed)
                            loaded.append(parsed)
                    except Exception:
                        continue
        except OSError as exc:
            logger.warning("[IoTClient] Không thể đọc spool %s: %s", self.spool_path, exc)
        return _sort_spool_items(loaded)

    def _write_spool_items_unlocked(self, items: List[Dict[str, Any]]) -> None:
        # Khử trùng lặp theo (endpoint, eventId) & luôn sắp xếp tăng dần theo clientTimestampMs
        deduped: List[Dict[str, Any]] = []
        seen_ids = set()
        for it in _sort_spool_items(items):
            ident = _spool_item_identity(it)
            if ident is not None:
                if ident in seen_ids:
                    continue
                seen_ids.add(ident)
            deduped.append(it)

        if len(deduped) > MAX_SPOOL_ITEMS:
            deduped = deduped[-MAX_SPOOL_ITEMS:]

        self._spool_count = len(deduped)
        if not deduped:
            try:
                if os.path.isfile(self.spool_path):
                    os.remove(self.spool_path)
            except OSError as exc:
                logger.warning("[IoTClient] Không thể xóa spool rỗng %s: %s", self.spool_path, exc)
            return

        try:
            os.makedirs(os.path.dirname(self.spool_path) or _BASE_DIR, exist_ok=True)
            tmp_path = f"{self.spool_path}.tmp"
            serialized = []
            for it in deduped:
                try:
                    serialized.append(json.dumps(it, ensure_ascii=False))
                except TypeError:
                    continue
            with open(tmp_path, "w", encoding="utf-8") as f:
                f.write("\n".join(serialized) + ("\n" if serialized else ""))
            os.replace(tmp_path, self.spool_path)
            self._spool_count = len(serialized)
        except OSError as exc:
            logger.warning("[IoTClient] Không thể ghi spool %s: %s", self.spool_path, exc)

    def _persist_to_spool(self, items: List[Dict[str, Any]]) -> None:
        if not items:
            return
        normalized: List[Dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict) or "endpoint" not in item or "payload" not in item:
                continue
            copy_item = dict(item)
            if "clientTimestampMs" not in copy_item or not copy_item["clientTimestampMs"]:
                copy_item["clientTimestampMs"] = _extract_client_timestamp_ms(copy_item) or int(time.time() * 1000)
            if "seq" not in copy_item:
                copy_item["seq"] = self._next_seq()
            normalized.append(copy_item)

        if not normalized:
            return

        with self._spool_lock:
            existing = self._load_spool_items_unlocked()
            existing.extend(normalized)
            self._write_spool_items_unlocked(existing)

        self._spool_wake_event.set()

    def _send_once(self, session: requests.Session, item: Dict[str, Any]) -> str:
        """
        Gửi đúng 1 lần và phân loại kết quả:
        - 'ok': HTTP 2xx thành công
        - 'drop': HTTP 4xx vĩnh viễn (400/401/403/404) -> không retry để tránh tắc hàng đợi
        - 'retryable': Lỗi kết nối / timeout / HTTP 408, 429, 5xx -> giữ trong spool để đồng bộ lại khi có mạng
        """
        url = f"{self.backend_url}{item['endpoint']}"
        try:
            resp = session.post(url, json=item["payload"], timeout=self.request_timeout)
            if 200 <= resp.status_code < 300:
                return "ok"
            if resp.status_code in RETRYABLE_STATUS_CODES:
                logger.warning(
                    "IoT POST %s tạm lỗi (%s): %s",
                    url,
                    resp.status_code,
                    resp.text[:160],
                )
                return "retryable"
            logger.error(
                "IoT POST %s bị từ chối (%s, không retry): %s",
                url,
                resp.status_code,
                resp.text[:200],
            )
            return "drop"
        except requests.RequestException as exc:
            logger.warning("IoT POST %s lỗi kết nối: %s", url, exc)
            return "retryable"
        except Exception as exc:
            logger.warning("IoT POST %s lỗi không mong muốn: %s", url, exc)
            return "retryable"

    def flush_spool_chronologically(self, session: Optional[requests.Session] = None) -> int:
        """
        Đồng bộ tuần tự (single-flight) toàn bộ sự kiện ngoại tuyến trong .iot_spool.jsonl
        theo ĐÚNG thứ tự dấu thời gian phía client tăng dần (`clientTimestampMs` / `occurredAt`).

        - Nếu sự kiện thứ k lỗi kết nối: dừng ngay lập tức, giữ nguyên sự kiện thứ k và các sự kiện sau nó
          trong disk spool để bảo toàn thứ tự thời gian tuyệt đối khi mạng phục hồi.
        - Không làm mất các sự kiện mới phát sinh trong lúc đang flush (merge nguyên tử lại vào spool).
        """
        if not self.is_configured:
            return 0

        if not self._spool_flush_lock.acquire(blocking=False):
            return 0

        synced = 0
        active_session = session or self._spool_session
        try:
            while not self._stop_event.is_set():
                with self._spool_lock:
                    batch = self._load_spool_items_unlocked()
                    if not batch:
                        self._spool_count = 0
                        self._set_offline(False)
                        return synced

                # KHÔNG xóa tệp spool trước khi gửi thành công để tránh mất dữ liệu khi mất điện / crash đột ngột.
                # Theo dõi số phần tử đầu hàng đợi đã được xử lý (ok/drop) và chỉ cắt bỏ chúng sau khi gửi xong.
                consumed_count = 0
                stopped_on_network = False

                for item in batch:
                    if self._stop_event.is_set():
                        stopped_on_network = True
                        break

                    outcome = self._send_once(active_session, item)
                    if outcome == "ok":
                        synced += 1
                        consumed_count += 1
                    elif outcome == "drop":
                        consumed_count += 1
                    else:
                        # Mạng vẫn chưa thông -> dừng ngay tại đây để KHÔNG BAO GIỜ đảo thứ tự sự kiện sau lên trước
                        stopped_on_network = True
                        break

                if consumed_count > 0:
                    consumed_counts: Dict[str, int] = {}
                    for it in batch[:consumed_count]:
                        fp = json.dumps(it, ensure_ascii=False, sort_keys=True)
                        consumed_counts[fp] = consumed_counts.get(fp, 0) + 1
                    with self._spool_lock:
                        current_items = self._load_spool_items_unlocked()
                        leftover: List[Dict[str, Any]] = []
                        for cur in current_items:
                            cur_fp = json.dumps(cur, ensure_ascii=False, sort_keys=True)
                            rem = consumed_counts.get(cur_fp, 0)
                            if rem > 0:
                                consumed_counts[cur_fp] = rem - 1
                                continue
                            leftover.append(cur)
                        self._write_spool_items_unlocked(leftover)

                if stopped_on_network:
                    self._set_offline(True)
                    break

                # Kiểm tra xem có sự kiện mới phát sinh trong khi đang flush batch vừa rồi không
                with self._spool_lock:
                    more_pending = self._load_spool_items_unlocked()
                    if not more_pending:
                        self._spool_count = 0
                        self._set_offline(False)
                        break

            if synced > 0:
                logger.info(
                    "[IoTClient] Đã đồng bộ thành công %d sự kiện ngoại tuyến theo đúng thứ tự thời gian client.",
                    synced,
                )
            return synced
        finally:
            self._spool_flush_lock.release()

    def _run_spool_reconnector(self) -> None:
        """
        Luồng nền tự động kiểm tra kết nối và đồng bộ spool theo thứ tự thời gian ngay khi mạng có lại
        (không cần khởi động lại ứng dụng Edge AI).
        """
        while not self._stop_event.is_set():
            if self.get_offline_spool_count() > 0:
                self.flush_spool_chronologically(session=self._spool_session)
            # Chờ hết chu kỳ hoặc thức dậy sớm khi có sự kiện mới hoặc khi dừng
            self._spool_wake_event.clear()
            if self.get_offline_spool_count() > 0:
                self._stop_event.wait(timeout=self.spool_retry_interval)
            else:
                self._spool_wake_event.wait(timeout=self.spool_retry_interval)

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
            if not (self._spool_worker and self._spool_worker.is_alive()):
                self._spool_worker = threading.Thread(
                    target=self._run_spool_reconnector,
                    daemon=True,
                    name="IoT-Spool-Reconnector",
                )
                self._spool_worker.start()

        # Đánh thức luồng đồng bộ spool để đẩy ngay các sự kiện còn tồn từ phiên trước theo đúng thứ tự thời gian
        if self.get_offline_spool_count() > 0:
            self._spool_wake_event.set()

    def stop(self, flush_timeout: float = 2.0) -> None:
        """
        Shutdown policy an toàn (AI-H3 & AI_07):
        1. Chờ worker gửi nốt trong thời gian ngắn (flush_timeout).
        2. Đặt cờ dừng và chờ các luồng worker & reconnector kết thúc.
        3. Lưu toàn bộ sự kiện quan trọng còn tồn đọng trong hàng đợi ra disk spool theo thứ tự thời gian.
        """
        deadline = time.monotonic() + max(0.0, flush_timeout)
        while time.monotonic() < deadline:
            if self._priority_queue.empty() and self._queue.empty():
                break
            time.sleep(0.05)

        self._stop_event.set()
        self._spool_wake_event.set()
        if self._worker and self._worker.is_alive():
            self._worker.join(timeout=2.0)
        if self._priority_worker and self._priority_worker.is_alive():
            self._priority_worker.join(timeout=2.0)
        if self._spool_worker and self._spool_worker.is_alive():
            self._spool_worker.join(timeout=2.0)

        remaining_priority = self._drain_queue_items(self._priority_queue)
        remaining_normal = [
            it for it in self._drain_queue_items(self._queue)
            if it.get("endpoint") != "/api/iot/ai-results"
        ]
        unsent = remaining_priority + remaining_normal
        if unsent:
            self._persist_to_spool(unsent)
            logger.info("[IoTClient] Đã lưu %d sự kiện tồn đọng xuống disk spool khi dừng.", len(unsent))

    def _enqueue(
        self,
        endpoint: str,
        payload: Dict[str, Any],
        priority: bool = False,
        client_timestamp_ms: Optional[int] = None,
    ) -> bool:
        if not self.is_configured:
            return False
        resolved_ms = (
            int(client_timestamp_ms)
            if client_timestamp_ms is not None and client_timestamp_ms > 0
            else (
                _iso_to_epoch_ms(payload.get("occurredAt"))
                or _iso_to_epoch_ms(payload.get("recordedAt"))
                or int(time.time() * 1000)
            )
        )
        target_q = self._priority_queue if priority else self._queue
        item: Dict[str, Any] = {
            "endpoint": endpoint,
            "payload": payload,
            "priority": priority,
            "clientTimestampMs": resolved_ms,
            "seq": self._next_seq(),
        }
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
        ts_iso = recorded_at or datetime.now(timezone.utc).isoformat()
        payload: Dict[str, Any] = {
            "eventId": eid,
            "latitude": round(lat_f, 6),
            "longitude": round(lon_f, 6),
            "speed": round(spd_f, 1),
            "movementStatus": "MOVING",
            "recordedAt": ts_iso,
        }
        if self.vehicle_plate and self.vehicle_plate != "CHUA_GAN_XE":
            payload["vehiclePlate"] = self.vehicle_plate[:30]
        self._enqueue(
            "/api/iot/telemetry",
            payload,
            priority=False,
            client_timestamp_ms=_iso_to_epoch_ms(ts_iso),
        )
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
        occurred_at: Optional[str] = None,
    ) -> str:
        eid = event_id or f"AI-{uuid.uuid4().hex[:16]}"
        clamped_score = max(0, min(100, int(drowsiness_score)))
        ts_iso = occurred_at or datetime.now(timezone.utc).isoformat()
        payload: Dict[str, Any] = {
            "eventId": eid,
            "drowsinessScore": clamped_score,
            "eyeStatus": eye_status[:20],
            "headPoseStatus": head_pose_status[:50],
            "occurredAt": ts_iso,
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

        self._enqueue(
            "/api/iot/ai-results",
            payload,
            priority=False,
            client_timestamp_ms=_iso_to_epoch_ms(ts_iso),
        )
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
        occurred_at: Optional[str] = None,
    ) -> str:
        eid = event_id or f"ALT-{uuid.uuid4().hex[:16]}"
        ts_iso = occurred_at or datetime.now(timezone.utc).isoformat()
        payload: Dict[str, Any] = {
            "eventId": eid,
            "alertType": alert_type,
            "severityLevel": severity_level,
            "occurredAt": ts_iso,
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

        self._enqueue(
            "/api/iot/alerts",
            payload,
            priority=True,
            client_timestamp_ms=_iso_to_epoch_ms(ts_iso),
        )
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
        occurred_at: Optional[str] = None,
    ) -> bool:
        if not image_bytes or len(image_bytes) > 3 * 1024 * 1024:
            return False
        encoded = base64.b64encode(image_bytes).decode("ascii")
        ts_iso = occurred_at or datetime.now(timezone.utc).isoformat()
        payload: Dict[str, Any] = {
            "imageBase64": f"data:image/jpeg;base64,{encoded}",
            "fileName": os.path.basename(file_name),
            "deviceCode": self.device_code,
            "occurredAt": ts_iso,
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
        return self._enqueue(
            "/api/iot/evidence",
            payload,
            priority=True,
            client_timestamp_ms=_iso_to_epoch_ms(ts_iso),
        )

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
        occurred_at: Optional[str] = None,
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
            occurred_at=occurred_at,
        )

    def _send_with_retry(self, session: requests.Session, item: Dict[str, Any]) -> bool:
        is_important = bool(item.get("priority")) or item["endpoint"] != "/api/iot/ai-results"

        # Bảo toàn thứ tự thời gian tuyệt đối (AI_07):
        # Nếu đang có sự kiện cũ hơn nằm trong disk spool -> phải flush spool theo thứ tự thời gian TRƯỚC.
        # Nếu mạng vẫn mất (spool chưa thể đẩy hết), ghi thẳng sự kiện mới này nối đuôi vào disk spool
        # để không bao giờ sự kiện mới vượt mặt sự kiện cũ hơn.
        if is_important and self.get_offline_spool_count() > 0:
            self.flush_spool_chronologically(session=session)
            if self.get_offline_spool_count() > 0:
                self._persist_to_spool([item])
                return False

        # Khi đang ở trạng thái mất mạng, bỏ qua nhịp tim ai-results không quan trọng để tránh nghẽn luồng
        if not is_important and self.is_offline():
            return False

        for attempt in range(self.max_retries):
            outcome = self._send_once(session, item)
            if outcome == "ok":
                self._set_offline(False)
                if self.get_offline_spool_count() > 0:
                    self._spool_wake_event.set()
                return True
            if outcome == "drop":
                return False

            if attempt + 1 < self.max_retries:
                backoff = self.retry_base_delay * (2 ** attempt)
                if self._stop_event.wait(timeout=backoff):
                    break

        # Sau khi hết số lần retry: chuyển sang chế độ offline & lưu sự kiện quan trọng xuống đĩa kèm client timestamp
        if is_important:
            self._set_offline(True)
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
