import { NextRequest, NextResponse } from 'next/server';
import { AuthError } from '@/common/security/RoleGuard';
import JwtService from '@/common/security/JwtService';
import EvidenceService from '@/tracking/service/EvidenceService';

/**
 * GET /api/tracking/ai-evidence/file?id=<dbId> hoặc ?folder=CanhBaoVang&file=...
 * Stream dữ liệu nhị phân của file ảnh bằng chứng cho Frontend hiển thị.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const token =
      JwtService.getTokenFromHeader(request.headers.get('authorization')) ||
      searchParams.get('token')?.trim() ||
      null;

    if (!token) {
      throw new AuthError('Chưa xác thực để tải ảnh bằng chứng.', 401);
    }

    const authCtx = await JwtService.verifyEvidenceToken(token);
    if (!authCtx) {
      throw new AuthError('Token tải ảnh bằng chứng không hợp lệ hoặc đã hết hạn.', 401);
    }

    const id = searchParams.get('id') || '';
    const folder = searchParams.get('folder') || '';
    const file = searchParams.get('file') || '';

    if (!id && !(folder && file)) {
      return new NextResponse('Thiếu tham số id hoặc folder/file', { status: 400 });
    }

    if (id) {
      const result = await EvidenceService.streamEvidenceById(id, authCtx.organizationId);
      if (result.redirectUrl) {
        return NextResponse.redirect(result.redirectUrl, 302);
      }
      if (!result.buffer) {
        return new NextResponse('Không tìm thấy dữ liệu ảnh bằng chứng.', { status: 404 });
      }
      return new NextResponse(new Uint8Array(result.buffer), {
        status: 200,
        headers: {
          'Content-Type': result.contentType,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    }

    const { buffer, contentType } = await EvidenceService.streamEvidenceFile(
      folder,
      file,
      authCtx.organizationId
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (error: unknown) {
    if (error instanceof AuthError) {
      return new NextResponse(error.message, { status: error.status });
    }
    const status = typeof (error as any)?.status === 'number' ? (error as any).status : 404;
    const message = error instanceof Error ? error.message : 'Không tìm thấy file ảnh';
    return new NextResponse(message, { status });
  }
}
