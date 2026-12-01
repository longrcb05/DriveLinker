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
  static async authenticate(request: NextRequest): Promise<AuthenticatedDeviceContext> {
    const deviceCode = request.headers.get('x-device-code') || request.headers.get('X-Device-Code');
    const deviceToken = request.headers.get('x-device-token') || request.headers.get('X-Device-Token');

    if (!deviceCode || !deviceToken) {
      throw new Error('Thiếu Header X-Device-Code hoặc X-Device-Token');
    }

    try {
      const device = await prisma.device.findUnique({
        where: { deviceCode },
        include: {
          vehicle: true,
          organization: true,
        },
      });

      if (device && device.status === 'ACTIVE') {
        const isMatch = await bcrypt.compare(deviceToken, device.secretHash);
        if (isMatch && device.vehicleId && device.organizationId) {
          return {
            deviceId: device.id,
            deviceCode: device.deviceCode,
            organizationId: device.organizationId,
            vehicleId: device.vehicleId,
          };
        }
      }
    } catch (dbError: any) {
      console.warn('[DeviceAuth] Không thể kết nối cơ sở dữ liệu hoặc đang ở chế độ dev độc lập:', dbError.message);
    }

    // Fallback cho môi trường Edge IoT Dev / Demo (Mã mặc định PI-001, token 123456)
    if (deviceCode === 'PI-001' && deviceToken === '123456') {
      return {
        deviceId: 1,
        deviceCode: 'PI-001',
        organizationId: 1,
        vehicleId: 1,
      };
    }

    throw new Error('Thiết bị không tồn tại hoặc xác thực không thành công');
  }
}

export default DeviceAuthenticationFilter;

