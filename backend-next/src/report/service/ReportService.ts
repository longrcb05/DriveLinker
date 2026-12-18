import prisma from '@/lib/prisma';
import { ReportAnalyticsResponse } from '@/report/dto/ReportAnalyticsResponse';

/**
 * Service tổng hợp các số liệu báo cáo phân tích cho doanh nghiệp.
 * Tương ứng 1:1 với com.drivelinker.report.service.ReportService trong Java.
 */
export class ReportService {
  /**
   * Tổng hợp số liệu báo cáo phân tích hành vi và thống kê cảnh báo an toàn của doanh nghiệp.
   */
  public static async getAnalytics(orgId: number): Promise<ReportAnalyticsResponse> {
    const response = new ReportAnalyticsResponse();

    // 1. Hành trình vận chuyển (Trips)
    const [totalTrips, onTimeRows, lateRows] = await Promise.all([
      prisma.rentalContract.count({
        where: { organizationId: orgId },
      }),
      prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*)::bigint as count FROM rentalcontracts
        WHERE organizationid = ${orgId} AND status = 'COMPLETED' AND actualreturntime <= endtime
      `,
      prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*)::bigint as count FROM rentalcontracts
        WHERE organizationid = ${orgId} AND status = 'COMPLETED' AND actualreturntime > endtime
      `,
    ]);

    response.totalTrips = totalTrips;
    response.onTimeTrips = Number(onTimeRows[0]?.count ?? 0);
    response.lateTrips = Number(lateRows[0]?.count ?? 0);

    const excludedAlertTypes = ['SPEEDING', 'OVERSPEED'];

    // 2. Cảnh báo (Alerts) - hỗ trợ cả schema cũ (WARNING/DANGER/CRITICAL) và mới (LOW/MEDIUM/HIGH), loại SPEEDING/OVERSPEED
    const [level1, level2, level3, totalAlerts] = await Promise.all([
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          severityLevel: { in: ['WARNING', 'LOW'] },
        },
      }),
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          severityLevel: { in: ['DANGER', 'MEDIUM'] },
        },
      }),
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          severityLevel: { in: ['CRITICAL', 'HIGH'] },
        },
      }),
      prisma.alert.count({
        where: { organizationId: orgId, alertType: { notIn: excludedAlertTypes } },
      }),
    ]);

    response.level1Alerts = level1;
    response.level2Alerts = level2;
    response.level3Alerts = level3;
    response.totalAlerts = totalAlerts;

    // 3. Hiệu suất xử lý (Resolution)
    const [resolvedAlerts, newAlerts, inProgressAlerts] = await Promise.all([
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          resolutionStatus: 'RESOLVED',
        },
      }),
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          resolutionStatus: 'NEW',
        },
      }),
      prisma.alert.count({
        where: {
          organizationId: orgId,
          alertType: { notIn: excludedAlertTypes },
          resolutionStatus: { in: ['IN_PROGRESS', 'PROCESSING'] },
        },
      }),
    ]);

    response.resolvedAlerts = resolvedAlerts;
    response.pendingAlerts = newAlerts + inProgressAlerts;

    // 4. Phân loại theo AlertType
    const typeCounts = await prisma.alert.groupBy({
      by: ['alertType'],
      where: { organizationId: orgId, alertType: { notIn: excludedAlertTypes } },
      _count: { alertType: true },
    });

    const distribution: Record<string, number> = {};
    for (const item of typeCounts) {
      distribution[item.alertType] = item._count.alertType;
    }
    response.alertTypeDistribution = distribution;

    return response;
  }
}

export default ReportService;

