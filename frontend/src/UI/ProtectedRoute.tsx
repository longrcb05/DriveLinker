import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { hasAllowedRole } from '../utils/roleUtils';

interface ProtectedRouteProps {
  allowedRoles?: string[];
  children?: React.ReactNode;
}

export default function ProtectedRoute({ allowedRoles, children }: ProtectedRouteProps) {
  const location = useLocation();
  const token = localStorage.getItem('token');
  const userRole = localStorage.getItem('userRole');

  // 1. Kiểm tra Token xác thực (Bắt buộc phải đăng nhập)
  if (!token) {
    console.warn('[Bảo mật] Chưa đăng nhập, điều hướng về /portal/login');
    return <Navigate to="/portal/login" state={{ from: location }} replace />;
  }

  // 2. Kiểm tra Phân quyền RBAC (Role-based Access Control)
  if (allowedRoles && allowedRoles.length > 0) {
    if (!hasAllowedRole(userRole, allowedRoles)) {
      console.warn(`[Bảo mật] Quyền hạn không hợp lệ (${userRole}). Điều hướng về /overview`);
      return <Navigate to="/overview" replace />;
    }
  }

  // Cho phép render route con hoặc children
  return children ? <>{children}</> : <Outlet />;
}
