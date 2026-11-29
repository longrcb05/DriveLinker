/**
 * @file roleUtils.ts
 * @description Chuẩn hóa và ánh xạ quyền (Role normalization & RBAC helpers)
 * Giúp tương thích 100% giữa Backend (ADMIN, STAFF) và Frontend (TENANT_ADMIN, TENANT_STAFF, SUPER_ADMIN_VIEW).
 */

export type UserRole = 'ADMIN' | 'STAFF' | 'TENANT_ADMIN' | 'TENANT_STAFF' | 'SUPER_ADMIN_VIEW';

/**
 * Chuẩn hóa role về dạng thống nhất.
 */
export function normalizeRole(rawRole?: string | null): 'ADMIN' | 'STAFF' | 'SUPER_ADMIN_VIEW' {
  if (!rawRole) return 'STAFF';
  const role = rawRole.trim().toUpperCase();
  if (role === 'SUPER_ADMIN_VIEW' || role === 'SUPER_ADMIN') {
    return 'SUPER_ADMIN_VIEW';
  }
  if (role === 'ADMIN' || role === 'TENANT_ADMIN' || role === 'SYS_ADMIN' || role === 'MANAGER') {
    return 'ADMIN';
  }
  return 'STAFF';
}

/**
 * Kiểm tra xem người dùng có quyền Quản lý / Quản trị (Manager/Admin) hay không.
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

  return allowedRoles.some(allowed => {
    const allowedNorm = normalizeRole(allowed);
    return allowedNorm === normalized || allowed === rawRole;
  });
}
