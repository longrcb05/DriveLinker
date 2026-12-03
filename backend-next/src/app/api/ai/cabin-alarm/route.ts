import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';

/**
 * POST /api/ai/cabin-alarm
 * Trung tâm điều hành (trang Theo dõi & AI) kích hoạt lệnh phát còi cabin khẩn cấp cho 1 xe/thiết bị.
 * Xác thực quyền sở hữu đa doanh nghiệp (organizationId) rồi phát lệnh vào AiLiveStateManager
 * để trang giả lập Camera (/camera) trên cùng máy hoặc máy/điện thoại khác nhận và phát còi ngay.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    RoleGuard.requireWriteAccess(user);

    const body = await request.json().catch(() => ({}));
    const rawPlate = typeof body?.plate === 'string' ? body.plate.trim().toUpperCase() : '';
    const rawDeviceCode = typeof body?.deviceCode === 'string' ? body.deviceCode.trim().toUpperCase() : '';
    const rawAlarmId = typeof body?.alarmId === 'string' ? body.alarmId.trim() : undefined;
    const rawDuration = typeof body?.durationMs === 'number' ? body.durationMs : 5000;

    if (!rawPlate && !rawDeviceCode) {
      return ApiResponse.error('Vui lòng cung cấp biển số xe (plate) hoặc mã thiết bị (deviceCode).', 400);
    }

    // Kiểm tra xe/thiết bị thực sự thuộc đúng doanh nghiệp đang đăng nhập (chống giả mạo chéo tenant)
    let resolvedPlate = rawPlate;
    let resolvedDeviceCode = rawDeviceCode;

    if (rawDeviceCode) {
      const dev = await prisma.device.findFirst({
        where: {
          organizationId: user.organizationId,
          deviceCode: rawDeviceCode,
        },
        include: {
          vehicle: { select: { licensePlate: true } },
        },
      });
      if (dev) {
        resolvedDeviceCode = dev.deviceCode;
        if (!resolvedPlate && dev.vehicle?.licensePlate) {
          resolvedPlate = dev.vehicle.licensePlate.trim().toUpperCase();
        }
      }
    }

    if (rawPlate) {
      const vehicle = await prisma.vehicle.findFirst({
        where: {
          organizationId: user.organizationId,
          licensePlate: { equals: rawPlate, mode: 'insensitive' },
        },
        include: {
          devices: {
            select: { deviceCode: true },
            orderBy: { id: 'asc' },
            take: 1,
          },
        },
      });
      if (!vehicle && !rawDeviceCode) {
        return ApiResponse.error('Không tìm thấy phương tiện thuộc doanh nghiệp của bạn.', 404);
      }
      if (vehicle) {
        resolvedPlate = vehicle.licensePlate.trim().toUpperCase();
        if (!resolvedDeviceCode && vehicle.devices[0]?.deviceCode) {
          resolvedDeviceCode = vehicle.devices[0].deviceCode.trim().toUpperCase();
        }
      }
    }

    const command = AiLiveStateManager.triggerCabinAlarm({
      alarmId: rawAlarmId,
      organizationId: user.organizationId,
      deviceCode: resolvedDeviceCode,
      vehiclePlate: resolvedPlate,
      triggeredBy: user.role || 'Trung tâm điều hành',
      durationMs: rawDuration,
    });

    return ApiResponse.success(command, 'Đã gửi lệnh phát còi cabin khẩn cấp thành công.');
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể gửi lệnh phát còi cabin khẩn cấp.');
  }
}

/**
 * GET /api/ai/cabin-alarm?plate=...&deviceCode=...&after=...
 * Trang Camera giả lập (/camera) kiểm tra định kỳ lệnh phát còi khẩn cấp từ trung tâm điều hành.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const { searchParams } = new URL(request.url);
    const plate = (searchParams.get('plate') || '').trim().toUpperCase();
    const deviceCode = (searchParams.get('deviceCode') || '').trim().toUpperCase();
    const afterRaw = Number(searchParams.get('after') || '0');
    const afterTimestamp = Number.isFinite(afterRaw) && afterRaw > 0 ? afterRaw : 0;

    if (!plate && !deviceCode) {
      return ApiResponse.success({ active: false, alarm: null });
    }

    const alarm = AiLiveStateManager.getActiveCabinAlarm(user.organizationId, {
      deviceCode: deviceCode || undefined,
      vehiclePlate: plate || undefined,
      afterTimestamp,
    });

    return ApiResponse.success({
      active: Boolean(alarm),
      alarm,
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Không thể kiểm tra lệnh còi cabin khẩn cấp.');
  }
}
