import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * GET /api/vehicles/devices
 * Trả về danh sách thiết bị phần cứng (Camera AI / GPS) thuộc đúng doanh nghiệp đang đăng nhập
 * (FE-H4: thay thế việc FleetManagement gọi /core/devices hoặc fallback DEFAULT_ADMIN_DEVICES).
 */
export async function GET(request: NextRequest) {
  try {
    const userPayload = await RoleGuard.requireAuth(request);

    const devices = await prisma.device.findMany({
      where: { organizationId: userPayload.organizationId },
      include: {
        vehicle: { select: { id: true, licensePlate: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = devices.map((d) => ({
      id: d.id,
      deviceCode: d.deviceCode,
      deviceType: d.deviceType,
      imei: d.imei || '',
      serialNumber: d.serialNumber || d.deviceCode,
      inventoryStatus: d.inventoryStatus,
      status: d.status,
      organizationId: d.organizationId,
      vehicleId: d.vehicleId,
      licensePlate: d.vehicle?.licensePlate || '',
      lastSeenAt: d.lastSeenAt?.toISOString() || null,
    }));

    return ApiResponse.success(data);
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải danh sách thiết bị của doanh nghiệp.');
  }
}
