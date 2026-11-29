import fs from 'fs/promises';
import path from 'path';
import prisma from '@/lib/prisma';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3MB cap (Phase 8 anti-OOM)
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
  /**
   * Lưu ảnh bằng chứng từ thiết bị IoT/AI vào public/uploads/evidence/<orgId>/
   * và gắn evidenceImageUrl vào Alert nếu có alertEventId.
   */
  static async saveEvidence(
    organizationId: number,
    vehicleId: number,
    data: { imageBase64: string; alertEventId?: string }
  ) {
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

    const safeFileName = `ev_${vehicleId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const relDir = path.join('uploads', 'evidence', String(organizationId));
    const absDir = path.join(process.cwd(), 'public', relDir);
    await fs.mkdir(absDir, { recursive: true });
    await fs.writeFile(path.join(absDir, safeFileName), buffer);

    const evidenceUrl = `/uploads/evidence/${organizationId}/${safeFileName}`;

    if (data.alertEventId) {
      await prisma.alert.updateMany({
        where: {
          eventId: data.alertEventId,
          organizationId,
        },
        data: {
          evidenceImageUrl: evidenceUrl,
        },
      });
    }

    return {
      evidenceUrl,
      fileName: safeFileName,
      sizeBytes: buffer.length,
    };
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
        monitoringSession: {
          contractId: contract.id,
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: 200,
    });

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
        evidenceImageUrl: a.evidenceImageUrl,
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
          <td>${escapeHtml(new Date(ev.occurredAt).toLocaleString('vi-VN'))}</td>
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
    <div><strong>Thời gian thuê:</strong> ${escapeHtml(new Date(data.startTime).toLocaleDateString('vi-VN'))} → ${escapeHtml(new Date(data.endTime).toLocaleDateString('vi-VN'))}</div>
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
}

export default EvidenceService;

