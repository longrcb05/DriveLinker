import { NextRequest } from 'next/server';
import AlertController from '@/alert/controller/AlertController';
import ApiResponse from '@/common/response/ApiResponse';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const idStr = (params.id || '').trim();
  if (!/^[1-9]\d*$/.test(idStr)) {
    return ApiResponse.error('ID cảnh báo không hợp lệ (phải là số nguyên dương).', 400);
  }
  return AlertController.resolveAlert(request, idStr);
}
