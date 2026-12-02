import { NextRequest } from 'next/server';
import ApiResponse from '@/common/response/ApiResponse';
import DeviceAuthenticationFilter from '@/common/security/DeviceAuthenticationFilter';
import RoleGuard from '@/common/security/RoleGuard';
import { handleApiError } from '@/common/errors/ApiErrorHandler';
import AlertService from '@/alert/service/AlertService';

/**
 * Controller tiếp nhận dữ liệu Cảnh báo (Alerts) từ IoT và cung cấp API cho Web Frontend.
 * Tương ứng 1:1 với com.drivelinker.alert.controller.AlertController trong Java.
 */
export class AlertController {
  /**
   * POST /api/iot/alerts (Từ phần cứng IoT)
   */
  static async receiveAlert(request: NextRequest) {
    try {
      const deviceContext = await DeviceAuthenticationFilter.authenticate(request);
      const body = await request.json();

      await AlertService.saveAlert(body, deviceContext.deviceId);

      return ApiResponse.success('Đã ghi nhận cảnh báo thành công');
    } catch (error: any) {
      const statusCode = error.message.includes('Header') || error.message.includes('Token') ? 401 : 400;
      return ApiResponse.error(error.message || 'Lỗi tiếp nhận cảnh báo.', statusCode);
    }
  }

  /**
   * GET /api/alerts (Cho Web Frontend lấy danh sách cảnh báo)
   */
  static async getAlerts(request: NextRequest) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);

      const { searchParams } = new URL(request.url);
      const status = searchParams.get('status') || undefined;

      const list = await AlertService.getAlerts(userPayload.organizationId, status);
      return ApiResponse.success(list);
    } catch (error: any) {
      return RoleGuard.toErrorResponse(error) || ApiResponse.error(error.message || 'Lỗi tải danh sách cảnh báo.', 400);
    }
  }

  /**
   * POST /api/alerts/[id]/resolve (Nhân viên Web bấm xử lý cảnh báo)
   */
  static async resolveAlert(request: NextRequest, alertId: string) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      let note: string | undefined;
      let action: string | undefined;
      try {
        const body = await request.json();
        note = body?.note;
        action = body?.action;
      } catch (e) {
        // Body có thể để trống
      }

      const updated = await AlertService.resolveAlert(
        alertId,
        userPayload.userId,
        userPayload.organizationId,
        note,
        action
      );
      return ApiResponse.success(updated, 'Đã xử lý cảnh báo thành công.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi xử lý cảnh báo.');
    }
  }

  /**
   * POST /api/alerts/[id]/action (Ghi nhận thao tác can thiệp như kích hoạt còi cabin, không đóng cảnh báo)
   */
  static async recordAction(request: NextRequest, alertId: string) {
    try {
      const userPayload = await RoleGuard.requireAuth(request);
      RoleGuard.requireWriteAccess(userPayload);

      let note: string | undefined;
      let action = 'CABIN_ALARM';
      try {
        const body = await request.json();
        if (typeof body?.note === 'string') note = body.note;
        if (typeof body?.action === 'string' && body.action.trim()) action = body.action.trim();
      } catch {
        // Body có thể để trống
      }

      const recorded = await AlertService.recordAlertAction(
        alertId,
        userPayload.userId,
        userPayload.organizationId,
        action,
        note
      );
      return ApiResponse.success(recorded, 'Đã ghi nhận thao tác can thiệp cảnh báo.');
    } catch (error: unknown) {
      return handleApiError(error, 'Lỗi ghi nhận thao tác cảnh báo.');
    }
  }
}

export default AlertController;
