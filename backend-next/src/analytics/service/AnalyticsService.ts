import prisma from '@/lib/prisma';
import { clampLimit, escapeCsvCell } from '@/common/validation/InputValidator';

function buildDayRange(dateStr: string): { gte: Date; lte: Date } {
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) {
    throw new Error('Định dạng ngày không hợp lệ (YYYY-MM-DD).');
  }
  const gte = new Date(parsed);
  gte.setHours(0, 0, 0, 0);
  const lte = new Date(parsed);
  lte.setHours(23, 59, 59, 999);
  return { gte, lte };
}

export class AnalyticsService {
  /**
   * Lấy danh sách sự kiện vi phạm / cảnh báo an toàn lọc theo ngày, trạng thái, mức độ.
   */
  static async getEvents(
    organizationId: number,
    options: {
      date?: string;
      status?: string;
      severity?: string;
      limit?: number;
      maxLimit?: number;
    } = {}
  ) {
    const { date, status, severity, limit = 100, maxLimit = 200 } = options;

    const whereClause: any = {
      organizationId,
    };

    if (date) {
      whereClause.occurredAt = buildDayRange(date);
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
      return {
        id: Number(alert.id),
        eventId: alert.eventId,
        vehicleId: alert.vehicleId,
        plateNumber: alert.vehicle?.licensePlate || 'N/A',
        driver: alert.vehicle?.driverName || null,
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
  static async getKpis(organizationId: number, date?: string) {
    const whereClause: any = { organizationId };

    if (date) {
      whereClause.occurredAt = buildDayRange(date);
    }

    const alerts = await prisma.alert.findMany({
      where: whereClause,
      select: {
        id: true,
        severityLevel: true,
        resolutionStatus: true,
        alertType: true,
      },
    });

    const totalViolations = alerts.length;
    const resolvedCount = alerts.filter((a: { resolutionStatus: string; }) => a.resolutionStatus === 'RESOLVED').length;
    const pendingCount = totalViolations - resolvedCount;
    const resolutionRate =
      totalViolations > 0 ? Math.round((resolvedCount / totalViolations) * 100) : 100;

    const criticalCount = alerts.filter((a: { severityLevel: string; }) => a.severityLevel === 'CRITICAL').length;
    const dangerCount = alerts.filter((a: { severityLevel: string; }) => a.severityLevel === 'DANGER' || a.severityLevel === 'HIGH').length;
    const warningCount = alerts.filter((a: { severityLevel: string; }) => a.severityLevel === 'WARNING' || a.severityLevel === 'MEDIUM').length;
    const lowCount = alerts.filter((a: { severityLevel: string; }) => a.severityLevel === 'LOW').length;

    // Tính điểm số an toàn (Safety Score) trên thang 100
    const scoreDeduction =
      criticalCount * 15 + dangerCount * 10 + warningCount * 5 + lowCount * 2;
    const safetyScore = Math.max(0, 100 - scoreDeduction);

    // Phân bố loại vi phạm
    const typeCounts: Record<string, number> = {};
    for (const a of alerts) {
      typeCounts[a.alertType] = (typeCounts[a.alertType] || 0) + 1;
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
  static async exportEventsCsv(organizationId: number, date?: string) {
    const events = await this.getEvents(organizationId, { date, limit: 1000, maxLimit: 2000 });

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
