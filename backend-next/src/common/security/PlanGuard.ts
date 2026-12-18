import prisma from '@/lib/prisma';
import { AppError } from '@/common/errors/ApiErrorHandler';

const AI_ENABLED_PLANS = new Set(['PRO', 'ENTERPRISE', 'PREMIUM', 'ADVANCED']);

export interface OrganizationPlanAccess {
  organizationId: number;
  companyCode: string;
  plan: string;
  status: string;
  planExpiresAt: Date | null;
  hasAiFeature: boolean;
}

/**
 * Kiểm tra quyền sử dụng tính năng theo hạng gói SaaS của doanh nghiệp ở tầng Backend.
 * - Gói Cơ bản (BASIC / STARTER / TRIAL_14D): Chỉ có định vị GPS (không bao gồm Camera AI).
 * - Gói Cao cấp (ENTERPRISE / PRO): Định vị GPS + Camera AI.
 */
export class PlanGuard {
  /**
   * Kiểm tra tên gói dịch vụ có thuộc nhóm Cao cấp được bật tính năng Camera AI hay không.
   */
  public static isAiEnabledPlan(plan?: string | null): boolean {
    const normalized = String(plan || '').trim().toUpperCase();
    return AI_ENABLED_PLANS.has(normalized);
  }

  /**
   * Truy vấn thông tin gói cước và trạng thái hiện tại của doanh nghiệp từ PostgreSQL.
   */
  public static async getOrganizationPlanAccess(
    organizationId: number
  ): Promise<OrganizationPlanAccess> {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        companyCode: true,
        plan: true,
        status: true,
        planExpiresAt: true,
      },
    });

    if (!org) {
      throw new AppError('Không tìm thấy thông tin doanh nghiệp.', 404);
    }

    return {
      organizationId: org.id,
      companyCode: org.companyCode,
      plan: org.plan,
      status: org.status,
      planExpiresAt: org.planExpiresAt,
      hasAiFeature: this.isAiEnabledPlan(org.plan),
    };
  }

  /**
   * Chặn truy cập tính năng AI nếu doanh nghiệp không ở gói Cao cấp (ENTERPRISE / PRO)
   * hoặc gói dịch vụ đã bị tạm ngưng / khóa.
   */
  public static async requireAiFeature(organizationId: number): Promise<OrganizationPlanAccess> {
    const access = await this.getOrganizationPlanAccess(organizationId);

    if (access.status === 'LOCKED' || access.status === 'SUSPENDED') {
      throw new AppError(
        'Tài khoản doanh nghiệp đang bị tạm ngưng hoặc khóa. Vui lòng gia hạn gói dịch vụ để tiếp tục.',
        403
      );
    }

    if (!access.hasAiFeature) {
      throw new AppError(
        `Gói dịch vụ hiện tại (${access.plan} - Chỉ có định vị GPS) chưa bao gồm tính năng Camera AI. Vui lòng nâng cấp lên gói Cao cấp (Định vị + Camera AI).`,
        403
      );
    }

    return access;
  }
}

export default PlanGuard;
