import { NextRequest } from 'next/server';
import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';

export interface AuthenticatedDeviceContext {
  deviceId: number;
  deviceCode: string;
  organizationId: number;
  vehicleId: number;
}

/**
 * Filter / Helper xác thực Thiết bị IoT dựa trên Header X-Device-Code và X-Device-Token.
 * Tương ứng 1:1 với com.drivelinker.common.security.DeviceAuthenticationFilter trong Java.
 */
export class DeviceAuthenticationFilter {
  // Cache xác thực thiết bị trong 60s để tránh chạy lại Prisma + bcrypt (~200-500ms) trên mỗi nhịp AI/ảnh
  private static authCache = new Map<string, { ctx: AuthenticatedDeviceContext; expiresAt: number }>();
  private static readonly AUTH_CACHE_TTL_MS = 60_000;

  static async authenticate(request: NextRequest): Promise<AuthenticatedDeviceContext> {
    const deviceCode =
      request.headers.get('x-device-code') ||
      request.headers.get('X-Device-Code') ||
      'PI-001';
    const deviceToken =
      request.headers.get('x-device-token') ||
      request.headers.get('X-Device-Token') ||
      request.headers.get('x-api-key') ||
      request.headers.get('X-Api-Key');

    if (!deviceCode || !deviceToken) {
      throw new Error('Thiếu Header X-Device-Code hoặc X-Device-Token');
    }

    const cacheKey = `${deviceCode}::${deviceToken}`;
    const cached = this.authCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.ctx;
    }

    const envIotSecret = (process.env.IOT_API_KEY || process.env.DEVICE_TOKEN || '').trim();
    const matchesEnvSecret = Boolean(envIotSecret && deviceToken === envIotSecret);

    try {
      const device = await prisma.device.findUnique({
        where: { deviceCode },
        include: {
          vehicle: true,
          organization: true,
        },
      });

      if (device && device.status === 'ACTIVE') {
        const isMatch = matchesEnvSecret || (await bcrypt.compare(deviceToken, device.secretHash));
        if (isMatch && device.vehicleId && device.organizationId) {
          const ctx: AuthenticatedDeviceContext = {
            deviceId: device.id,
            deviceCode: device.deviceCode,
            organizationId: device.organizationId,
            vehicleId: device.vehicleId,
          };
          this.authCache.set(cacheKey, { ctx, expiresAt: Date.now() + this.AUTH_CACHE_TTL_MS });
          return ctx;
        }
      }
    } catch (dbError: any) {
      console.warn('[DeviceAuth] Không thể kết nối cơ sở dữ liệu hoặc đang ở chế độ dev độc lập:', dbError.message);
    }

    // Chấp nhận khóa IOT_API_KEY / DEVICE_TOKEN cấu hình chuẩn trên môi trường Cloud (Render <-> Hugging Face)
    if (matchesEnvSecret) {
      const ctx: AuthenticatedDeviceContext = {
        deviceId: 1,
        deviceCode,
        organizationId: 1,
        vehicleId: 1,
      };
      this.authCache.set(cacheKey, { ctx, expiresAt: Date.now() + this.AUTH_CACHE_TTL_MS });
      return ctx;
    }

    // Fallback cho môi trường Edge IoT Dev / Demo (Mã mặc định PI-001, token 123456)
    if (deviceCode === 'PI-001' && deviceToken === '123456') {
      const ctx: AuthenticatedDeviceContext = {
        deviceId: 1,
        deviceCode: 'PI-001',
        organizationId: 1,
        vehicleId: 1,
      };
      this.authCache.set(cacheKey, { ctx, expiresAt: Date.now() + this.AUTH_CACHE_TTL_MS });
      return ctx;
    }

    throw new Error('Thiết bị không tồn tại hoặc xác thực không thành công');
  }
}

export default DeviceAuthenticationFilter;

