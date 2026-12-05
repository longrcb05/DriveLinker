import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { startGlobalOfflineSyncMonitor } from './utils/offlineSyncManager';
import DashboardLayout from './UI/DashboardLayout';
import ProtectedRoute from './UI/ProtectedRoute';

import Login from './render/Login';
import Overview from './render/Overview';
import Settings from './render/Settings';
import LiveTracking from './render/LiveTracking';
import DriverCamera from './render/DriverCamera';
import Analytics from './render/Analytics';
import ContractManagement from './render/ContractManagement';
import CreateContract from './render/CreateContract';
import PriceApprovals from './render/PriceApprovals';
import FleetManagement from './render/FleetManagement';

import AdminLogin from './render/admin/AdminLogin';
import AdminDashboard from './render/admin/AdminDashboard';
import AdminTenantList from './render/admin/AdminTenantList';
import AdminAccountList from './render/admin/AdminAccountList';
import AdminDevices from './render/admin/AdminDevices';
import { LanguageProvider } from './context/LanguageContext';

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
      </BrowserRouter>
    </LanguageProvider>
  );
}
