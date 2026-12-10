import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import {
  isCloudinaryConfigured,
  uploadEvidenceToCloudinary,
} from '../src/lib/cloudinaryStorage';

type EvidenceFolder = 'CanhBaoVang' | 'CanhBaoCam' | 'CanhBaoDo' | 'Unknown';

function loadDotEnvIfMissing(envFilePath: string): void {
  if (!fs.existsSync(envFilePath)) return;
  const content = fs.readFileSync(envFilePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function normalizeFolder(rawFolder: string | null | undefined, alertLevel?: string | null): EvidenceFolder {
  const f = (rawFolder || '').trim();
  const fUpper = f.toUpperCase();
  const lvl = (alertLevel || '').trim().toUpperCase();
  if (f === 'CanhBaoDo' || lvl === 'RED') return 'CanhBaoDo';
  if (f === 'CanhBaoCam' || lvl === 'ORANGE') return 'CanhBaoCam';
  if (fUpper === 'UNKNOWN' || lvl === 'UNKNOWN') return 'Unknown';
  return 'CanhBaoVang';
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

async function main() {
  const envPath = path.resolve(__dirname, '..', '.env');
  loadDotEnvIfMissing(envPath);

  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const keepDbCopy = args.includes('--keep-db-copy');
  const limitArg = args.find((a) => a.startsWith('--limit='));
  const maxRows = limitArg ? Math.max(1, parseInt(limitArg.split('=')[1] || '0', 10) || 0) : 0;

  if (!dryRun && !isCloudinaryConfigured()) {
    console.error(
      '❌ Chưa cấu hình đủ biến Cloudinary (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).'
    );
    console.error(
      '   Vui lòng dán CLOUDINARY_API_SECRET thật vào backend-next/.env hoặc truyền qua biến môi trường rồi chạy lại.'
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    const totalPending = await prisma.aiEvidenceImage.count({
      where: { imageData: { not: null } },
    });

    const totalAll = await prisma.aiEvidenceImage.count();
    const totalAlreadyCloud = await prisma.aiEvidenceImage.count({
      where: { imageUrl: { not: null }, imageData: null },
    });

    console.log('==========================================================');
    console.log('☁️  MIGRATE ẢNH BẰNG CHỨNG AI TỪ POSTGRESQL -> CLOUDINARY');
    console.log('==========================================================');
    console.log(`• Tổng số bản ghi trong bảng aievidenceimages : ${totalAll}`);
    console.log(`• Đã nằm trên Cloudinary (imageData = null)  : ${totalAlreadyCloud}`);
    console.log(`• Còn dữ liệu ảnh nhị phân trên DB cần chuyển: ${totalPending}`);
    if (dryRun) {
      console.log('• Chế độ: DRY-RUN (chỉ thống kê, không upload và không sửa DB)');
    } else if (keepDbCopy) {
      console.log('• Chế độ: Upload lên Cloudinary và GIỮ bản sao trong DB');
    } else {
      console.log('• Chế độ: Upload lên Cloudinary và giải phóng imageData = null trên DB');
    }
    if (maxRows > 0) {
      console.log(`• Giới hạn lượt chạy này: tối đa ${maxRows} ảnh`);
    }
    console.log('----------------------------------------------------------');

    if (totalPending === 0) {
      console.log('✅ Không còn ảnh nào nằm nhị phân trong DB. Mọi ảnh đã ở trên Cloud!');
      return;
    }

    const batchSize = 12;
    const concurrency = 4;
    let lastId = BigInt(0);
    let processed = 0;
    let migrated = 0;
    let clearedDuplicate = 0;
    let failed = 0;
    let totalBytesFreed = 0;
    let totalBytesFound = 0;

    while (true) {
      const remaining = maxRows > 0 ? maxRows - processed : batchSize;
      if (maxRows > 0 && remaining <= 0) break;

      const rows = await prisma.aiEvidenceImage.findMany({
        where: {
          id: { gt: lastId },
          imageData: { not: null },
        },
        select: {
          id: true,
          organizationId: true,
          alertEventId: true,
          folder: true,
          alertLevel: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          imageUrl: true,
          imageData: true,
        },
        orderBy: { id: 'asc' },
        take: Math.min(batchSize, remaining),
      });

      if (rows.length === 0) break;
      lastId = rows[rows.length - 1].id;

      const processRow = async (row: (typeof rows)[number]) => {
        const idx = ++processed;
        const rawBuf = row.imageData ? Buffer.from(row.imageData) : null;
        const byteLen = rawBuf ? rawBuf.length : row.sizeBytes || 0;
        totalBytesFound += byteLen;

        if (dryRun) {
          console.log(
            `[DRY-RUN ${idx}/${totalPending}] ID=${row.id.toString()} | org=${row.organizationId} | ${normalizeFolder(row.folder, row.alertLevel)} | ${row.fileName} (${formatBytes(byteLen)})`
          );
          return;
        }

        // Trường hợp bản ghi đã có link Cloudinary hợp lệ nhưng vẫn còn dư imageData -> chỉ giải phóng imageData
        if (row.imageUrl && row.imageUrl.startsWith('https://')) {
          if (!keepDbCopy) {
            await prisma.aiEvidenceImage.update({
              where: { id: row.id },
              data: { imageData: null },
            });
            totalBytesFreed += byteLen;
          }
          clearedDuplicate++;
          console.log(
            `[${idx}/${totalPending}] ID=${row.id.toString()} đã có URL Cloud -> giải phóng ${formatBytes(byteLen)}`
          );
          return;
        }

        if (!rawBuf || rawBuf.length === 0) {
          failed++;
          console.warn(`[${idx}/${totalPending}] ID=${row.id.toString()} dữ liệu ảnh rỗng -> bỏ qua`);
          return;
        }

        const folder = normalizeFolder(row.folder, row.alertLevel);
        const mimeType = row.mimeType || 'image/jpeg';
        const uploadRes = await uploadEvidenceToCloudinary({
          base64Payload: rawBuf.toString('base64'),
          mimeType,
          organizationId: row.organizationId,
          folder,
          fileName: row.fileName || `ev_${row.id.toString()}.jpg`,
        });

        if (!uploadRes?.secureUrl || !uploadRes.secureUrl.startsWith('https://')) {
          failed++;
          console.warn(
            `[${idx}/${totalPending}] ❌ ID=${row.id.toString()} upload thất bại -> giữ nguyên imageData trên DB`
          );
          return;
        }

        const cloudUrl = uploadRes.secureUrl.slice(0, 500);
        const legacyFileUrl = `/api/tracking/ai-evidence/file?id=${row.id.toString()}`;

        await prisma.aiEvidenceImage.update({
          where: { id: row.id },
          data: {
            imageUrl: cloudUrl,
            ...(keepDbCopy ? {} : { imageData: null }),
          },
        });

        // Đồng bộ lại evidenceImageUrl trên bảng Alert nếu có liên kết
        if (row.alertEventId) {
          await prisma.alert
            .updateMany({
              where: {
                eventId: row.alertEventId,
                organizationId: row.organizationId,
              },
              data: { evidenceImageUrl: cloudUrl },
            })
            .catch(() => {});
        }

        // Đồng bộ lại AiLiveState nếu đang trỏ vào link file cũ của ảnh này
        await prisma.aiLiveState
          .updateMany({
            where: { latestEvidenceUrl: legacyFileUrl },
            data: { latestEvidenceUrl: cloudUrl },
          })
          .catch(() => {});

        migrated++;
        if (!keepDbCopy) totalBytesFreed += byteLen;

        console.log(
          `[${idx}/${totalPending}] ✅ ID=${row.id.toString()} -> ${cloudUrl} (${formatBytes(byteLen)})`
        );
      };

      for (let i = 0; i < rows.length; i += concurrency) {
        await Promise.all(rows.slice(i, i + concurrency).map(processRow));
      }
    }

    console.log('==========================================================');
    if (dryRun) {
      console.log(`📊 DRY-RUN hoàn tất: tìm thấy ${processed} ảnh (${formatBytes(totalBytesFound)}) trên DB.`);
    } else {
      console.log(`✅ Đã chuyển thành công lên Cloudinary : ${migrated} ảnh`);
      if (clearedDuplicate > 0) {
        console.log(`🧹 Đã dọn bản sao dư đã có URL Cloud  : ${clearedDuplicate} ảnh`);
      }
      console.log(`❌ Thất bại (giữ nguyên trên DB)       : ${failed} ảnh`);
      console.log(`💾 Dung lượng ảnh giải phóng khỏi DB   : ${formatBytes(totalBytesFreed)}`);
    }
    console.log('==========================================================');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('❌ Lỗi khi chạy migration:', err);
  process.exit(1);
});
