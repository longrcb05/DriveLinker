import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { startGlobalOfflineSyncMonitor } from './utils/offlineSyncManager';
import DashboardLayout from './UI/DashboardLayout';
import ProtectedRoute from './UI/ProtectedRoute';
import { LanguageProvider } from './context/LanguageContext';

// Code-splitting theo từng trang (React.lazy) giúp giảm mạnh dung lượng JS tải lần đầu trên 4G/Mobile
const Login = lazy(() => import('./render/Login'));
const Overview = lazy(() => import('./render/Overview'));
const Settings = lazy(() => import('./render/Settings'));
const LiveTracking = lazy(() => import('./render/LiveTracking'));
const DriverCamera = lazy(() => import('./render/DriverCamera'));
const Analytics = lazy(() => import('./render/Analytics'));
const ContractManagement = lazy(() => import('./render/ContractManagement'));
const CreateContract = lazy(() => import('./render/CreateContract'));
const PriceApprovals = lazy(() => import('./render/PriceApprovals'));
const FleetManagement = lazy(() => import('./render/FleetManagement'));

const AdminLogin = lazy(() => import('./render/admin/AdminLogin'));
const AdminDashboard = lazy(() => import('./render/admin/AdminDashboard'));
const AdminTenantList = lazy(() => import('./render/admin/AdminTenantList'));
const AdminAccountList = lazy(() => import('./render/admin/AdminAccountList'));
const AdminDevices = lazy(() => import('./render/admin/AdminDevices'));

const RouteLoadingFallback = () => (
  <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[var(--dl-page-bg)] text-slate-500 gap-3">
    <div className="w-8 h-8 rounded-full border-3 border-sky-200 border-t-sky-600 animate-spin" />
    <span className="text-xs font-semibold tracking-wide text-slate-400">DriveLinker...</span>
  </div>
);

// Middleware bảo vệ Core Admin - SỬ DỤNG SESSION_STORAGE ĐỂ BẢO MẬT TỐI ĐA
const RequireAdminAuth = ({ children }: { children: React.ReactNode }) => {
  // Chỉ lưu tạm thời, tắt tab trình duyệt là tự động mất quyền Admin
  const role = sessionStorage.getItem('sys_core_role');
  const location = useLocation();

  if (!role || !['SUPER_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'].includes(role)) {
    return <Navigate to="/overview/admin/login" state={{ from: location }} replace />;
  }
  return <>{children}</>;
};

export default function App() {
  useEffect(() => {
    return startGlobalOfflineSyncMonitor();
  }, []);

  return (
    <LanguageProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
          <Route path="/" element={<Navigate to="/portal/login" replace />} />
          <Route path="/portal/login" element={<Login />} />

          {/* =========================================================
              KHU VỰC 0: CAMERA CABIN AI ĐỘC LẬP (TOÀN MÀN HÌNH, KHÔNG SIDEBAR)
              Bắt buộc đăng nhập qua ProtectedRoute để bảo vệ đúng tenant/thiết bị
              ========================================================= */}
          <Route
            path="/camera"
            element={
              <ProtectedRoute allowedRoles={['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW']}>
                <DriverCamera />
              </ProtectedRoute>
            }
          />

          {/* =========================================================
              KHU VỰC 1: CORE ADMIN LÕI (BẢO MẬT & ĐỘC LẬP HOÀN TOÀN)
              Phải đặt bên ngoài DashboardLayout để không dính Sidebar
              ========================================================= */}
          <Route path="/overview/admin/login" element={<AdminLogin />} />
          <Route path="/admin/login" element={<Navigate to="/overview/admin/login" replace />} />
          <Route path="/overview/admin/dashboard" element={<RequireAdminAuth><AdminDashboard /></RequireAdminAuth>} />
          <Route path="/overview/admin/accounts" element={<RequireAdminAuth><AdminAccountList /></RequireAdminAuth>} />
          <Route path="/overview/admin/devices" element={<RequireAdminAuth><AdminDevices /></RequireAdminAuth>} />
          <Route
            path="/overview/admin"
            element={
              <RequireAdminAuth>
                <AdminTenantList />
              </RequireAdminAuth>
            }
          />

          {/* =========================================================
              KHU VỰC 2: GIAO DIỆN KHÁCH HÀNG (Manager, Staff, Admin nhập vai)
              Bảo vệ toàn diện bằng ProtectedRoute & Token
              ========================================================= */}
          <Route
            element={
              <ProtectedRoute allowedRoles={['ADMIN', 'STAFF', 'TENANT_ADMIN', 'TENANT_STAFF', 'SUPER_ADMIN_VIEW']}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/overview" element={<Overview />} />
            <Route path="/fleet" element={<FleetManagement />} />
            <Route path="/tracking" element={<LiveTracking />} />
            <Route path="/analytics" element={<Analytics />} />

            {/* Trang danh sách Hợp đồng / Đối tác */}
            <Route path="/partners" element={<ContractManagement />} />
            <Route path="/create-contract" element={<CreateContract />} />

            {/* Route dành riêng cho Manager / Admin */}
            <Route
              path="/approvals"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN_VIEW']}>
                  <PriceApprovals />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'TENANT_ADMIN', 'SUPER_ADMIN_VIEW']}>
                  <Settings />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* Catch-all route xử lý đường dẫn sai, tránh trắng trang */}
          <Route path="*" element={<Navigate to="/overview" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </LanguageProvider>
  );
}
