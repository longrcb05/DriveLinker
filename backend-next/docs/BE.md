# Danh sách Lỗi Tồn Đọng - Backend (`backend-next/` + `prisma/`)

- **Ngày kiểm tra:** `2026-12-02`
- **Commit tham chiếu:** `065f634` (`main` / `ThienAn`)
- **Kết quả kiểm tra tự động:**
  - `npx prisma generate` + `npx tsc --noEmit`: **0 lỗi**
  - `npx tsx tests/security_and_validation.test.ts`: **6/6 tests pass**

---

## 1. Mức độ CRITICAL

### BE-C1. Master Password cho mọi `CoreAdmin` & Lệch tên Role Seed (`SUPPORT`/`BILLING`)
- **Vị trí:** `backend-next/src/core/service/CoreAdminService.ts:55-93`, `backend-next/prisma/seed.ts:163, 174`, `backend-next/src/common/security/RoleGuard.ts:12-16`
- **Hiện tượng:**
  - `CoreAdminService.login` chấp nhận `password === '123456' || '123' || 'Password@123'` làm mật khẩu vạn năng vượt qua `bcrypt.compareSync` cho **tất cả** `CoreAdmin` (kể cả tài khoản mới tạo), và tự động sinh lại `KNOWN_ADMINS` nếu thiếu trong DB.
  - `seed.ts` tạo `support.bang` với `role: 'SUPPORT'` và `billing.minh` với `role: 'BILLING'`, trong khi `RoleGuard.CORE_ADMIN_ROLES`, `CoreAdminController`, `CorePlatformController` kiểm tra `'SUPPORT_ADMIN'` và `'BILLING_ADMIN'`. Do đó 2 tài khoản này sau khi đăng nhập bị trả về **403 Forbidden** ở các endpoint Core.

### BE-C2. Hardcode Fallback `JWT_SECRET` trong mã nguồn
- **Vị trí:** `backend-next/src/common/security/JwtService.ts:3`
- **Hiện tượng:** `const JWT_SECRET = process.env.JWT_SECRET || '404E635266556A586E3272357538782F413F4428472B4B6250645367566B5970';` — nếu thiếu biến môi trường `JWT_SECRET`, kẻ tấn công có thể tự ký JWT giả với quyền `SUPER_ADMIN` hoặc `ADMIN`.

### BE-C3. Các endpoint AI & Ảnh bằng chứng không xác thực và không cách ly `organizationId`
- **Vị trí:**
  - `backend-next/src/app/api/ai/control/route.ts:153-299` (`POST /api/ai/control`)
  - `backend-next/src/app/api/ai/analyze/route.ts:16-73` (`POST /api/ai/analyze`)
  - `backend-next/src/app/api/ai/status/route.ts:24-90` (`GET /api/ai/status`)
  - `backend-next/src/tracking/controller/EvidenceController.ts:69-121` (`GET /api/tracking/ai-evidence`, `GET /api/tracking/ai-evidence/file`)
- **Hiện tượng:** Toàn bộ các route trên không gọi `RoleGuard.requireAuth` và không lọc theo `organizationId`. Người chưa đăng nhập có thể liệt kê/tải ảnh `AiEvidenceImage` của mọi công ty qua `?id=<n>` hoặc `?folder=...&file=...`, đọc telemetry trực tiếp, hoặc khởi chạy/tắt tiến trình Python (`pythonw.exe` / `taskkill`) trên server.

### BE-C4. Cửa hậu xác thực thiết bị IoT & Lệch `organizationId` khi `PI-001` dùng fallback
- **Vị trí:** `backend-next/src/common/security/DeviceAuthenticationFilter.ts:18-93`, `backend-next/prisma/seed.ts:103, 187-205, 681, 705`
- **Hiện tượng:**
  - Thiếu header `X-Device-Code` tự động fallback thành `'PI-001'`.
  - Nhánh fallback (`lines 84-93`) luôn cho phép `PI-001` với token `'123456'` và trả về `{ deviceId: 1, organizationId: 1, vehicleId: 1 }` bất chấp trạng thái hoặc `secretHash` trong DB (`seed.ts` đang đặt `PI-001` ở `orgId = 2` mật khẩu `DeviceSecret@2026`).
  - Khi `IOT_API_KEY`/`DEVICE_TOKEN` khớp (`matchesEnvSecret === true`), code bỏ qua `secretHash` của từng thiết bị và vẫn cho qua với `organizationId: 1` nếu thiết bị chưa có trong DB.
  - `authCache` cache 60s nhưng không bị xóa khi Admin khóa/gỡ/đổi xe thiết bị.

---

## 2. Mức độ HIGH

### BE-H1. `ReportController` và `RentalContractController.createContract` bỏ qua `organizationId` trong JWT
- **Vị trí:** `backend-next/src/report/controller/ReportController.ts:17-38`, `backend-next/src/rental/controller/RentalContractController.ts:17-36`, `backend-next/src/rental/service/RentalContractService.ts:41-72`
- **Hiện tượng:**
  - Cả hai controller không dùng `RoleGuard.requireAuth` (và `createContract` thiếu `RoleGuard.requireWriteAccess` chặn `SUPER_ADMIN_VIEW`).
  - Service/Controller tra ngược bảng `users` theo `userPayload.userId` để lấy `organizationId`. Khi System Admin Impersonate (`userId = coreAdmin.id`), sẽ đọc nhầm sang `User` của công ty khác có cùng số `id` hoặc lỗi 404.

### BE-H2. Lỗ hổng quy tắc 1 `ADMIN` duy nhất & AuditLog `userId` khi Impersonate
- **Vị trí:** `backend-next/src/tenant/service/TenantService.ts:200-244, 261, 302-351`
- **Hiện tượng:**
  - `createUser` đếm `ADMIN` ngoài transaction (có thể race condition tạo 2 `ADMIN` đồng thời).
  - `updateUserStatus` chỉ chặn `MANAGER` nâng quyền lên `ADMIN`, không chặn `ADMIN` hoặc Impersonate nâng thêm nhân sự khác lên `ADMIN`, cũng không chặn `ADMIN` duy nhất tự hạ xuống `STAFF`.
  - Khi Impersonate tạo/sửa user, `actorUserId` là `coreAdmin.id` được ghi vào `AuditLog.userId` (có thể trùng ID số nguyên của một `User` trong chi nhánh).

### BE-H3. Lỗi logic vòng đời Hợp đồng & Trạng thái xe (`RESERVED` vs `AVAILABLE`)
- **Vị trí:** `backend-next/src/rental/service/RentalContractService.ts:78-89, 170-190, 209-226, 262-298, 359-389`, `backend-next/prisma/seed.ts:454, 570`
- **Hiện tượng:**
  - `confirmContract` (`DRAFT` -> `CONFIRMED`) không kiểm tra trùng lịch với các hợp đồng `ACTIVE`/`CONFIRMED` khác và không đổi trạng thái xe sang `RESERVED`.
  - `handoverVehicle` (`CONFIRMED` -> `ACTIVE`) bắt buộc `vehicle.status === 'AVAILABLE'` -> **mọi xe đang ở trạng thái `RESERVED` (bao gồm `51H-246.80` và `30K-901.23` trong `seed.ts`) đều bị lỗi Conflict và không bàn giao được**.
  - `returnVehicle` throw lỗi `'Không tìm thấy phiên giám sát ACTIVE...'` nếu hợp đồng không có session `ACTIVE`, và `rentalContract.update` thiếu điều kiện `status: ACTIVE` ở `where`.
  - `receiveRecalledVehicle` chưa kiểm tra `contract.status === ACTIVE`.

### BE-H4. `AiLiveStateManager` & `EvidenceService` dùng singleton và whitelist cứng, mất cách ly đa công ty
- **Vị trí:** `backend-next/src/ai/service/AiLiveStateManager.ts:62-70, 250-317, 456-495`, `backend-next/src/tracking/service/EvidenceService.ts:114-120, 351-363, 691-725`
- **Hiện tượng:**
  - `AiLiveStateManager` mặc định cứng `deviceCode = 'PI-001'`, `vehiclePlate = '43A-112.22'`. Các service gọi mà không truyền định danh thiết bị/biển số từ DB khiến mọi công ty ghi đè chung vào 1 trạng thái.
  - `EvidenceService` hardcode whitelist biển `['43A11222', '51F12345', '43C67890', 'V01']` (làm xe `51F-888.88` của `CTA2026` trong `seed.ts` trả rỗng), không lọc `organizationId` ở `getCloudDbEvidence`, và lưu thẳng `vehiclePlate`/`deviceCode` từ payload client gửi lên thay vì lấy từ thiết bị đã xác thực.

### BE-H5. Nuốt lỗi DB trong IoT Ingestion & Ghi trùng `persistToDb()`
- **Vị trí:** `backend-next/src/alert/service/AlertService.ts:18-99`, `backend-next/src/ai/service/AiResultService.ts:30-78`, `backend-next/src/tracking/service/EvidenceService.ts:164-167`
- **Hiện tượng:** `AlertService.saveAlert` và `AiResultService.saveAiResult` bắt mọi lỗi DB (`catch (dbErr)`) và vẫn trả HTTP 200 success dù dữ liệu không lưu được vào PostgreSQL; đồng thời mỗi gói còn kích hoạt 2 lần `persistToDb()` song song trên Render/Vercel. `AlertService` cũng chưa validate các trường của `AlertRequest`.

### BE-H6. `AuthService.login` lệch `organizationId` & bỏ qua `aliasNormalizedCode` khi online
- **Vị trí:** `backend-next/src/auth/service/AuthService.ts:20-33, 50-132`
- **Hiện tượng:**
  - `prisma.organization.findFirst` truy vấn theo `trimmedCompanyCode` thô thay vì `aliasNormalizedCode` (`CTYA26 -> CTA2026`), khiến đăng nhập bằng `CTYA26` khi DB online báo lỗi không tồn tại.
  - `DEMO_TENANT_META` gán `CTA2026 -> 1`, `CTB2026 -> 2`, `CTC2026 -> 3`, lệch `+1` so với `seed.ts` (`ORG_1=1`, `CTA2026=2`, `CTB2026=3`, `CTC2026=4`).
  - Khi DB sập, fallback offline cấp JWT sản xuất cho các username demo mà không kiểm tra trạng thái khóa trong DB.

### BE-H7. CORS cho phép wildcard subdomain & trả fallback origin khi từ chối
- **Vị trí:** `backend-next/src/middleware.ts:18-48`
- **Hiện tượng:** Cho phép mọi `https://*.vercel.app` và `https://*.hf.space` kèm `Access-Control-Allow-Credentials: true`, và trả fallback `Access-Control-Allow-Origin: https://drive-linker-update.vercel.app` khi origin không nằm trong danh sách cho phép.

---

## 3. Mức độ MEDIUM & LOW

### BE-M1. Sai HTTP Status & Thiếu Validate dữ liệu đầu vào
- `AlertController.ts:25`, `TelemetryController.ts:23`, `AiResultController.ts:23`, `EvidenceController.ts:22-23`: Lỗi từ `DeviceAuthenticationFilter:95` trả HTTP 400 thay vì 401.
- `AuthController.ts:29-31`: Mọi lỗi đăng nhập đều trả HTTP 400 thay vì 401/403/503.
- `CustomerService.ts:103-137`: `updateCustomer` bỏ qua validate CCCD 12 số, tên, bằng lái, địa chỉ.
- `prisma/schema.prisma:73-74`: `Customer.phone` và `idCardNumber` đặt `@unique` toàn cục thay vì `@@unique([organizationId, ...])` (2 công ty khác nhau không thể cùng lưu 1 khách hàng).
- `VehicleService.ts:206-236`: Cho phép sửa thủ công trạng thái xe từ `RENTED` sang `AVAILABLE`.
- `TelemetryService.ts:13, 47-83`: Không kiểm tra `isNaN(new Date(recordedAt).getTime())`.
- `PriceChangeService.ts:128-177`: `approveRequest` không kiểm tra lại trạng thái hợp đồng có bị hủy/hoàn tất trước đó chưa.
- `CoreAdminService.ts:226-242` & `CorePlatformService.ts:213-434`: Thiếu validate `adminUsername`/`adminPassword` khi tạo kèm, thiếu validate `status`/`plan`/`dueDate` ở `updateTenant`/`updateDevice`/`createBillingInvoice`, và `settleBillingInvoice` không kiểm tra `data.amount === invoice.amount`.
- `TenantService.ts:8-13`: `updateCompanyCode` chỉ kiểm tra `length >= 4`, không siết regex `/^[A-Z0-9_-]{3,32}$/` như `createTenant`.

### BE-M2. Lỗi nghiệp vụ/hiệu năng/múi giờ
- `MonitoringSessionHelper.ts:27-55`: Nếu không có hợp đồng `ACTIVE`, fallback gắn nhầm session `ACTIVE` vào hợp đồng `COMPLETED`/`CANCELLED`/`DRAFT`.
- Nhiều `findMany` không giới hạn `take` (`DashboardService.getVehicleJourney`, `AnalyticsService.getKpis`, `CoreAdminService.getTenants`, `CorePlatformService.getCoreAccounts`/`getDevices`, `TenantService.getAccessDevices`/`getUsers`, `PriceChangeService.getRequests`); `EvidenceService.localFileMetaCache` không dọn cache cũ.
- `AnalyticsService.ts:4-14`: `buildDayRange` parse UTC rồi `.setHours(0,0,0,0)` theo múi giờ máy chủ.
- `ReportService.ts:32-47`: Chỉ đếm severity `WARNING`/`DANGER`/`CRITICAL`, bỏ sót `MEDIUM`/`HIGH` từ `seed.ts`.
- Đường dẫn Windows cũ `'D:\Capstone 1\drivelinker\DriverLinkerAI'` bị hardcode trong `control/route.ts:22`, `AiLiveStateManager.ts:330`, `EvidenceService.ts:329, 883`.

### BE-L1. DTO & Schema thiếu đồng bộ nhỏ
- `RentalContractResponse.ts:13-62`: Bỏ sót 4 trường `recallStatus`, `recallNote`, `recalledAt`, `receivedAt` dù Frontend `ContractManagement.tsx` đang đọc.
- `seed.ts:40-41`: Xóa `aiEvidenceImage` & `aiLiveState` nhưng chưa nạp mẫu khởi tạo cho `AiLiveState` của `PI-001` (`51F-888.88`).
