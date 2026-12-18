import { NextRequest } from 'next/server';
import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';
import { AuthError } from './RoleGuard';

export interface AuthenticatedDeviceContext {
  deviceId: number;
  deviceCode: string;
  organizationId: number;
  vehicleId: number;
  licensePlate?: string;
}

/**
 * Filter / Helper xác thực Thiết bị IoT dựa trên Header X-Device-Code và X-Device-Token.
 * Tương ứng 1:1 với com.drivelinker.common.security.DeviceAuthenticationFilter trong Java.
 */
export class DeviceAuthenticationFilter {
  // Cache xác thực thiết bị trong 60s để tránh chạy lại Prisma + bcrypt (~200-500ms) trên mỗi nhịp AI/ảnh
  private static authCache = new Map<string, { ctx: AuthenticatedDeviceContext; expiresAt: number }>();
  private static readonly AUTH_CACHE_TTL_MS = 60_000;
  private static readonly MAX_CACHE_ENTRIES = 500;

  /**
   * Xóa cache xác thực thiết bị (toàn bộ hoặc theo deviceCode) ngay khi Admin tháo/khóa/sửa thiết bị.
   */
  static invalidateCache(deviceCode?: string): void {
    if (!deviceCode) {
      this.authCache.clear();
      return;
    }
    const prefix = `${deviceCode}::`;
    for (const key of Array.from(this.authCache.keys())) {
      if (key.startsWith(prefix)) {
        this.authCache.delete(key);
      }
    }
  }

  /**
   * Xác thực thiết bị phần cứng IoT qua cặp header X-Device-Code và X-Device-Token (đối chiếu bcrypt secretHash, có cache 60s).
   */
  static async authenticate(request: NextRequest): Promise<AuthenticatedDeviceContext> {
    const deviceCode = (
      request.headers.get('x-device-code') ||
      request.headers.get('X-Device-Code') ||
      ''
    ).trim();
    const deviceToken = (
      request.headers.get('x-device-token') ||
      request.headers.get('X-Device-Token') ||
      request.headers.get('x-api-key') ||
      request.headers.get('X-Api-Key') ||
      ''
    ).trim();

    if (!deviceCode || !deviceToken) {
      throw new AuthError('Thiếu Header X-Device-Code hoặc X-Device-Token', 401);
    }

    const cacheKey = `${deviceCode}::${deviceToken}`;
    const cached = this.authCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.ctx;
    }

    const envIotSecret = (process.env.IOT_API_KEY || process.env.DEVICE_TOKEN || '').trim();
    const matchesEnvSecret = Boolean(envIotSecret && deviceToken === envIotSecret);

    let device = await prisma.device.findUnique({
      where: { deviceCode },
      include: {
        vehicle: true,
        organization: true,
      },
    });

    // Khi máy chủ Cloud AI gửi kèm đúng khóa hệ thống IOT_API_KEY cho một xe chưa gắn thiết bị riêng,
    // tự động fallback sang thiết bị ACTIVE mặc định (VD: PI-001) để Service phía sau ánh xạ đúng theo vehiclePlate
    if ((!device || device.status !== 'ACTIVE' || !device.vehicleId || !device.organizationId) && matchesEnvSecret) {
      const defaultCode = (process.env.DEFAULT_DEVICE_CODE || 'PI-001').trim();
      device =
        (await prisma.device.findFirst({
          where: {
            deviceCode: defaultCode,
            status: 'ACTIVE',
            vehicleId: { not: null },
            organizationId: { not: null },
          },
          include: { vehicle: true, organization: true },
        })) ||
        (await prisma.device.findFirst({
          where: {
            status: 'ACTIVE',
            vehicleId: { not: null },
            organizationId: { not: null },
          },
          include: { vehicle: true, organization: true },
          orderBy: { id: 'asc' },
        }));
    }

    if (!device) {
      throw new AuthError('Thiết bị IoT không tồn tại trên hệ thống.', 401);
    }

    if (device.status !== 'ACTIVE') {
      throw new AuthError('Thiết bị IoT đã bị vô hiệu hóa hoặc đang bảo trì.', 403);
    }

    if (!device.vehicleId || !device.organizationId) {
      throw new AuthError('Thiết bị IoT chưa được gán vào xe hoặc doanh nghiệp.', 403);
    }

    const isMatch = matchesEnvSecret || (await bcrypt.compare(deviceToken, device.secretHash));
    if (!isMatch) {
      throw new AuthError('Xác thực thiết bị IoT không thành công (sai Token).', 401);
    }

    const ctx: AuthenticatedDeviceContext = {
      deviceId: device.id,
      deviceCode: device.deviceCode,
      organizationId: device.organizationId,
      vehicleId: device.vehicleId,
      licensePlate: device.vehicle?.licensePlate,
    };

    if (this.authCache.size >= this.MAX_CACHE_ENTRIES) {
      this.authCache.clear();
    }
    this.authCache.set(cacheKey, { ctx, expiresAt: Date.now() + this.AUTH_CACHE_TTL_MS });
    return ctx;
  }
}

export default DeviceAuthenticationFilter;

