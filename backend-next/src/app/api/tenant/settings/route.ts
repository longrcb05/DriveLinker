import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import ApiResponse from '@/common/response/ApiResponse';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';

export const dynamic = 'force-dynamic';

const DEFAULT_CORE_SERVICES = {
  gpsTracking: true,
  aiCamera: true,
  speedAlert: true,
};

function parseCoreServices(raw: string | null | undefined) {
  if (!raw) return DEFAULT_CORE_SERVICES;
  try {
    const parsed = JSON.parse(raw);
    return {
      gpsTracking: parsed.gpsTracking ?? true,
      aiCamera: parsed.aiCamera ?? true,
      speedAlert: parsed.speedAlert ?? true,
    };
  } catch {
    return DEFAULT_CORE_SERVICES;
  }
}

/**
 * GET /api/tenant/settings
 * Lấy mã truy cập doanh nghiệp (companyCode) và cấu hình dịch vụ lõi (coreServices) từ DB (ES_01).
 */
export async function GET(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const org = await prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: {
        id: true,
        name: true,
        companyCode: true,
        status: true,
        plan: true,
        planExpiresAt: true,
        coreServicesJson: true,
      },
    });

    if (!org) {
      return ApiResponse.error('Không tìm thấy thông tin doanh nghiệp.', 404);
    }

    return ApiResponse.success({
      organizationId: org.id,
      name: org.name,
      companyCode: org.companyCode,
      status: org.status,
      plan: org.plan,
      planExpiresAt: org.planExpiresAt ? org.planExpiresAt.toISOString() : null,
      coreServices: parseCoreServices(org.coreServicesJson),
    });
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi tải cấu hình doanh nghiệp.');
  }
}

/**
 * PUT /api/tenant/settings
 * Cập nhật cấu hình dịch vụ lõi (CHỈ cho phép Core Admin đang ở phiên xem hộ / impersonation).
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await RoleGuard.requireAuth(request);
    const isCoreImpersonation =
      user.role === 'SUPER_ADMIN_VIEW' && Boolean(user.isImpersonating) && user.organizationId > 0;
    if (!isCoreImpersonation) {
      return ApiResponse.error(
        'Chỉ Quản trị viên hệ thống lõi (Core Admin) đang hỗ trợ doanh nghiệp mới có quyền bật/tắt dịch vụ lõi.',
        403
      );
    }

    const body = await request.json();
    const nextServices = {
      gpsTracking: Boolean(body?.coreServices?.gpsTracking ?? true),
      aiCamera: Boolean(body?.coreServices?.aiCamera ?? true),
      speedAlert: Boolean(body?.coreServices?.speedAlert ?? true),
    };

    const updated = await prisma.organization.update({
      where: { id: user.organizationId },
      data: {
        coreServicesJson: JSON.stringify(nextServices),
      },
      select: {
        id: true,
        companyCode: true,
        coreServicesJson: true,
      },
    });

    return ApiResponse.success({
      organizationId: updated.id,
      companyCode: updated.companyCode,
      coreServices: parseCoreServices(updated.coreServicesJson),
    }, 'Đã lưu cấu hình dịch vụ lõi.');
  } catch (error: unknown) {
    return handleApiError(error, 'Lỗi cập nhật cấu hình dịch vụ lõi.');
  }
}
