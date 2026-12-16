# canhbao.py - Quản lý dữ liệu và phát cảnh báo (Alert & Warning Management)
#    - Chức năng:
#      1. Ghi nhận và lưu trữ lịch sử cảnh báo (JSON và TXT) theo cơ chế bất đồng bộ (non-blocking)
#         với đường dẫn neo tuyệt đối theo thư mục DriverLinkerAI và tự động giới hạn kích thước log.
#      2. Phân tích dữ liệu cảnh báo theo thời gian (đếm số cảnh báo vàng trong 10 phút gần nhất).
#      3. Đưa ra quyết định nâng cấp cảnh báo: 5 cảnh báo vàng trong 10p -> Cảnh báo Cam.
#      4. Cung cấp chức năng tạo âm thanh cảnh báo bằng giọng nói AI (gTTS).

import json
import os
import queue
import threading
import time
from datetime import datetime

_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MAX_JSON_HISTORY = 1000
MAX_TEXT_LOG_BYTES = 2 * 1024 * 1024  # 2 MB rotation cap


def _anchor_path(file_path: str) -> str:
    if os.path.isabs(file_path):
        return file_path
    return os.path.join(_BASE_DIR, file_path)


class WarningLogger:
    """Quản lý việc ghi nhật ký bất đồng bộ và đọc dữ liệu từ file cảnh báo."""

    def __init__(self, log_file="canh_bao_log.json", text_log_file="canh_bao_log.txt", disable_disk_io=False):
        self.log_file = _anchor_path(log_file)
        self.text_log_file = _anchor_path(text_log_file)
        self.disable_disk_io = bool(disable_disk_io)
        self.last_yellow_reset_time = 0.0
        self._lock = threading.Lock()
        self._history_cache = [] if self.disable_disk_io else None
        self._stopped = False
        self._write_queue: "queue.Queue[tuple | None]" = queue.Queue(maxsize=256)
        self._writer_thread = None
        if not self.disable_disk_io:
            self._writer_thread = threading.Thread(
                target=self._io_worker,
                daemon=True,
                name="WarningLogger-IO",
            )
            self._writer_thread.start()

    def _load_history_locked(self):
        if self._history_cache is not None:
            return self._history_cache
        if not os.path.exists(self.log_file):
            self._history_cache = []
            return self._history_cache
        try:
            with open(self.log_file, "r", encoding="utf-8") as f:
                data = json.load(f)
                self._history_cache = data[-MAX_JSON_HISTORY:] if isinstance(data, list) else []
        except Exception:
            self._history_cache = []
        return self._history_cache

    def _enqueue_write(self, task: tuple) -> None:
        if self.disable_disk_io or self._stopped:
            return
        try:
            self._write_queue.put_nowait(task)
        except queue.Full:
            try:
                self._write_queue.get_nowait()
                self._write_queue.task_done()
                self._write_queue.put_nowait(task)
            except queue.Empty:
                pass

    def _rotate_text_log_if_needed(self) -> None:
        try:
            if os.path.exists(self.text_log_file) and os.path.getsize(self.text_log_file) >= MAX_TEXT_LOG_BYTES:
                backup = f"{self.text_log_file}.1"
                if os.path.exists(backup):
                    os.remove(backup)
                os.replace(self.text_log_file, backup)
        except OSError:
            pass

    def _io_worker(self) -> None:
        while True:
            task = self._write_queue.get()
            if task is None:
                self._write_queue.task_done()
                break
            try:
                kind = task[0]
                if kind == "json":
                    snapshot = task[1]
                    os.makedirs(os.path.dirname(self.log_file) or _BASE_DIR, exist_ok=True)
                    tmp_path = f"{self.log_file}.tmp"
                    with open(tmp_path, "w", encoding="utf-8") as f:
                        json.dump(snapshot, f, ensure_ascii=False, indent=2)
                    os.replace(tmp_path, self.log_file)
                elif kind == "text":
                    line = task[1]
                    os.makedirs(os.path.dirname(self.text_log_file) or _BASE_DIR, exist_ok=True)
                    self._rotate_text_log_if_needed()
                    with open(self.text_log_file, "a", encoding="utf-8") as f:
                        f.write(line)
            except Exception as e:
                print(f"[Cảnh Báo] Lỗi ghi nhật ký bất đồng bộ: {e}")
            finally:
                self._write_queue.task_done()

    def stop(self) -> None:
        """Dừng thread ghi nhật ký an toàn để tránh rò rỉ luồng khi hủy session."""
        if self._stopped:
            return
        self._stopped = True
        if self._writer_thread is not None and self._writer_thread.is_alive():
            try:
                self._write_queue.put_nowait(None)
            except queue.Full:
                try:
                    self._write_queue.get_nowait()
                    self._write_queue.task_done()
                    self._write_queue.put_nowait(None)
                except queue.Empty:
                    pass

    def flush(self, timeout: float = 2.0) -> None:
        """Chờ hoàn tất ghi nhật ký đang chờ trong hàng đợi (hữu ích cho test / shutdown)."""
        deadline = time.monotonic() + timeout
        while not self._write_queue.empty() and time.monotonic() < deadline:
            time.sleep(0.01)

    def reset_yellow_counter(self, current_time=None, reason="Đạt 5 mức cảnh báo vàng hoặc hoàn tất Cảnh Báo Cam/Đỏ"):
        """
        QUY TẮC: Reset biến đếm cộng dồn cảnh báo vàng về 0.
        """
        if current_time is None:
            current_time = time.time()

        snapshot = None
        with self._lock:
            self.last_yellow_reset_time = current_time
            history = self._load_history_locked()
            updated = False
            for item in history:
                if item.get("type") == "YELLOW" and item.get("timestamp", 0) <= current_time:
                    if not item.get("consumed", False):
                        item["consumed"] = True
                        updated = True
            if updated:
                snapshot = [dict(x) for x in history]

        if snapshot is not None:
            self._enqueue_write(("json", snapshot))

        time_str = datetime.fromtimestamp(current_time).strftime("%d/%m/%Y %H:%M:%S")
        self._enqueue_write(
            ("text", f"[{time_str}] [HE THONG] {reason} -> RESET biến đếm cảnh báo vàng về 0.\n")
        )
        print(f"🔄 [Cảnh Báo] Đã reset biến đếm cảnh báo vàng về 0 tại mốc thời gian {current_time:.1f} ({reason}).")

    def log_warning(self, warning_type, score, reason, timestamp=None):
        """
        Ghi nhận một sự kiện cảnh báo (non-blocking — đẩy thao tác I/O ra worker thread).
        """
        if timestamp is None:
            timestamp = time.time()

        time_str = datetime.fromtimestamp(timestamp).strftime("%d/%m/%Y %H:%M:%S")
        w_type = warning_type.upper()
        entry = {
            "timestamp": round(timestamp, 3),
            "datetime": time_str,
            "type": w_type,
            "score": score,
            "reason": reason,
            "consumed": False,
        }

        with self._lock:
            history = self._load_history_locked()
            history.append(entry)
            if len(history) > MAX_JSON_HISTORY:
                del history[:-MAX_JSON_HISTORY]
            snapshot = [dict(x) for x in history]

        self._enqueue_write(("json", snapshot))

        if w_type == "YELLOW":
            type_label = "CANH BAO VANG"
        elif w_type == "ORANGE":
            type_label = "CANH BAO CAM"
        else:
            type_label = "CANH BAO DO"
        self._enqueue_write(
            ("text", f"[{time_str}] [{type_label}] Diem: {score}/100 | Ly do: {reason}\n")
        )
        return entry

    def get_all_warnings(self):
        """Đọc toàn bộ lịch sử từ bộ nhớ đệm (tự tải từ file JSON lần đầu)."""
        with self._lock:
            return [dict(x) for x in self._load_history_locked()]

    def get_recent_warnings(self, window_seconds=600.0, warning_type=None, current_time=None):
        """
        Lấy danh sách các cảnh báo trong khoảng thời gian window_seconds (mặc định 10 phút = 600s).
        Chỉ lấy các cảnh báo chưa bị tiêu thụ (consumed) và sau lần reset gần nhất.
        """
        if current_time is None:
            current_time = time.time()

        all_warnings = self.get_all_warnings()
        recent = []
        for item in all_warnings:
            t = item.get("timestamp", 0)
            is_consumed = item.get("consumed", False)
            if is_consumed or t <= self.last_yellow_reset_time:
                continue
            if (current_time - t) <= window_seconds:
                if warning_type is None or item.get("type") == warning_type.upper():
                    recent.append(item)
        return recent

    def count_yellow_warnings_in_window(self, window_seconds=600.0, current_time=None):
        recent_yellow = self.get_recent_warnings(
            window_seconds=window_seconds,
            warning_type="YELLOW",
            current_time=current_time,
        )
        return len(recent_yellow)

    def is_yellow_exceeded(self, max_allowed=5, window_seconds=600.0, current_time=None):
        return self.count_yellow_warnings_in_window(window_seconds, current_time) >= max_allowed

    def clear_logs(self):
        """Xóa trắng lịch sử & file nhật ký cảnh báo."""
        self.flush()
        with self._lock:
            self.last_yellow_reset_time = 0.0
            self._history_cache = []
        for fpath in (self.log_file, self.text_log_file):
            if os.path.exists(fpath):
                try:
                    os.remove(fpath)
                except OSError:
                    pass


default_warning_logger = WarningLogger()


def log_warning(warning_type, score, reason, timestamp=None):
    return default_warning_logger.log_warning(warning_type, score, reason, timestamp)


def count_recent_yellow_warnings(window_seconds=600.0, current_time=None):
    return default_warning_logger.count_yellow_warnings_in_window(window_seconds, current_time)


def is_yellow_exceeded(max_allowed=5, window_seconds=600.0, current_time=None):
    return default_warning_logger.is_yellow_exceeded(max_allowed, window_seconds, current_time)


def generate_sound():
    """Tạo file âm thanh cảnh báo bằng gTTS vào đúng thư mục DriverLinkerAI."""
    try:
        # pyrefly: ignore[missing-import]
        from gtts import gTTS
        print("Đang tổng hợp giọng nói AI. Vui lòng chờ...")
        van_ban = "Cảnh báo! Phát hiện tài xế có dấu hiệu buồn ngủ. Yêu cầu tập trung lái xe ngay lập tức!"
        tts = gTTS(van_ban, lang="vi")
        tts.save(_anchor_path("am_thanh_canh_bao.wav"))
        print("Thành công! Đã tạo file am_thanh_canh_bao.wav")

        van_ban_buon_ngu = "Cảnh báo! Tài xế có dấu hiệu buồn ngủ, vui lòng giữ tỉnh táo!"
        tts2 = gTTS(van_ban_buon_ngu, lang="vi")
        tts2.save(_anchor_path("canh_bao_buon_ngu.mp3"))
        print("Thành công! Đã tạo file canh_bao_buon_ngu.mp3")

        van_ban_nhac_nho = "Bạn có dấu hiệu mệt mỏi rồi, tỉnh táo lên nhé!"
        tts3 = gTTS(van_ban_nhac_nho, lang="vi")
        tts3.save(_anchor_path("nhac_nho_tap_trung.mp3"))
        print("Thành công! Đã tạo file nhac_nho_tap_trung.mp3")
    except Exception as e:
        print(f"Không thể tạo âm thanh gTTS: {e}")


if __name__ == "__main__":
    generate_sound()
