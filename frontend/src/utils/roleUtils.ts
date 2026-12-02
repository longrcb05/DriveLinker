/**
 * @file roleUtils.ts
 * @description Chuẩn hóa và ánh xạ quyền (Role normalization & RBAC helpers)
 * Giúp tương thích 100% giữa Backend (ADMIN, MANAGER, STAFF, SUPER_ADMIN_VIEW)
 * và Frontend (TENANT_ADMIN, TENANT_MANAGER, TENANT_STAFF, SUPER_ADMIN_VIEW).
 */

export type UserRole =
  | 'ADMIN'
  | 'MANAGER'
  | 'STAFF'
  | 'TENANT_ADMIN'
  | 'TENANT_MANAGER'
  | 'TENANT_STAFF'
  | 'SUPER_ADMIN_VIEW';

const VALID_CORE_ADMIN_ROLES = ['SUPER_ADMIN', 'SUPPORT_ADMIN', 'BILLING_ADMIN'] as const;

/**
 * Chuẩn hóa role về dạng thống nhất phục vụ phân quyền màn hình.
 * Lưu ý: TENANT_MANAGER / MANAGER có quyền vận hành tương đương ADMIN (nhưng không được khóa Admin gốc).
 */
export function normalizeRole(rawRole?: string | null): 'ADMIN' | 'STAFF' | 'SUPER_ADMIN_VIEW' {
  if (!rawRole) return 'STAFF';
  const role = rawRole.trim().toUpperCase();
  if (role === 'SUPER_ADMIN_VIEW' || role === 'SUPER_ADMIN') {
    return 'SUPER_ADMIN_VIEW';
  }
  if (
    role === 'ADMIN' ||
    role === 'TENANT_ADMIN' ||
    role === 'MANAGER' ||
    role === 'TENANT_MANAGER' ||
    role === 'MANAGE'
  ) {
    return 'ADMIN';
  }
  return 'STAFF';
}

/**
 * Kiểm tra xem role có phải chế độ xem hộ (Impersonation) SUPER_ADMIN_VIEW hay không.
 */
export function isSuperAdminViewRole(rawRole?: string | null): boolean {
  if (!rawRole) return false;
  return rawRole.trim().toUpperCase() === 'SUPER_ADMIN_VIEW';
}

/**
 * Kiểm tra phiên nhập vai (Impersonate) hợp lệ:
 * Phải đồng thời có cờ isAdminImpersonating='true', role SUPER_ADMIN_VIEW
 * VÀ phiên Core Admin hợp lệ trong sessionStorage (chống giả mạo qua localStorage).
 */
export function isActiveImpersonationSession(rawRole?: string | null): boolean {
  if (typeof window === 'undefined') return false;
  const role = rawRole ?? localStorage.getItem('userRole');
  const coreRole = (sessionStorage.getItem('sys_core_role') || '').trim().toUpperCase();
  const hasCoreSession = VALID_CORE_ADMIN_ROLES.includes(coreRole as (typeof VALID_CORE_ADMIN_ROLES)[number]);
  return (
    localStorage.getItem('isAdminImpersonating') === 'true' &&
    isSuperAdminViewRole(role) &&
    hasCoreSession
  );
}

/**
 * Kiểm tra xem có phải tài khoản Admin gốc của doanh nghiệp (không phải Manage hay SUPER_ADMIN_VIEW).
 */
export function isStrictAdminRole(rawRole?: string | null): boolean {
  if (!rawRole) return false;
  const role = rawRole.trim().toUpperCase();
  return role === 'ADMIN' || role === 'TENANT_ADMIN';
}

/**
 * Kiểm tra xem có phải tài khoản Manage (quyền như Admin nhưng không được khóa Admin) hay không.
 */
export function isTenantManagerRole(rawRole?: string | null): boolean {
  if (!rawRole) return false;
  const role = rawRole.trim().toUpperCase();
  return role === 'MANAGER' || role === 'TENANT_MANAGER' || role === 'MANAGE';
}

/**
 * Kiểm tra xem người dùng có quyền Quản lý / Quản trị (Manager/Admin hoặc phiên xem hộ SUPER_ADMIN_VIEW).
 */
export function isManagerRole(rawRole?: string | null): boolean {
  const role = normalizeRole(rawRole);
  return role === 'ADMIN' || role === 'SUPER_ADMIN_VIEW';
}

/**
 * Kiểm tra người dùng có quyền khớp với danh sách quyền cho phép hay không.
 */
export function hasAllowedRole(rawRole: string | null | undefined, allowedRoles: string[]): boolean {
  if (!rawRole) return false;
  const normalized = normalizeRole(rawRole);

  return allowedRoles.some((allowed) => {
    const allowedNorm = normalizeRole(allowed);
    return allowedNorm === normalized || allowed === rawRole;
  });
}
