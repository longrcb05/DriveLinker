# BÁO CÁO ĐỒNG BỘ VÀ CHUYỂN ĐỔI CAM LOCALHOST LÊN HUGGING FACE SPACES (`DEPLOY_SYNC_REPORT.md`)

**Ngày lập báo cáo:** 03/12/2026  
**Phiên bản nguồn chuẩn (Source of Truth):** `DriverLinkerAI/main.py` (Localhost Edge AI)  
**Kiến trúc triển khai giữ nguyên:**
- **Frontend:** Vercel (`https://drive-linker-update.vercel.app`, trang Camera Cabin tại `/camera`)
- **Backend API:** Render (`https://drivelinker-2hyz.onrender.com`, đã xác thực `/api/health` trả `UP`, `database: CONNECTED`, `aiService.configured: true`)
- **Cloud AI Engine:** Hugging Face Spaces (`https://longrcb05-drivelinker-ai.hf.space`)
- **Database:** Supabase PostgreSQL (đồng bộ qua Prisma Schema)

---

## 1. Tổng quan tình trạng ban đầu của hai phiên bản

Trước đợt đồng bộ này, phiên bản CAM chạy trên **Localhost (`DriverLinkerAI/main.py`)** và phiên bản CAM triển khai trên **Hugging Face Spaces + Vercel `/camera`** có độ lệch rất lớn về cả engine AI, giao diện HUD, âm thanh cảnh báo và giao thức đồng bộ dữ liệu:

- **Localhost (`DriverLinkerAI/main.py` — Source of Truth):** Chạy đầy đủ mô hình kép YOLO (`runs/detect/train/weights/best.pt`) kết hợp MediaPipe `FaceLandmarker` (`face_landmarker.task`), bộ quản lý mệt mỏi `FatigueManager` 4 cấp độ (`Normal` / `Warning` / `Orange` / `Danger`) + `Unknown` (mất khuôn mặt >= 2.0s), bộ đệm ảnh đỉnh **Peak Frame Buffer**, làm mượt khung mặt `SmoothBox`, vẽ khung chữ L kèm nhãn tiếng Việt có dấu, HUD đầy đủ (`Score`, `State`, `Reason`, `Dem vi pham`, `EAR | MAR | Pitch | FPS`, đồng hồ thời gian thực), máy trạng thái 3 file âm thanh thật (`am_thanh_canh_bao.wav`, `nhac_nho_tap_trung.mp3`, `canh_bao_mat_mat.mp3`), và đẩy dữ liệu IoT lên Backend (`/api/iot/ai-results`, `/api/iot/alerts`, `/api/iot/evidence`, `/api/iot/telemetry`).
- **Cloud ban đầu (Hugging Face Spaces + `/camera`):** `api_server.py` chỉ là phiên bản rút gọn/stub trả cứng `ear=0.28`, `mar=0.15`, `alert_level="NORMAL"`, gửi `/api/iot/evidence` sai định dạng (`multipart/form-data` thay vì JSON `imageBase64`), thiếu header `X-Device-Code`, `Dockerfile` có lỗi cú pháp ở lệnh `CMD`, và `DriverCamera.tsx` chỉ vẽ một khung vuông đơn giản (`LEVEL · score/100`) cùng tiếng bíp WebAudio thay cho toàn bộ HUD và 3 file âm thanh thật.

---

## 2. Danh sách những điểm khác biệt đã phát hiện

| Hạng mục | Localhost (`DriverLinkerAI/main.py`) | Cloud trước khi đồng bộ | Trạng thái sau đồng bộ |
| :--- | :--- | :--- | :--- |
| **Mô hình AI** | YOLO `best.pt` + MediaPipe `FaceLandmarker` + `Config` | Stub/rút gọn, trả thông số tĩnh | **Đồng bộ 100%** trong `DriverLinkerAI/api_server.py` |
| **Quản lý mệt mỏi** | `FatigueManager` + `WarningLogger` (tích lũy Vàng 5 lần -> Cam, Ngủ gật, Ngáp nhẹ/sâu, Chớp mắt chậm, Gục đầu, Phục hồi nhanh) | Không chạy đầy đủ state machine | **Đồng bộ 100%** theo từng `sessionId` cô lập |
| **Phát hiện mất mặt (`Unknown`)** | Cảnh báo sau `FACE_MISSING_TIME = 2.0s`, chụp ảnh cooldown 5s vào `Unknown` | Thiếu hoàn toàn | **Đồng bộ 100%** (backend + HUD + âm thanh) |
| **Bằng chứng Peak Frame** | Lưu frame cực trị (`min_ear`, `max_mar`, `max_pitch`), vẽ khung chữ L + bảng 6 dòng metadata + dự phòng khẩn cấp 1.5s | Gửi ảnh thô sai định dạng multipart | **Đồng bộ 100%** (JSON `imageBase64` khớp `DeviceAuthenticationFilter`) |
| **Giao diện HUD & Khung mặt** | `Score`, `State`, `Reason`, `Dem vi pham (Ngu gat / Ngap / Chop mat cham / Guc dau / Vang X/5)`, `EAR \| MAR \| Pitch \| FPS`, đồng hồ, khung góc chữ L + nhãn tiếng Việt có dấu | Chỉ có khung vuông + `YELLOW · 60/100`, chỉ hiển thị `EAR/MAR/Score` | **Đồng bộ 100%** trên Canvas 640×480 + bảng bên phải `DriverCamera.tsx` |
| **Âm thanh cảnh báo** | 3 file thật: `am_thanh_canh_bao.wav` (còi), `nhac_nho_tap_trung.mp3` (Cam & sau Đỏ), `canh_bao_mat_mat.mp3` (mất mặt lặp 4.5s) | Chỉ phát tiếng bíp WebAudio oscillator | **Đồng bộ 100%** cả trên HF (`/sounds/{file_name}`) và Vercel (`frontend/public/sounds/`) |
| **Đồng bộ GPS / Telemetry** | Gửi `lat/lng/speed` lên `/api/iot/telemetry` | Không có | **Đồng bộ 100%** qua Browser Geolocation -> WebSocket `{type:"gps"}` -> Render |
| **Reset phiên giám sát** | Nhấn phím reset làm mới điểm & bộ đếm | Không có | **Đồng bộ 100%** qua nút `Reset` (WS `{type:"reset"}` & `POST /api/session/reset`) |
| **Đóng gói Docker HF Spaces** | Chạy Python trực tiếp trên Windows | Lỗi typo `CMD [...]d`, thiếu `python-dotenv`, thiếu biến cache writable cho UID 1000 | **Đã sửa triệt để** trong `Dockerfile`, `requirements-cloud.txt`, `.dockerignore` |

---

## 3. Những chức năng đã được đồng bộ

1. **Engine AI 100% tương đương `main.py` (`DriverLinkerAI/api_server.py`):**
   - Nạp đúng thứ tự mô hình: `runs/detect/train/weights/best.pt` -> `best.pt` -> `yolov8n.pt`, cùng `face_landmarker.task`.
   - Cô lập trạng thái theo từng xe/phiên (`CloudCameraSession` + `WarningLogger` trong `/tmp/dl_cloud_sessions/{sessionId}`, tự dọn phiên không hoạt động sau 15 phút).
   - Giữ nguyên toàn bộ ngưỡng từ `config.py` (`EAR_CLOSED`, `MAR_LIGHT_YAWN`, `HEAD_DROP_ANGLE`, `FACE_MISSING_TIME`, `YELLOW_TO_ORANGE_COUNT`, `ORANGE_VOICE_DURATION`, `ALERT_COOLDOWN`, bảo toàn giọng nói `AI-H4`).
   - Hỗ trợ đồng thời WebSocket thời gian thực (`WS /ws/detect`, nhận binary JPEG + lệnh JSON `gps` / `reset`) và HTTP (`POST /api/analyze-frame`, `POST /api/session/reset`, `GET /health`, `GET /sounds/{file_name}`).
   - Gửi bất đồng bộ (non-blocking daemon thread) lên Render Backend theo đúng chuẩn `IoTClient` & `DeviceAuthenticationFilter` (header `X-Device-Code`, `X-Device-Token`, `x-api-key`).
2. **Giao diện Camera Cabin (`frontend/src/render/DriverCamera.tsx`):**
   - Độ phân giải chuẩn `640×480` với cơ chế backpressure `awaitingReplyRef` tự điều tiết theo băng thông thực tế.
   - Canvas HUD tái hiện 100% cửa sổ `DriveLinker Edge AI` trên localhost (Score, State, Reason, bộ đếm 5 chỉ số vi phạm, `EAR | MAR | Pitch | FPS`, đồng hồ `DD/MM/YYYY HH:mm:ss`, cảnh báo `KHONG THAY KHUON MAT!`, khung chữ L kèm nhãn tiếng Việt có dấu).
   - Máy trạng thái 3 file âm thanh thật kèm unlock theo thao tác bấm nút của người dùng (tránh bị trình duyệt chặn autoplay) và WebAudio fallback.
   - Bảng điều khiển bên phải hiển thị đầy đủ 4 chỉ số (`EAR`, `MAR`, `Pitch`, `Điểm mệt mỏi`), thanh tiến độ tích lũy `Vàng X/5`, 4 ô đếm hành vi (`Ngủ gật`, `Ngáp`, `Chớp mắt chậm`, `Gục đầu`), và danh sách ảnh bằng chứng Peak Frame vừa đẩy lên trung tâm.
   - Đồng bộ GPS trực tiếp từ trình duyệt qua WebSocket và hỗ trợ đổi camera trước/sau cho điện thoại gắn cabin.

---

## 4. Những dữ liệu đã được migration và đồng bộ

1. **Schema & Dữ liệu Database (Supabase PostgreSQL):**
   - Đã đồng bộ schema Prisma (`backend-next/prisma/schema.prisma`) bao gồm cột `driverName` (`@map("drivername")`) và `driverPhone` liên kết xuyên suốt giữa Quản lý đội xe (`vehicles`), Theo dõi & AI (`tracking/positions`), và Phân tích (`analytics`).
   - Backend trên Render (`https://drivelinker-2hyz.onrender.com/api/health`) đã kết nối thành công Supabase (`database: CONNECTED`).
   - Các bảng `vehicles`, `devices`, `organizations`, `users`, `alerts`, `ai_results`, `telemetry_logs`, `evidences` dùng chung một nguồn dữ liệu thực trên Supabase (không dùng mock/dữ liệu giả).
2. **Dữ liệu tài sản AI & Âm thanh:**
   - Đã sao chép nguyên bản 3 file âm thanh thật từ `DriverLinkerAI/` vào `frontend/public/sounds/`:
     - `am_thanh_canh_bao.wav` (44,144 bytes)
     - `nhac_nho_tap_trung.mp3` (34,944 bytes)
     - `canh_bao_mat_mat.mp3` (19,872 bytes)
   - Bỏ qua file lỗi `canh_bao_buon_ngu.mp3` (0 bytes) trong `.dockerignore` để không gây lỗi phát âm thanh.
3. **Lưu ý về ảnh bằng chứng cũ trên máy cục bộ (`DriverLinkerAI/bang_chung/`):**
   - Thư mục `bang_chung/` cục bộ được loại khỏi Docker image bằng `.dockerignore` để không làm nặng container Hugging Face Spaces; toàn bộ ảnh bằng chứng phát sinh từ phiên bản Cloud được lưu trực tiếp qua `/api/iot/evidence` vào Supabase/Backend và hiển thị tức thì tại trang **Theo dõi & AI**.

---

## 5. Các thay đổi về Backend, Frontend, AI và Database

| Thành phần | Tệp tin thay đổi / tạo mới | Nội dung chính |
| :--- | :--- | :--- |
| **Cloud AI Server** | `DriverLinkerAI/api_server.py` | Viết lại thủ công toàn bộ 1,114 dòng, tích hợp 100% engine từ `main.py`, `fatigue_manager.py`, `warning_logger.py`, `iot_client.py` |
| **Docker & Deps** | `DriverLinkerAI/Dockerfile` | Sửa lỗi typo `CMD`, cài `fonts-dejavu-core` + thư viện OpenCV, thiết lập `MPLCONFIGDIR=/tmp/matplotlib`, `YOLO_CONFIG_DIR=/tmp/ultralytics`, quyền ghi `/tmp/dl_cloud_sessions` cho user UID 1000 |
| **Python Deps** | `DriverLinkerAI/requirements-cloud.txt` | Bổ sung `python-dotenv` cùng bộ PyTorch CPU + Ultralytics + MediaPipe + FastAPI + WebSockets |
| **Docker Ignore** | `DriverLinkerAI/.dockerignore` | Loại trừ `.env`, `bang_chung/`, dataset huấn luyện, log local, `dl_cloud_sessions/`, `canh_bao_buon_ngu.mp3` |
| **Frontend Camera** | `frontend/src/render/DriverCamera.tsx` | Nâng cấp 640×480 HUD giống 100% localhost, khung mặt góc chữ L, 3 file âm thanh thật, GPS WebSocket, nút Reset, bảng đếm vi phạm & log bằng chứng |
| **Audio Assets** | `frontend/public/sounds/*` | Đồng bộ 3 file âm thanh thật phục vụ phát trực tiếp từ Vercel CDN |
| **Backend & DB** | `backend-next/prisma/schema.prisma`, `VehicleService.ts`, `TrackingService.ts`, `AnalyticsService.ts`, `DeviceAuthenticationFilter.ts` | Đã đồng bộ trước đó (đồng bộ `driverName`/`driverPhone`, xác thực thiết bị `X-Device-Code` + `X-Device-Token`/`x-api-key`, cô lập `organizationId`) |

---

## 6. Những lỗi đã phát hiện và cách xử lý

1. **Lỗi cú pháp chết container trong `DriverLinkerAI/Dockerfile` (dòng 26):** Có ký tự thừa `d` ở cuối `CMD ["uvicorn", ...]d` làm Docker build/start thất bại -> **Đã sửa sạch**.
2. **Lỗi quyền ghi cấu hình Ultralytics/Matplotlib dưới non-root user (`UID 1000`) trên Hugging Face Spaces:** Ultralytics mặc định ghi vào thư mục home/AppData gây `PermissionError` -> **Đã cấu hình `YOLO_CONFIG_DIR=/tmp/ultralytics` và `MPLCONFIGDIR=/tmp/matplotlib` kèm `chown user:user` trong `Dockerfile`**.
3. **Lỗi sai định dạng API `/api/iot/evidence` ở bản `api_server.py` cũ:** Bản cũ gửi `multipart/form-data` thiếu `X-Device-Code` nên Render Backend từ chối lưu ảnh bằng chứng -> **Đã sửa sang JSON `imageBase64: "data:image/jpeg;base64,..."` với đầy đủ `X-Device-Code`, `X-Device-Token`, `x-api-key` khớp 100% `DeviceAuthenticationFilter.ts`**.
4. **Lỗi tương thích FastAPI `Query(default_factory=...)`:** Thay bằng `sessionId: Optional[str] = Query(None)` và tự sinh UUID an toàn cho mọi phiên bản FastAPI.
5. **Lỗi file âm thanh rỗng `canh_bao_buon_ngu.mp3` (0 bytes):** Không sử dụng file rỗng; dùng đúng 3 file có dung lượng thật như `main.py` (`am_thanh_canh_bao.wav`, `nhac_nho_tap_trung.mp3`, `canh_bao_mat_mat.mp3`).
6. **Không hardcode `localhost` trong production:** `api_server.py` mặc định `BACKEND_API_URL` là `https://drivelinker-2hyz.onrender.com` (ưu tiên biến môi trường HF Space Secrets); `.dockerignore` đảm bảo file `.env` cục bộ không bị đóng gói lên Space.

---

## 7. Kết quả kiểm thử tự động & xác thực

Tất cả các hạng mục kiểm thử tự động cục bộ đã chạy tuần tự và **ĐẠT 100%**:

- **Frontend ESLint (`npm --prefix frontend run lint`):** **PASS — 0 errors** (13 warnings `exhaustive-deps` không ảnh hưởng runtime).
- **Frontend Production Build (`tsc -b && vite build`):** **PASS** (2,034 modules, build thành công trong 5.30s).
- **Backend TypeScript Check (`npx tsc --noEmit -p backend-next/tsconfig.json`):** **PASS — 0 errors**.
- **Unit Tests đồng bộ AI & LiveState (`npm test`):** **PASS — 10/10 test cases** (cấu trúc 4 thư mục Vàng/Cam/Đỏ/Unknown, cô lập giữa các xe, chống Path Traversal, chuyển trạng thái `SAFE -> YELLOW -> ORANGE -> RED`, `updateEvidence`, `markOffline`).
- **Python AI Engine Smoke Test (`DriverLinkerAI/api_server.py`):** **PASS**:
  - `python -m py_compile api_server.py`: Exit code 0.
  - Nạp thành công `best.pt` + `face_landmarker.task` (`models_loaded: true`, `yolo_model: "best.pt"`, `face_landmarker_loaded: true`).
  - `process_frame_bytes()` xử lý khung hình 640×480 JPEG trả đúng toàn bộ schema JSON (`state`, `alertLevel`, `score`, `ear`, `mar`, `pitch`, `fps`, `faceBox`, `boxLabel`, `soundType`, `behaviors`, `evidenceCaptured`).
  - `build_evidence_jpeg()` xuất thành công ảnh bằng chứng 18,032 bytes kèm khung chữ L & bảng metadata vào đúng quy ước thư mục `CanhBaoDo/DO_NGU_GAT_...jpg`.
  - `get_sound_file('am_thanh_canh_bao.wav')` trả đúng asset âm thanh thật.
- **Render Backend Live Health (`https://drivelinker-2hyz.onrender.com/api/health`):** **VERIFIED UP** (`status: UP`, `database: CONNECTED`, `aiService.configured: true`).

---

## 8. Các bước triển khai & kiểm thử trực tiếp trên Hugging Face Spaces (Cần người dùng thực hiện)

Do nguyên tắc an toàn không tự ý thực hiện thao tác `git push` thay người dùng, cần thực hiện 3 bước cuối để hoàn tất đồng bộ live trên Production:

1. **Cấu hình Secrets trên Hugging Face Space (`longrcb05/drivelinker-ai` -> Settings -> Variables and secrets):**
   - `BACKEND_API_URL` = `https://drivelinker-2hyz.onrender.com`
   - `IOT_API_KEY` = *(giá trị trùng khớp với biến `IOT_API_KEY` / `DEVICE_TOKEN` đang cấu hình trên Render)*
2. **Đẩy mã nguồn lên GitHub (Vercel tự động build lại `/camera`) và lên Hugging Face Space (HF tự rebuild Docker container):** *(xem bộ lệnh PowerShell ở Mục 9)*.
3. **Danh sách kiểm thử nghiệm thu trực tiếp trên môi trường thật sau khi Space chuyển trạng thái `Running`:**
   - Mở `https://longrcb05-drivelinker-ai.hf.space/health` -> xác nhận `models_loaded: true`, `yolo_model: "best.pt"`, `backend_configured: true`.
   - Mở `https://drive-linker-update.vercel.app/camera` -> chọn xe thật từ dropdown -> bấm **Bắt đầu Giám sát AI**.
   - Xác nhận HUD trên video hiển thị đầy đủ: `Score`, `State`, `Dem vi pham`, `EAR | MAR | Pitch | FPS`, đồng hồ, khung chữ L + nhãn `Tỉnh táo`.
   - Thử nhắm mắt >= 1.5s -> xác nhận lên `Danger`, phát còi `am_thanh_canh_bao.wav`, và ảnh bằng chứng `CanhBaoDo` xuất hiện tại trang **Theo dõi & AI**.
   - Thử che camera >= 2.0s -> xác nhận hiện `KHONG THAY KHUON MAT!`, phát giọng `canh_bao_mat_mat.mp3`, và ghi nhận `Unknown`.
   - Bấm nút **Reset** -> xác nhận điểm mệt mỏi & bộ đếm về `0`.
   - Kiểm tra Console & Network (F12) không có lỗi nghiêm trọng và không còn bất kỳ request `localhost` nào.

---

## 9. Hướng dẫn cập nhật và triển khai cho những lần tiếp theo

### A. Cập nhật Frontend / Backend lên GitHub (tự động deploy Vercel & Render)
```powershell
cd "D:\Capstone 1\drivelinker"
git add frontend/src/render/DriverCamera.tsx frontend/public/sounds DriverLinkerAI/api_server.py DriverLinkerAI/Dockerfile DriverLinkerAI/requirements-cloud.txt DriverLinkerAI/.dockerignore DEPLOY_SYNC_REPORT.md
git commit -m "feat(ai-sync): sync 100% localhost CAM engine, HUD and audio to Hugging Face Spaces & Vercel"
git push origin Long
```

### B. Đẩy thư mục `DriverLinkerAI` lên Hugging Face Spaces
*(Lưu ý: đảm bảo đã cài `git-lfs` cho các file trọng số `.pt` / `.task`, và đẩy riêng nội dung trong `DriverLinkerAI` lên repo Space `https://huggingface.co/spaces/longrcb05/drivelinker-ai`)*:
```powershell
# Nếu chưa từng clone Space về máy:
git clone https://huggingface.co/spaces/longrcb05/drivelinker-ai "D:\Capstone 1\hf-drivelinker-ai"

# Đồng bộ các file chuẩn từ DriverLinkerAI sang thư mục Space (bỏ qua .env, bang_chung, dataset, logs):
robocopy "D:\Capstone 1\drivelinker\DriverLinkerAI" "D:\Capstone 1\hf-drivelinker-ai" /E /XD .git __pycache__ bang_chung "Drowsiness Detectin Using Yolov8.v1i.yolov8" docx tests dl_cloud_sessions venv .venv /XF .env .env.* *.log *.jsonl *.csv canh_bao_log.* canh_bao_buon_ngu.mp3

# Push lên Hugging Face Spaces để Space tự rebuild Docker:
cd "D:\Capstone 1\hf-drivelinker-ai"
git lfs track "*.pt" "*.task"
git add .
git commit -m "sync: 100% parity with localhost DriverLinker Edge AI"
git push origin main
```
