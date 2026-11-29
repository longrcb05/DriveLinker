# GHI CHÚ CÁC LỖI FRONTEND (FE) CẦN TEAM SỬA & DANH SÁCH API BACKEND ĐÃ SẴN SÀNG

> **Lưu ý:** Toàn bộ `backend-next` đã được vá bảo mật, chuẩn hóa Role, bổ sung đủ API và kiểm tra build (`53` API routes, `tsc --noEmit` & `next build` PASS). Tài liệu này tổng hợp **tất cả các lỗi đang tồn tại bên `frontend/`** để team FE xử lý và nối vào `backend-next`.

---

## 1. Lỗi Phân quyền & Bảo vệ Route (Nghiêm trọng)

1. **`frontend/src/App.tsx` không bọc `ProtectedRoute` cho toàn bộ khu vực Customer:**
   - Các route `/overview`, `/fleet`, `/tracking`, `/analytics`, `/partners`, `/create-contract`, `/approvals`, `/settings` hiện đang mở tự do.
   - Người chưa đăng nhập vào thẳng `/overview` vẫn xem được dữ liệu mặc định (`COMPANY_A`, `TENANT_STAFF`).
   - `DashboardLayout.tsx` chỉ ẩn menu `/approvals` và `/settings` ở sidebar, nhưng **nhân viên (`STAFF` / `TENANT_STAFF`) gõ thẳng URL `/approvals` vẫn vào tự duyệt/từ chối yêu cầu đổi giá được** vì `PriceApprovals.tsx` không có role guard bên trong.
   - Thiếu route catch-all `*` (gõ URL sai bị trắng trang).
2. **Lệch tên Role giữa `backend-next` và `frontend`:**
   - `backend-next` trả về **`ADMIN`** và **`STAFF`** (hoặc `SUPER_ADMIN_VIEW` khi impersonate).
   - `DashboardLayout.tsx`, `Overview.tsx`, `FleetManagement.tsx`, `ContractManagement.tsx`, `Settings.tsx` lại chỉ kiểm tra **`TENANT_ADMIN`**, **`TENANT_STAFF`** và role thừa **`SYS_ADMIN`** (không bao giờ được cấp).
   - **Cần sửa:** Cho phép nhận cả `'ADMIN'` và `'STAFF'` trên toàn bộ FE (hoặc map thống nhất từ `ADMIN` / `STAFF`).
3. **File thừa / chết cần dọn bên FE:**
   - `src/api/axiosClinet.ts` (lỗi chính tả), `src/routes/AdminRouter.tsx`, `src/UI/AdminLayout.tsx`, `src/render/CompanyLogin.tsx`, `src/render/Manager.tsx`.
   - `AdminDashboard.tsx` (lines 572–589) đang link tới `/overview/admin/devices`, `/overview/admin/accounts` trong khi `AdminDashboard` & `AdminBillingManagement` chỉ render dạng tab trong `AdminTenantList.tsx`.

---

## 2. Lỗi Chưa Lưu DB (99% dùng `localStorage` / Mock tĩnh)

| Trang / Component FE | Hiện trạng sai | API BE (`backend-next`) đã sẵn sàng để nối |
|---|---|---|
| **`Login.tsx`** | Xác thực bằng `DEMO_DB` + `localStorage['sys_accounts']`, **không bao giờ lưu `token`** | `POST /api/auth/login`, `GET /api/auth/me` |
| **`FleetManagement.tsx`** | Import nhầm `../services/vehicleService` (`localStorage['sys_vehicles']`) thay vì `../api/vehicleService` | `GET/POST /api/vehicles`, `PUT/DELETE /api/vehicles/[id]`, `POST /api/vehicles/[id]/inspect` |
| **`Overview.tsx`** | Dùng hằng số tĩnh `MOCK_DATA_BY_TENANT`, bấm Refresh chỉ reset lại mock | `GET /api/dashboard/summary`, `GET /api/vehicles`, `GET /api/alerts?status=NEW` |
| **`LiveTracking.tsx`** | Dùng `MOCK_LIVE_FLEET` tĩnh; nút còi cabin chỉ hiện state 4.5s rồi tắt | `GET /api/tracking/kpi`, `GET /api/tracking/positions`, `GET /api/alerts` |
| **`Analytics.tsx`** | Dùng `RAW_EVENTS` tĩnh; bấm "Đã xử lý" chỉ lưu `localStorage['analytics_resolved_events:...']`; export CSV tự tạo ở client | `GET /api/analytics/kpis`, `GET /api/analytics/events`, `POST /api/alerts/[id]/resolve`, `GET /api/analytics/export` |
| **`CreateContract.tsx`** | Chỉ gọi `contractService.create` nếu có `token` (nhưng `Login` không lưu `token`); hơn nữa còn **hardcode `customerId: 1, vehicleId: 1`** | `GET/POST /api/customers`, `GET /api/vehicles`, `POST /api/contracts`, `POST /api/contracts/[id]/price-requests` |
| **`ContractManagement.tsx`** | Đọc/ghi `localStorage['sys_e_contracts']` & `sys_price_requests` | `GET /api/contracts`, `POST /api/contracts/[id]/confirm\|handover\|return\|cancel`, `POST /api/contracts/[id]/price-requests` |
| **`VehicleRecallModal.tsx`** | Đọc/ghi `localStorage['sys_vehicle_recalls']` | `POST /api/contracts/[id]/recall`, `recall-receive`, `recall-complete`, `POST /api/vehicles/[id]/inspect` |
| **`PriceApprovals.tsx`** | Đọc/ghi `localStorage['sys_price_requests']` | `GET /api/price-requests`, `POST /api/price-requests/[id]/approve`, `reject` |
| **`Settings.tsx`** | 4 tab đều lưu `localStorage` (`sys_tenants`, `sys_accounts`, `sys_access_devices`, `sys_logs`) | `PUT /api/tenant/security/code`, `GET/POST /api/tenant/users`, `PATCH /api/tenant/users/[id]/status`, `GET /api/tenant/devices`, `PUT /api/tenant/devices/[id]/status`, `GET /api/tenant/logs` |
| **`AdminLogin.tsx` & `Admin*`** | Dùng `sessionStorage`/`localStorage` (`sys_demo_admin_accounts`, `sys_admin_billing_invoices_v1`, `sys_admin_inventory_demo_v1`, `sys_core_audit_logs`) | `POST /api/core/auth/login`, `GET/POST /api/core/tenants`, `PATCH /api/core/tenants/[id]`, `POST /api/core/tenants/[id]/impersonate`, `GET/POST /api/core/accounts`, `PATCH /api/core/accounts/[id]/status`, `GET/POST /api/core/devices`, `PUT /api/core/devices/[id]`, `POST /api/core/devices/[id]/assign`, `GET/POST /api/core/billing/invoices`, `GET /api/core/audit-logs`, `GET /api/core/patches`, `POST /api/core/sync-production` |

---

## 3. Lỗi Mất Đồng Bộ & Rò Rỉ Đa Công Ty (Cross-Tenant Leak) trên FE

1. **`LiveTracking.tsx` & `Analytics.tsx` không lọc theo `tenantId`:** Đăng nhập công ty B hoặc C vẫn hiển thị dữ liệu xe & cảnh báo mẫu của công ty A.
2. **`ContractManagement.tsx` ↔ `PriceApprovals.tsx`:**
   - `ContractManagement.tsx` tạo yêu cầu đổi giá vào `sys_price_requests` **không gắn `tenantId`**.
   - `PriceApprovals.tsx` **không lọc theo `tenantId`** → Quản lý công ty B thấy và duyệt được yêu cầu đổi giá của công ty A.
3. **`FleetManagement.tsx` ↔ `Overview.tsx`:** Thêm/sửa/xóa hoặc bàn giao xe ở `FleetManagement` không làm thay đổi số liệu trên `Overview`.
4. **`FleetManagement.tsx` ↔ `AdminTenantList.tsx` / `AdminDashboard.tsx`:** `FleetManagement` lưu xe vào `sys_vehicles`, còn Admin lại tìm `sys_vehicles_<tenantId>` nên Admin luôn hiện số xe hardcode (`5, 2, 1`).
5. **Lỗi sai tên key `userName` vs `username`:** `Login.tsx` lưu `username` (chữ `n` thường), nhưng `ContractManagement.tsx:150` và `CreateContract.tsx:1079` đọc `userName` (chữ `N` hoa) → tên nhân viên luôn bị fallback thành `'Quản lý'`/`'Nhân viên'`.
6. **Lỗi hiển thị doanh thu:** `ContractManagement.tsx:621` hardcode `kpiExpectedRevenue` là `'0 đ'` cho Manager.
7. **Core Toolbar giả trong `DashboardLayout.tsx`:** 2 nút "Cấu hình & Sửa lỗi" và "Đồng bộ hệ thống" chỉ chạy `setTimeout` + `alert(...)`.
8. **`axiosClient.ts`:** Đang gửi lẫn `token` và `sys_core_token` không phân biệt `/core/*`, và khi gặp `401` không điều hướng về trang login.

