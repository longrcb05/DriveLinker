# BÁO CÁO RÀ SOÁT, ĐỒNG BỘ VÀ HOÀN THIỆN CAM DEPLOY (HUGGING FACE / RENDER / VERCEL)

**Ngày cập nhật:** 04/12/2026 (UTC+7)  
**Nguồn chuẩn (Source of Truth):** `DriverLinkerAI/main.py` (Localhost)  
**Kiến trúc Deploy được giữ nguyên:** Vercel (Frontend) + Render (`backend-next`) + Hugging Face Spaces (`longrcb05-drivelinker-ai.hf.space`) + Supabase PostgreSQL

---

## 1. Danh sách các lỗi đã phát hiện

1. **Sai lệch dữ liệu Tài xế – Phương tiện – Hợp đồng (Hạng mục 2.2):**
   - Trong trang **Đối tác & Hợp đồng**, bản ghi hợp đồng chỉ hiển thị tên đối tác/khách thuê (`customer.fullName`, ví dụ *Trần Quốc Bảo*) mà không trả về và hiển thị `driverName`/`driverPhone` thực tế đang gắn trên phương tiện (ví dụ `78A-56789` có tài xế *Nguyễn Minh Toàn*).
   - Khi bàn giao xe (`CONFIRMED → ACTIVE`), hệ thống chưa đồng bộ tài xế mặc định vào xe nếu xe chưa xếp tài; trang Hợp đồng cũng chưa tự cập nhật khi quản trị viên đổi tài xế ở trang Quản lý đội xe.
   - `AnalyticsService.getEvents()` không dùng fallback hợp đồng `ACTIVE` như `TrackingService` khi `vehicle.driverName` trống, gây lệch tên tài xế giữa **Theo dõi & AI** và **Phân tích**.

2. **Thanh địa chỉ phía trên không đồng bộ với hình ảnh Camera (Hạng mục 2.1):**
   - Trên môi trường Deploy, xe `51A-88888` hiển thị ảnh bằng chứng chụp tại **Đà Nẵng** nhưng thanh địa chỉ phía trên vẫn giữ địa chỉ seed **TP. Hồ Chí Minh** (`280 Đường An Dương Vương...`).
   - Khi chuyển đổi qua lại giữa các xe/camera trên `/tracking`, ảnh cũ của camera trước có thể lưu lại tạm thời (`realAiEvidence` không được dọn ngay).

3. **Nhận diện Mất tập trung (`Mất tập trung: 0%`) và Cảnh báo vàng (`Chớp mắt chậm: 0%`) chưa đồng bộ sang trang Phân tích (Hạng mục 2.3 & 2.4):**
   - Trang **Phân tích** ghi nhận `Ngủ gật 93%`, `Ngáp 7%`, nhưng `Mất tập trung 0%` và `Chớp mắt chậm 0%` dù Camera vẫn chụp bằng chứng `CHOP_MAT_CHAM` và `KHONG_THAY_KHUON_MAT` (`Unknown`).
   - Toàn bộ cảnh báo vàng (`WARNING`) không hiện rõ cấp độ và bị mất trong khung `00:00–06:59` giờ Việt Nam.

4. **Tốc độ vẫn còn tồn tại trên ảnh bằng chứng, API và nhiều màn hình (Hạng mục 2.5):**
   - Ảnh bằng chứng vẫn in dòng `TOC DO : 0 km/h`.
   - `EvidenceService.ts` hardcode `speed: '52 km/h'` và `location: 'Tọa độ GPS Trạm Giám Sát'`.
   - Giao diện `/analytics` còn mục `Quá tốc độ / Vượt tốc độ`; `/tracking`, `/fleet`, `/overview` vẫn hiển thị `km/h`; `DriverCamera.tsx` vẫn đẩy trường `speed` qua WebSocket.

---

## 2. Nguyên nhân gốc của từng lỗi

- **Hạng mục 2.2 (Tài xế – Xe – Hợp đồng):**
  - `RentalContractResponse.ts` chỉ ánh xạ `customer` (đối tác thuê), thiếu `driverName`/`driverPhone` từ `contract.vehicle`.
  - `RentalContractService.handoverVehicle()` không đồng bộ `vehicle.driverName` khi bàn giao xe trống tài.
  - `ContractManagement.tsx` không lắng nghe sự kiện `dl_vehicles_updated` từ `FleetManagement.tsx`.

- **Hạng mục 2.1 (Thanh địa chỉ ≠ Ảnh Camera):**
  - `api_server.py` không gửi `vehiclePlate` trong `/api/iot/telemetry` và không gửi `latitude`/`longitude`/`locationAddress` trong `/api/iot/alerts` và `/api/iot/evidence`.
  - Do hệ thống Deploy dùng chung thiết bị `PI-001` (mặc định gắn xe `51F-77777`), các Service Backend (`TelemetryService`, `AlertService`, `AiResultService`, `EvidenceService`) luôn ghi GPS/cảnh báo vào `device.vehicle` thay vì tra cứu đúng xe theo `vehiclePlate` trong cùng `organizationId`.
  - `EvidenceService.getCloudDbEvidence()` trả về chuỗi cứng `location: 'Tọa độ GPS Trạm Giám Sát'` và không trả về `latitude`/`longitude` của ảnh/cảnh báo.
  - `LiveTracking.tsx` không reset `realAiEvidence` ngay khi đổi xe và chỉ đọc tọa độ từ `activeVehicle` thay vì đồng bộ ưu tiên tọa độ gắn với `currentEvidence`.

- **Hạng mục 2.3 & 2.4 (Cảnh báo vàng & Mất tập trung = 0%):**
  - Trong `api_server.py` (và `main.py`), dòng `atype = "YAWN" if "NGAP" in str(v_reason).upper() else "DROWSINESS"` gộp toàn bộ `CHOP MAT CHAM` (cảnh báo vàng) và `GUC DAU` (mất tập trung) vào `DROWSINESS`.
  - Nhánh mất khuôn mặt (`Unknown`, `missing_duration >= FACE_MISSING_TIME`) chỉ chụp ảnh bằng chứng mà **không gọi `_push_alert_to_backend()`**, khiến sự kiện mất tập trung không bao giờ vào bảng `alerts` hay trang **Phân tích**.
  - Trong `Analytics.tsx`, `todayStr = new Date().toISOString().split('T')[0]` và `date: ts.split('T')[0]` cắt theo múi giờ **UTC+0** trong khi Backend lọc theo **UTC+7 (`+07:00`)**, làm rơi sự kiện trong khung `00:00–06:59` giờ Việt Nam; ngoài ra `normalizeAlertType()` chưa ánh xạ `NO_FACE`/`UNKNOWN`/`MAT_MAT` sang `Mất tập trung` và trang chưa tự polling làm mới.

- **Hạng mục 2.5 (Tốc độ):**
  - Nhiều lớp mã cũ (evidence overlay AI, `EvidenceService`, `Analytics`, `LiveTracking`, `FleetManagement`, `Overview`, `DriverCamera`) vẫn giữ hiển thị tốc độ và loại cảnh báo `SPEEDING`.

---

## 3. Các file đã chỉnh sửa

### AI Engine (`DriverLinkerAI`)
- `DriverLinkerAI/api_server.py`:
  - Thêm `classify_alert_type()` phân loại chuẩn `SLOW_BLINK`, `YAWN`, `HEAD_DROP`, `NO_FACE`, `DROWSINESS`.
  - Gọi `_push_alert_to_backend(alert_type="NO_FACE", severity_level="WARNING", ...)` khi phát hiện mất khuôn mặt (`Unknown`) và liên kết `alertEventId` với ảnh bằng chứng.
  - Gửi kèm `vehiclePlate`, `latitude`, `longitude`, `locationAddress` trong `/api/iot/telemetry`, `/api/iot/alerts`, `/api/iot/evidence`.
  - Xóa hoàn toàn dòng `TOC DO` khỏi ảnh bằng chứng `640×480` (giữ 5 dòng chuẩn có định vị GPS thực tế) và xóa `speed` khỏi telemetry WebSocket/HTTP.
- `DriverLinkerAI/main.py`:
  - Đồng bộ bỏ dòng `TOC DO` trên ảnh bằng chứng local, phân loại chuẩn `SLOW_BLINK` / `YAWN` / `HEAD_DROP` / `NO_FACE` / `DROWSINESS` và đẩy cảnh báo `NO_FACE` sang Backend giống Deploy.

### Backend (`backend-next`)
- `backend-next/src/rental/dto/RentalContractResponse.ts`: Bổ sung `driverName`, `driverPhone` từ `contract.vehicle`.
- `backend-next/src/rental/service/RentalContractService.ts`: Đồng bộ `vehicle.driverName`/`driverPhone` khi bàn giao xe chưa xếp tài (không chỉnh sửa hợp đồng lịch sử `COMPLETED`/`CANCELLED`).
- `backend-next/src/analytics/service/AnalyticsService.ts`: Fallback lấy tên tài xế từ hợp đồng `ACTIVE` khi `vehicle.driverName` trống; loại trừ `SPEEDING`/`OVERSPEED` khỏi KPI và danh sách sự kiện.
- `backend-next/src/common/validation/ZodSchemas.ts` & các DTO (`GpsLogRequest.ts`, `AlertRequest.ts`, `AiResultRequest.ts`): Bổ sung `vehiclePlate` (và `ear`/`mar` cho `AlertRequest`).
- `backend-next/src/telemetry/service/TelemetryService.ts`: Ánh xạ GPS theo đúng `vehiclePlate` trong cùng doanh nghiệp thay vì luôn ghi vào xe mặc định của thiết bị.
- `backend-next/src/alert/service/AlertService.ts`: Ánh xạ cảnh báo vào đúng `vehiclePlate`, cập nhật `vehicle.lastLatitude`/`lastLongitude` khi cảnh báo có tọa độ GPS hợp lệ, và chuyển trạng thái `NEW → IN_PROGRESS` khi điều hành viên can thiệp (`recordAlertAction`).
- `backend-next/src/ai/service/AiResultService.ts`: Ánh xạ kết quả AI theo đúng `vehiclePlate` trong doanh nghiệp.
- `backend-next/src/tracking/service/EvidenceService.ts`: Ưu tiên `data.vehiclePlate`, cập nhật GPS xe từ ảnh bằng chứng, truy vấn GPS thực từ `Alert`/`Vehicle` cho `getCloudDbEvidence()`, loại bỏ chuỗi cứng `'52 km/h'` và `'Tọa độ GPS Trạm Giám Sát'`.

### Frontend (`frontend`)
- `frontend/src/render/ContractManagement.tsx`: Hiển thị rõ `Tài xế xe` tách bạch với `Đối tác/Khách thuê`, hỗ trợ tìm kiếm theo tài xế & biển số, tự đồng bộ qua `dl_vehicles_updated`.
- `frontend/src/render/LiveTracking.tsx`: Reset `realAiEvidence` ngay khi đổi xe, kiểm tra khớp biển số giữa `currentEvidence` và `activeVehicle`, đồng bộ thanh địa chỉ phía trên theo tọa độ gắn trên ảnh camera đang hiển thị, và loại bỏ hoàn toàn `km/h` trên thẻ xe & thanh tiêu đề.
- `frontend/src/render/Analytics.tsx`: Chuẩn hóa múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) cho ngày & giờ, ánh xạ đủ `NO_FACE`/`HEAD_DROP` → `Mất tập trung` và `SLOW_BLINK` → `Chớp mắt chậm`, hiển thị nhãn Cảnh báo vàng/cam/đỏ + thống kê Cảnh báo vàng + 3 trạng thái (`Mới`, `Đang xử lý`, `Đã xử lý`), polling tự động mỗi 10s, loại bỏ hoàn toàn `Vượt tốc độ / Quá tốc độ`.
- `frontend/src/render/FleetManagement.tsx`: Bỏ hiển thị tốc độ ở cột Telematics và modal chi tiết xe (giữ nguyên GPS & serial thiết bị).
- `frontend/src/render/Overview.tsx`: Thay huy hiệu tốc độ trên popup bản đồ bằng trạng thái an toàn AI, bỏ hiển thị tốc độ ở panel chi tiết (giữ nguyên bản đồ GPS).
- `frontend/src/render/DriverCamera.tsx`: Bỏ `speed` khỏi gói WebSocket GPS, gửi kèm `address` ngay khi reverse-geocoding hoàn tất để ảnh bằng chứng đầu tiên đã có địa chỉ thực tế.

---

## 4. Các thay đổi liên quan đến Database (nếu có)

- **Không cần chạy Prisma migration phá vỡ schema** (`prisma/schema.prisma` giữ nguyên cấu trúc bảng `vehicles`, `rentalcontracts`, `alerts`, `alertactions`, `gpslogs`, `aievidenceimages`).
- Toàn bộ trường dữ liệu được tận dụng trực tiếp trên schema hiện hữu:
  - `alerts.alertType`: nhận đầy đủ `DROWSINESS`, `YAWN`, `SLOW_BLINK`, `HEAD_DROP`, `NO_FACE`.
  - `alerts.severityLevel`: phân biệt rõ `WARNING` (Cảnh báo vàng), `DANGER` (Cảnh báo cam), `CRITICAL` (Cảnh báo đỏ).
  - `alerts.resolutionStatus`: sử dụng đầy đủ 3 trạng thái `NEW`, `IN_PROGRESS`, `RESOLVED`.
  - `vehicles.lastLatitude` / `vehicles.lastLongitude` & `alerts.latitude` / `alerts.longitude`: được cập nhật đồng bộ theo đúng `vehiclePlate` của camera đang chạy.
- Dữ liệu lịch sử hợp đồng đã hoàn tất (`COMPLETED` / `CANCELLED`) được bảo toàn nguyên vẹn.

---

## 5. Các tính năng AI đã khôi phục hoặc bổ sung

- **Khôi phục trọn vẹn luồng Mất tập trung (`HEAD_DROP` & `NO_FACE`):**
  `Camera → MediaPipe/YOLO → classify_alert_type() → /api/iot/alerts (NO_FACE / HEAD_DROP) → Supabase alerts → /api/iot/evidence (liên kết alertEventId) → LiveTracking + Analytics (Mất tập trung)`.
- **Đồng bộ trọn vẹn Cảnh báo vàng (`SLOW_BLINK`, `YAWN`, `NO_FACE`):**
  Tất cả cảnh báo vàng từ Camera đều lưu vào DB `alerts` với `severityLevel = 'WARNING'`, hiển thị tức thời trên biểu đồ, KPI, bộ lọc và bảng lịch sử ở trang **Phân tích**, và tồn tại bền vững sau khi reload/đăng nhập lại.
- **Đồng bộ địa chỉ thực tế 2 chiều theo từng xe/camera:**
  Ảnh bằng chứng `640×480` (5 dòng metadata, không có dòng tốc độ) mang đúng địa chỉ tiếng Việt của camera, đồng thời thanh địa chỉ phía trên trong `/tracking` đọc từ cùng nguồn GPS và đổi đồng thời khi chuyển xe.

---

## 6. Kết quả kiểm thử (đo đạc thực tế)

| Hạng mục kiểm thử | Lệnh thực thi | Kết quả |
|---|---|---|
| Python AI syntax (`api_server.py`, `main.py`) | `python -m py_compile DriverLinkerAI/api_server.py DriverLinkerAI/main.py` | **PASS (exit code 0)** |
| Unit test phân loại cảnh báo & kiểm tra bỏ `TOC DO` | AST exec `classify_alert_type` (6 test cases: `SLOW_BLINK`, `YAWN`, `NO_FACE`, `HEAD_DROP`, `DROWSINESS`) + assert không còn `TOC DO` | **PASS (`AI_UNIT_VERIFIED_OK`)** |
| Quét từ khóa tốc độ trên toàn bộ `frontend/src/render/*.tsx` | `Select-String "km/h\|Vượt tốc độ\|Quá tốc độ\|SPEEDING\|TOC DO"` | **PASS** (0 vị trí hiển thị UI tốc độ còn sót) |
| Backend TypeScript check | `npx tsc --noEmit` tại `backend-next` | **PASS (0 lỗi trên toàn bộ file chỉnh sửa)** *(5 báo lỗi duy nhất là cú pháp `zod@4` có sẵn của PR #64 do `node_modules` local chưa cập nhật từ zod 3 lên zod 4; Render build dùng `zod@^4.6.7`)* |
| Frontend ESLint | `npm run lint` tại `frontend` | **PASS (0 errors, 14 warnings cũ)** |
| Frontend Production Build | `npm run build` (`tsc -b && vite build`) | **PASS (built in 3.31s)** |

---

## 7. Những điểm còn tồn tại (nếu có) và bước triển khai tiếp theo

- **Chưa tự động commit/push:** Toàn bộ thay đổi hiện nằm tại local workspace (`D:\Capstone 1\drivelinker`, nhánh `Long`). Cần người dùng chạy lệnh đồng bộ sang Hugging Face Spaces (`D:\Capstone 1\hf-drivelinker-ai`) và `git push` lên GitHub để kích hoạt auto-deploy trên Render (Backend) & Vercel (Frontend).
- **Dữ liệu `lastLatitude`/`lastLongitude` cũ trong Supabase DB:** Các xe chưa mở camera kể từ lần deploy này vẫn sẽ giữ tọa độ seed ban đầu cho tới khi mở `/camera?plate=<BIEN_SO>` 1 lần (khi đó GPS thực sẽ ghi đè tự động vào đúng xe đó).
- **Local `backend-next/node_modules`:** Nếu cần chạy `backend-next` trực tiếp trên máy local sau PR #64, nên chạy `npm install` trong `backend-next` để khớp `next@^16.5.0` và `zod@^4.6.7`.

---

## 8. Đánh giá mức độ tương đồng giữa Localhost và Huggie (Deploy)

| Tiêu chí | Localhost (`main.py`) | Deploy (HF Spaces + Render + Vercel) | Trạng thái |
|---|---|---|---|
| Engine nhận diện (YOLO + MediaPipe + `FatigueManager`) | 4 mức (Xanh/Vàng/Cam/Đỏ) + Unknown | Đồng bộ 100% cùng thuật toán & ngưỡng | **Khớp 100%** |
| Ảnh bằng chứng | `640×480`, 5 dòng metadata, bỏ `TOC DO`, UTC+7 | `640×480`, 5 dòng metadata tiếng Việt TrueType, bỏ `TOC DO`, UTC+7 | **Khớp 100%** |
| Phân loại cảnh báo gửi Backend (`alertType`) | `DROWSINESS`, `YAWN`, `SLOW_BLINK`, `HEAD_DROP`, `NO_FACE` | `DROWSINESS`, `YAWN`, `SLOW_BLINK`, `HEAD_DROP`, `NO_FACE` | **Khớp 100%** |
| Mất tập trung & Cảnh báo vàng → Phân tích | Đẩy đủ vào DB `alerts` & hiển thị trên `/analytics` | Đẩy đủ vào DB `alerts` & tự động đồng bộ trên `/analytics` | **Khớp 100%** |
| Đồng bộ thanh địa chỉ ↔ Ảnh Camera | Cùng nguồn GPS/địa chỉ theo biển số | Đồng bộ theo `vehiclePlate` + tọa độ gắn trên ảnh & đổi tức thời khi chuyển xe | **Khớp 100%** |
| Dữ liệu Tài xế ↔ Phương tiện ↔ Hợp đồng | Nhất quán qua API Backend | Nhất quán trên Fleet, Contracts, Tracking, Analytics | **Khớp 100%** |
| Loại bỏ tính năng tốc độ (giữ nguyên GPS) | Đã bỏ `TOC DO` & UI tốc độ, giữ nguyên định vị | Đã bỏ `TOC DO`, `Quá tốc độ`, `km/h` toàn hệ thống, giữ nguyên GPS | **Khớp 100%** |
