import { NextRequest } from 'next/server';
import EvidenceController from '@/tracking/controller/EvidenceController';

/**
 * GET /api/tracking/ai-evidence/file?folder=CanhBaoVang&file=...
 * API stream dữ liệu nhị phân của file ảnh bằng chứng về cho giao diện Frontend hiển thị,
 * đảm bảo an toàn, không lộ đường dẫn ổ đĩa vật lý và chống cache lỗi.
 */
export async function GET(request: NextRequest) {
  return EvidenceController.streamEvidenceFile(request);
}
