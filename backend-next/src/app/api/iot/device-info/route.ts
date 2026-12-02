import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import prisma from '@/lib/prisma';

/**
 * GET /api/iot/device-info
 * Trả về thông tin thiết bị & biển số xe thực tế đang gắn với thiết bị Edge AI
 * để loại bỏ hardcode biển số trong DriverLinkerAI/config.py (AI-H1).
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await DeviceAuthenticationFilter.authenticate(request);

    let licensePlate: string | null = null;
    let companyCode: string | null = null;
    let vehicleId: number | null = ctx.vehicleId || null;

    try {
      const device = await prisma.device.findUnique({
        where: { deviceCode: ctx.deviceCode },
        include: {
          vehicle: { select: { id: true, licensePlate: true } },
          organization: { select: { id: true, companyCode: true, name: true } },
        },
      });

      if (device) {
        vehicleId = device.vehicleId ?? vehicleId;
        licensePlate = device.vehicle?.licensePlate ?? null;
        companyCode = device.organization?.companyCode ?? null;
      }

      if (!licensePlate && vehicleId) {
        const vehicle = await prisma.vehicle.findUnique({
          where: { id: vehicleId },
          select: { licensePlate: true },
        });
        licensePlate = vehicle?.licensePlate ?? null;
      }
    } catch (dbErr) {
      console.warn('[IoT DeviceInfo] DB lookup warning:', dbErr);
    }

    return ApiResponse.success({
      deviceId: ctx.deviceId,
      deviceCode: ctx.deviceCode,
      organizationId: ctx.organizationId,
      companyCode,
      vehicleId,
      licensePlate,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Lỗi xác thực thiết bị IoT.';
    const statusCode =
      message.includes('Header') || message.includes('Token') || message.includes('xác thực')
        ? 401
        : 400;
    return ApiResponse.error(message, statusCode);
  }
}
