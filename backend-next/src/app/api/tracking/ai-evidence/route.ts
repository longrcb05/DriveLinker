import { NextRequest } from 'next/server';
import EvidenceController from '@/tracking/controller/EvidenceController';

/**
 * GET /api/tracking/ai-evidence
 * API đồng bộ bằng chứng hình ảnh AI trực tiếp từ 3 thư mục gốc của DriverLinkerAI
 * (CanhBaoVang, CanhBaoCam, CanhBaoDo).
 */
export async function GET(request: NextRequest) {
  return EvidenceController.getAiEvidence(request);
}
