# Danh sách Lỗi Tồn Đọng - Frontend (`frontend/`)

- **Ngày kiểm tra:** `2026-12-02`
- **Commit tham chiếu:** `065f634` (`main` / `ThienAn`)
- **Kết quả kiểm tra tự động:**
  - `npm run build` (`tsc -b && vite build`): **Pass (`2.84s`)**
  - `npm run lint` (`eslint .`): **227 vấn đề (214 errors, 13 warnings)** — chủ yếu `@typescript-eslint/no-explicit-any`, `react-hooks/set-state-in-effect`, `react-hooks/purity` (`Date.now()`).

---

## 1. Mức độ CRITICAL

### FE-C1. Đổi công ty đa chi nhánh (`handleSwitchCompany`) không cấp lại JWT
- **Vị trí:** `frontend/src/UI/DashboardLayout.tsx:100-126`, `frontend/src/api/axiosClient.ts:71-99`
- **Hiện tượng:** `handleSwitchCompany` chỉ cập nhật `localStorage` (`tenantId`, `tenantCode`, `tenantName`, `userRole`, `organizationId`) và tải lại trang, nhưng vẫn giữ nguyên `localStorage.token` cũ. `axiosClient` gửi header `X-Tenant-ID` mới kèm JWT cũ, trong khi mọi controller Backend lấy `organizationId` từ JWT và bỏ qua `X-Tenant-ID`.
- **Hệ quả:** Khi user đa chi nhánh (ví dụ `owner.an`) chuyển từ `CTA2026` sang `CTB2026`, giao diện hiển thị tên Công ty B nhưng toàn bộ API vẫn đọc/ghi dữ liệu PostgreSQL của Công ty A.
- **Hướng xử lý:** Bổ sung endpoint đổi tenant phía Backend (hoặc yêu cầu chọn chi nhánh/re-issue JWT mới theo `organizationId` được phép) và cập nhật `localStorage.token` trước khi reload.

### FE-C2. Tạo hợp đồng (`CreateContract.tsx`) lỗi `Invalid Date` & nuốt lỗi Backend
- **Vị trí:** `frontend/src/render/CreateContract.tsx:1318-1375`
- **Hiện tượng:** `rentStartDate`/`rentEndDate` nhận giá trị từ `<input type="datetime-local">` (`YYYY-MM-DDTHH:mm`), nhưng dòng 1319 ghép thêm `T00:00:00` thành `"2026-12-02T10:30T00:00:00"` (`Invalid Date`), gây `RangeError: Invalid time value` ở `.toISOString()` trước khi gọi `/contracts`. Khối `catch` (dòng 1348) nuốt mọi lỗi và lưu hợp đồng `ACTIVE` giả trong `localStorage` (`backendContractId = null`). Chế độ sửa hợp đồng cũng chưa gọi API BE.
- **Hướng xử lý:** Parse ngày chuẩn cho cả `YYYY-MM-DD` và `YYYY-MM-DDTHH:mm`, không nuốt lỗi 400/403/409 từ Backend khi có token thực, và không tạo bản ghi `ACTIVE` cục bộ khi API thất bại.

### FE-C3. Xóa bản nháp (`handleDeleteDraft`) làm mất bản nháp của mọi công ty khác
- **Vị trí:** `frontend/src/render/ContractManagement.tsx:276-282`
- **Hiện tượng:** State `drafts` đã được lọc theo `tenantId`, nhưng `handleDeleteDraft` lại ghi đè thẳng `drafts.filter(d => d.id !== id)` lên key chung `localStorage.getItem('sys_contract_drafts')`.
- **Hệ quả:** Xóa 1 bản nháp ở công ty hiện tại sẽ xóa sạch bản nháp của tất cả các công ty khác trong trình duyệt.

### FE-C4. Phân quyền UI & dọn session Impersonate (`SUPER_ADMIN_VIEW`) chưa nhất quán
- **Vị trí:**
  - `frontend/src/utils/roleUtils.ts:20-81` (`isStrictAdminRole`, `isManagerRole`, `hasAllowedRole`)
  - `frontend/src/UI/DashboardLayout.tsx:129-139` (`handleLogout`)
  - `frontend/src/render/admin/AdminTenantList.tsx:571-609` (`handleImpersonate`)
  - `frontend/src/render/Settings.tsx:611-614`
- **Hiện tượng:**
  - FE cho `SUPER_ADMIN_VIEW` hiển thị đầy đủ nút tạo/sửa/xóa xe, hợp đồng, duyệt giá giống Admin, trong khi Backend `RoleGuard.requireWriteAccess` chặn với HTTP 403 (trừ quản lý user trong `TenantController`).
  - `DashboardLayout.handleLogout` khi thoát Impersonate chỉ xóa `isAdminImpersonating` và `userRole`, bỏ sót `token`, `tenantId`, `tenantCode`, `tenantName`, `organizationId`.
  - `handleImpersonate` không xóa `accessibleTenants` từ phiên trước; và nếu `backendTenantMap` không khớp mã `COMPANY_C` (do local dùng `CTYC26` còn DB dùng `CTC2026`), fallback `parseInt(tenantId.replace(/\D/g, '') || '1', 10)` trả về `1` (`ORG_1`).
  - `Settings.tsx:612` chỉ cho phép bật/tắt dịch vụ lõi khi đang Impersonate, nhưng chỉ lưu vào `localStorage` (`sys_core_services_${tenantId}`).

### FE-C5. Route `/camera` mở công khai & hardcode biển số/thiết bị
- **Vị trí:** `frontend/src/App.tsx:46`, `frontend/src/render/DriverCamera.tsx:50-61`
- **Hiện tượng:** Route `/camera` không bọc qua `ProtectedRoute`, mặc định `plate='43A-112.22'` và `deviceCode='PI-001'`, khiến dữ liệu AI từ webcam trình duyệt gửi thẳng về thiết bị `PI-001` bất kể công ty/xe nào đang đăng nhập.

---

## 2. Mức độ HIGH

### FE-H1. Lệch hợp đồng API Duyệt giá (`PriceApprovals` & `RequestPriceChangeModal`)
- **Vị trí:** `frontend/src/render/PriceApprovals.tsx:166-171, 369-381`, `frontend/src/components/RequestPriceChangeModal.tsx:14-58`, `frontend/src/render/ContractManagement.tsx:244-259`
- **Hiện tượng:**
  - `RequestPriceChangeModal` khai báo state `proposedPrice` nhưng không render ô `<input>` nhập giá mới, truyền `undefined` lên -> `ContractManagement` gửi `proposedPrice = giá hiện tại` -> Backend trả 400 (`Giá đề xuất phải khác giá hiện tại`), nhưng `ContractManagement` nuốt lỗi trong `catch` và vẫn tạo yêu cầu giả trong `localStorage`.
  - `PriceApprovals.tsx` đọc `beReq.requester?.fullName` và `beReq.processedAt` trong khi Backend (`PriceChangeResponse.ts:22, 26`) trả về `staffName` và `reviewedAt`; đồng thời gọi `priceService.approve`/`reject` không `await`.

### FE-H2. Lệch trường Thiết bị truy cập & giới hạn nhập Mã công ty (`Settings.tsx`)
- **Vị trí:** `frontend/src/render/Settings.tsx:396-412, 483-484, 1106-1119, 1532-1553`
- **Hiện tượng:**
  - `loadData` map phản hồi `/tenant/devices` thành `{ deviceName, deviceType, lastAccess, userName, userRole }`, nhưng bảng hiển thị và thuật toán phát hiện xung đột IP lại đọc `d.name`, `d.type`, `d.lastLogin`, `d.account` (`undefined`).
  - Ô nhập mã công ty (`newCode`, `confirmCode`) đặt `maxLength={6}`, không cho phép gõ mã 7+ ký tự như `CTA2026` dù regex cho phép 4–20 ký tự.
  - Dòng `369, 584, 634` kiểm tra `localStorage.getItem('token')` thô thay vì `hasRealTenantToken()`.

### FE-H3. Admin Portal nhiều thao tác chưa đồng bộ Backend & lệch mã/gói cước
- **Vị trí:**
  - `frontend/src/render/admin/AdminTenantList.tsx:441-485, 1036-1119, 1297-1386`
  - `frontend/src/render/admin/AdminBillingManagement.tsx:657-776, 807-892, 971, 2170-2177, 2363+, 2577-2723`
  - `frontend/src/render/admin/AdminDevices.tsx:297-303`
  - `frontend/src/render/admin/AdminAccountList.tsx:252-287`
  - `frontend/src/render/admin/AdminDashboard.tsx:410-411`
- **Hiện tượng:**
  - Sửa công ty, đổi trạng thái nhanh, xóa công ty (`AdminTenantList`), tạo/xóa hóa đơn (`AdminBillingManagement`), đổi mật khẩu Admin (`AdminAccountList`) chỉ sửa `localStorage` hoặc nuốt lỗi BE (ví dụ `coreAdminService.updateTenant` chưa được gọi).
  - `AdminDevices.updateLink` chỉ gọi `coreAdminService.assignDevice` khi gỡ thiết bị (`!linkTenant`), không gọi khi gắn thiết bị vào xe/công ty.
  - `AdminDashboard` đọc `d.organization?.companyCode` và `d.vehicle?.licensePlate`, nhưng API `/core/devices` (`CorePlatformService.ts:140-143`) trả flat `d.organizationCode` và `d.licensePlate`.
  - Dữ liệu mẫu mặc định trong `AdminBillingManagement` dùng `CTYA26`, `CTYB26`, `CTYC26` (lệch với `CTA2026`, `CTB2026`, `CTC2026`) và ép mọi hóa đơn tháng từ BE thành gói 6 tháng.

### FE-H4. Số liệu & thiết bị mẫu vẫn còn rò rỉ trên các màn hình chi nhánh
- **Vị trí:**
  - `frontend/src/render/Overview.tsx:216-258, 385, 465, 985-1012`
  - `frontend/src/render/FleetManagement.tsx:117-138`
  - `frontend/src/render/Analytics.tsx:177, 603-635, 1105-1142`
  - `frontend/src/api/analyticsService.ts:28-30`
  - `frontend/src/services/vehicleService.ts:476-485, 627-691`
  - `frontend/src/render/ContractManagement.tsx:68`, `CreateContract.tsx:1353`
- **Hiện tượng:**
  - `Overview`: Công ty mới (0 xe, 0 hợp đồng) vẫn hiện tỷ lệ thu `88%`, chia `75% / 25%` (`96.4 Tr` / `32.1 Tr`), bản đồ mặc định Đà Nẵng, và gán màu cảnh báo theo `idx % 4`.
  - `FleetManagement`: Kiểm tra `sessionStorage.getItem('sys_core_token')` để tải kho thiết bị nên user công ty luôn nhận danh sách thiết bị demo local; khi tạo/sửa xe không gửi `seats`, `driver`, `notes`, IMEI/Serial lên `/vehicles`.
  - `vehicleService.ts`: Đọc `beVehicle.driver` và `beVehicle.lastSeenAt` (không có trong `VehicleResponse.ts` của BE) và nuốt lỗi khi `updateVehicle`.
  - `Analytics`: Map `DROWSINESS` thành `'Ngủ gật / Nhắm mắt'` nhưng thẻ thống kê & dropdown filter tìm `'Nhắm mắt kéo dài'`; biểu đồ burndown vẽ số cố định trong `burnSlotsConfig` thay vì theo `filteredEvents`; `analyticsService.ts` khai báo `{ critical, high, medium, low }` lệch với BE `{ critical, danger, warning, low }`.
  - `ContractManagement`: Đọc `bc.recallStatus` (BE chưa trả về); mã hợp đồng cục bộ `HD-<timestamp>` lệch `HD-<id>` từ BE.

### FE-H5. Fallback đăng nhập demo che lỗi thực & lệch danh sách tài khoản
- **Vị trí:** `frontend/src/render/Login.tsx:41-54, 198-260`, `frontend/src/render/admin/AdminLogin.tsx:96-130`
- **Hiện tượng:** Khi API login trả lỗi 401/403 (sai mật khẩu/tài khoản bị khóa), FE vẫn bắt lỗi và kiểm tra `DEMO_DB` / `sys_demo_admin_accounts` cục bộ; `Login.tsx` thiếu `owner.binh` (có trong `seed.ts`) nhưng có `owner.long` (không có trong `seed.ts`), còn `CORE` map code `'ADMIN'` thay vì `'ORG_1'`.

---

## 3. Mức độ MEDIUM & LOW

### FE-M1. Lỗi hiển thị & action ở Giám sát (`LiveTracking.tsx`)
- **Vị trí:** `frontend/src/render/LiveTracking.tsx:593-599, 695, 770, 834, 1127, 1515`
- **Hiện tượng:**
  - `setCabinAlarmAlert(String(activeEmergency.id))` hiển thị ID số thô trên banner khẩn cấp.
  - `handleTriggerCabinAlarm` gọi `alertService.resolveAlert` khiến cảnh báo bị đánh dấu `RESOLVED` và biến mất khỏi hàng đợi `NEW`.
  - Ảnh fallback `/bang_chung/BINH_THUONG.jpg` và `/bang_chung/NGAP_20261029_100612.jpg` không tồn tại trong `frontend/public/bang_chung/`; `resolveImageUrl` chuyển hướng theo tiền tố `DO_`/`CAM_` nhưng ảnh trong `public/bang_chung/` lại đặt tên `NGU_GAT_...`, `NGAP_SAU_...`, `GUC_DAU_...`.
  - Khởi tạo `latestMonitoredPlate = '43A-112.22'` mặc định.

### FE-M2. Điều hướng, role thừa và mã trùng
- **Vị trí:** `frontend/src/render/Overview.tsx:502`, `frontend/src/render/PriceApprovals.tsx:405`, `frontend/src/api/authService.ts:27-35`, `frontend/src/api/vehicleService.ts`, `frontend/src/render/admin/AdminDashboard.tsx`
- **Hiện tượng:**
  - `Overview.tsx` check `userRole === 'SYS_ADMIN'` (role không tồn tại).
  - `PriceApprovals.tsx` dùng `window.location.href = '/overview'` thay vì `navigate`.
  - `authService.logout()` không xóa `tenantId`, `accessibleTenants`, `isAdminImpersonating`.
  - Tồn tại 2 file `vehicleService.ts` (`src/api/` không dùng và `src/services/` đang dùng); `AdminDashboard.tsx` chưa gắn vào router `App.tsx`.

### FE-L1. Check token thô & lỗi ESLint
- Một số file (`CreateContract.tsx`, `ContractManagement.tsx`, `PriceApprovals.tsx`, `Settings.tsx`, `Analytics.tsx`, `VehicleRecallModal.tsx`) dùng `Boolean(localStorage.getItem('token'))` thay vì `hasRealTenantToken()`, gây request axios reject thừa khi chạy offline.
- Tồn tại 227 cảnh báo/lỗi ESLint (`@typescript-eslint/no-explicit-any`, `react-hooks/set-state-in-effect`, `react-hooks/purity`).
