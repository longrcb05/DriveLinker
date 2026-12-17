import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { ConflictError } from '@/common/errors/ApiErrorHandler';

export class TenantService {
  /**
   * Đổi mã công ty (Company Code) của doanh nghiệp.
   */
  static async updateCompanyCode(
    organizationId: number,
    newCode: string,
    userId: number,
    actorMeta?: { isImpersonating?: boolean; coreAdminId?: number }
  ) {
    const formattedCode = newCode.trim().toUpperCase();

    if (!/^[A-Z0-9_-]{4,32}$/.test(formattedCode)) {
      throw new Error('Mã doanh nghiệp phải từ 4-32 ký tự (chữ in hoa, số, _, -).');
    }

    const existing = await prisma.organization.findUnique({
      where: { companyCode: formattedCode },
    });

    if (existing && existing.id !== organizationId) {
      throw new ConflictError(`Mã doanh nghiệp "${formattedCode}" đã được sử dụng bởi công ty khác.`);
    }

    const updatedOrg = await prisma.organization.update({
      where: { id: organizationId },
      data: { companyCode: formattedCode },
    });

    const isImpersonating = Boolean(actorMeta?.isImpersonating) || userId <= 0;

    // Ghi nhật ký hệ thống (Audit Log)
    await prisma.auditLog.create({
      data: {
        organizationId,
        userId: isImpersonating ? null : userId,
        action: 'ĐỔI MÃ CÔNG TY',
        entityType: 'ORGANIZATION',
        entityId: String(organizationId),
        metadata: JSON.stringify({
          newCode: formattedCode,
          ...(actorMeta?.coreAdminId ? { coreAdminId: actorMeta.coreAdminId } : {}),
        }),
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
      take: 200,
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
  static async updateDeviceStatus(
    deviceId: number,
    status: string,
    organizationId: number,
    userId: number,
    actorMeta?: { isImpersonating?: boolean; coreAdminId?: number }
  ) {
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

    const isImpersonating = Boolean(actorMeta?.isImpersonating) || userId <= 0;

    // Ghi Audit Log
    await prisma.auditLog.create({
      data: {
        organizationId,
        userId: isImpersonating ? null : userId,
        action: status === 'APPROVED' ? 'PHÊ DUYỆT THIẾT BỊ' : 'KHÓA THIẾT BỊ',
        entityType: 'USER_ACCESS_DEVICE',
        entityId: String(deviceId),
        metadata: JSON.stringify({
          deviceName: updated.deviceName,
          newStatus: status,
          ...(actorMeta?.coreAdminId ? { coreAdminId: actorMeta.coreAdminId } : {}),
        }),
      },
    });

    return {
      id: Number(updated.id),
      status: updated.status,
      deviceName: updated.deviceName,
    };
  }

  /**
   * Ghi nhận lịch sử truy cập hạng mục / thao tác trong ứng dụng của tài khoản doanh nghiệp.
   * Có chống trùng lặp trong 15 giây nếu cùng 1 tài khoản mở lại đúng 1 hạng mục.
   */
  static async recordModuleAccess(
    organizationId: number,
    userId: number,
    payload: {
      moduleKey: string;
      moduleLabel: string;
      path: string;
      action?: string;
      detail?: string;
      actorRole?: string;
    }
  ) {
    const cleanKey = String(payload.moduleKey || 'APP_MODULE').trim().toUpperCase().slice(0, 60);
    const cleanLabel = String(payload.moduleLabel || cleanKey).trim().slice(0, 120);
    const cleanPath = String(payload.path || '/').trim().slice(0, 100);
    const cleanAction = String(payload.action || 'ACCESS_MODULE').trim().slice(0, 100);
    const cleanDetail = payload.detail ? String(payload.detail).trim().slice(0, 200) : undefined;
    const effectiveUserId = userId > 0 ? userId : null;

    // Chống spam khi reload/polling trong vòng 15 giây cho đúng cùng user + đường dẫn
    const dedupeWindow = new Date(Date.now() - 15 * 1000);
    const recentSame = await prisma.auditLog.findFirst({
      where: {
        organizationId,
        userId: effectiveUserId,
        action: cleanAction,
        entityType: cleanKey,
        entityId: cleanPath,
        createdAt: { gte: dedupeWindow },
      },
      select: { id: true, createdAt: true },
    });
    if (recentSame) {
      return { id: Number(recentSame.id), deduplicated: true, createdAt: recentSame.createdAt };
    }

    const created = await prisma.auditLog.create({
      data: {
        organizationId,
        userId: effectiveUserId,
        action: cleanAction,
        entityType: cleanKey,
        entityId: cleanPath,
        metadata: JSON.stringify({
          moduleKey: cleanKey,
          moduleLabel: cleanLabel,
          path: cleanPath,
          ...(cleanDetail ? { detail: cleanDetail } : {}),
          ...(payload.actorRole ? { actorRole: payload.actorRole } : {}),
        }),
      },
    });

    return { id: Number(created.id), deduplicated: false, createdAt: created.createdAt };
  }

  /**
   * Lấy danh sách lịch sử truy cập hạng mục & nhật ký thao tác của doanh nghiệp (kèm họ tên + username thực tế).
   */
  static async getAuditLogs(organizationId: number) {
    const logs = await prisma.auditLog.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 120,
    });

    const userIds = Array.from(
      new Set(logs.map((l) => l.userId).filter((id): id is number => typeof id === 'number' && id > 0))
    );
    const users =
      userIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              username: true,
              fullName: true,
              role: { select: { name: true } },
            },
          })
        : [];
    const userMap = new Map(users.map((u) => [u.id, u]));

    return logs.map((log) => {
      const actor = log.userId ? userMap.get(log.userId) : undefined;
      return {
        id: Number(log.id),
        organizationId: log.organizationId,
        userId: log.userId,
        userFullName: actor?.fullName || null,
        username: actor?.username || null,
        userRole: actor?.role?.name || null,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        metadata: log.metadata,
        createdAt: log.createdAt,
      };
    });
  }

  /**
   * Lấy danh sách tài khoản nhân sự trong công ty.
   */
  static async getUsers(organizationId: number) {
    const users = await prisma.user.findMany({
      where: { organizationId },
      include: { role: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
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
   * Tạo tài khoản nhân sự mới cho công ty (ADMIN / MANAGER / STAFF).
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
    },
    actorRole?: string,
    isImpersonating = false,
    coreAdminId?: number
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

    const rawTargetRole = String(data.role || 'STAFF').toUpperCase();
    const isActorManager = actorRole === 'MANAGER' || actorRole === 'TENANT_MANAGER';
    let targetRoleName: 'ADMIN' | 'MANAGER' | 'STAFF' = 'STAFF';
    if (rawTargetRole === 'ADMIN' || rawTargetRole === 'TENANT_ADMIN') {
      if (!isImpersonating) {
        throw new Error(
          isActorManager
            ? 'Tài khoản Manage không có quyền tạo tài khoản Admin.'
            : 'Mỗi công ty chỉ được phép có 1 tài khoản Admin duy nhất.'
        );
      }
      targetRoleName = 'ADMIN';
    } else if (rawTargetRole === 'MANAGER' || rawTargetRole === 'TENANT_MANAGER' || rawTargetRole === 'MANAGE') {
      targetRoleName = 'MANAGER';
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    const created = await prisma.$transaction(async (tx) => {
      if (targetRoleName === 'ADMIN') {
        const existingAdminCount = await tx.user.count({
          where: {
            organizationId,
            role: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
          },
        });
        if (existingAdminCount > 0) {
          throw new ConflictError('Mỗi công ty chỉ được phép có 1 tài khoản Admin duy nhất.');
        }
      }

      let role = await tx.role.findUnique({ where: { name: targetRoleName } });
      if (!role && targetRoleName === 'MANAGER') {
        role = await tx.role.create({
          data: { name: 'MANAGER' },
        });
      }
      if (!role) {
        throw new Error(`Không tìm thấy vai trò ${targetRoleName} trong hệ thống.`);
      }

      const existing = await tx.user.findUnique({
        where: {
          uq_users_org_username: {
            organizationId,
            username,
          },
        },
      });
      if (existing) {
        throw new ConflictError(`Tài khoản "${username}" đã tồn tại trong công ty.`);
      }

      const newUser = await tx.user.create({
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

      await tx.auditLog.create({
        data: {
          organizationId,
          userId: isImpersonating || actorUserId <= 0 ? null : actorUserId,
          action: 'TẠO TÀI KHOẢN NHÂN SỰ',
          entityType: 'USER',
          entityId: String(newUser.id),
          metadata: JSON.stringify({
            username: newUser.username,
            role: newUser.role.name,
            ...(coreAdminId ? { coreAdminId } : {}),
          }),
        },
      });

      return newUser;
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
   * Quy tắc bảo vệ: Tài khoản Manage (MANAGER) KHÔNG ĐƯỢC PHÉP khóa hoặc chỉnh sửa tài khoản Admin,
   * và không được phép nâng thêm Admin thứ 2 hoặc khóa/hạ cấp Admin duy nhất.
   */
  static async updateUserStatus(
    organizationId: number,
    actorUserId: number,
    targetUserId: number,
    data: { status?: string; role?: string; newPassword?: string },
    actorRole?: string,
    isImpersonating = false,
    coreAdminId?: number
  ) {
    if (!isImpersonating && targetUserId === actorUserId && data.status === 'LOCKED') {
      throw new Error('Không thể tự khóa tài khoản của chính mình.');
    }

    if (data.status && data.status !== 'ACTIVE' && data.status !== 'LOCKED') {
      throw new Error('Trạng thái tài khoản chỉ chấp nhận ACTIVE hoặc LOCKED.');
    }

    if (data.newPassword && data.newPassword.length < 6) {
      throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findFirst({
        where: { id: targetUserId, organizationId },
        include: { role: true },
      });

      if (!target) {
        throw new Error('Không tìm thấy tài khoản nhân sự.');
      }

      const isActorManager = actorRole === 'MANAGER' || actorRole === 'TENANT_MANAGER';
      const isTargetAdmin = target.role?.name === 'ADMIN' || target.role?.name === 'TENANT_ADMIN';
      if (isActorManager && isTargetAdmin) {
        throw new Error('Tài khoản Manage không có quyền khóa hoặc chỉnh sửa tài khoản Admin.');
      }

      const updateData: any = {};
      if (data.status) {
        if (data.status === 'LOCKED' && isTargetAdmin && target.status === 'ACTIVE') {
          const activeAdmins = await tx.user.count({
            where: {
              organizationId,
              status: 'ACTIVE',
              role: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
            },
          });
          if (activeAdmins <= 1) {
            throw new ConflictError('Không thể khóa tài khoản Admin duy nhất đang hoạt động của công ty.');
          }
        }
        updateData.status = data.status;
      }

      if (data.role) {
        const rawRole = String(data.role).toUpperCase();
        const roleName =
          rawRole === 'ADMIN' || rawRole === 'TENANT_ADMIN'
            ? 'ADMIN'
            : rawRole === 'MANAGER' || rawRole === 'TENANT_MANAGER' || rawRole === 'MANAGE'
              ? 'MANAGER'
              : 'STAFF';
        if (isActorManager && roleName === 'ADMIN') {
          throw new Error('Tài khoản Manage không có quyền nâng vai trò lên Admin.');
        }
        if (roleName === 'ADMIN' && !isTargetAdmin) {
          const existingAdmins = await tx.user.count({
            where: {
              organizationId,
              id: { not: target.id },
              role: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
            },
          });
          if (existingAdmins > 0) {
            throw new ConflictError('Mỗi công ty chỉ được phép có 1 tài khoản Admin duy nhất.');
          }
        }
        if (isTargetAdmin && roleName !== 'ADMIN') {
          const totalAdmins = await tx.user.count({
            where: {
              organizationId,
              role: { name: { in: ['ADMIN', 'TENANT_ADMIN'] } },
            },
          });
          if (totalAdmins <= 1) {
            throw new ConflictError('Không thể hạ vai trò của tài khoản Admin duy nhất trong công ty.');
          }
        }
        const roleObj = await tx.role.findUnique({ where: { name: roleName } });
        if (roleObj) updateData.roleId = roleObj.id;
      }

      if (data.newPassword) {
        updateData.passwordHash = await bcrypt.hash(data.newPassword, 10);
      }

      const saved = await tx.user.update({
        where: { id: target.id },
        data: updateData,
        include: { role: true },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          userId: isImpersonating || actorUserId <= 0 ? null : actorUserId,
          action: 'CẬP NHẬT TÀI KHOẢN NHÂN SỰ',
          entityType: 'USER',
          entityId: String(saved.id),
          metadata: JSON.stringify({
            status: saved.status,
            role: saved.role.name,
            ...(coreAdminId ? { coreAdminId } : {}),
          }),
        },
      });

      return saved;
    });

    return {
      id: updated.id,
      username: updated.username,
      fullName: updated.fullName,
      role: updated.role.name,
      status: updated.status,
    };
  }

  /**
   * Xem chi tiết và chỉnh sửa hồ sơ tài khoản Staff / Manager (CHỈ ADMIN doanh nghiệp hoặc Core Admin Impersonate).
   * Manager tuyệt đối không được phép gọi thao tác này.
   */
  static async updateUserProfile(
    organizationId: number,
    actorUserId: number,
    targetUserId: number,
    data: {
      fullName?: string;
      email?: string | null;
      phone?: string | null;
      role?: string;
      status?: string;
      newPassword?: string;
    },
    actorRole?: string,
    isImpersonating = false,
    coreAdminId?: number
  ) {
    const normalizedActorRole = String(actorRole || '').toUpperCase();
    const isStrictAdmin =
      isImpersonating ||
      normalizedActorRole === 'ADMIN' ||
      normalizedActorRole === 'TENANT_ADMIN';

    if (!isStrictAdmin) {
      throw new Error('Chỉ tài khoản Admin của doanh nghiệp mới có quyền chỉnh sửa chi tiết tài khoản nhân sự.');
    }

    if (data.fullName !== undefined) {
      const trimmedName = data.fullName.trim();
      if (trimmedName.length < 2 || trimmedName.length > 100) {
        throw new Error('Họ và tên phải từ 2 đến 100 ký tự.');
      }
    }

    if (data.email !== undefined && data.email !== null && data.email.trim() !== '') {
      const trimmedEmail = data.email.trim();
      if (trimmedEmail.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        throw new Error('Địa chỉ email không hợp lệ.');
      }
    }

    if (data.phone !== undefined && data.phone !== null && data.phone.trim() !== '') {
      const trimmedPhone = data.phone.trim();
      if (!/^0\d{9}$/.test(trimmedPhone)) {
        throw new Error('Số điện thoại phải gồm 10 chữ số và bắt đầu bằng số 0.');
      }
    }

    if (data.newPassword !== undefined && data.newPassword !== '') {
      if (data.newPassword.length < 6) {
        throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      }
    }

    if (data.status && data.status !== 'ACTIVE' && data.status !== 'LOCKED') {
      throw new Error('Trạng thái tài khoản chỉ chấp nhận ACTIVE hoặc LOCKED.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findFirst({
        where: { id: targetUserId, organizationId },
        include: { role: true },
      });

      if (!target) {
        throw new Error('Không tìm thấy tài khoản nhân sự.');
      }

      const isTargetAdmin =
        target.role?.name === 'ADMIN' || target.role?.name === 'TENANT_ADMIN';
      if (isTargetAdmin && !isImpersonating) {
        throw new Error('Không thể chỉnh sửa tài khoản Admin tại mục quản lý Staff/Manager.');
      }

      const updateData: Record<string, unknown> = {};
      if (data.fullName !== undefined) {
        updateData.fullName = data.fullName.trim();
      }
      if (data.email !== undefined) {
        updateData.email = data.email && data.email.trim() ? data.email.trim().toLowerCase() : null;
      }
      if (data.phone !== undefined) {
        updateData.phone = data.phone && data.phone.trim() ? data.phone.trim() : null;
      }
      if (data.status) {
        updateData.status = data.status;
      }
      if (data.role) {
        const rawRole = String(data.role).toUpperCase();
        const roleName =
          rawRole === 'MANAGER' || rawRole === 'TENANT_MANAGER' || rawRole === 'MANAGE'
            ? 'MANAGER'
            : rawRole === 'STAFF' || rawRole === 'TENANT_STAFF'
              ? 'STAFF'
              : null;
        if (!roleName) {
          throw new Error('Chỉ được phân quyền Nhân viên (STAFF) hoặc Quản lý (MANAGER).');
        }
        let roleObj = await tx.role.findUnique({ where: { name: roleName } });
        if (!roleObj && roleName === 'MANAGER') {
          roleObj = await tx.role.create({ data: { name: 'MANAGER' } });
        }
        if (roleObj) {
          updateData.roleId = roleObj.id;
        }
      }
      if (data.newPassword && data.newPassword.length >= 6) {
        updateData.passwordHash = await bcrypt.hash(data.newPassword, 10);
      }

      const saved = await tx.user.update({
        where: { id: target.id },
        data: updateData,
        include: { role: true },
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          userId: isImpersonating || actorUserId <= 0 ? null : actorUserId,
          action: 'CẬP NHẬT CHI TIẾT TÀI KHOẢN',
          entityType: 'USER',
          entityId: String(saved.id),
          metadata: JSON.stringify({
            username: saved.username,
            fullName: saved.fullName,
            role: saved.role.name,
            status: saved.status,
            passwordReset: Boolean(data.newPassword),
            ...(coreAdminId ? { coreAdminId } : {}),
          }),
        },
      });

      return saved;
    });

    return {
      id: updated.id,
      username: updated.username,
      fullName: updated.fullName,
      phone: updated.phone,
      email: updated.email,
      role: updated.role.name,
      status: updated.status,
      createdAt: updated.createdAt.toISOString(),
    };
  }
}

export default TenantService;

