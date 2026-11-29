# DANH SÁCH LỖI FRONTEND (CẬP NHẬT SAU PR #23 & #24) — BÀN GIAO TEAM FE

> **Mục đích:** Tổng hợp toàn bộ lỗi đang tồn tại trong `frontend/` sau khi merge PR #23 & #24, đối chiếu trực tiếp với `backend-next/src/app/api/**`.  
> **Nguyên tắc:** BE (`backend-next`) đã có sẵn API thật; team FE cần sửa các điểm dưới đây để dữ liệu lưu DB 100% và đồng bộ đúng giữa các màn hình/vai trò.

---

## 1. Lỗi Phân quyền & Role (Nghiêm trọng)

1. **4 trang chính bỏ qua `isManagerRole()` trong `src/utils/roleUtils.ts`:**
   - Backend `/api/auth/login` trả về role chuẩn là **`ADMIN`** hoặc **`STAFF`** (và `SUPER_ADMIN_VIEW` khi impersonate).
   - Dù `src/utils/roleUtils.ts` đã có `isManagerRole()`, 4 trang sau vẫn check raw string `userRole === 'TENANT_ADMIN' || userRole === 'SYS_ADMIN' || userRole === 'SUPER_ADMIN_VIEW'`:
     - `src/render/Overview.tsx` (dòng 178) → **`ADMIN` bị che doanh thu (`***`)**.
     - `src/render/FleetManagement.tsx` (dòng 21) → **`ADMIN` bị ẩn nút Thêm/Sửa/Xóa/Nghiệm thu xe**.
     - `src/render/ContractManagement.tsx` (dòng 20–23) → **`ADMIN` bị ẩn doanh thu dự kiến & thao tác quản lý**.
     - `src/render/Settings.tsx` (dòng 681–686) → **`ADMIN` bị chặn vào trang Settings ("Khu vực hạn chế")** dù `ProtectedRoute` đã cho vào!
   - `src/UI/DashboardLayout.tsx` (dòng 206) cũng đang check `userRole === 'TENANT_ADMIN'` để tô màu badge.
   - **Cách sửa:** Dùng thống nhất `isManagerRole(userRole)` từ `src/utils/roleUtils.ts` ở cả 5 file trên.

---

## 2. Lỗi HTTP Client & URL Hardcode

1. **`src/api/coreAdminService.ts` (dòng 1–3):** Dùng `axios` thuần và hardcode `http://localhost:3000/api/core` thay vì dùng `axiosClient` (nên bị mất baseURL động `VITE_API_BASE_URL` và interceptor xử lý `401`).
2. **`src/api/analyticsService.ts` (dòng 50):** `getExportCsvUrl` hardcode `http://localhost:3000/api/analytics/export...`.
3. **`src/UI/DashboardLayout.tsx` (dòng 57–70):** 2 nút trên Core Admin Toolbar (`handleFixSystem`, `handleSync`) vẫn là giả lập `alert(...)` + `setTimeout(..., 2000)`, chưa gọi `coreAdminService.getPatches()` / `syncProduction()`.

---

## 3. Lỗi Sai Endpoint, Sai Payload & Sai Tên Trường theo Từng Trang

### A. `services/vehicleService.ts` & `FleetManagement.tsx`
- **Gửi biển số thay vì ID số khi Xóa (`services/vehicleService.ts:598`):** Truyền `id` là biển số (VD `'43A-112.22'`) vào `DELETE /api/vehicles/:id`, trong khi BE yêu cầu ID số nguyên dương (`400 Invalid ID`). Ngoài ra `syncWithBackend` (dòng 362) đang vứt bỏ `beVehicle.id` từ DB.
- **Lệch regex biển số (`services/vehicleService.ts:65-181`):** Dữ liệu mẫu FE dùng dấu chấm (`43A-112.22`), nhưng BE chỉ nhận dạng `43A-12345` hoặc `43A-1234` (không có dấu chấm).
- **Thiếu trường khi Tạo xe (`services/vehicleService.ts:506-511`):** Chỉ gửi `{ licensePlate, vehicleType, brand, model }`, bỏ mất `year`, `driverPhone`, `seats`.
- **Sửa & Nghiệm thu xe chưa gọi BE (`services/vehicleService.ts:523, 549`):** `updateVehicle` và `updateVehicleStatus` mới chỉ sửa `localStorage`, chưa gọi `PUT /api/vehicles/[id]` và `POST /api/vehicles/[id]/inspect`.

### B. `ContractManagement.tsx` & `CreateContract.tsx` & `VehicleRecallModal.tsx`
- **Đọc sai cấu trúc `RentalContractResponse` (`ContractManagement.tsx:57-69`):** FE đọc `bc.customer?.fullName`, `bc.vehicle?.licensePlate` (nested object), trong khi BE trả về dạng phẳng (`customerName`, `customerPhone`, `licensePlate`, `vehicleModel`, `staffName`). Kết quả luôn hiển thị `'Khách hàng'` và `'Xe hệ thống'`.
- **Không gọi `confirm` / `handover` / `cancel` (`ContractManagement.tsx`):** Các nút xác nhận, bàn giao, hủy hợp đồng chưa gọi `POST /api/contracts/[id]/confirm|handover|cancel`.
- **Fallback ngầm `customerId: 1, vehicleId: 1` (`CreateContract.tsx:1177, 1201`):** Nếu lookup khách/xe lỗi vẫn âm thầm tạo hợp đồng gắn vào ID `1`.
- **Lệch trạng thái hợp đồng mới (`CreateContract.tsx:1255`):** BE `POST /api/contracts` tạo hợp đồng ở trạng thái `DRAFT`, nhưng FE tự lưu `localStorage` là `ACTIVE` mà không gọi `confirm` + `handover`.
- **Thu hồi xe 3 bước (`VehicleRecallModal.tsx:138, 165, 233`):** Bước 1 & 2 mới chỉ lưu `localStorage` (chưa gọi `POST /api/contracts/[id]/recall` và `recall-receive`); Bước 3 đang gọi nhầm `/return` thay vì `/recall-complete` và chưa gọi `POST /api/vehicles/[id]/inspect`.

### C. `PriceApprovals.tsx` & `RequestPriceChangeModal.tsx`
- **Không tải dữ liệu từ BE khi mở trang (`PriceApprovals.tsx:129-180`):** `loadData` chỉ gắn vào `window.addEventListener('storage', loadData)` mà **không gọi `loadData()` trong `useEffect` khi mount**.
- **Nuốt lỗi BE (`PriceApprovals.tsx:303-314`):** Dùng `.catch(() => {})` sau khi đã báo toast thành công giả.
- **`RequestPriceChangeModal.tsx` (dòng 8):** `onSubmit` chỉ truyền `(reason: string)`, không truyền `proposedPrice` sang `ContractManagement.tsx:180`.

### D. `LiveTracking.tsx` & `Analytics.tsx` & `Overview.tsx` & `Settings.tsx`
- **`LiveTracking.tsx`:**
  - Nút còi cabin (dòng 817) gọi `alertService.resolveAlert(activeVehicle.id, ...)` truyền ID xe (`'V01'`) thay vì ID cảnh báo số → BE trả lỗi `400 ID cảnh báo không hợp lệ`.
  - `fetchLiveFleet` (dòng 639–643) bỏ qua kết quả `getKpi()` và `getAlerts('NEW')`; toàn bộ danh sách xe/EAR/MAR/gallery vẫn lấy từ `MOCK_LIVE_FLEET` & `SAMPLE_HISTORY_EVIDENCES`.
- **`Analytics.tsx`:**
  - Đọc sai key `localStorage.getItem('userName')` (dòng 87) trong khi `Login.tsx` lưu `'username'`.
  - Khi dùng fallback `RAW_EVENTS`, nút xử lý gửi ID `'EVT-017'` lên `POST /api/alerts/EVT-017/resolve` → lỗi `400`.
  - Chưa gọi `analyticsService.getKpis()`; biểu đồ Burndown vẫn hardcode `burnSlotsConfig`.
- **`Overview.tsx`:**
  - Doanh thu (`revenueData`, dòng 365–444) vẫn tính từ `localStorage['sys_e_contracts']` + hệ số mock; màu an toàn marker trên bản đồ (dòng 240–251) đang gán giả bằng `idx % 4`.
- **`Settings.tsx`:**
  - `updateCompanyCode` dùng `.catch(() => {})` nuốt lỗi BE.
  - 3 tab `ACCOUNTS`, `DEVICES`, `LOGS` hoàn toàn chưa gọi API (`/api/tenant/users`, `/api/tenant/devices`, `/api/tenant/devices/[id]/status`, `/api/tenant/logs`).

### E. Core Admin Portal (`AdminTenantList`, `AdminAccountList`, `AdminDevices`, `AdminBillingManagement`, `AdminDashboard`)
- **`AdminTenantList.tsx`:** Chưa gọi `coreAdminService.getTenants()` & `createTenant()`; `impersonate` (dòng 468) ép `'COMPANY_A'` thành `1` rồi rơi về token giả `'dl_impersonate_...'`.
- **`AdminAccountList.tsx` & `AdminDevices.tsx`:** Dùng ID giả `'adm-...'`, `'demo-1'` gửi lên API yêu cầu ID số → lỗi `400`; `changePassword` & `assign` thiết bị chưa gọi BE.
- **`AdminBillingManagement.tsx`:** Lệch cấu trúc `BillingInvoice` giữa FE (`pkg-6m`, `pkg-12m`, `tier`, `tenantCode`) và BE (`TRIAL_14D`, `STARTER`, `PRO`, `ENTERPRISE`); các nút `settleInvoice` (dòng 1266, 2561, 2690) không `await` và không báo lỗi.
- **`AdminDashboard.tsx`:** 100% vẫn dùng `localStorage` & dữ liệu giả `monthlySeries`; `App.tsx` chưa có route riêng cho `AdminDashboard` và `AdminBillingManagement`.
