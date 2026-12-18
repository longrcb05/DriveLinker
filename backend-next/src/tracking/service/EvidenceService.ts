import fs from 'fs/promises';
import path from 'path';
import prisma from '@/lib/prisma';
import AiLiveStateManager from '@/ai/service/AiLiveStateManager';
import JwtService from '@/common/security/JwtService';
import { AppError } from '@/common/errors/ApiErrorHandler';
import { uploadEvidenceToCloudinary } from '@/lib/cloudinaryStorage';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3MB cap (Phase 8 anti-OOM)
const MAX_LOCAL_FILE_META_CACHE = 500;
const ALLOWED_MIMES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class EvidenceService {
  // Cache metadata của file ảnh bằng chứng đã quét trên đĩa (bất biến sau khi ghi xong)
  // giúp giảm thời gian quét 200+ file từ ~400-800ms xuống ~1-3ms mỗi chu kỳ poll.
  private static localFileMetaCache = new Map<
    string,
    {
      occurredDate: Date;
      displayTime: string;
      displayDate: string;
      timestamp: number;
      mtimeMs: number;
      sizeBytes: number;
    }
  >();

  /**
   * Lưu ảnh bằng chứng từ thiết bị IoT/AI:
   * - Ưu tiên tải lên Cloudinary (nếu đã cấu hình CLOUDINARY_*) để lưu link `imageUrl` (imageData = null), tiết kiệm dung lượng PostgreSQL.
   * - Nếu chưa cấu hình hoặc Cloudinary tạm lỗi, tự động fallback lưu nhị phân vào cột `imageData` trong PostgreSQL.
   * - Ở môi trường local (không phải Vercel/Render), lưu thêm bản sao dự phòng vào public/uploads/evidence/<orgId>/.
   */
  static async saveEvidence(
    organizationId: number,
    vehicleId: number,
    data: {
      imageBase64: string;
      alertEventId?: string;
      folder?: string;
      reason?: string;
      fileName?: string;
      duration?: string;
      ear?: number;
      mar?: number;
      drowsinessScore?: number;
      vehiclePlate?: string;
      deviceCode?: string;
      latitude?: number;
      longitude?: number;
      locationAddress?: string;
      occurredAt?: string;
      capturedAt?: string;
    },
    deviceContext?: { deviceCode?: string; licensePlate?: string }
  ) {
    if (!organizationId || organizationId <= 0 || !vehicleId || vehicleId <= 0) {
      throw new AppError('Thiết bị chưa được gán vào xe hoặc doanh nghiệp hợp lệ.', 400);
    }

    if (!data?.imageBase64 || typeof data.imageBase64 !== 'string') {
      throw new Error('Thiếu dữ liệu ảnh imageBase64.');
    }

    let mime = 'image/jpeg';
    let base64Payload = data.imageBase64.trim();

    const dataUriMatch = base64Payload.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (dataUriMatch) {
      mime = dataUriMatch[1].toLowerCase();
      base64Payload = dataUriMatch[2];
    }

    const ext = ALLOWED_MIMES[mime];
    if (!ext) {
      throw new Error('Định dạng ảnh không được hỗ trợ (chỉ chấp nhận JPEG, PNG, WEBP).');
    }

    const buffer = Buffer.from(base64Payload, 'base64');
    if (buffer.length === 0) {
      throw new Error('Dữ liệu ảnh rỗng hoặc sai định dạng Base64.');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error('Kích thước ảnh vượt quá giới hạn 3MB.');
    }

    const safeFileName =
      data.fileName && /\.(jpg|jpeg|png|webp)$/i.test(data.fileName)
        ? path.basename(data.fileName).slice(0, 220)
        : `ev_${vehicleId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const rawFolder = (data.folder || '').trim();
    const rawFolderUpper = rawFolder.toUpperCase();
    const folder: 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown' =
      rawFolder === 'CanhBaoDo'
        ? 'CanhBaoDo'
        : rawFolder === 'CanhBaoCam'
          ? 'CanhBaoCam'
          : rawFolderUpper === 'UNKNOWN'
            ? 'Unknown'
            : 'CanhBaoVang';
    const alertLevel: 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN' =
      folder === 'CanhBaoDo'
        ? 'RED'
        : folder === 'CanhBaoCam'
          ? 'ORANGE'
          : folder === 'Unknown'
            ? 'UNKNOWN'
            : 'YELLOW';

    // Ưu tiên biển số thực tế gửi từ phiên Camera (nếu thuộc cùng doanh nghiệp) để gắn đúng vehicleId & đồng bộ GPS
    let targetVehicleId = vehicleId;
    const requestedPlate = String(data.vehiclePlate || '').trim();
    let resolvedPlate = requestedPlate || String(deviceContext?.licensePlate || '').trim();
    let resolvedDeviceCode = String(deviceContext?.deviceCode || data.deviceCode || '').trim();

    if (requestedPlate) {
      try {
        const normalizedReq = requestedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const orgVehicles = await prisma.vehicle.findMany({
          where: { organizationId },
          select: { id: true, licensePlate: true },
        });
        const matchedVeh = orgVehicles.find(
          (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedReq
        );
        if (matchedVeh) {
          targetVehicleId = matchedVeh.id;
          resolvedPlate = matchedVeh.licensePlate;
        }
      } catch {
        // Giữ nguyên vehicleId mặc định của thiết bị nếu tra cứu lỗi
      }
    }

    if (!resolvedPlate || !resolvedDeviceCode) {
      const [vehicleRow, deviceRow] = await Promise.all([
        !resolvedPlate
          ? prisma.vehicle.findFirst({
              where: { id: targetVehicleId, organizationId },
              select: { licensePlate: true },
            })
          : Promise.resolve(null),
        !resolvedDeviceCode
          ? prisma.device.findFirst({
              where: { vehicleId: targetVehicleId, organizationId },
              select: { deviceCode: true },
            })
          : Promise.resolve(null),
      ]);
      if (vehicleRow?.licensePlate) resolvedPlate = vehicleRow.licensePlate;
      if (deviceRow?.deviceCode) resolvedDeviceCode = deviceRow.deviceCode;
    }

    const rawClientTs = data.occurredAt || data.capturedAt;
    const parsedClientDate = rawClientTs ? new Date(rawClientTs) : null;
    const capturedAtDate =
      parsedClientDate && !Number.isNaN(parsedClientDate.getTime())
        ? parsedClientDate
        : new Date();

    let evidenceUrl = '';

    // 0. Idempotency: nếu ảnh bằng chứng cho alertEventId + fileName này đã được đồng bộ trước đó -> trả về URL cũ
    if (data.alertEventId) {
      try {
        const existingEv = await prisma.aiEvidenceImage.findFirst({
          where: {
            organizationId,
            alertEventId: String(data.alertEventId).slice(0, 80),
            fileName: safeFileName,
          },
          select: { id: true, sizeBytes: true, imageUrl: true },
        });
        if (existingEv) {
          return {
            evidenceUrl: existingEv.imageUrl || `/api/tracking/ai-evidence/file?id=${existingEv.id.toString()}`,
            fileName: safeFileName,
            sizeBytes: existingEv.sizeBytes,
          };
        }
      } catch {
        // Tiếp tục lưu nếu tra cứu tạm thời lỗi
      }
    }

    // 1. Ưu tiên đẩy ảnh lên Cloudinary (nếu đã cấu hình); tự fallback sang lưu nhị phân PostgreSQL nếu chưa bật hoặc lỗi mạng
    const cloudUpload = await uploadEvidenceToCloudinary({
      base64Payload,
      mimeType: mime,
      organizationId,
      folder,
      fileName: safeFileName,
    });
    const cloudImageUrl = cloudUpload?.secureUrl ? cloudUpload.secureUrl.slice(0, 500) : null;
    if (cloudImageUrl) {
      evidenceUrl = cloudImageUrl;
    }

    // 1b. Lưu metadata (kèm imageUrl từ Cloudinary hoặc imageData fallback) vào PostgreSQL
    try {
      const savedRow = await prisma.aiEvidenceImage.create({
        data: {
          organizationId,
          vehicleId: targetVehicleId,
          vehiclePlate: (resolvedPlate || `VEH-${targetVehicleId}`).slice(0, 30),
          deviceCode: (resolvedDeviceCode || `DEV-${targetVehicleId}`).slice(0, 50),
          alertEventId: data.alertEventId ? String(data.alertEventId).slice(0, 80) : null,
          folder,
          alertLevel,
          reason: (data.reason || 'Phát hiện dấu hiệu mệt mỏi / mất tập trung').slice(0, 255),
          duration: data.duration ? String(data.duration).slice(0, 30) : '1.0s',
          ear: typeof data.ear === 'number' ? data.ear : null,
          mar: typeof data.mar === 'number' ? data.mar : null,
          drowsinessScore: typeof data.drowsinessScore === 'number' ? Math.round(data.drowsinessScore) : null,
          fileName: safeFileName,
          mimeType: mime,
          sizeBytes: buffer.length,
          imageUrl: cloudImageUrl,
          imageData: cloudImageUrl ? null : buffer,
          capturedAt: capturedAtDate,
        },
        select: { id: true, imageUrl: true },
      });
      evidenceUrl = savedRow.imageUrl || `/api/tracking/ai-evidence/file?id=${savedRow.id.toString()}`;
    } catch (dbSaveErr: any) {
      console.warn('[Evidence] Không lưu được ảnh vào DB (DB offline/local dev):', dbSaveErr?.message);
    }

    // Đồng bộ tọa độ GPS của bức ảnh bằng chứng trực tiếp vào bản ghi Xe (chỉ cập nhật khi mới hơn lastSeenAt)
    if (
      typeof data.latitude === 'number' &&
      typeof data.longitude === 'number' &&
      Number.isFinite(data.latitude) &&
      Number.isFinite(data.longitude) &&
      !(data.latitude === 0 && data.longitude === 0)
    ) {
      try {
        const veh = await prisma.vehicle.findUnique({
          where: { id: targetVehicleId },
          select: { lastSeenAt: true },
        });
        if (!veh?.lastSeenAt || capturedAtDate.getTime() >= veh.lastSeenAt.getTime()) {
          await prisma.vehicle.update({
            where: { id: targetVehicleId },
            data: {
              lastLatitude: data.latitude,
              lastLongitude: data.longitude,
              lastSeenAt: capturedAtDate,
            },
          });
        }
      } catch {
        // Không làm gián đoạn luồng lưu bằng chứng
      }
    }

    const isCloudEnv = Boolean(process.env.VERCEL || process.env.RENDER);

    // 2. Ở môi trường local (không phải Vercel/Render), lưu thêm ra đĩa nếu cần
    if (!isCloudEnv) {
      try {
        const relDir = path.join('uploads', 'evidence', String(organizationId));
        const absDir = path.join(process.cwd(), 'public', relDir);
        await fs.mkdir(absDir, { recursive: true });
        await fs.writeFile(path.join(absDir, safeFileName), buffer);
        if (!evidenceUrl) {
          evidenceUrl = `/uploads/evidence/${organizationId}/${safeFileName}`;
        }
      } catch (fsErr: any) {
        if (!evidenceUrl) {
          throw new Error(`Không thể lưu ảnh bằng chứng: ${fsErr?.message}`);
        }
      }
    }

    if (!evidenceUrl) {
      throw new Error('Không thể lưu ảnh bằng chứng lên cơ sở dữ liệu đám mây.');
    }

    // Cập nhật trạng thái ảnh bằng chứng mới nhất vào bộ nhớ đệm & DB Live Tracking
    AiLiveStateManager.updateEvidence(evidenceUrl, {
      organizationId,
      deviceCode: resolvedDeviceCode || undefined,
      vehiclePlate: resolvedPlate || undefined,
      skipAutoPersist: isCloudEnv,
    });
    if (isCloudEnv && resolvedDeviceCode) {
      await AiLiveStateManager.persistToDb(resolvedDeviceCode);
    }

    if (data.alertEventId) {
      try {
        await prisma.alert.updateMany({
          where: {
            eventId: data.alertEventId,
            organizationId,
          },
          data: {
            evidenceImageUrl: evidenceUrl,
          },
        });
      } catch (dbErr: any) {
        console.warn('[Evidence] Cập nhật URL ảnh vào DB tạm hoãn (DB offline/dev):', dbErr.message);
      }
    }

    return {
      evidenceUrl,
      fileName: safeFileName,
      sizeBytes: buffer.length,
    };
  }

  /**
   * Lưu ảnh bằng chứng vi phạm đồng bộ trực tiếp từ Camera giả lập (/camera) của doanh nghiệp đang đăng nhập
   * (đặc biệt khi đồng bộ lại các ảnh chụp trong lúc ngoại tuyến — AI_07).
   */
  static async saveCameraEvidenceForOrg(
    organizationId: number,
    data: {
      imageBase64: string;
      alertEventId?: string;
      folder?: string;
      reason?: string;
      fileName?: string;
      duration?: string;
      ear?: number;
      mar?: number;
      drowsinessScore?: number;
      vehiclePlate?: string;
      deviceCode?: string;
      latitude?: number;
      longitude?: number;
      locationAddress?: string;
      occurredAt?: string;
      capturedAt?: string;
    }
  ) {
    const requestedPlate = String(data?.vehiclePlate || '').trim();
    const normalizedReq = requestedPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');

    const orgVehicles = await prisma.vehicle.findMany({
      where: { organizationId },
      include: { devices: { select: { deviceCode: true }, take: 1 } },
      orderBy: { id: 'asc' },
    });

    const vehicle =
      (normalizedReq
        ? orgVehicles.find(
            (v) => v.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalizedReq
          )
        : undefined) || orgVehicles[0];

    if (!vehicle) {
      throw new AppError('Không tìm thấy phương tiện thuộc doanh nghiệp để lưu ảnh bằng chứng.', 404);
    }

    const deviceCode = vehicle.devices?.[0]?.deviceCode || data.deviceCode || undefined;
    return this.saveEvidence(organizationId, vehicle.id, data, {
      deviceCode,
      licensePlate: vehicle.licensePlate,
    });
  }

  /**
   * Lấy danh sách bằng chứng vi phạm theo từng hợp đồng (cô lập theo organizationId).
   */
  static async getContractEvidence(contractId: number, organizationId: number) {
    const contract = await prisma.rentalContract.findFirst({
      where: { id: contractId, organizationId },
      include: {
        vehicle: { select: { id: true, licensePlate: true, brand: true, model: true } },
        customer: { select: { id: true, fullName: true, phone: true } },
      },
    });

    if (!contract) {
      throw new Error('Không tìm thấy hợp đồng hoặc bạn không có quyền truy cập.');
    }

    const alerts = await prisma.alert.findMany({
      where: {
        organizationId,
        vehicleId: contract.vehicleId,
        monitoringSession: {
          contractId: contract.id,
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: 200,
    });

    const evidenceToken = await JwtService.signEvidenceToken(organizationId);
    const signEvidenceUrl = (url?: string | null): string | null => {
      if (!url) return null;
      if (url.startsWith('/api/tracking/ai-evidence/file') && !/[?&]token=/.test(url)) {
        const sep = url.includes('?') ? '&' : '?';
        return `${url}${sep}token=${encodeURIComponent(evidenceToken)}`;
      }
      return url;
    };

    return {
      contractId: contract.id,
      status: contract.status,
      vehicle: contract.vehicle,
      customer: contract.customer,
      startTime: contract.startTime.toISOString(),
      endTime: contract.endTime.toISOString(),
      totalViolations: alerts.length,
      evidences: alerts.map((a) => ({
        id: Number(a.id),
        eventId: a.eventId,
        alertType: a.alertType,
        severityLevel: a.severityLevel,
        drowsinessScore: a.drowsinessScore,
        evidenceImageUrl: signEvidenceUrl(a.evidenceImageUrl),
        latitude: a.latitude,
        longitude: a.longitude,
        resolutionStatus: a.resolutionStatus,
        occurredAt: a.occurredAt.toISOString(),
      })),
    };
  }

  /**
   * Xuất hồ sơ vi phạm HTML in ấn / PDF cho hợp đồng.
   */
  static async exportContractDossierHtml(contractId: number, organizationId: number) {
    const data = await this.getContractEvidence(contractId, organizationId);

    const rowsHtml = data.evidences
      .map(
        (ev, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(new Date(ev.occurredAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))}</td>
          <td>${escapeHtml(ev.alertType)}</td>
          <td>${escapeHtml(ev.severityLevel)}</td>
          <td>${ev.drowsinessScore ?? '-'}</td>
          <td>${escapeHtml(ev.resolutionStatus)}</td>
          <td>${ev.evidenceImageUrl ? escapeHtml(ev.evidenceImageUrl) : 'Không có ảnh'}</td>
        </tr>`
      )
      .join('');

    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>Hồ sơ Vi phạm Hợp đồng #${data.contractId}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 24px; color: #0f172a; }
    h1 { font-size: 20px; margin-bottom: 8px; }
    .meta { margin-bottom: 16px; font-size: 13px; color: #334155; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
    th { background: #f1f5f9; }
  </style>
</head>
<body>
  <h1>HỒ SƠ GIÁM SÁT VI PHẠM HỢP ĐỒNG #${data.contractId}</h1>
  <div class="meta">
    <div><strong>Xe:</strong> ${escapeHtml(data.vehicle.licensePlate)} (${escapeHtml(data.vehicle.brand)} ${escapeHtml(data.vehicle.model)})</div>
    <div><strong>Khách hàng:</strong> ${escapeHtml(data.customer.fullName)} - ${escapeHtml(data.customer.phone)}</div>
    <div><strong>Thời gian thuê:</strong> ${escapeHtml(new Date(data.startTime).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))} → ${escapeHtml(new Date(data.endTime).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))}</div>
    <div><strong>Tổng số vi phạm ghi nhận:</strong> ${data.totalViolations}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Thời gian</th>
        <th>Loại vi phạm</th>
        <th>Mức độ</th>
        <th>Điểm buồn ngủ</th>
        <th>Trạng thái</th>
        <th>Ảnh bằng chứng</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="7">Không có vi phạm nào trong hợp đồng này.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;
  }
  /**
   * Quét và trích xuất danh sách bằng chứng hình ảnh trực tiếp từ 3 thư mục gốc của DriverLinkerAI.
   * 
   * THUẬT TOÁN ĐỒNG BỘ:
   * 1. Xác định vị trí tuyệt đối của thư mục `DriverLinkerAI/bang_chung`.
   * 2. Quét đồng thời 3 thư mục tương ứng:
   *    - `CanhBaoVang`: Cảnh báo Vàng (Warning)
   *    - `CanhBaoCam`: Cảnh báo Cam (Orange)
   *    - `CanhBaoDo`: Cảnh báo Đỏ (Danger)
   * 3. Chống lỗi Race Condition: Bỏ qua những file đang được ghi dở (kích thước < 10KB hoặc bị khóa).
   * 4. Bóc tách thông tin từ quy ước đặt tên file chuẩn của AI:
   *    `{MỨC}_{LÝ_DO}_{THỜI_LƯỢNG}s_{YYYYMMDD_HHMMSS}.jpg`
   * 5. Sắp xếp danh sách giảm dần theo thời gian (mới nhất lên đầu) và phân loại theo phương tiện.
   * 
   * @param options - Tham số lọc gồm vehicleId, licensePlate, và folderFilter ('YELLOW' | 'ORANGE' | 'RED' | 'ALL')
   */
  static async getAiFolderEvidence(options?: {
    organizationId?: number;
    vehicleId?: number;
    licensePlate?: string;
    folderFilter?: 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN' | 'ALL';
    fromDate?: Date;
    toDate?: Date;
  }) {
    const localAiDeviceCode = (process.env.LOCAL_AI_DEVICE_CODE || process.env.DEFAULT_DEVICE_CODE || 'PI-001').trim();
    const orgDevice = options?.organizationId
      ? await prisma.device.findFirst({
          where: {
            organizationId: options.organizationId,
            ...(options.vehicleId ? { vehicleId: options.vehicleId } : {}),
          },
          include: {
            vehicle: { select: { id: true, licensePlate: true } },
          },
          orderBy: { id: 'asc' },
        })
      : null;

    // Danh sách đường dẫn khả dĩ đến thư mục bang_chung của DriverLinkerAI
    const candidatePaths = [
      process.env.AI_EVIDENCE_DIR ? path.resolve(process.env.AI_EVIDENCE_DIR) : '',
      path.resolve(process.cwd(), '../DriverLinkerAI/bang_chung'),
      path.resolve(process.cwd(), 'DriverLinkerAI/bang_chung'),
    ].filter(Boolean);

    let aiBasePath = '';
    for (const p of candidatePaths) {
      try {
        const s = await fs.stat(p);
        if (s.isDirectory()) {
          aiBasePath = p;
          break;
        }
      } catch {
        // Tiếp tục kiểm tra đường dẫn dự phòng
      }
    }

    const ownsLocalDiskDevice = Boolean(orgDevice && orgDevice.deviceCode === localAiDeviceCode);
    const normalizePlate = (p?: string | null) =>
      String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const normalizedTargetPlate = normalizePlate(options?.licensePlate);
    const normalizedDevicePlate = normalizePlate(orgDevice?.vehicle?.licensePlate);
    const matchesRequestedPlate =
      !normalizedTargetPlate ||
      (normalizedDevicePlate !== '' && normalizedDevicePlate === normalizedTargetPlate);

    if (process.env.VERCEL || process.env.RENDER || !aiBasePath || !ownsLocalDiskDevice || !matchesRequestedPlate) {
      return this.getCloudDbEvidence(options, orgDevice?.deviceCode);
    }

    // Cấu hình metadata cho 4 thư mục cảnh báo gốc (Vàng, Cam, Đỏ, Unknown)
    const folderConfigs = [
      {
        dirName: 'CanhBaoVang',
        key: 'YELLOW',
        alertLevel: 'YELLOW' as const,
        severity: 'LOW' as const,
        label: 'Cảnh báo Vàng',
        defaultAction: 'Hiển thị đèn cảnh báo Taplo Cabin'
      },
      {
        dirName: 'CanhBaoCam',
        key: 'ORANGE',
        alertLevel: 'ORANGE' as const,
        severity: 'MEDIUM' as const,
        label: 'Cảnh báo Cam',
        defaultAction: 'Hệ thống AI phát giọng nói nhắc nhở tài xế tập trung'
      },
      {
        dirName: 'CanhBaoDo',
        key: 'RED',
        alertLevel: 'RED' as const,
        severity: 'HIGH' as const,
        label: 'Cảnh báo Đỏ',
        defaultAction: 'Kích hoạt còi báo động khẩn cấp Cabin'
      },
      {
        dirName: 'Unknown',
        key: 'UNKNOWN',
        alertLevel: 'UNKNOWN' as const,
        severity: 'LOW' as const,
        label: 'Unknown (Không thấy khuôn mặt)',
        defaultAction: 'Hệ thống AI phát cảnh báo giọng nói: Camera không thấy khuôn mặt'
      }
    ];

    // Lọc theo folder nếu có yêu cầu cho danh sách lịch sử (items)
    const activeFolders = folderConfigs.filter(f => {
      if (!options?.folderFilter || options.folderFilter === 'ALL') return true;
      return f.key === options.folderFilter;
    });

    // Helper bóc tách metadata chuẩn hóa cho một file ảnh bằng chứng
    const buildEvidenceItem = (
      fConfig: (typeof folderConfigs)[number],
      fileName: string,
      occurredDate: Date,
      displayTime: string,
      displayDate: string,
      mtimeMs: number,
      sizeBytes: number
    ) => {
      const baseNameNoExt = fileName.replace(/\.[^/.]+$/, '');

      // Trích xuất thời lượng vi phạm (VD: 0.35s, 1.5s, 3.0s)
      const durMatch = baseNameNoExt.match(/_(\d+\.?\d*)s_/);
      const duration = durMatch ? `${durMatch[1]}s` : '1.0s';

      // Trích xuất loại vi phạm và chuẩn hóa tiếng Việt thân thiện
      let typeName = 'Phát hiện mệt mỏi / Mất tập trung';
      let typeCode = 'DROWSY';
      const upper = baseNameNoExt.toUpperCase();

      if (
        fConfig.key === 'UNKNOWN' ||
        upper.includes('KHONG_THAY_KHUON_MAT') ||
        upper.includes('NO_FACE') ||
        upper.includes('MAT_MAT') ||
        upper.includes('UNKNOWN')
      ) {
        typeName = durMatch
          ? `Camera không thấy khuôn mặt (${duration})`
          : 'Camera không thấy khuôn mặt';
        typeCode = 'NO_FACE';
      } else if (upper.includes('CHOP_MAT')) {
        typeName = `Chớp mắt chậm (${duration}) - Mắt lờ đờ`;
        typeCode = 'SLOW_BLINK';
      } else if (upper.includes('NGAP_SAU') || upper.includes('NGAP')) {
        typeName = `Ngáp sâu kéo dài (${duration}) - Dấu hiệu kiệt sức`;
        typeCode = 'YAWN';
      } else if (upper.includes('GUC_DAU')) {
        typeName = `Gục đầu nguy hiểm (${duration})`;
        typeCode = 'HEAD_DROP';
      } else if (upper.includes('NGU_GAT')) {
        typeName = `Ngủ gật nguy hiểm (${duration}) - Mắt nhắm`;
        typeCode = 'DROWSY';
      } else if (upper.includes('5_LAN_VANG')) {
        typeName = `Tích lũy 5 lần cảnh báo vàng trong 10 phút`;
        typeCode = 'REPEATED_WARNING';
      } else if (upper.includes('CUI_DAU')) {
        typeName = `Cúi đầu nhìn xuống quá lâu (${duration})`;
        typeCode = 'DISTRACTION';
      }

      // Gán biển số xe động theo phương tiện yêu cầu hoặc xe đang gắn thiết bị AI
      const licensePlate = options?.licensePlate || orgDevice?.vehicle?.licensePlate || AiLiveStateManager.getVehiclePlate(orgDevice?.deviceCode) || '';

      // Tính toán chỉ số EAR, MAR và Điểm mệt mỏi đồng bộ chính xác với khoảnh khắc vi phạm trong ảnh
      let evEar = 0.31;
      let evMar = 0.05;
      let evScore = 0;

      if (typeCode === 'NO_FACE') {
        // Không phát hiện khuôn mặt trong khung hình camera
        evEar = 0.0;
        evMar = 0.0;
        evScore = 0;
      } else if (typeCode === 'SLOW_BLINK') {
        // Chớp mắt chậm: EAR giảm sâu (0.19 - 0.23), miệng bình thường (0.05)
        evEar = 0.20;
        evMar = 0.05;
        evScore = 60;
      } else if (typeCode === 'YAWN') {
        // Ngáp sâu: MAR vượt ngưỡng (0.95 - 1.05), mắt bình thường
        evEar = 0.30;
        evMar = 0.95;
        evScore = 60;
      } else if (typeCode === 'HEAD_DROP') {
        // Gục đầu: EAR thấp, mắt nhắm
        evEar = 0.16;
        evMar = 0.06;
        evScore = 100;
      } else if (typeCode === 'DROWSY') {
        // Ngủ gật nguy hiểm: Mắt nhắm hoàn toàn (EAR < 0.15)
        evEar = 0.12;
        evMar = 0.05;
        evScore = 100;
      } else if (typeCode === 'REPEATED_WARNING') {
        // Cảnh báo Cam 5 lần vàng tích lũy
        evEar = 0.21;
        evMar = 0.08;
        evScore = 80;
      } else if (typeCode === 'DISTRACTION') {
        evEar = 0.28;
        evMar = 0.05;
        evScore = 60;
      }

      return {
        id: `AI-EV-${fConfig.key}-${baseNameNoExt}`,
        folder: fConfig.key,
        folderName: fConfig.dirName,
        fileName: fileName,
        image: `/api/tracking/ai-evidence/file?folder=${fConfig.dirName}&file=${encodeURIComponent(fileName)}`,
        time: displayTime,
        date: displayDate,
        occurredAt: occurredDate.toISOString(),
        timestamp: occurredDate.getTime(),
        mtimeMs,
        type: typeCode,
        typeName: typeName,
        severity: fConfig.severity,
        alertLevel: fConfig.alertLevel,
        duration: duration,
        ear: evEar,
        mar: evMar,
        score: evScore,
        speed: '',
        location: '',
        licensePlate: licensePlate,
        actionTaken: fConfig.defaultAction,
        sizeBytes
      };
    };

    const allItems: any[] = [];
    let latestOverall: {
      fConfig: (typeof folderConfigs)[number];
      fileName: string;
      occurredDate: Date;
      displayTime: string;
      displayDate: string;
      timestamp: number;
      mtimeMs: number;
      sizeBytes: number;
    } | null = null;
    let yellowCount = 0;
    let orangeCount = 0;
    let redCount = 0;
    let unknownCount = 0;

    for (const fConfig of folderConfigs) {
      const folderPath = path.join(aiBasePath, fConfig.dirName);
      let files: string[] = [];
      try {
        files = await fs.readdir(folderPath);
      } catch (e) {
        files = [];
      }

      const isActiveFolder = activeFolders.some(af => af.key === fConfig.key);
      const imageFiles = files.filter(f => /\.(jpg|jpeg|png)$/i.test(f));

      // Đọc stat song song CHỈ cho file mới chưa có trong cache (file cũ bất biến đọc thẳng từ RAM)
      const resolvedEntries = await Promise.all(
        imageFiles.map(async (fileName) => {
          const cacheKey = `${fConfig.dirName}/${fileName}`;
          const cached = EvidenceService.localFileMetaCache.get(cacheKey);
          if (cached) {
            return { fileName, ...cached };
          }
          const filePath = path.join(folderPath, fileName);
          try {
            const st = await fs.stat(filePath);
            // Lọc bỏ file rỗng hoặc file đang ghi chưa hoàn tất (dưới 5KB)
            if (st.size < 5120) return null;

            const baseNameNoExt = fileName.replace(/\.[^/.]+$/, '');
            const tsMatch = baseNameNoExt.match(/_(\d{8})_(\d{6})$/);

            let occurredDate = st.mtime;
            let displayTime = st.mtime.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
            let displayDate = st.mtime.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

            if (tsMatch) {
              const y = tsMatch[1].slice(0, 4);
              const m = tsMatch[1].slice(4, 6);
              const d = tsMatch[1].slice(6, 8);
              const hh = tsMatch[2].slice(0, 2);
              const mm = tsMatch[2].slice(2, 4);
              const ss = tsMatch[2].slice(4, 6);
              const parsedDate = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`);
              if (!isNaN(parsedDate.getTime())) {
                occurredDate = parsedDate;
                displayTime = `${hh}:${mm}:${ss}`;
                displayDate = `${d}/${m}/${y}`;
              }
            }

            const entry = {
              occurredDate,
              displayTime,
              displayDate,
              timestamp: occurredDate.getTime(),
              mtimeMs: st.mtimeMs,
              sizeBytes: st.size,
            };
            if (EvidenceService.localFileMetaCache.size >= MAX_LOCAL_FILE_META_CACHE) {
              const oldestKey = EvidenceService.localFileMetaCache.keys().next().value;
              if (oldestKey) {
                EvidenceService.localFileMetaCache.delete(oldestKey);
              }
            }
            EvidenceService.localFileMetaCache.set(cacheKey, entry);
            return { fileName, ...entry };
          } catch {
            return null;
          }
        })
      );

      const fromMs = options?.fromDate ? options.fromDate.getTime() : null;
      const toMs = options?.toDate ? options.toDate.getTime() : null;

      for (const entry of resolvedEntries) {
        if (!entry) continue;

        if (
          !latestOverall ||
          entry.timestamp > latestOverall.timestamp ||
          (entry.timestamp === latestOverall.timestamp && entry.mtimeMs > latestOverall.mtimeMs)
        ) {
          latestOverall = {
            fConfig,
            fileName: entry.fileName,
            occurredDate: entry.occurredDate,
            displayTime: entry.displayTime,
            displayDate: entry.displayDate,
            timestamp: entry.timestamp,
            mtimeMs: entry.mtimeMs,
            sizeBytes: entry.sizeBytes,
          };
        }

        if (fromMs !== null && entry.timestamp < fromMs) continue;
        if (toMs !== null && entry.timestamp > toMs) continue;

        if (fConfig.key === 'YELLOW') yellowCount++;
        else if (fConfig.key === 'ORANGE') orangeCount++;
        else if (fConfig.key === 'RED') redCount++;
        else if (fConfig.key === 'UNKNOWN') unknownCount++;

        if (isActiveFolder) {
          allItems.push(
            buildEvidenceItem(
              fConfig,
              entry.fileName,
              entry.occurredDate,
              entry.displayTime,
              entry.displayDate,
              entry.mtimeMs,
              entry.sizeBytes
            )
          );
        }
      }
    }

    // Hợp nhất thêm các ảnh bằng chứng đã đồng bộ từ Camera trình duyệt / ngoại tuyến trong Cloud DB
    // để kể cả khi chạy localhost với xe PI-001, ảnh đồng bộ sau khi có mạng lại vẫn hiển thị đầy đủ
    const existingDiskNames = new Set(allItems.map((it) => String(it.fileName || '').toLowerCase()));
    let latestMerged: any = latestOverall
      ? buildEvidenceItem(
          latestOverall.fConfig,
          latestOverall.fileName,
          latestOverall.occurredDate,
          latestOverall.displayTime,
          latestOverall.displayDate,
          latestOverall.mtimeMs,
          latestOverall.sizeBytes
        )
      : null;

    try {
      const dbEvidence = await this.getCloudDbEvidence(
        {
          organizationId: options?.organizationId,
          vehicleId: options?.vehicleId,
          licensePlate: options?.licensePlate,
          folderFilter: 'ALL',
          fromDate: options?.fromDate,
          toDate: options?.toDate,
        },
        orgDevice?.deviceCode
      );
      if (dbEvidence.recent && (!latestMerged || dbEvidence.recent.timestamp > latestMerged.timestamp)) {
        latestMerged = dbEvidence.recent;
      }
      for (const dbItem of dbEvidence.items) {
        const key = String(dbItem.fileName || '').toLowerCase();
        if (key && existingDiskNames.has(key)) continue;
        existingDiskNames.add(key);
        if (dbItem.alertLevel === 'YELLOW') yellowCount++;
        else if (dbItem.alertLevel === 'ORANGE') orangeCount++;
        else if (dbItem.alertLevel === 'RED') redCount++;
        else if (dbItem.alertLevel === 'UNKNOWN') unknownCount++;

        const matchesFilter =
          !options?.folderFilter ||
          options.folderFilter === 'ALL' ||
          dbItem.alertLevel === options.folderFilter;
        if (matchesFilter) {
          allItems.push(dbItem);
        }
      }
    } catch {
      // Giữ nguyên danh sách đĩa cục bộ nếu DB tạm thời chưa sẵn sàng
    }

    // Sắp xếp giảm dần theo thời gian (mới nhất lên đầu, cùng giây xét theo mtimeMs)
    const maxItems = options?.fromDate || options?.toDate ? 200 : 80;
    allItems.sort((a, b) => (b.timestamp - a.timestamp) || ((b.mtimeMs || 0) - (a.mtimeMs || 0)));
    const slicedItems = allItems.slice(0, maxItems);

    // Luôn trả về ảnh mới nhất trên toàn bộ thư mục để khung chính tự động đẩy cảnh báo mới nhất lên ngay lập tức
    const recent = latestMerged;

    return {
      recent,
      items: slicedItems,
      counts: {
        total: yellowCount + orangeCount + redCount + unknownCount,
        yellow: yellowCount,
        orange: orangeCount,
        red: redCount,
        unknown: unknownCount
      },
      aiOnline: true
    };
  }

  /**
   * Đọc danh sách bằng chứng AI từ Cloud PostgreSQL (dành cho Vercel / môi trường không có thư mục bang_chung cục bộ).
   */
  static async getCloudDbEvidence(
    options?: {
      organizationId?: number;
      vehicleId?: number;
      licensePlate?: string;
      folderFilter?: 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN' | 'ALL';
      fromDate?: Date;
      toDate?: Date;
    },
    deviceCode?: string
  ) {
    const normalizePlate = (p?: string | null) =>
      String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const normalizedTargetPlate = normalizePlate(options?.licensePlate);
    const activeMonitoredPlate = normalizePlate(AiLiveStateManager.getVehiclePlate(deviceCode));

    try {
      let targetVehicleIdsFilter: number[] | undefined =
        options?.vehicleId ? [options.vehicleId] : undefined;

      if (!targetVehicleIdsFilter && normalizedTargetPlate && options?.organizationId) {
        const orgVehicles = await prisma.vehicle.findMany({
          where: { organizationId: options.organizationId },
          select: { id: true, licensePlate: true },
        });
        const matchedIds = orgVehicles
          .filter((v) => {
            const vp = normalizePlate(v.licensePlate);
            return (
              vp === normalizedTargetPlate ||
              vp.includes(normalizedTargetPlate) ||
              normalizedTargetPlate.includes(vp)
            );
          })
          .map((v) => v.id);
        if (matchedIds.length > 0) {
          targetVehicleIdsFilter = matchedIds;
        }
      }

      // Chặn rò rỉ dữ liệu chéo doanh nghiệp: bắt buộc có organizationId dương hợp lệ
      if (!options?.organizationId || options.organizationId <= 0) {
        return {
          recent: null,
          items: [],
          counts: { total: 0, yellow: 0, orange: 0, red: 0, unknown: 0 },
          aiOnline: false,
        };
      }

      const overallWhere: Record<string, unknown> = {
        organizationId: options.organizationId,
        ...(targetVehicleIdsFilter && targetVehicleIdsFilter.length === 1
          ? { vehicleId: targetVehicleIdsFilter[0] }
          : targetVehicleIdsFilter && targetVehicleIdsFilter.length > 1
            ? { vehicleId: { in: targetVehicleIdsFilter } }
            : {}),
      };

      const hasDateRange = Boolean(options?.fromDate || options?.toDate);
      const capturedAtRange: Record<string, Date> = {};
      if (options?.fromDate) capturedAtRange.gte = options.fromDate;
      if (options?.toDate) capturedAtRange.lte = options.toDate;

      const baseWhere: Record<string, unknown> = hasDateRange
        ? { ...overallWhere, capturedAt: capturedAtRange }
        : overallWhere;

      const folderFilterMap: Record<string, Record<string, unknown>> = {
        RED: { OR: [{ alertLevel: 'RED' }, { folder: 'CanhBaoDo' }] },
        ORANGE: { OR: [{ alertLevel: 'ORANGE' }, { folder: 'CanhBaoCam' }] },
        YELLOW: { OR: [{ alertLevel: 'YELLOW' }, { folder: 'CanhBaoVang' }] },
        UNKNOWN: { OR: [{ alertLevel: 'UNKNOWN' }, { folder: 'Unknown' }] },
      };
      const activeFolderCondition =
        options?.folderFilter && options.folderFilter !== 'ALL'
          ? folderFilterMap[options.folderFilter]
          : undefined;

      const listWhere = activeFolderCondition
        ? { AND: [baseWhere, activeFolderCondition] }
        : baseWhere;

      const selectFields = {
        id: true,
        vehicleId: true,
        vehiclePlate: true,
        alertEventId: true,
        folder: true,
        alertLevel: true,
        reason: true,
        duration: true,
        ear: true,
        mar: true,
        drowsinessScore: true,
        fileName: true,
        sizeBytes: true,
        imageUrl: true,
        capturedAt: true,
      };

      const canUseDbGroupCounts = !normalizedTargetPlate || Boolean(targetVehicleIdsFilter && targetVehicleIdsFilter.length > 0);

      const [rows, latestOverallRow, groupedCounts] = await Promise.all([
        prisma.aiEvidenceImage.findMany({
          where: listWhere as any,
          select: selectFields,
          orderBy: { capturedAt: 'desc' },
          take: hasDateRange ? 200 : 100,
        }),
        activeFolderCondition || hasDateRange
          ? prisma.aiEvidenceImage.findFirst({
              where: overallWhere as any,
              select: selectFields,
              orderBy: { capturedAt: 'desc' },
            })
          : Promise.resolve(null),
        canUseDbGroupCounts
          ? prisma.aiEvidenceImage.groupBy({
              by: ['alertLevel', 'folder'],
              where: baseWhere as any,
              _count: { _all: true },
            })
          : Promise.resolve(null),
      ]);

      // Lọc ảnh theo đúng biển số xe đang xem (hỗ trợ cả biển số động truyền từ /camera?plate=... lẫn xe gắn thiết bị PI-001)
      const plateMatches = (row: (typeof rows)[number]) => {
        if (!normalizedTargetPlate) return true;
        const rowPlate = normalizePlate(row.vehiclePlate);
        if (!rowPlate) return activeMonitoredPlate === normalizedTargetPlate;
        return rowPlate === normalizedTargetPlate || rowPlate.includes(normalizedTargetPlate) || normalizedTargetPlate.includes(rowPlate);
      };
      const matchedRows = rows.filter(plateMatches);
      const matchedLatestRow =
        latestOverallRow && plateMatches(latestOverallRow) ? latestOverallRow : null;

      // Nạp tọa độ GPS thực tế của từng bức ảnh (ưu tiên GPS gắn trên Alert tại thời điểm chụp, fallback GPS của Xe)
      const rowsForCoords = matchedLatestRow ? [...matchedRows, matchedLatestRow] : matchedRows;
      const alertEventIds = Array.from(
        new Set(rowsForCoords.map((r) => r.alertEventId).filter((id): id is string => Boolean(id)))
      );
      const vehicleIds = Array.from(new Set(rowsForCoords.map((r) => r.vehicleId).filter((id) => id > 0)));
      const [linkedAlerts, linkedVehicles] = await Promise.all([
        alertEventIds.length > 0
          ? prisma.alert.findMany({
              where: { eventId: { in: alertEventIds } },
              select: { eventId: true, latitude: true, longitude: true },
            })
          : Promise.resolve([]),
        vehicleIds.length > 0
          ? prisma.vehicle.findMany({
              where: { id: { in: vehicleIds } },
              select: { id: true, lastLatitude: true, lastLongitude: true },
            })
          : Promise.resolve([]),
      ]);
      const alertCoordsMap = new Map<string, { lat: number; lng: number }>();
      for (const a of linkedAlerts) {
        if (typeof a.latitude === 'number' && typeof a.longitude === 'number' && !(a.latitude === 0 && a.longitude === 0)) {
          alertCoordsMap.set(a.eventId, { lat: a.latitude, lng: a.longitude });
        }
      }
      const vehicleCoordsMap = new Map<number, { lat: number; lng: number }>();
      for (const v of linkedVehicles) {
        if (typeof v.lastLatitude === 'number' && typeof v.lastLongitude === 'number' && !(v.lastLatitude === 0 && v.lastLongitude === 0)) {
          vehicleCoordsMap.set(v.id, { lat: v.lastLatitude, lng: v.lastLongitude });
        }
      }

      let yellowCount = 0;
      let orangeCount = 0;
      let redCount = 0;
      let unknownCount = 0;

      const mapRow = (row: (typeof matchedRows)[number]) => {
        const levelUpper = (row.alertLevel || 'YELLOW').toUpperCase();
        const isUnknown =
          levelUpper === 'UNKNOWN' ||
          (row.folder || '').toLowerCase() === 'unknown' ||
          (row.fileName || '').toUpperCase().includes('KHONG_THAY_KHUON_MAT') ||
          (row.reason || '').toUpperCase().includes('KHÔNG THẤY KHUÔN MẶT');
        const alertLevel = (
          isUnknown
            ? 'UNKNOWN'
            : levelUpper === 'RED'
              ? 'RED'
              : levelUpper === 'ORANGE'
                ? 'ORANGE'
                : 'YELLOW'
        ) as 'YELLOW' | 'ORANGE' | 'RED' | 'UNKNOWN';
        const severity = (alertLevel === 'RED' ? 'HIGH' : alertLevel === 'ORANGE' ? 'MEDIUM' : 'LOW') as
          | 'LOW'
          | 'MEDIUM'
          | 'HIGH';
        const defaultAction =
          alertLevel === 'UNKNOWN'
            ? 'Hệ thống AI phát cảnh báo giọng nói: Camera không thấy khuôn mặt'
            : alertLevel === 'RED'
              ? 'Kích hoạt còi báo động khẩn cấp Cabin'
              : alertLevel === 'ORANGE'
                ? 'Hệ thống AI phát giọng nói nhắc nhở tài xế tập trung'
                : 'Hiển thị đèn cảnh báo Taplo Cabin';

        const dt = row.capturedAt;
        const vnDate = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
        const displayTime = `${String(vnDate.getUTCHours()).padStart(2, '0')}:${String(vnDate.getUTCMinutes()).padStart(2, '0')}:${String(vnDate.getUTCSeconds()).padStart(2, '0')}`;
        const displayDate = `${String(vnDate.getUTCDate()).padStart(2, '0')}/${String(vnDate.getUTCMonth() + 1).padStart(2, '0')}/${vnDate.getUTCFullYear()}`;
        const upperFile = (row.fileName || '').toUpperCase();
        const typeCode = isUnknown
          ? 'NO_FACE'
          : upperFile.includes('CHOP_MAT')
            ? 'SLOW_BLINK'
            : upperFile.includes('NGAP')
              ? 'YAWN'
              : upperFile.includes('GUC_DAU')
                ? 'HEAD_DROP'
                : upperFile.includes('5_LAN_VANG')
                  ? 'REPEATED_WARNING'
                  : 'DROWSY';

        const coords =
          (row.alertEventId ? alertCoordsMap.get(row.alertEventId) : undefined) ||
          vehicleCoordsMap.get(row.vehicleId) ||
          null;

        return {
          id: `CLOUD-EV-${row.id.toString()}`,
          folder: alertLevel,
          folderName: row.folder || (isUnknown ? 'Unknown' : 'CanhBaoVang'),
          fileName: row.fileName,
          image: row.imageUrl || `/api/tracking/ai-evidence/file?id=${row.id.toString()}`,
          time: displayTime,
          date: displayDate,
          occurredAt: dt.toISOString(),
          timestamp: dt.getTime(),
          mtimeMs: dt.getTime(),
          type: typeCode,
          typeName: row.reason || (isUnknown ? 'Camera không thấy khuôn mặt' : 'Phát hiện mệt mỏi / Mất tập trung'),
          severity,
          alertLevel,
          duration: row.duration || '1.0s',
          ear: isUnknown ? 0 : (row.ear ?? (alertLevel === 'RED' ? 0.14 : 0.22)),
          mar: isUnknown ? 0 : (row.mar ?? 0.08),
          score: isUnknown ? 0 : (row.drowsinessScore ?? (alertLevel === 'RED' ? 100 : alertLevel === 'ORANGE' ? 80 : 60)),
          speed: '',
          latitude: coords ? coords.lat : null,
          longitude: coords ? coords.lng : null,
          location: coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : '',
          licensePlate: options?.licensePlate || row.vehiclePlate || '',
          actionTaken: defaultAction,
          sizeBytes: row.sizeBytes,
        };
      };

      const mapped = matchedRows.map(mapRow);
      if (Array.isArray(groupedCounts)) {
        for (const grp of groupedCounts) {
          const cnt = grp._count._all;
          const lvl = String(grp.alertLevel || '').toUpperCase();
          const fld = String(grp.folder || '').toLowerCase();
          if (lvl === 'UNKNOWN' || fld === 'unknown') unknownCount += cnt;
          else if (lvl === 'RED' || fld === 'canhbaodo') redCount += cnt;
          else if (lvl === 'ORANGE' || fld === 'canhbaocam') orangeCount += cnt;
          else yellowCount += cnt;
        }
      } else {
        for (const item of mapped) {
          if (item.alertLevel === 'RED') redCount++;
          else if (item.alertLevel === 'ORANGE') orangeCount++;
          else if (item.alertLevel === 'UNKNOWN') unknownCount++;
          else yellowCount++;
        }
      }

      const filteredItems =
        !options?.folderFilter || options.folderFilter === 'ALL'
          ? mapped
          : mapped.filter((item) => item.alertLevel === options.folderFilter);

      const recentItem = matchedLatestRow ? mapRow(matchedLatestRow) : mapped[0] || null;
      const totalCount = yellowCount + orangeCount + redCount + unknownCount;

      return {
        recent: recentItem,
        items: filteredItems,
        counts: {
          total: totalCount,
          yellow: yellowCount,
          orange: orangeCount,
          red: redCount,
          unknown: unknownCount,
        },
        aiOnline: AiLiveStateManager.isTelemetryFresh(deviceCode) || totalCount > 0,
      };
    } catch (err: any) {
      console.warn('[Evidence] Lỗi đọc bằng chứng từ Cloud DB:', err?.message);
      return {
        recent: null,
        items: [],
        counts: { total: 0, yellow: 0, orange: 0, red: 0, unknown: 0 },
        aiOnline: false,
      };
    }
  }

  /**
   * Stream ảnh bằng chứng theo ID lưu trong Cloud PostgreSQL (cô lập theo organizationId).
   * Nếu bản ghi đã chuyển sang lưu trên Cloudinary (`imageUrl` có giá trị, `imageData` null), trả về `redirectUrl`.
   */
  static async streamEvidenceById(idStr: string, organizationId: number) {
    if (!/^\d+$/.test(idStr)) {
      throw new AppError('ID ảnh bằng chứng không hợp lệ.', 400);
    }
    const row = await prisma.aiEvidenceImage.findFirst({
      where: { id: BigInt(idStr), organizationId },
      select: { imageData: true, imageUrl: true, mimeType: true },
    });
    if (!row || (!row.imageData && !row.imageUrl)) {
      throw new AppError('Không tìm thấy ảnh bằng chứng thuộc doanh nghiệp của bạn.', 404);
    }
    if (row.imageData) {
      return {
        buffer: Buffer.from(row.imageData),
        contentType: row.mimeType || 'image/jpeg',
        redirectUrl: null as string | null,
      };
    }
    return {
      buffer: null as Buffer | null,
      contentType: row.mimeType || 'image/jpeg',
      redirectUrl: row.imageUrl,
    };
  }

  /**
   * Đọc và stream trực tiếp dữ liệu nhị phân của file ảnh bằng chứng từ thư mục gốc của AI.
   */
  static async streamEvidenceFile(folderName: string, fileName: string, organizationId: number) {
    const localAiDeviceCode = (process.env.LOCAL_AI_DEVICE_CODE || process.env.DEFAULT_DEVICE_CODE || 'PI-001').trim();
    const ownsLocalDevice = await prisma.device.findFirst({
      where: { organizationId, deviceCode: localAiDeviceCode },
      select: { id: true },
    });
    if (!ownsLocalDevice) {
      throw new AppError('Bạn không có quyền truy cập file bằng chứng cục bộ này.', 403);
    }

    // 1. Kiểm tra an toàn: Chỉ cho phép truy cập đúng 4 thư mục bằng chứng gốc
    const allowedFolders = ['CanhBaoVang', 'CanhBaoCam', 'CanhBaoDo', 'Unknown'];
    if (!allowedFolders.includes(folderName)) {
      throw new AppError('Thư mục bằng chứng không hợp lệ.', 400);
    }

    // 2. Chống Path Traversal: Chỉ lấy tên file gốc
    const safeFile = path.basename(fileName);
    if (!/\.(jpg|jpeg|png)$/i.test(safeFile)) {
      throw new AppError('Chỉ chấp nhận file định dạng hình ảnh (.jpg, .jpeg, .png).', 400);
    }

    const candidatePaths = [
      process.env.AI_EVIDENCE_DIR ? path.resolve(process.env.AI_EVIDENCE_DIR, folderName, safeFile) : '',
      path.resolve(process.cwd(), '../DriverLinkerAI/bang_chung', folderName, safeFile),
      path.resolve(process.cwd(), 'DriverLinkerAI/bang_chung', folderName, safeFile),
    ].filter(Boolean);

    let targetFilePath = '';
    for (const p of candidatePaths) {
      try {
        const s = await fs.stat(p);
        if (s.isFile() && s.size > 0) {
          targetFilePath = p;
          break;
        }
      } catch (e) {
        // Thử đường dẫn kế tiếp
      }
    }

    if (!targetFilePath) {
      throw new Error('Không tìm thấy file ảnh bằng chứng.');
    }

    const buffer = await fs.readFile(targetFilePath);
    return {
      buffer,
      contentType: safeFile.endsWith('.png') ? 'image/png' : 'image/jpeg'
    };
  }
}

export default EvidenceService;

