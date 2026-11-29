# KẾ HOẠCH TỔNG THỂ FIX LỖI, ĐỒNG BỘ DỮ LIỆU & HOÀN THIỆN HỆ THỐNG DRIVELINKER

> **Phạm vi:** `backend-next` (Next.js 14 + Prisma + PostgreSQL), `frontend` (React 19 + Vite + TypeScript), `DriverLinkerAI` (Python YOLOv8 + MediaPipe).
> **Lưu ý kiến trúc:** Tài liệu [`DriveLinker_Backend_Completion_Plan.md`](./DriveLinker_Backend_Completion_Plan.md) trước đây viết cho stack Spring Boot cũ. Tài liệu này là **Master Plan chuẩn cho stack hiện tại (`backend-next` + `frontend` + `DriverLinkerAI`)**, được chia nhỏ thành các **Phase** và **Task độc lập** để có thể thực hiện cuốn chiếu, kiểm thử gọn từng phần.

---

## MỤC LỤC NHANH
- [PHASE 0: Chuẩn hóa Role & Vá lỗ hổng Bảo mật / IDOR (P0 - Bắt buộc làm trước)](#phase-0-chuẩn-hóa-role--vá-lỗ-hổng-bảo-mật--idor-p0)
- [PHASE 1: Sửa các Bug Logic & Mismatch sẵn có trong `backend-next` (P0)](#phase-1-sửa-các-bug-logic--mismatch-sẵn-có-trong-backend-next-p0)
- [PHASE 2: Mở rộng Prisma Schema & Bổ sung API còn thiếu ở `backend-next` (P1)](#phase-2-mở-rộng-prisma-schema--bổ-sung-api-còn-thiếu-ở-backend-next-p1)
- [PHASE 3: Dọn dẹp Routing, Phân quyền & Khung API Client trên `frontend` (P1)](#phase-3-dọn-dẹp-routing-phân-quyền--khung-api-client-trên-frontend-p1)
- [PHASE 4: Thay thế `localStorage`/Mock bằng API thật trên các trang Customer Portal (P1)](#phase-4-thay-thế-localstoragemock-bằng-api-thật-trên-các-trang-customer-portal-p1)
- [PHASE 5: Nối API thật cho Core Admin Portal (P2)](#phase-5-nối-api-thật-cho-core-admin-portal-p2)
- [PHASE 6: Tích hợp `DriverLinkerAI` với `backend-next` & Evidence Tracking (P2)](#phase-6-tích-hợp-driverlinkerai-với-backend-next--evidence-tracking-p2)
- [PHASE 7: Kiểm thử Tự động & Nghiệm thu Toàn hệ thống (P3)](#phase-7-kiểm-thử-tự-động--nghiệm-thu-toàn-hệ-thống-p3)

---

## PHASE 0: Chuẩn hóa Role & Vá lỗ hổng Bảo mật / IDOR (P0)

> **Mục tiêu:** Đảm bảo 3 lớp (DB `Role`, `backend-next`, `frontend`) dùng chung 1 bộ tên Role chuẩn, chặn hoàn toàn việc `STAFF` tự duyệt/tự xác nhận và chặn lỗi đọc/sửa dữ liệu chéo giữa các công ty (Cross-Tenant IDOR).

### Task 0.1: Chốt bảng ánh xạ Role chuẩn toàn hệ thống
Không tồn tại role `MANAGER` hay `MANAGE` trong DB; quy ước thống nhất như sau:
- **Tenant Portal Roles (bảng `roles`):**
  - `ADMIN`: Quản lý / Chủ doanh nghiệp thuê xe (tương đương vai trò Manager trên UI).
  - `STAFF`: Nhân viên vận hành.
  - `SUPER_ADMIN_VIEW`: Token xem hộ (Impersonate) chỉ đọc từ Core Admin (chặn toàn bộ `POST/PUT/PATCH/DELETE` trừ `GET`).
- **Core Platform Admin Roles (bảng `coreadmins`):**
  - `SUPER_ADMIN`, `SUPPORT_ADMIN`, `BILLING_ADMIN`.
- **Hành động:**
  1. Tạo helper chuẩn `backend-next/src/common/security/RoleGuard.ts` (hoặc mở rộng `JwtService.ts`) với các hàm: `requireAuth(req)`, `requireTenantAdmin(user)` (chỉ cho `ADMIN`), `requireWriteAccess(user)` (chặn `SUPER_ADMIN_VIEW`), `requireCoreAdmin(req, allowedRoles)`.
  2. Sửa `CoreAdminService.createTenant` (`backend-next/src/modules/core-admin/...`): khi tạo tenant mới, tìm role `'ADMIN'` (thay vì `'TENANT_ADMIN'`) để khớp với `prisma/seed.ts`.
  3. Chuẩn hóa HTTP status: thiếu/sai token trả `401 Unauthorized`, sai quyền trả `403 Forbidden` (sửa các controller đang trả `400` hoặc `403` nhầm trong `Tracking`, `Analytics`, `Tenant`, `AuthController.getMe`).

### Task 0.2: Vá lỗ hổng Cross-Tenant IDOR & Thiếu Role Check trong `backend-next`
Cập nhật Service/Controller để **luôn lọc `where: { id, organizationId: currentUser.organizationId }`** và kiểm tra quyền `ADMIN`:
1. **`POST /api/contracts/[id]/confirm`** (`RentalContractController` / `RentalContractService`):
   - Bắt buộc `ADMIN` (chặn `STAFF` tự confirm).
   - Bắt buộc kiểm tra `contract.organizationId === currentUser.organizationId`.
2. **`POST /api/contracts/[id]/handover`** & **`POST /api/contracts/[id]/return`**:
   - Bắt buộc kiểm tra `contract.organizationId === currentUser.organizationId`.
3. **`POST /api/price-requests/[id]/approve`** & **`POST /api/price-requests/[id]/reject`**:
   - Bắt buộc `ADMIN` (chặn `STAFF` tự duyệt/từ chối yêu cầu đổi giá của mình).
   - Bắt buộc kiểm tra `request.contract.organizationId === currentUser.organizationId`.
4. **`POST /api/alerts/[id]/resolve`**:
   - Kiểm tra `alert.organizationId === currentUser.organizationId` trước khi update.
   - Validate `alertId` là số nguyên hợp lệ (`400` nếu không phải số, tránh crash `BigInt(alertId)`).
5. **`GET /api/dashboard/vehicles/[id]/journey`**:
   - Kiểm tra `vehicle.organizationId === currentUser.organizationId` trước khi trả về `gpsLog`.
6. **`GET /api/tenant/devices`** & **`GET /api/tenant/logs`**:
   - Bắt buộc `ADMIN` (chặn `STAFF` xem danh sách thiết bị truy cập & audit log của công ty).

### Task 0.3: Vá lỗi Cross-Tenant Fallback ở 3 API IoT
- File liên quan: `AlertService.saveAlert`, `AiResultService.saveAiResult`, `TelemetryService.saveGpsLog` (`POST /api/iot/alerts`, `POST /api/iot/ai-results`, `POST /api/iot/telemetry`).
- **Sửa:**
  1. Xóa fallback `rentalContract.findFirst({ orderBy: { id: 'desc' } })` không có điều kiện lọc. Thay bằng `where: { vehicleId: device.vehicleId, organizationId: device.organizationId, status: 'ACTIVE' }` (nếu không có hợp đồng `ACTIVE` thì để `contractId = null`, không gắn nhầm sang xe/công ty khác).
  2. Trong `POST /api/iot/telemetry`, bổ sung kiểm tra trùng `eventId` (idempotency giống `ai-results` và `alerts`) để tránh lỗi Prisma `P2002`.
  3. Trong `POST /api/iot/ai-results`, validate `drowsinessScore >= 0 && drowsinessScore <= 100`.

**Tiêu chí nghiệm thu Phase 0:**
- User `STAFF` gọi `confirm` hợp đồng hoặc `approve`/`reject` giá bị trả `403`.
- User công ty A gọi các API của công ty B bị trả `404`/`403`.

---

## PHASE 1: Sửa các Bug Logic & Mismatch sẵn có trong `backend-next` (P0)

### Task 1.1: Sửa lệch `severityLevel` trong `AnalyticsService`
- **File:** `backend-next/src/modules/analytics/services/AnalyticsService.ts`
- **Lỗi:** Đang đếm `CRITICAL | HIGH | MEDIUM | LOW`, trong khi DB/seed/Enum dùng `LOW | WARNING | DANGER | CRITICAL`.
- **Sửa:** Đồng bộ bộ đếm và công thức `safetyScore` theo đúng 4 mức `LOW`, `WARNING`, `DANGER`, `CRITICAL`.

### Task 1.2: Sửa lỗi JWT Impersonate (`SUPER_ADMIN_VIEW`) với `GET /api/auth/me`
- **File:** `CoreAdminService.impersonate` và `AuthService.getMe`
- **Lỗi:** `impersonate` đặt `CoreAdmin.id` vào `userId`, khiến `AuthService.getMe` tìm nhầm `prisma.user` hoặc báo `404`.
- **Sửa:**
  - Nếu `role === 'SUPER_ADMIN_VIEW'`, thêm claim `isImpersonating: true`, `coreAdminId`.
  - Trong `AuthService.getMe`, nếu `role === 'SUPER_ADMIN_VIEW'`, truy vấn `coreAdmin` + `organization` để trả về thông tin phiên xem hộ chuẩn xác thay vì truy vấn bảng `users`.

### Task 1.3: Validate `params.id` & bảo vệ `CoreAdmin`
- Thêm helper `parsePositiveIntId(id: string)` cho `/api/vehicles/[id]`, `/api/customers/[id]`, `/api/contracts/[id]`, `/api/alerts/[id]` (trả `400` nếu `isNaN`).
- Trong `CoreAdminService.getPatches`: bọc `JSON.parse(p.configData)` trong `try/catch` để tránh crash API nếu dữ liệu config lỗi.
- Trong `CoreAdminService.login`: chỉ cho phép auto-seed `superadmin` khi `NODE_ENV !== 'production'` (hoặc thông qua `prisma/seed.ts`).

---

## PHASE 2: Mở rộng Prisma Schema & Bổ sung API còn thiếu ở `backend-next` (P1)

> Chia nhỏ theo từng cụm nghiệp vụ để migrate schema một lần sạch sẽ rồi viết từng nhóm API.

### Task 2.1: Cập nhật `backend-next/prisma/schema.prisma` & `database/driverlinker_chema.sql`
Bổ sung các trường/bảng còn thiếu so với thiết kế Frontend & Tài liệu:
1. **`Organization`**: thêm `plan` (`TRIAL_14D | STARTER | PRO | ENTERPRISE`), `planExpiresAt`, `status` (`ACTIVE | SUSPENDED | EXPIRED`), `coreServicesJson` (cấu hình bật/tắt module).
2. **`User`**: thêm `status` (`ACTIVE | LOCKED`), `fullName`, `phone`.
3. **`CoreAdmin`**: thêm `role` (`SUPER_ADMIN | SUPPORT_ADMIN | BILLING_ADMIN`), `status` (`ACTIVE | LOCKED`).
4. **`Device` (Hardware Inventory)**: hỗ trợ quản lý kho thiết bị (`CAMERA | DL_GPS`), `imei` (unique 15 ký tự), `serialNumber`, `inventoryStatus` (`IN_STOCK | INSTALLING | IN_USE | FAULTY | WARRANTY`), `vehicleId` nullable (khi còn trong kho chưa gắn xe), bảng `DeviceLinkHistory` (lịch sử gắn/tháo xe).
5. **`RentalContract`**: thêm trường phục vụ thu hồi 3 bước (`recallStatus`: `NONE | PENDING_RECALL | RECEIVED | COMPLETED`, `recallNote`, `recalledAt`, `receivedAt`).
6. **`BillingInvoice`**: lưu hóa đơn SaaS theo bậc số lượng xe cho `AdminBillingManagement`.
7. **`Alert`**: thêm `evidenceImageUrl` (ảnh bằng chứng từ `DriverLinkerAI` / `thietke_tracking_mau1.md`).
8. Chạy `npx prisma migrate dev` / `prisma db push` và cập nhật `prisma/seed.ts` (seed đủ dữ liệu mẫu cho cả `CTA2026` và `CTB2026`, có `Device` gắn xe, `BillingInvoice`, `UserAccessDevice`).

### Task 2.2: Bổ sung CRUD còn thiếu cho Tenant Operations
1. **Vehicles:** `PUT /api/vehicles/[id]`, `DELETE /api/vehicles/[id]` (chỉ xóa khi không có hợp đồng `ACTIVE`, kiểm tra `ADMIN`), `POST /api/vehicles/[id]/inspect` (kiểm tra xe sau thu hồi: `PENDING_INSPECTION -> AVAILABLE | MAINTENANCE`).
2. **Customers:** `PUT /api/customers/[id]`, `DELETE /api/customers/[id]`.
3. **Contracts:**
   - `POST /api/contracts/[id]/cancel` (`DRAFT | CONFIRMED -> CANCELLED`).
   - Luồng thu hồi 3 bước: `POST /api/contracts/[id]/recall` (`PENDING_RECALL`), `POST /api/contracts/[id]/recall-receive` (`RECEIVED`, chuyển xe sang `PENDING_INSPECTION`), `POST /api/contracts/[id]/recall-complete` (`COMPLETED`).

### Task 2.3: Bổ sung API Quản lý Tài khoản Nhân viên & Bảo mật Đăng nhập Tenant
1. **`GET /api/tenant/users`**, **`POST /api/tenant/users`**, **`PATCH /api/tenant/users/[id]/status`** (khóa/mở khóa, đổi role `ADMIN`/`STAFF`, reset mật khẩu — chỉ `ADMIN` được gọi).
2. Cập nhật **`POST /api/auth/login`**:
   - Kiểm tra `user.status === 'ACTIVE'` và `organization.status === 'ACTIVE'`.
   - Ghi nhận hoặc cập nhật `UserAccessDevice` (theo IP/User-Agent) và ghi `AuditLog` (`LOGIN_SUCCESS` / `LOGIN_FAILED`).
   - Nếu thiết bị bị `LOCKED`, từ chối đăng nhập (`403`).

### Task 2.4: Bổ sung API cho Core Admin Portal (`/api/core/*`)
1. **Core Accounts (`/api/core/accounts`):** `GET`, `POST`, `PATCH /api/core/accounts/[id]/status`, `POST /api/core/accounts/[id]/reset-password` (chỉ `SUPER_ADMIN`).
2. **Hardware Device Inventory (`/api/core/devices`):** `GET`, `POST` (check trùng IMEI 15 số), `PUT /api/core/devices/[id]`, `POST /api/core/devices/[id]/assign` (gắn/tháo vào `vehicleId` + ghi lịch sử).
3. **Billing & Tenants (`/api/core/billing/invoices`, `/api/core/tenants/[id]`):** `GET`/`POST` hóa đơn, `PATCH /api/core/tenants/[id]` (nâng gói, gia hạn, khóa/mở tenant, bật tắt `coreServicesJson`).
4. **System Audit Logs (`/api/core/audit-logs`):** `GET` (lọc theo `action`, `actor`, `date`, hỗ trợ gom nhóm login/logout).

---

## PHASE 3: Dọn dẹp Routing, Phân quyền & Khung API Client trên `frontend` (P1)

### Task 3.1: Chuẩn hóa `ProtectedRoute` & Dọn file thừa
1. **Sửa `frontend/src/App.tsx`:**
   - Bọc toàn bộ route Customer (`/overview`, `/fleet`, `/tracking`, `/analytics`, `/partners`, `/create-contract`, `/approvals`, `/settings`) bằng `ProtectedRoute` (kiểm tra có `token` hợp lệ trong `localStorage`, nếu không chuyển về `/portal/login`).
   - Bọc `/approvals` và `/settings` với `allowedRoles={['ADMIN', 'SUPER_ADMIN_VIEW']}` (chặn `STAFF` truy cập trực tiếp qua URL).
   - Bổ sung route cho `/overview/admin/dashboard` và `/overview/admin/billing` (hoặc sửa link trong `AdminDashboard.tsx` trỏ đúng route hiện có) + thêm catch-all `*` route tránh trang trắng.
2. **Xóa hoặc hợp nhất file dư thừa:**
   - Xóa `src/api/axiosClinet.ts` (lỗi chính tả).
   - Xóa các file không dùng: `src/routes/AdminRouter.tsx`, `src/UI/AdminLayout.tsx`, `src/render/CompanyLogin.tsx`, `src/render/Manager.tsx`, `src/services/vehicleService.ts` (sau khi đã chuyển `FleetManagement` sang `src/api/vehicleService.ts` ở Phase 4).

### Task 3.2: Chuẩn hóa Auth Storage & `axiosClient.ts`
- Quy ước thống nhất key lưu trữ:
  - Customer: `token`, `userRole` (`ADMIN` | `STAFF` | `SUPER_ADMIN_VIEW`), `tenantId`, `tenantCode`, `tenantName`, `username` (thống nhất chữ `n` thường, sửa chỗ đọc `userName` ở `ContractManagement.tsx` & `CreateContract.tsx`), `isAdminImpersonating`.
  - Core Admin: `sys_core_token`, `sys_core_role`, `sys_core_username`.
- Trong `frontend/src/api/axiosClient.ts`:
  - Tự động attach `Authorization: Bearer <token>` (ưu tiên `sys_core_token` cho `/core/*`, `token` cho API còn lại).
  - Thêm response interceptor: nếu gặp `401`, xóa session và điều hướng về `/portal/login` (hoặc `/admin/login`).

---

## PHASE 4: Thay thế `localStorage`/Mock bằng API thật trên các trang Customer Portal (P1)

> Làm cuốn chiếu từng trang một, mỗi trang xong phải test đồng bộ dữ liệu giữa 2 tài khoản (`ADMIN` và `STAFF`) và giữa 2 công ty (`CTA2026` và `CTB2026`).

1. **Task 4.1 — `Login.tsx`:**
   - Xóa `DEMO_DB` và `localStorage['sys_accounts']`. Gọi `authService.login(companyCode, username, password)` (`POST /api/auth/login`).
   - Lưu JWT `token` và thông tin user từ response. Khi tải app, gọi `GET /api/auth/me` để xác thực lại phiên.
2. **Task 4.2 — `FleetManagement.tsx`:**
   - Đổi import từ `../services/vehicleService` sang `../api/vehicleService` (`GET/POST /api/vehicles`, `PUT/DELETE /api/vehicles/[id]`, `POST /api/vehicles/[id]/inspect`).
   - Xóa `localStorage['sys_vehicles']`.
3. **Task 4.3 — `Overview.tsx`:**
   - Xóa `MOCK_DATA_BY_TENANT`. Gọi `dashboardService.getSummary()` (`GET /api/dashboard/summary`) và `GET /api/alerts` để số liệu khớp 100% với `FleetManagement`, `ContractManagement` và `Analytics`.
4. **Task 4.4 — `CreateContract.tsx` & `ContractManagement.tsx` & `VehicleRecallModal.tsx`:**
   - Xóa `localStorage['sys_e_contracts']`, `sys_contract_drafts`, `sys_vehicle_recalls`.
   - `CreateContract`: lấy danh sách xe `AVAILABLE` từ `GET /api/vehicles`, khách hàng từ `GET /api/customers` (hoặc `POST /api/customers` nếu khách mới), tạo hợp đồng qua `POST /api/contracts`.
   - `ContractManagement`: gọi `GET /api/contracts`, `confirm`, `handover`, `return`, `cancel`, và luồng thu hồi 3 bước `recall` -> `recall-receive` -> `recall-complete`.
   - Sửa `kpiExpectedRevenue` tính tổng thực tế từ danh sách hợp đồng (chỉ hiển thị cho `ADMIN`, ẩn `***` với `STAFF`).
5. **Task 4.5 — `PriceApprovals.tsx` & `RequestPriceChangeModal.tsx`:**
   - Xóa `localStorage['sys_price_requests']`.
   - Gọi `POST /api/contracts/[id]/price-requests`, `GET /api/price-requests`, `POST /api/price-requests/[id]/approve`, `POST /api/price-requests/[id]/reject`.
   - Khi `ADMIN` duyệt giá, trang `ContractManagement` và `Overview` tự động thấy giá mới từ DB.
6. **Task 4.6 — `LiveTracking.tsx`:**
   - Xóa `MOCK_LIVE_FLEET`. Gọi `trackingService.getKpi()` và `trackingService.getPositions()` (polling mỗi 10s, lọc chuẩn theo `tenantId` của JWT).
   - Nút bật còi/nhắc nhở cabin gọi API ghi nhận sự kiện (hoặc `AlertAction`) thay vì chỉ bật state 4.5s.
7. **Task 4.7 — `Analytics.tsx`:**
   - Xóa `RAW_EVENTS` và `localStorage['analytics_resolved_events:...']`.
   - Gọi `analyticsService.getKpis()`, `analyticsService.getEvents()`, `POST /api/alerts/[id]/resolve`, và `GET /api/analytics/export` (tải CSV từ server).
8. **Task 4.8 — `Settings.tsx`:**
   - Xóa toàn bộ `localStorage` (`sys_tenants`, `sys_accounts`, `sys_access_devices`, `sys_logs`).
   - Tab `GENERAL`: `PUT /api/tenant/security/code`.
   - Tab `ACCOUNTS`: `GET/POST /api/tenant/users`, `PATCH /api/tenant/users/[id]/status`.
   - Tab `DEVICES`: `GET /api/tenant/devices`, `PUT /api/tenant/devices/[id]/status`.
   - Tab `LOGS`: `GET /api/tenant/logs`.

---

## PHASE 5: Nối API thật cho Core Admin Portal (P2)

1. **Task 5.1 — `AdminLogin.tsx`:**
   - Gọi `POST /api/core/auth/login`, lưu `sys_core_token` vào `sessionStorage`. Xóa `sys_demo_admin_accounts`.
2. **Task 5.2 — `AdminTenantList.tsx` & Impersonation:**
   - Gọi `GET /api/core/tenants`, `POST /api/core/tenants`, `PATCH /api/core/tenants/[id]`.
   - Nút Impersonate gọi `POST /api/core/tenants/[id]/impersonate`, lưu `token` `SUPER_ADMIN_VIEW` và chuyển sang `/overview` (bỏ đọc `localStorage['sys_vehicles_<tenantId>']`).
3. **Task 5.3 — `AdminDashboard.tsx`, `AdminBillingManagement.tsx`, `AdminAccountList.tsx`, `AdminDevices.tsx`:**
   - Thay `localStorage` bằng các API mới tạo ở Task 2.4 (`/api/core/patches`, `/api/core/sync-production`, `/api/core/billing/invoices`, `/api/core/accounts`, `/api/core/devices`, `/api/core/audit-logs`).
   - Sửa 2 nút trên thanh Core Toolbar trong `DashboardLayout.tsx` để gọi API thật hoặc bỏ nút giả nếu không cần thiết.

---

## PHASE 6: Tích hợp `DriverLinkerAI` với `backend-next` & Evidence Tracking (P2)

### Task 6.1: Đóng gói môi trường & dọn lỗi cơ bản trong `DriverLinkerAI`
1. Tạo `DriverLinkerAI/requirements.txt` (`opencv-python`, `ultralytics`, `mediapipe`, `numpy`, `Pillow`, `pygame`, `requests`, `python-dotenv`, `pytest`).
2. Tạo `DriverLinkerAI/.env.example` chứa: `BACKEND_URL=http://localhost:3000`, `DEVICE_CODE=PI-001`, `DEVICE_TOKEN=...`.
3. Xóa/tạo lại file `canh_bao_buon_ngu.mp3` (đang bị 0 bytes), sửa `main.py` fallback font an toàn khi chạy ngoài Windows và thoát sạch khi `not cap.isOpened()`.

### Task 6.2: Xây dựng `DriverLinkerAI/iot_client.py` (Gửi dữ liệu thật về `backend-next`)
- Viết module `IoTClient` sử dụng `requests.Session` (chạy ở background thread/queue để không làm rớt FPS của camera loop):
  - Đính kèm header `X-Device-Code` và `X-Device-Token`.
  - Định kỳ (ví dụ mỗi 3–5 giây) gửi `POST /api/iot/ai-results` (`eventId` UUID, `drowsinessScore`, `eyeClosureRatio`, `yawnCount`, `headPitch`, `isDrowsy`).
  - Khi `FatigueManager` kích hoạt cảnh báo Vàng / Cam / Đỏ, gửi `POST /api/iot/alerts` (`eventId`, `alertType: 'DROWSINESS'`, `severityLevel: 'WARNING' | 'DANGER' | 'CRITICAL'`, kèm `evidenceImageUrl` sau khi upload ảnh).

### Task 6.3: Triển khai Evidence Upload & Hồ sơ Vi phạm (theo `thietke_tracking_mau1.md`)
- Trên `backend-next`: bổ sung `POST /api/iot/evidence` (nhận multipart/base64 ảnh bằng chứng từ AI, lưu file/storage và trả URL), `GET /api/tracking/contracts/[contractId]/evidence` (lấy ảnh vi phạm theo ngày trong suốt hợp đồng), và `GET /api/tracking/contracts/[contractId]/export-dossier` (xuất hồ sơ/PDF).
- Trên `frontend` (`LiveTracking.tsx`): hiển thị gallery ảnh bằng chứng thực tế từ API.

---

## PHASE 7: Kiểm thử Tự động & Nghiệm thu Toàn hệ thống (P3)

1. **Test phân quyền & Cross-Tenant trên `backend-next`:**
   - Viết test (Vitest/Jest hoặc Playwright API test) kiểm tra toàn bộ ma trận quyền `ADMIN` vs `STAFF` vs `SUPER_ADMIN_VIEW` vs `Công ty A / Công ty B`.
2. **Test luồng End-to-End (E2E) đồng bộ giữa các trang:**
   - Đăng nhập `STAFF` tạo hợp đồng -> `ADMIN` confirm & handover -> xe chuyển `RENTED` trên cả `FleetManagement`, `Overview`, `LiveTracking`.
   - `STAFF` gửi yêu cầu đổi giá -> `ADMIN` duyệt ở `PriceApprovals` -> giá hợp đồng cập nhật ở `ContractManagement`.
   - `DriverLinkerAI` phát hiện ngủ gật -> bắn `POST /api/iot/alerts` -> `Overview`, `LiveTracking`, `Analytics` cùng hiển thị cảnh báo -> `ADMIN` bấm "Đã xử lý" -> trạng thái cập nhật trên toàn hệ thống & DB.
3. **Verify Build:**
   - `backend-next`: `npx tsc --noEmit && npm run build`
   - `frontend`: `npx tsc --noEmit && npm run build`
   - `DriverLinkerAI`: `pytest`
