import prisma from '@/lib/prisma';
import { AppError } from '@/common/errors/ApiErrorHandler';
import ReverseGeocodeService, {
  haversineDistanceKm,
  isValidGpsCoord,
} from '@/common/geo/ReverseGeocodeService';
import { DashboardSummaryResponse } from '@/dashboard/dto/DashboardSummaryResponse';
import {
  JourneyPointDto,
  type JourneyDetailedResponse,
  type JourneyRangePreset,
} from '@/dashboard/dto/JourneyPointDto';

const PRESET_HOURS_MAP: Record<Exclude<JourneyRangePreset, 'custom'>, number> = {
  '1h': 1,
  '4h': 4,
  '8h': 8,
  '24h': 24,
};

const MAX_JOURNEY_SPAN_MS = 90 * 24 * 60 * 60 * 1000; // Tối đa 90 ngày mỗi lần truy vấn

/**
 * Service chứa logic thống kê dữ liệu Dashboard và lịch sử hành trình.
 * Tương ứng 1:1 với com.drivelinker.dashboard.service.DashboardService trong Java.
 */
export class DashboardService {
  /**
   * Chuẩn hóa khung thời gian xem lại lộ trình (1h, 4h, 8h, 24h hoặc custom tối đa 90 ngày).
   */
  public static resolveJourneyTimeRange(
    rangeParam?: string | null,
    fromParam?: string | null,
    toParam?: string | null
  ): { range: JourneyRangePreset; from: Date; to: Date } {
    const normalizedRange = (rangeParam || '').trim().toLowerCase();

    if (normalizedRange && normalizedRange !== 'custom') {
      if (!(normalizedRange in PRESET_HOURS_MAP)) {
        throw new AppError(
          'Mốc thời gian (range) không hợp lệ. Chỉ hỗ trợ: 1h, 4h, 8h, 24h hoặc custom.',
          400
        );
      }
      const preset = normalizedRange as Exclude<JourneyRangePreset, 'custom'>;
      const to = new Date();
      const from = new Date(to.getTime() - PRESET_HOURS_MAP[preset] * 60 * 60 * 1000);
      return { range: preset, from, to };
    }

    if (!fromParam || !toParam) {
      throw new AppError(
        'Vui lòng chọn mốc thời gian (range=1h|4h|8h|24h) hoặc cung cấp đầy đủ from và to (ISO 8601).',
        400
      );
    }

    const from = new Date(fromParam);
    const to = new Date(toParam);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new AppError('Định dạng thời gian from hoặc to không hợp lệ.', 400);
    }

    if (from > to) {
      throw new AppError('Thời gian bắt đầu (from) phải nhỏ hơn hoặc bằng thời gian kết thúc (to).', 400);
    }

    if (to.getTime() - from.getTime() > MAX_JOURNEY_SPAN_MS) {
      throw new AppError('Khoảng thời gian xem lại lộ trình không được vượt quá 90 ngày.', 400);
    }

    return { range: 'custom', from, to };
  }

  /**
   * Thống kê tổng quan KPI trang Tổng quan (/overview): tổng xe, xe sẵn sàng/đang thuê/bảo trì, hợp đồng ACTIVE và cảnh báo mở.
   */
  public static async getSummary(orgId: number): Promise<DashboardSummaryResponse> {
    const [
      totalVehicles,
      availableVehicles,
      rentedVehicles,
      maintenanceVehicles,
      activeContracts,
      activeAlerts,
    ] = await Promise.all([
      prisma.vehicle.count({
        where: { organizationId: orgId },
      }),
      prisma.vehicle.count({
        where: { organizationId: orgId, status: 'AVAILABLE' },
      }),
      prisma.vehicle.count({
        where: { organizationId: orgId, status: 'RENTED' },
      }),
      prisma.vehicle.count({
        where: { organizationId: orgId, status: 'MAINTENANCE' },
      }),
      prisma.rentalContract.count({
        where: { organizationId: orgId, status: 'ACTIVE' },
      }),
      prisma.alert.count({
        where: {
          organizationId: orgId,
          resolutionStatus: { in: ['NEW', 'IN_PROGRESS'] },
          alertType: { notIn: ['SPEEDING', 'OVERSPEED'] },
        },
      }),
    ]);

    const res = new DashboardSummaryResponse();
    res.totalVehicles = totalVehicles;
    res.availableVehicles = availableVehicles;
    res.rentedVehicles = rentedVehicles;
    res.maintenanceVehicles = maintenanceVehicles;
    res.activeContracts = activeContracts;
    res.activeAlerts = activeAlerts;

    return res;
  }

  /**
   * Truy xuất lịch sử hành trình chi tiết của phương tiện từ GpsLog, tính tổng quãng đường (Haversine) và đổi tên đường (ReverseGeocode).
   */
  public static async getVehicleJourneyDetailed(
    vehicleId: number,
    organizationId: number,
    from: Date,
    to: Date,
    options?: { range?: JourneyRangePreset; includeAddress?: boolean }
  ): Promise<JourneyDetailedResponse> {
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new AppError('Khoảng thời gian truy vấn hành trình không hợp lệ.', 400);
    }

    const vehicle = await prisma.vehicle.findFirst({
      where: { id: vehicleId, organizationId },
    });

    if (!vehicle) {
      throw new AppError('Không tìm thấy phương tiện hoặc bạn không có quyền truy cập.', 404);
    }

    const logs = await prisma.gpsLog.findMany({
      where: {
        vehicleId,
        recordedAt: {
          gte: from,
          lte: to,
        },
      },
      orderBy: {
        recordedAt: 'asc',
      },
      take: 2000,
    });

    const points: JourneyPointDto[] = logs
      .filter((log) => isValidGpsCoord(log.latitude, log.longitude))
      .map((log) => {
        const point = new JourneyPointDto();
        point.latitude = log.latitude;
        point.longitude = log.longitude;
        point.speed = log.speed ?? 0;
        point.recordedAt = log.recordedAt;
        point.location = ReverseGeocodeService.getCached(log.latitude, log.longitude);
        return point;
      });

    // Nếu bảng gpslogs chưa có bản ghi nhưng tọa độ mới nhất của xe nằm trong khoảng [from, to]
    if (
      points.length === 0 &&
      isValidGpsCoord(vehicle.lastLatitude, vehicle.lastLongitude) &&
      vehicle.lastSeenAt &&
      vehicle.lastSeenAt >= from &&
      vehicle.lastSeenAt <= to
    ) {
      const fallbackPt = new JourneyPointDto();
      fallbackPt.latitude = vehicle.lastLatitude as number;
      fallbackPt.longitude = vehicle.lastLongitude as number;
      fallbackPt.speed = vehicle.lastSpeed ?? 0;
      fallbackPt.recordedAt = vehicle.lastSeenAt;
      fallbackPt.location = ReverseGeocodeService.getCached(
        fallbackPt.latitude,
        fallbackPt.longitude
      );
      points.push(fallbackPt);
    }

    // Khi bật includeAddress: phân giải thêm địa chỉ điểm đầu & điểm cuối nếu chưa có trong cache
    if (options?.includeAddress && points.length > 0) {
      const startPt = points[0];
      const endPt = points[points.length - 1];
      if (!startPt.location && startPt.latitude !== null && startPt.longitude !== null) {
        startPt.location = await ReverseGeocodeService.resolve(startPt.latitude, startPt.longitude);
      }
      if (
        endPt !== startPt &&
        !endPt.location &&
        endPt.latitude !== null &&
        endPt.longitude !== null
      ) {
        endPt.location = await ReverseGeocodeService.resolve(endPt.latitude, endPt.longitude);
      }
    }

    // Tính toán tổng quãng đường (Haversine), tốc độ TB/Tối đa và thời lượng hành trình
    let totalDistanceKm = 0;
    let speedSum = 0;
    let movingCount = 0;
    let maxSpeedKmh = 0;

    for (let i = 0; i < points.length; i++) {
      const cur = points[i];
      const spd = typeof cur.speed === 'number' && Number.isFinite(cur.speed) ? cur.speed : 0;
      if (spd > maxSpeedKmh) maxSpeedKmh = spd;
      if (spd > 0) {
        speedSum += spd;
        movingCount += 1;
      }
      if (
        i > 0 &&
        points[i - 1].latitude !== null &&
        points[i - 1].longitude !== null &&
        cur.latitude !== null &&
        cur.longitude !== null
      ) {
        const segKm = haversineDistanceKm(
          points[i - 1].latitude as number,
          points[i - 1].longitude as number,
          cur.latitude,
          cur.longitude
        );
        const prevSpd =
          typeof points[i - 1].speed === 'number' && Number.isFinite(points[i - 1].speed)
            ? (points[i - 1].speed as number)
            : 0;
        // Bỏ qua nhiễu trôi GPS (< 15m) khi xe đang đỗ tại chỗ (cả hai điểm tốc độ < 2 km/h)
        const isStationaryDrift = segKm < 0.015 && spd < 2 && prevSpd < 2;
        if (!isStationaryDrift) {
          totalDistanceKm += segKm;
        }
      }
    }

    const durationMinutes =
      points.length >= 2 && points[0].recordedAt && points[points.length - 1].recordedAt
        ? Math.max(
            0,
            Math.round(
              (points[points.length - 1].recordedAt!.getTime() - points[0].recordedAt!.getTime()) /
                60000
            )
          )
        : 0;

    return {
      points,
      summary: {
        vehicleId: vehicle.id,
        licensePlate: vehicle.licensePlate,
        range: options?.range || 'custom',
        from: from.toISOString(),
        to: to.toISOString(),
        pointCount: points.length,
        totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
        avgSpeedKmh: movingCount > 0 ? Math.round(speedSum / movingCount) : 0,
        maxSpeedKmh: Math.round(maxSpeedKmh),
        durationMinutes,
        startLocation: points.length > 0 ? points[0].location : null,
        endLocation: points.length > 0 ? points[points.length - 1].location : null,
      },
    };
  }

  /**
   * Lấy danh sách các điểm tọa độ lộ trình (JourneyPointDto) của phương tiện trong khoảng thời gian yêu cầu.
   */
  public static async getVehicleJourney(
    vehicleId: number,
    organizationId: number,
    from: Date,
    to: Date,
    options?: { range?: JourneyRangePreset; includeAddress?: boolean }
  ): Promise<JourneyPointDto[]> {
    const detailed = await this.getVehicleJourneyDetailed(
      vehicleId,
      organizationId,
      from,
      to,
      options
    );
    return detailed.points;
  }
}

export default DashboardService;

