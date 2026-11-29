/**
 * DTO đại diện cho một doanh nghiệp mà tài khoản có quyền truy cập.
 * Phục vụ cơ chế đăng nhập 1 tài khoản quản lý nhiều công ty (Multi-Tenant).
 */
export interface AccessibleTenantInfo {
  id: string;             // Định danh phân lập trên Frontend (VD: 'COMPANY_A', 'COMPANY_B')
  code: string;           // Mã doanh nghiệp (VD: 'CTA2026', 'CTB2026')
  name: string;           // Tên doanh nghiệp (VD: 'Demo CTY A')
  role: string;           // Vai trò của người dùng tại doanh nghiệp đó (VD: 'ADMIN', 'STAFF')
  organizationId: number; // ID nội bộ trong cơ sở dữ liệu PostgreSQL
}

/**
 * DTO trả về sau khi đăng nhập thành công.
 * Tương ứng com.drivelinker.auth.dto.AuthResponse trong Java,
 * mở rộng trường accessibleTenants để Frontend nhận diện danh sách doanh nghiệp liên kết.
 */
export class AuthResponse {
  token: string;
  username: string;
  role: string;
  organizationId: number;
  accessibleTenants?: AccessibleTenantInfo[];

  constructor(
    token: string,
    username: string,
    role: string,
    organizationId: number,
    accessibleTenants?: AccessibleTenantInfo[]
  ) {
    this.token = token;
    this.username = username;
    this.role = role;
    this.organizationId = organizationId;
    this.accessibleTenants = accessibleTenants;
  }
}

