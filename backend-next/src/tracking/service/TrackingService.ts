import prisma from '@/lib/prisma';
import { AppError } from '@/common/errors/ApiErrorHandler';
import { resolveOrCreateMonitoringSession } from '@/monitoring/service/MonitoringSessionHelper';
import { haversineDistanceKm, isValidGpsCoord } from '@/common/geo/ReverseGeocodeService';

export type VehicleGpsStatus = 'VALID' | 'STALE' | 'NO_GPS' | 'INVALID';

const GPS_STALE_THRESHOLD_MS = 15 * 60 * 1000; // 15 phút không có tín hiệu GPS mới -> STALE

function classifyVehicleGps(
  rawLat: number | null | undefined,
  rawLng: number | null | undefined,
  lastSeenAt: Date | null | undefined,
  nowMs: number
): {
  latitude: number | null;
  longitude: number | null;
  gpsStatus: VehicleGpsStatus;
  gpsAgeSeconds: number | null;
} {
  if (rawLat === null || rawLat === undefined || rawLng === null || rawLng === undefined) {
    return { latitude: null, longitude: null, gpsStatus: 'NO_GPS', gpsAgeSeconds: null };
  }

  const lat = Number(rawLat);
  const lng = Number(rawLng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { latitude: null, longitude: null, gpsStatus: 'INVALID', gpsAgeSeconds: null };
  }

  if (lat === 0 && lng === 0) {
    return { latitude: null, longitude: null, gpsStatus: 'NO_GPS', gpsAgeSeconds: null };
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { latitude: null, longitude: null, gpsStatus: 'INVALID', gpsAgeSeconds: null };
  }

  if (!lastSeenAt || Number.isNaN(lastSeenAt.getTime())) {
    return { latitude: lat, longitude: lng, gpsStatus: 'STALE', gpsAgeSeconds: null };
  }

  const ageMs = Math.max(0, nowMs - lastSeenAt.getTime());
  const gpsAgeSeconds = Math.floor(ageMs / 1000);
  const gpsStatus: VehicleGpsStatus = ageMs <= GPS_STALE_THRESHOLD_MS ? 'VALID' : 'STALE';

  return { latitude: lat, longitude: lng, gpsStatus, gpsAgeSeconds };
}

export class TrackingService {
  /**
   * Tính toán các chỉ số vận hành Live Tracking (KPIs).
   */
  static async getKpi(organizationId: number) {
    const vehicles = await prisma.vehicle.findMany({
      where: { organizationId },
      select: {
        id: true,
        movementStatus: true,
        status: true,
        lastSeenAt: true,
        lastSpeed: true,
      },
    });

    const now = new Date();
    const tenMinutesAgo = new Date(now.getTime() - 10 * 60 * 1000);

    let rollingCount = 0;
    let stoppedCount = 0;
    let parkedCount = 0;
    let offlineCount = 0;

    for (const v of vehicles) {
      const isOnline = v.lastSeenAt && v.lastSeenAt >= tenMinutesAgo;
      if (!isOnline) {
        offlineCount++;
      } else if (v.movementStatus === 'MOVING' || (v.lastSpeed && v.lastSpeed > 0)) {
        rollingCount++;
      } else if (v.movementStatus === 'STOPPED') {
        stoppedCount++;
      } else {
        parkedCount++;
      }
    }

    const activeAlertsCount = await prisma.alert.count({
      where: {
        organizationId,
        resolutionStatus: { in: ['NEW', 'IN_PROGRESS'] },
        alertType: { notIn: ['SPEEDING', 'OVERSPEED'] },
      },
    });

    return {
      totalVehicles: vehicles.length,
      rollingCount,
      stoppedCount,
      parkedCount,
      offlineCount,
      activeAlertsCount,
    };
  }

  /**
   * Lấy vị trí thời gian thực và thông tin chi tiết các phương tiện (nguồn chuẩn duy nhất cho cả Overview & LiveTracking).
   * - Không gán tọa độ mặc định/giả lập khi xe chưa có GPS hoặc tọa độ không hợp lệ.
   * - Phân loại rõ trạng thái GPS: VALID (hợp lệ & mới), STALE (cũ > 15 phút), NO_GPS (chưa có/mất GPS), INVALID (sai miền tọa độ).
   */
  static async getPositions(organizationId: number) {
    const nowMs = Date.now();
    const vehicles = await prisma.vehicle.findMany({
      where: { organizationId },
      include: {
        devices: {
          select: {
            id: true,
            deviceCode: true,
            status: true,
            deviceType: true,
          },
        },
        rentalContracts: {
          where: {
            status: 'ACTIVE',
          },
          include: {
            customer: {
              select: {
                id: true,
                fullName: true,
                phone: true,
              },
            },
          },
          take: 1,
        },
      },
      orderBy: { licensePlate: 'asc' },
    });

    return vehicles.map((v) => {
      const activeContract = v.rentalContracts[0] || null;
      const primaryDevice = v.devices[0] || null;
      const gps = classifyVehicleGps(v.lastLatitude, v.lastLongitude, v.lastSeenAt, nowMs);

      return {
        id: v.id,
        plateNumber: v.licensePlate,
        model: v.model || 'N/A',
        make: v.brand || 'N/A',
        vehicleType: v.vehicleType || 'Car',
        // Tài xế phụ trách phương tiện lấy chuẩn từ bảng vehicles (Fleet Management), tách biệt hoàn toàn với khách thuê hợp đồng
        driverName: v.driverName && v.driverName.trim() ? v.driverName.trim() : null,
        driverPhone: v.driverPhone && v.driverPhone.trim() ? v.driverPhone.trim() : null,
        status: v.status,
        movementStatus: v.movementStatus || 'STOPPED',
        latitude: gps.latitude,
        longitude: gps.longitude,
        gpsStatus: gps.gpsStatus,
        gpsAgeSeconds: gps.gpsAgeSeconds,
        speed: v.lastSpeed ? Number(v.lastSpeed) : 0,
        lastSeenAt: v.lastSeenAt ? v.lastSeenAt.toISOString() : null,
        device: primaryDevice
          ? {
              id: primaryDevice.id,
              serialNumber: primaryDevice.deviceCode,
              status: primaryDevice.status,
              model: primaryDevice.deviceType,
            }
          : null,
        currentContract: activeContract
          ? {
              contractId: activeContract.id,
              contractNumber: `HD-${activeContract.id}`,
              customerName: activeContract.customer?.fullName || 'Khách vãng lai',
              customerPhone: activeContract.customer?.phone || 'N/A',
              startTime: activeContract.startTime.toISOString(),
              endTime: activeContract.endTime.toISOString(),
            }
          : null,
      };
    });
  }

  /**
   * Cập nhật tọa độ GPS trực tiếp từ giao diện Camera giả lập (/camera) đã xác thực JWT
   * cho đúng phương tiện thuộc doanh nghiệp hiện tại (hỗ trợ mọi xe & mọi tenant).
   */
  static async updateVehicleCameraGps(
    organizationId: number,
    payload: {
      vehiclePlate?: string;
      latitude: number;
      longitude: number;
      accuracy?: number;
      sourcePlatform?: 'MOBILE' | 'DESKTOP';
      speed?: number;
      movementStatus?: 'MOVING' | 'STOPPED' | 'PARKED';
      recordedAt?: string;
    }
  ) {
    const lat = Number(payload?.latitude);
    const lng = Number(payload?.longitude);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      (lat === 0 && lng === 0) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      throw new AppError('Tọa độ GPS không hợp lệ.', 400);
    }

    const requestedPlate = String(payload?.vehiclePlate || '').trim();
    const normalizedReq = requestedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const orgVehicles = await prisma.vehicle.findMany({
      where: { organizationId },
      orderBy: { id: 'asc' },
    });

    const vehicle = normalizedReq
      ? orgVehicles.find(
          (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedReq
        )
      : undefined;

    if (!vehicle) {
      throw new AppError('Không tìm thấy phương tiện khớp biển số thuộc doanh nghiệp.', 404);
    }

    const recordedAt = payload.recordedAt ? new Date(payload.recordedAt) : new Date();
    const validRecordedAt = Number.isNaN(recordedAt.getTime()) ? new Date() : recordedAt;

    // Lọc sai số GPS thích ứng 2 hệ (Điện thoại & Laptop/PC):
    // - Chặn tuyệt đối định vị IP/trạm BTS sai số xa (> 1.500m).
    // - Điện thoại: chấp nhận tầng khởi tạo <= 500m khi chưa có tọa độ tươi (< 5 phút); sau khi đã có GPS tươi thì chỉ nhận <= 100m.
    // - Laptop/PC (Windows Location / Wi-Fi): chấp nhận <= 1.500m (vẫn chặn IP lệch tỉnh/thành phố).
    const rawAccuracy =
      typeof payload.accuracy === 'number' && Number.isFinite(payload.accuracy) && payload.accuracy >= 0
        ? payload.accuracy
        : undefined;
    const isMobilePlatform = payload.sourcePlatform === 'MOBILE';
    const hasFreshValidFix =
      isValidGpsCoord(vehicle.lastLatitude, vehicle.lastLongitude) &&
      Boolean(vehicle.lastSeenAt) &&
      validRecordedAt.getTime() - (vehicle.lastSeenAt as Date).getTime() <= 5 * 60 * 1000;

    const maxAcceptableAccuracyM = isMobilePlatform
      ? hasFreshValidFix
        ? 100
        : 500
      : 1500;

    if (rawAccuracy !== undefined && rawAccuracy > maxAcceptableAccuracyM) {
      return {
        vehicleId: vehicle.id,
        plateNumber: vehicle.licensePlate,
        latitude: vehicle.lastLatitude ?? lat,
        longitude: vehicle.lastLongitude ?? lng,
        speed: vehicle.lastSpeed ? Number(vehicle.lastSpeed) : 0,
        movementStatus: vehicle.movementStatus || 'STOPPED',
        lastSeenAt: vehicle.lastSeenAt?.toISOString() ?? validRecordedAt.toISOString(),
        gpsStatus: (isValidGpsCoord(vehicle.lastLatitude, vehicle.lastLongitude) ? 'VALID' : 'NO_GPS') as VehicleGpsStatus,
        ignoredReason: 'LOW_ACCURACY',
      };
    }

    // Chặn điểm nhảy tọa độ bất thường (teleport > 1km với vận tốc suy luận > 250km/h trong < 60s khi độ chính xác kém),
    // không chặn nhầm quá trình hội tụ bình thường 150–400m từ định vị Wi-Fi sang GPS vệ tinh.
    if (
      isValidGpsCoord(vehicle.lastLatitude, vehicle.lastLongitude) &&
      vehicle.lastSeenAt &&
      validRecordedAt.getTime() > vehicle.lastSeenAt.getTime()
    ) {
      const elapsedSec = (validRecordedAt.getTime() - vehicle.lastSeenAt.getTime()) / 1000;
      if (elapsedSec > 0 && elapsedSec <= 60) {
        const jumpKm = haversineDistanceKm(
          vehicle.lastLatitude as number,
          vehicle.lastLongitude as number,
          lat,
          lng
        );
        const impliedKmh = jumpKm / (elapsedSec / 3600);
        const isHighPrecisionSatellite = rawAccuracy !== undefined && rawAccuracy <= 35;
        if (jumpKm > 1.0 && impliedKmh > 250 && !isHighPrecisionSatellite) {
          return {
            vehicleId: vehicle.id,
            plateNumber: vehicle.licensePlate,
            latitude: vehicle.lastLatitude as number,
            longitude: vehicle.lastLongitude as number,
            speed: vehicle.lastSpeed ? Number(vehicle.lastSpeed) : 0,
            movementStatus: vehicle.movementStatus || 'MOVING',
            lastSeenAt: vehicle.lastSeenAt.toISOString(),
            gpsStatus: 'VALID' as VehicleGpsStatus,
            ignoredReason: 'GPS_JUMP_SPIKE',
          };
        }
      }
    }

    // Tính tốc độ thực tế (km/h): ưu tiên payload.speed, nếu không có thì suy luận từ quãng đường di chuyển
    let resolvedSpeed = 0;
    if (typeof payload.speed === 'number' && Number.isFinite(payload.speed) && payload.speed >= 0) {
      resolvedSpeed = Math.min(200, Math.round(payload.speed * 10) / 10);
    } else if (
      isValidGpsCoord(vehicle.lastLatitude, vehicle.lastLongitude) &&
      vehicle.lastSeenAt
    ) {
      const elapsedHours = (validRecordedAt.getTime() - vehicle.lastSeenAt.getTime()) / (1000 * 60 * 60);
      if (elapsedHours > 0.0002 && elapsedHours <= 0.5) {
        const distKm = haversineDistanceKm(
          vehicle.lastLatitude as number,
          vehicle.lastLongitude as number,
          lat,
          lng
        );
        const computed = distKm / elapsedHours;
        if (Number.isFinite(computed) && computed >= 1 && computed <= 160) {
          resolvedSpeed = Math.round(computed * 10) / 10;
        }
      }
    }

    const nextMovement =
      payload.movementStatus || (resolvedSpeed >= 3 ? 'MOVING' : vehicle.movementStatus || 'MOVING');

    // Chỉ cập nhật vị trí hiện tại của xe nếu điểm GPS mới hơn hoặc bằng mốc gần nhất,
    // tránh điểm GPS ngoại tuyến cũ (đồng bộ bù sau) ghi đè ngược vị trí trực tiếp mới hơn.
    const isNewerOrEqual =
      !vehicle.lastSeenAt || validRecordedAt.getTime() >= vehicle.lastSeenAt.getTime();

    if (isNewerOrEqual) {
      await prisma.vehicle.update({
        where: { id: vehicle.id },
        data: {
          lastLatitude: lat,
          lastLongitude: lng,
          lastSpeed: resolvedSpeed,
          lastSeenAt: validRecordedAt,
          movementStatus: nextMovement,
        },
      });
    }

    // Ghi bổ sung vào bảng gpslogs theo đúng mốc thời gian recordedAt gốc (giữ đủ tuyến đường ngoại tuyến
    // cho tính năng Xem lại lộ trình) với eventId chống trùng lặp khi retry đồng bộ hoặc gửi kép < 2s.
    try {
      const recentDuplicate = await prisma.gpsLog.findFirst({
        where: {
          vehicleId: vehicle.id,
          recordedAt: {
            gte: new Date(validRecordedAt.getTime() - 2000),
            lte: new Date(validRecordedAt.getTime() + 2000),
          },
        },
        select: { id: true, latitude: true, longitude: true },
      });

      const isSameSpotDuplicate =
        recentDuplicate &&
        haversineDistanceKm(recentDuplicate.latitude, recentDuplicate.longitude, lat, lng) < 0.01;

      if (!isSameSpotDuplicate) {
        const session = await resolveOrCreateMonitoringSession(vehicle.id, organizationId, 'GPS');
        const gpsEventId = `CGPS-${vehicle.id}-${validRecordedAt.getTime().toString(36)}`;
        await prisma.gpsLog.upsert({
          where: { eventId: gpsEventId },
          update: {},
          create: {
            eventId: gpsEventId,
            vehicleId: vehicle.id,
            monitoringSessionId: session.id,
            latitude: lat,
            longitude: lng,
            speed: resolvedSpeed,
            recordedAt: validRecordedAt,
          },
        });
      }
    } catch {
      // Bảng vehicle đã cập nhật tọa độ thực tế thành công
    }

    return {
      vehicleId: vehicle.id,
      plateNumber: vehicle.licensePlate,
      latitude: isNewerOrEqual ? lat : (vehicle.lastLatitude ?? lat),
      longitude: isNewerOrEqual ? lng : (vehicle.lastLongitude ?? lng),
      speed: isNewerOrEqual ? resolvedSpeed : (vehicle.lastSpeed ?? resolvedSpeed),
      movementStatus: isNewerOrEqual ? nextMovement : (vehicle.movementStatus ?? nextMovement),
      lastSeenAt: isNewerOrEqual
        ? validRecordedAt.toISOString()
        : (vehicle.lastSeenAt?.toISOString() ?? validRecordedAt.toISOString()),
      gpsStatus: 'VALID' as VehicleGpsStatus,
    };
  }
}

export default TrackingService;
