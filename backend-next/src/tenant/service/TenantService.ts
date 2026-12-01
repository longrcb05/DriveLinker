import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';

export class TenantService {
  /**
   * Đổi mã công ty (Company Code) của doanh nghiệp.
   */
  static async updateCompanyCode(organizationId: number, newCode: string, userId: number) {
    const formattedCode = newCode.trim().toUpperCase();

    if (!formattedCode || formattedCode.length < 4) {
      throw new Error('Mã doanh nghiệp phải chứa ít nhất 4 ký tự.');
    }

    const existing = await prisma.organization.findUnique({
      where: { companyCode: formattedCode },
    });

    if (existing && existing.id !== organizationId) {
      throw new Error(`Mã doanh nghiệp "${formattedCode}" đã được sử dụng bởi công ty khác.`);
    }

    const updatedOrg = await prisma.organization.update({
      where: { id: organizationId },
      data: { companyCode: formattedCode },
    });

    // Ghi nhật ký hệ thống (Audit Log)
    await prisma.auditLog.create({
      data: {
        organizationId,
        userId,
        action: 'ĐỔI MÃ CÔNG TY',
        entityType: 'ORGANIZATION',
        entityId: String(organizationId),
        metadata: JSON.stringify({ newCode: formattedCode }),
      },
    });

    return updatedOrg;
  }

  /**
   * Lấy danh sách thiết bị duyệt Web/App của nhân sự công ty.
   */
  static async getAccessDevices(organizationId: number) {
    const devices = await prisma.userAccessDevice.findMany({
      where: { organizationId },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            role: { select: { name: true } },
          },
        },
      },
      orderBy: { lastLoginAt: 'desc' },
    });

    return devices.map((d) => ({
      id: Number(d.id),
      userId: d.userId,
      userName: d.user?.fullName || d.user?.username || 'Nhân viên',
      userRole: d.user?.role?.name || 'STAFF',
      deviceName: d.deviceName,
      deviceType: d.deviceType,
      os: d.os || 'Windows 11',
      browser: d.browser || 'Chrome',
      ipAddress: d.ipAddress,
      deviceFingerprint: d.deviceFingerprint,
      status: d.status,
      lastLoginAt: d.lastLoginAt,
    }));
  }

  /**
   * Phê duyệt hoặc khóa thiết bị truy cập của người dùng.
   */
  static async updateDeviceStatus(deviceId: number, status: string, organizationId: number, userId: number) {
    const validStatuses = ['APPROVED', 'LOCKED', 'PENDING'];
    if (!validStatuses.includes(status)) {
      throw new Error('Trạng thái thiết bị không hợp lệ (APPROVED, LOCKED, PENDING).');
    }

    const device = await prisma.userAccessDevice.findUnique({
      where: { id: BigInt(deviceId) },
    });

    if (!device || device.organizationId !== organizationId) {
      throw new Error('Không tìm thấy thiết bị hoặc không có quyền truy cập.');
    }

    const updated = await prisma.userAccessDevice.update({
      where: { id: BigInt(deviceId) },
      data: { status },
    });

    // Ghi Audit Log
    await prisma.auditLog.create({
      data: {
        organizationId,
        userId,
        action: status === 'APPROVED' ? 'PHÊ DUYỆT THIẾT BỊ' : 'KHÓA THIẾT BỊ',
        entityType: 'USER_ACCESS_DEVICE',
        entityId: String(deviceId),
        metadata: JSON.stringify({ deviceName: updated.deviceName, newStatus: status }),
      },
    });

    return {
      id: Number(updated.id),
      status: updated.status,
      deviceName: updated.deviceName,
    };
  }

  /**
   * Lấy danh sách lịch sử thao tác & nhật ký an toàn của doanh nghiệp.
   */
  static async getAuditLogs(organizationId: number) {
    const logs = await prisma.auditLog.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return logs.map((log) => ({
      id: Number(log.id),
      organizationId: log.organizationId,
      userId: log.userId,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      metadata: log.metadata,
      createdAt: log.createdAt,
    }));
  }

  /**
   * Lấy danh sách tài khoản nhân sự trong công ty.
   */
  static async getUsers(organizationId: number) {
    const users = await prisma.user.findMany({
      where: { organizationId },
      include: { role: true },
      orderBy: { createdAt: 'desc' },
    });

    return users.map((u) => ({
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      phone: u.phone,
      email: u.email,
      role: u.role.name,
      status: u.status,
      createdAt: u.createdAt.toISOString(),
    }));
  }

  /**
   * Tạo tài khoản nhân sự mới cho công ty (ADMIN / STAFF).
   */
  static async createUser(
    organizationId: number,
    actorUserId: number,
    data: {
      username: string;
      password: string;
      fullName: string;
      phone?: string;
      email?: string;
      role?: string;
    }
  ) {
    const username = (data.username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
      throw new Error('Tên đăng nhập phải từ 3-50 ký tự (chữ, số, ., _, -).');
    }

    if (!data.password || data.password.length < 6) {
      throw new Error('Mật khẩu phải có ít nhất 6 ký tự.');
    }

    if (!data.fullName || data.fullName.trim().length < 2) {
      throw new Error('Họ tên nhân viên không hợp lệ.');
    }

    if (data.phone && !/^0\d{9}$/.test(data.phone.trim())) {
      throw new Error('Số điện thoại phải gồm 10 chữ số và bắt đầu bằng số 0.');
    }

    const targetRoleName = data.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
    const role = await prisma.role.findUnique({ where: { name: targetRoleName } });
    if (!role) {
      throw new Error(`Không tìm thấy vai trò ${targetRoleName} trong hệ thống.`);
    }

    const existing = await prisma.user.findUnique({
      where: {
        uq_users_org_username: {
          organizationId,
          username,
        },
      },
    });
    if (existing) {
      throw new Error(`Tài khoản "${username}" đã tồn tại trong công ty.`);
    }

    const passwordHash = await bcrypt.hash(data.password, 10);
    const created = await prisma.user.create({
      data: {
        organizationId,
        roleId: role.id,
        username,
        passwordHash,
        fullName: data.fullName.trim(),
        phone: data.phone?.trim() || null,
        email: data.email?.trim() || null,
        status: 'ACTIVE',
      },
      include: { role: true },
    });

    await prisma.auditLog.create({
      data: {
        organizationId,
        userId: actorUserId,
        action: 'TẠO TÀI KHOẢN NHÂN SỰ',
        entityType: 'USER',
        entityId: String(created.id),
        metadata: JSON.stringify({ username: created.username, role: created.role.name }),
      },
    });

    return {
      id: created.id,
      username: created.username,
      fullName: created.fullName,
      phone: created.phone,
      email: created.email,
      role: created.role.name,
      status: created.status,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * Khóa / mở khóa hoặc đổi role / reset mật khẩu nhân sự.
   */
  static async updateUserStatus(
    organizationId: number,
    actorUserId: number,
    targetUserId: number,
    data: { status?: string; role?: string; newPassword?: string },
    isImpersonating = false
  ) {
    const target = await prisma.user.findFirst({
      where: { id: targetUserId, organizationId },
      include: { role: true },
    });

    if (!target) {
      throw new Error('Không tìm thấy tài khoản nhân sự.');
    }

    if (!isImpersonating && target.id === actorUserId && data.status === 'LOCKED') {
      throw new Error('Không thể tự khóa tài khoản của chính mình.');
    }

    const updateData: any = {};
    if (data.status) {
      if (data.status !== 'ACTIVE' && data.status !== 'LOCKED') {
        throw new Error('Trạng thái tài khoản chỉ chấp nhận ACTIVE hoặc LOCKED.');
      }
      updateData.status = data.status;
    }

    if (data.role) {
      const roleName = data.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
      const roleObj = await prisma.role.findUnique({ where: { name: roleName } });
      if (roleObj) updateData.roleId = roleObj.id;
    }

    if (data.newPassword) {
      if (data.newPassword.length < 6) {
        throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
      updateData.passwordHash = await bcrypt.hash(data.newPassword, 10);
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: updateData,
      include: { role: true },
    });

    await prisma.auditLog.create({
      data: {
        organizationId,
        userId: actorUserId,
        action: 'CẬP NHẬT TÀI KHOẢN NHÂN SỰ',
        entityType: 'USER',
        entityId: String(updated.id),
        metadata: JSON.stringify({ status: updated.status, role: updated.role.name }),
      },
    });

    return {
      id: updated.id,
      username: updated.username,
      fullName: updated.fullName,
      role: updated.role.name,
      status: updated.status,
    };
  }
}

export default TenantService;

