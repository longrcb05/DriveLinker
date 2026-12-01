/**
 * Tiện ích in / xuất PDF Hợp đồng chuẩn 2 trang A4 thông qua iframe ẩn cô lập.
 * Giải quyết triệt để lỗi bị cắt còn 1 trang do container cha dùng h-screen / overflow-hidden / modal fixed.
 */

const CONTRACT_PRINT_STYLES = `
  @page {
    size: A4 portrait;
    margin: 15mm 18mm 15mm 22mm;
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  html, body {
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    color: #000000 !important;
    font-family: "Times New Roman", Times, serif !important;
    font-size: 12.5pt !important;
    line-height: 1.38 !important;
  }

  .no-print,
  .watermark {
    display: none !important;
  }

  .contract-page,
  .a4-page {
    width: 100% !important;
    max-width: none !important;
    min-height: 0 !important;
    height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    box-shadow: none !important;
    border: none !important;
    display: block !important;
  }

  .contract-page.page-1,
  .a4-page.page-1 {
    page-break-after: always !important;
    break-after: page !important;
  }

  .contract-page.page-2,
  .a4-page.page-2 {
    page-break-before: always !important;
    break-before: page !important;
    page-break-after: auto !important;
    break-after: auto !important;
  }

  .avoid-break {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  h1, h2, h3, p {
    margin-top: 0;
    margin-bottom: 0;
  }

  .motto-rule {
    width: 155px;
    border-bottom: 1px solid #000000;
    margin: 2px auto 12px auto;
  }

  .plate-box {
    border: 1px solid #000000;
    border-radius: 3px;
    padding: 1px 8px;
    display: inline-block;
    font-weight: 700;
  }

  .text-center { text-align: center; }
  .text-justify { text-align: justify; }
  .font-bold { font-weight: 700; }
  .font-semibold { font-weight: 600; }
  .italic { font-style: italic; }
  .not-italic { font-style: normal; }
  .uppercase { text-transform: uppercase; }
  .underline { text-decoration: underline; }
  .decoration-solid { text-decoration-style: solid; }
  .underline-offset-4 { text-underline-offset: 4px; }
  .tracking-wide { letter-spacing: 0.025em; }
  .leading-normal { line-height: 1.42; }

  .text-\\[11pt\\] { font-size: 11pt; }
  .text-\\[11\\.5pt\\] { font-size: 11.5pt; }
  .text-\\[12pt\\] { font-size: 12pt; }
  .text-\\[12\\.5pt\\] { font-size: 12.5pt; }
  .text-\\[13pt\\] { font-size: 13pt; }
  .text-\\[13\\.5pt\\] { font-size: 13.5pt; }
  .text-\\[15\\.5pt\\] { font-size: 15.5pt; }
  .text-\\[16pt\\] { font-size: 16pt; }

  .mb-0\\.5 { margin-bottom: 2px; }
  .mb-1 { margin-bottom: 4px; }
  .mb-1\\.5 { margin-bottom: 6px; }
  .mb-2 { margin-bottom: 8px; }
  .mb-2\\.5 { margin-bottom: 10px; }
  .mb-3 { margin-bottom: 12px; }
  .mb-4 { margin-bottom: 16px; }
  .mb-5 { margin-bottom: 20px; }
  .mb-8 { margin-bottom: 0 !important; }
  .mb-14 { margin-bottom: 56px; }
  .mb-16 { margin-bottom: 64px; }
  .mt-0\\.5 { margin-top: 2px; }
  .mt-1 { margin-top: 4px; }
  .mt-1\\.5 { margin-top: 6px; }
  .mt-5 { margin-top: 20px; }
  .mt-6 { margin-top: 24px; }
  .ml-1 { margin-left: 4px; }
  .ml-8 { margin-left: 32px; }
  .mx-auto { margin-left: auto; margin-right: auto; }
  .pb-4 { padding-bottom: 16px; }
  .pl-3 { padding-left: 12px; }
  .pl-5 { padding-left: 20px; }
  .pl-6 { padding-left: 24px; }
  .px-2 { padding-left: 8px; padding-right: 8px; }
  .py-0\\.5 { padding-top: 2px; padding-bottom: 2px; }

  .space-y-0\\.5 > * + * { margin-top: 3px; }
  .space-y-1 > * + * { margin-top: 5px; }
  .space-y-2 > * + * { margin-top: 8px; }

  ul.list-disc {
    list-style-type: disc;
    margin-top: 4px;
    margin-bottom: 6px;
  }

  .flex { display: flex; }
  .flex-1 { flex: 1 1 0%; }
  .items-center { align-items: center; }
  .justify-between { justify-content: space-between; }
  .justify-center { justify-content: center; }
  .inline-block { display: inline-block; }

  .grid { display: grid; }
  .grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gap-4 { gap: 16px; }
  .gap-6 { gap: 24px; }

  .border { border: 1px solid #000000; }
  .border-b { border-bottom: 1px solid #000000; }
  .border-black { border-color: #000000; }
  .border-black\\/40 { border-color: rgba(0, 0, 0, 0.55); }
  .rounded { border-radius: 3px; }

  .h-14 { height: 56px; }
  .h-16 { height: 64px; }
  .max-h-full { max-height: 100%; }
  .max-w-full { max-width: 100%; }
  .object-contain { object-fit: contain; }
  .mix-blend-multiply { mix-blend-mode: multiply; }
  img { max-height: 60px; width: auto; object-fit: contain; }
`;

export function printContractElement(
    sourceEl: HTMLElement | null,
    documentTitle: string
): boolean {
    if (!sourceEl) return false;

    const htmlContent = sourceEl.innerHTML;
    if (!htmlContent || !htmlContent.trim()) return false;

    const originalTitle = document.title;
    document.title = documentTitle;

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '210mm';
    iframe.style.height = '297mm';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.zIndex = '-9999';

    document.body.appendChild(iframe);

    const iframeWin = iframe.contentWindow;
    const iframeDoc = iframe.contentDocument || iframeWin?.document;
    if (!iframeWin || !iframeDoc) {
        iframe.remove();
        document.title = originalTitle;
        return false;
    }

    iframeDoc.open();
    iframeDoc.write(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${documentTitle.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>
  <style>${CONTRACT_PRINT_STYLES}</style>
</head>
<body>${htmlContent}</body>
</html>`);
    iframeDoc.close();

    let cleanedUp = false;
    const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        document.title = originalTitle;
        setTimeout(() => {
            if (iframe.parentNode) {
                iframe.parentNode.removeChild(iframe);
            }
        }, 300);
    };

    const triggerPrint = () => {
        try {
            iframeWin.addEventListener('afterprint', cleanup, { once: true });
            iframeWin.focus();
            iframeWin.print();
        } catch (err) {
            console.error('Lỗi gọi hộp thoại in hợp đồng:', err);
            cleanup();
        }
        // Fallback dọn dẹp nếu trình duyệt không phát sự kiện afterprint
        setTimeout(cleanup, 60000);
    };

    const images = Array.from(iframeDoc.querySelectorAll('img'));
    if (images.length === 0) {
        setTimeout(triggerPrint, 80);
    } else {
        let loaded = 0;
        let started = false;
        const onImgReady = () => {
            loaded += 1;
            if (loaded >= images.length && !started) {
                started = true;
                setTimeout(triggerPrint, 60);
            }
        };
        images.forEach((img) => {
            if (img.complete) {
                onImgReady();
            } else {
                img.addEventListener('load', onImgReady, { once: true });
                img.addEventListener('error', onImgReady, { once: true });
            }
        });
        setTimeout(() => {
            if (!started) {
                started = true;
                triggerPrint();
            }
        }, 800);
    }

    return true;
}
