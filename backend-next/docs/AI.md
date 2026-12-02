# Danh sách Lỗi Tồn Đọng - AI Edge & Hạ tầng (`DriverLinkerAI/`, `scripts/`, `tests/`)

- **Ngày kiểm tra:** `2026-12-02`
- **Commit tham chiếu:** `065f634` (`main` / `ThienAn`)
- **Kết quả kiểm tra tự động:**
  - `python -m py_compile` (5 file Python chính trong `DriverLinkerAI/`): **Pass (exit code 0)**
  - `tests/test_ai_sync.js`: **Fail** (thiếu thư mục `DriverLinkerAI/bang_chung/`)

---

## 1. Mức độ CRITICAL

### AI-C1. `DriverLinkerAI` không nạp file `.env` -> luôn chạy sai thiết bị & mật khẩu mặc định
- **Vị trí:** `DriverLinkerAI/requirements.txt:8`, `DriverLinkerAI/.env.example:1-5`, `DriverLinkerAI/iot_client.py:28-30`, `DriverLinkerAI/main.py:48-49`
- **Hiện tượng:**
  - `python-dotenv>=1.0.0` đã khai báo trong `requirements.txt` và `.env.example` hướng dẫn đặt `BACKEND_URL`, `DEVICE_CODE`, `DEVICE_TOKEN`, `IOT_QUEUE_MAXSIZE` trong `DriverLinkerAI/.env`, nhưng **không có bất kỳ file `.py` nào gọi `load_dotenv()`**.
  - Vì vậy `iot_client.py` luôn rơi về mặc định `DEVICE_CODE="PI-001"`, `DEVICE_TOKEN="123456"`. Trong DB seed mới (`seed.ts`), `PI-001` thuộc `CTA2026` (`organizationId = 2`) với mật khẩu `DeviceSecret@2026`, nên khi gửi `123456` lên Backend sẽ bị đẩy sang fallback `organizationId = 1` (`ORG_1`) và lệch công ty giữa `Alert` và `AiEvidenceImage`.
  - Ngoài ra `main.py:48` hardcode `IoTClient(maxsize=100)`, bỏ qua biến `IOT_QUEUE_MAXSIZE` trong `.env.example`.

---

## 2. Mức độ HIGH

### AI-H1. Hardcode biển số `51F-123.45` lệch với xe trong DB seed (`51F-888.88`)
- **Vị trí:** `DriverLinkerAI/config.py:186`, `DriverLinkerAI/main.py:605, 813, 861`, `DriverLinkerAI/iot_client.py:192-219`
- **Hiện tượng:** `config.py:186` đặt cứng `BIEN_SO_XE = "51F-123.45"`, nhưng các lệnh `enqueue_evidence_file(...)` trong `main.py` không truyền tham số `vehicle_plate`, nên `iot_client.py` không gửi `vehiclePlate` lên API (khiến Backend lưu mặc định `'43A-112.22'`). Không biển số nào trong 2 biển này khớp với `51F-888.88` đang gắn `PI-001` trong `seed.ts`.

### AI-H2. Rò rỉ chỉ số EAR/MAR/Pitch cũ khi mất khuôn mặt & biến `fps` chưa từng được khai báo
- **Vị trí:** `DriverLinkerAI/main.py:512-541, 568-613, 802-803, 844-851, 881-893, 939-943`
- **Hiện tượng:**
  - `ear`, `ear_val_float`, `mar`, `pitch_val` chỉ được gán trong nhánh `if results_mp.face_landmarks:`. Khi tài xế rời khung hình (`else:` ở dòng 568), `'ear' in locals()`, `'mar' in locals()`, `'pitch_val' in locals()` vẫn `True` từ các frame trước -> tiếp tục gửi số liệu giả cũ lên `/api/iot/ai-results` và hiển thị lên HUD.
  - Dòng 844 (`cur_fps = fps if 'fps' in locals() else None`) kiểm tra biến `fps` chưa từng được tính hay gán ở bất kỳ đâu trong `main.py` (đã tạm che cảnh báo tĩnh bằng `# pyrefly: ignore[unknown-name]`), khiến `fps` luôn là `None`.

### AI-H3. Mất mạng / lỗi HTTP làm mất vĩnh viễn cảnh báo & chưa gửi GPS telemetry
- **Vị trí:** `DriverLinkerAI/iot_client.py:64-85, 221-236`, `DriverLinkerAI/gps_locator.py:166`
- **Hiện tượng:**
  - Worker `_run_worker` khi gặp lỗi mạng hoặc `status_code >= 400` chỉ log warning (chưa cấu hình `logging` handler) rồi gọi `task_done()` bỏ qua, **không retry và không lưu hàng đợi ra đĩa**.
  - Hàm `stop()` dừng thread ngay bằng `_stop_event.set()` mà không xả nốt các sự kiện/ảnh còn trong queue.
  - Khi đầy hàng đợi, `_enqueue` gọi `get_nowait()` không kèm `task_done()` và không có lock bảo vệ giữa `get_nowait` + `put_nowait`.
  - Hiện chưa có hàm nào trong `DriverLinkerAI` gọi `POST /api/iot/telemetry`; `gps_locator.py` mới chỉ ghi tọa độ vào `Config.DINH_VI` để in lên ảnh local.

### AI-H4. Mất khuôn mặt 1 frame ngắt ngang cảnh báo giọng nói `ORANGE_VOICE`
- **Vị trí:** `DriverLinkerAI/fatigue_manager.py:91-93, 621-639`, `DriverLinkerAI/main.py:568-573, 645-651`
- **Hiện tượng:** `on_face_lost()` gán `self.is_yellow_red_alert = False`, kéo theo `is_orange_alert` thành `False`. Chỉ cần 1 frame camera bị rớt landmark khi đang phát âm thanh cảnh báo cam, `main.py:647` lập tức ngắt âm thanh và reset trạng thái phạt.

### AI-H5. Script test `tests/test_ai_sync.js` fail & `test_live_state.js` chỉ check tĩnh
- **Vị trí:** `tests/test_ai_sync.js:7-43`, `tests/test_live_state.js:11-45`
- **Hiện tượng:**
  - `test_ai_sync.js` kiểm tra sự tồn tại của `DriverLinkerAI/bang_chung/{CanhBaoVang,CanhBaoCam,CanhBaoDo}` và file ảnh mẫu bên trong nhưng thư mục này không có trong repo -> fail ngay khi chạy; comment tiêu đề file hứa test cô lập xe & path traversal nhưng code chưa cài đặt.
  - `test_live_state.js` chỉ kiểm tra chuỗi code bằng `fs.readFileSync(...).includes(...)` chứ không test API thực tế.

---

## 3. Mức độ MEDIUM

### AI-M1. Đường dẫn tương đối theo CWD, thoát app khi mất camera & ghi file đồng bộ
- **Vị trí:** `DriverLinkerAI/main.py:57, 282-308, 435-448`, `DriverLinkerAI/canhbao.py:57-85`, `DriverLinkerAI/gps_locator.py:24-58, 114-137`
- **Hiện tượng:**
  - Model YOLO (`runs/detect/train/weights/best.pt`), `face_landmarker.task`, file âm thanh `.wav`/`.mp3`, thư mục `bang_chung`, và `canh_bao_log.json` dùng đường dẫn tương đối -> chạy lệnh từ thư mục gốc repo sẽ lỗi `FileNotFoundError`.
  - Nếu `not cap.isOpened()`, `main.py:435-436` thoát luôn thay vì chuyển sang chế độ giả lập; khi chuyển sang giả lập ở dòng 444 cũng chưa gọi `cap.release()`.
  - `canhbao.py` đọc và ghi đè toàn bộ `canh_bao_log.json` đồng bộ trên luồng đọc camera sau mỗi cảnh báo (không lock, không giới hạn kích thước).
  - `gps_locator.py` gọi `http://ip-api.com/json/` không HTTPS, thử chạy `powershell` cả trên Linux/macOS, và cache cứng `"Khong xac dinh"` vĩnh viễn nếu máy offline lúc khởi động.

### AI-M2. Script khởi chạy `scripts/run-all.js`, `package.json` gốc & cấu hình env deploy
- **Vị trí:** `scripts/run-all.js:57-83, 98-105, 160-173, 184-223`, `package.json:5-16`, `frontend/vite.config.ts:17-24`, `.env.example`
- **Hiện tượng:**
  - `freePortIfBusy(port)` tìm `:${port} ` bằng `netstat` không lọc riêng trạng thái `LISTENING` nên có thể kill nhầm client connection; dùng vòng lặp `while (Date.now() < end)` làm treo tiến trình chính.
  - `checkExistingAiProcess()` chỉ lấy PID đầu tiên trùng `driverlinkerai`/`main.py`, có thể kill nhầm script `main.py` khác; `spawn('npm.cmd', ..., { shell: true })` phát cảnh báo `DEP0190`.
  - `package.json` ở root khai báo thừa các thư viện Frontend (`axios`, `leaflet`, `react-leaflet`, `@types/leaflet`) và chưa có script `build`/`test`.
  - `.env.example` gốc thiếu `IOT_API_KEY` và `AI_SERVICE_URL`; chưa có `frontend/.env.example` khai báo `VITE_API_BASE_URL`, `VITE_AI_WS_URL`, `VITE_AI_HTTP_URL`.
  - `frontend/vite.config.ts` proxy `/bang_chung` sang `http://localhost:3000` nhưng ảnh mẫu tĩnh đang nằm ở `frontend/public/bang_chung/`, còn Backend chỉ phục vụ tại `DriverLinkerAI/bang_chung/` hoặc bảng `aievidenceimages`.
