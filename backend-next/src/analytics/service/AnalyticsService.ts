import prisma from '@/lib/prisma';
import { clampLimit, escapeCsvCell } from '@/common/validation/InputValidator';
import { AppError } from '@/common/errors/ApiErrorHandler';

function buildDayRange(dateStr: string): { gte: Date; lte: Date } {
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const gte = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00.000+07:00`);
    const lte = new Date(`${match[1]}-${match[2]}-${match[3]}T23:59:59.999+07:00`);
    // Kiểm tra tràn ngày (VD: 2026-02-31) theo giờ Việt Nam
    const verifyVn = new Date(gte.getTime() + 7 * 60 * 60 * 1000);
    if (
      Number.isNaN(gte.getTime()) ||
      verifyVn.getUTCFullYear() !== year ||
      verifyVn.getUTCMonth() + 1 !== month ||
      verifyVn.getUTCDate() !== day
    ) {
      throw new AppError('Ngày không hợp lệ (YYYY-MM-DD).', 400);
    }
    return { gte, lte };
  }

  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) {
    throw new AppError('Định dạng ngày không hợp lệ (YYYY-MM-DD).', 400);
  }
  const isoDate = new Date(parsed.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    gte: new Date(`${isoDate}T00:00:00.000+07:00`),
    lte: new Date(`${isoDate}T23:59:59.999+07:00`),
  };
}

/**
 * Xây dựng bộ lọc khoảng thời gian (gte / lte) theo múi giờ Việt Nam (UTC+7),
 * hỗ trợ lọc 1 ngày đơn lẻ (date) hoặc khoảng từ ngày -> đến ngày (startDate, endDate).
 */
export function buildDateRangeFilter(params: {
  date?: string;
  startDate?: string;
  endDate?: string;
}): { gte?: Date; lte?: Date } | undefined {
  const { date, startDate, endDate } = params;
  if (startDate || endDate) {
    const startRange = startDate ? buildDayRange(startDate) : undefined;
    const endRange = endDate ? buildDayRange(endDate) : undefined;
    if (startRange && endRange && startRange.gte.getTime() > endRange.lte.getTime()) {
      throw new AppError(
        'Ngày bắt đầu không được lớn hơn ngày kết thúc (Start date must be before or equal to end date).',
        400
      );
    }
    return {
      ...(startRange ? { gte: startRange.gte } : {}),
      ...(endRange ? { lte: endRange.lte } : {}),
    };
  }
  if (date) {
    return buildDayRange(date);
  }
  return undefined;
}

export class AnalyticsService {
  /**
   * Lấy danh sách sự kiện vi phạm / cảnh báo an toàn lọc theo ngày, trạng thái, mức độ.
   */
  static async getEvents(
    organizationId: number,
    options: {
      date?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
      severity?: string;
      limit?: number;
      maxLimit?: number;
    } = {}
  ) {
    const { date, startDate, endDate, status, severity, limit = 100, maxLimit = 200 } = options;

    const whereClause: any = {
      organizationId,
      // Loại bỏ các cảnh báo tốc độ cũ khỏi phân tích theo yêu cầu nghiệp vụ mới
      alertType: { notIn: ['SPEEDING', 'OVERSPEED'] },
    };

    const dateFilter = buildDateRangeFilter({ date, startDate, endDate });
    if (dateFilter) {
      whereClause.occurredAt = dateFilter;
    }

    if (status && status !== 'ALL') {
      whereClause.resolutionStatus = status;
    }

    if (severity && severity !== 'ALL') {
      whereClause.severityLevel = severity;
    }

    const alerts = await prisma.alert.findMany({
      where: whereClause,
      include: {
        vehicle: {
          select: {
            id: true,
            licensePlate: true,
            model: true,
            brand: true,
            driverName: true,
          },
        },
        resolver: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: clampLimit(limit, 100, maxLimit),
    });

    return alerts.map((alert) => {
      const resolvedAt = alert.resolvedAt as Date | null;
      // Đồng bộ nhất quán theo tài xế phụ trách phương tiện từ Fleet Management (vehicles.driverName)
      const resolvedDriver =
        (alert.vehicle?.driverName && alert.vehicle.driverName.trim()) || null;
      return {
        id: Number(alert.id),
        eventId: alert.eventId,
        vehicleId: alert.vehicleId,
        plateNumber: alert.vehicle?.licensePlate || 'N/A',
        driver: resolvedDriver,
        vehicleModel: alert.vehicle
          ? `${(alert.vehicle as { brand: string | null; model: string | null }).brand || ''} ${(alert.vehicle as { brand: string | null; model: string | null }).model || ''}`.trim()
          : 'N/A',
        alertType: alert.alertType,
        severity: alert.severityLevel,
        status: alert.resolutionStatus,
        drowsinessScore: alert.drowsinessScore,
        latitude: alert.latitude,
        longitude: alert.longitude,
        timestamp: alert.occurredAt.toISOString(),
        resolvedAt: resolvedAt ? resolvedAt.toISOString() : null,
        resolvedBy: alert.resolver
          ? (alert.resolver as { fullName: string }).fullName
          : alert.resolvedBy
            ? `User #${alert.resolvedBy}`
            : null,
        resolutionNote: alert.resolutionNote,
      };
    });
  }

  /**
   * Tính toán chỉ số hiệu suất an toàn (KPIs).
   */
  static async getKpis(
    organizationId: number,
    dateOrRange?: string | { date?: string; startDate?: string; endDate?: string }
  ) {
    const whereClause: any = {
      organizationId,
      alertType: { notIn: ['SPEEDING', 'OVERSPEED'] },
    };

    const rangeInput =
      typeof dateOrRange === 'string'
        ? { date: dateOrRange }
        : dateOrRange || {};
    const dateFilter = buildDateRangeFilter(rangeInput);
    if (dateFilter) {
      whereClause.occurredAt = dateFilter;
    }

    const [totalViolations, resolvedCount, severityGroups, typeGroups] = await Promise.all([
      prisma.alert.count({ where: whereClause }),
      prisma.alert.count({ where: { ...whereClause, resolutionStatus: 'RESOLVED' } }),
      prisma.alert.groupBy({
        by: ['severityLevel'],
        where: whereClause,
        _count: { _all: true },
      }),
      prisma.alert.groupBy({
        by: ['alertType'],
        where: whereClause,
        _count: { _all: true },
      }),
    ]);

    const pendingCount = totalViolations - resolvedCount;
    const resolutionRate =
      totalViolations > 0 ? Math.round((resolvedCount / totalViolations) * 100) : 100;

    let criticalCount = 0;
    let dangerCount = 0;
    let warningCount = 0;
    let lowCount = 0;
    for (const g of severityGroups) {
      const cnt = g._count._all;
      if (g.severityLevel === 'CRITICAL') criticalCount += cnt;
      else if (g.severityLevel === 'DANGER' || g.severityLevel === 'HIGH') dangerCount += cnt;
      else if (g.severityLevel === 'WARNING' || g.severityLevel === 'MEDIUM') warningCount += cnt;
      else if (g.severityLevel === 'LOW') lowCount += cnt;
    }

    // Tính điểm số an toàn (Safety Score) trên thang 100
    const scoreDeduction =
      criticalCount * 15 + dangerCount * 10 + warningCount * 5 + lowCount * 2;
    const safetyScore = Math.max(0, 100 - scoreDeduction);

    // Phân bố loại vi phạm
    const typeCounts: Record<string, number> = {};
    for (const g of typeGroups) {
      typeCounts[g.alertType] = g._count._all;
    }

    return {
      safetyScore,
      totalViolations,
      resolvedCount,
      pendingCount,
      resolutionRate,
      severityBreakdown: {
        critical: criticalCount,
        danger: dangerCount,
        warning: warningCount,
        low: lowCount,
      },
      typeBreakdown: typeCounts,
    };
  }

  /**
   * Xuất danh sách sự kiện ra định dạng CSV UTF-8.
   */
  static async exportEventsCsv(
    organizationId: number,
    dateOrRange?: string | { date?: string; startDate?: string; endDate?: string }
  ) {
    const rangeInput =
      typeof dateOrRange === 'string'
        ? { date: dateOrRange }
        : dateOrRange || {};
    const events = await this.getEvents(organizationId, {
      ...rangeInput,
      limit: 1000,
      maxLimit: 2000,
    });

    const headers = [
      'ID',
      'Mã Sự Kiện',
      'Biển số',
      'Dòng xe',
      'Loại vi phạm',
      'Mức độ',
      'Trạng thái',
      'Thời gian ghi nhận',
      'Thời gian xử lý',
      'Người xử lý',
      'Ghi chú',
    ];

    const rows = events.map((e: { id: any; eventId: unknown; plateNumber: unknown; vehicleModel: unknown; alertType: unknown; severity: unknown; status: unknown; timestamp: unknown; resolvedAt: any; resolvedBy: any; resolutionNote: any; }) => [
      e.id,
      escapeCsvCell(e.eventId),
      escapeCsvCell(e.plateNumber),
      escapeCsvCell(e.vehicleModel),
      escapeCsvCell(e.alertType),
      escapeCsvCell(e.severity),
      escapeCsvCell(e.status),
      escapeCsvCell(e.timestamp),
      escapeCsvCell(e.resolvedAt || ''),
      escapeCsvCell(e.resolvedBy || ''),
      escapeCsvCell(e.resolutionNote || ''),
    ]);

    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((r: any[]) => r.join(','))].join('\r\n');
    return csvContent;
  }
}

export default AnalyticsService;
