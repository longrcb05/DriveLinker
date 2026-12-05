import React from 'react';

export interface LegalContractDocumentData {
  contractCode?: string;
  signedDateText?: string;

  partyAName: string;
  partyAAddress: string;
  partyAPhone: string;
  partyARepresentative: string;
  partyARole: string;

  renterName: string;
  renterPhone: string;
  renterAddress: string;
  cccdNumber: string;
  cccdDate?: string;
  cccdPlace?: string;
  licenseNumber?: string;
  licenseClass?: string;

  guarantorName?: string;
  guarantorPhone?: string;
  guarantorRelation?: string;

  carPlate: string;
  vehicleModel?: string;
  rentStartDate?: string;
  rentEndDate?: string;
  rentalDays?: number;
  rentPrice: string | number;
  totalRental?: number;
  depositAmount?: string | number;

  requireInvoice?: boolean;
  companyName?: string;
  taxCode?: string;
  companyAddress?: string;

  signatureData?: string | null;
}

interface LegalContractDocumentProps {
  data: LegalContractDocumentData;
}

const formatMoneyValue = (amount: string | number | undefined): string => {
  if (amount === undefined || amount === null || amount === '') {
    return '........................';
  }
  const numeric =
    typeof amount === 'number'
      ? amount
      : Number(String(amount).replace(/[^\d]/g, ''));
  if (!numeric || Number.isNaN(numeric)) {
    return '........................';
  }
  return numeric.toLocaleString('vi-VN');
};

const formatDateTimeDisplay = (raw?: string): string => {
  if (!raw || !raw.trim()) return '................................................';
  // Nếu đã là chuỗi định dạng sẵn (từ hợp đồng lưu trước đó) mà không parse chuẩn ISO được
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mo = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${hh}:${mm} ngày ${dd}/${mo}/${yyyy}`;
};

const formatDateOnlyDisplay = (raw?: string): string => {
  if (!raw || !raw.trim()) return '....................';
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(raw.trim())) return raw.trim();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mo = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}/${mo}/${yyyy}`;
};

const LegalContractDocument = React.memo(function LegalContractDocument({
  data
}: LegalContractDocumentProps) {
  const today = new Date();
  const dayStr = String(today.getDate()).padStart(2, '0');
  const monthStr = String(today.getMonth() + 1).padStart(2, '0');
  const yearStr = today.getFullYear();

  const headerDateLine = data.signedDateText
    ? `Hôm nay, ngày ${data.signedDateText}, tại trụ sở Bên A, chúng tôi gồm có:`
    : `Hôm nay, ngày ${dayStr} tháng ${monthStr} năm ${yearStr}, tại trụ sở Bên A, chúng tôi gồm có:`;

  const displayCode = data.contractCode
    ? data.contractCode.replace(/^HD-NHAP-/i, 'HD-')
    : `HD-${yearStr}`;

  return (
    <div className="legal-contract-root font-['Times_New_Roman',_Times,_serif] text-[12.5pt] leading-[1.38] text-black">
      {/* ==================== TRANG 1 ==================== */}
      <div className="contract-page a4-page page-1 bg-white mx-auto shadow-xl p-[14mm_18mm] w-full max-w-[210mm] min-h-[297mm] mb-8 print:w-full print:max-w-none print:min-h-0 print:shadow-none print:p-0 print:m-0 print:block">
        {/* Quốc hiệu & Tiêu ngữ chuẩn thể thức văn bản */}
        <div className="text-center mb-3">
          <p className="font-bold text-[12pt] uppercase tracking-wide mb-0.5">
            CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
          </p>
          <p className="font-bold text-[12.5pt] mb-1">
            Độc lập - Tự do - Hạnh phúc
          </p>
          <div className="motto-rule mx-auto w-[155px] border-b border-black mb-3" />

          <h1 className="text-[15.5pt] font-bold uppercase tracking-wide mb-0.5">
            HỢP ĐỒNG THUÊ XE Ô TÔ TỰ LÁI
          </h1>
          <p className="italic text-[11.5pt] mb-2">
            Số: <span className="font-bold not-italic">{displayCode}</span>/HĐTX
          </p>
        </div>

        {/* Căn cứ pháp lý */}
        <div className="italic text-[11.5pt] leading-[1.35] mb-2.5 space-y-0.5 text-justify">
          <p>
            - Căn cứ Bộ luật Dân sự số 91/2015/QH13 ngày 24/11/2015 của Quốc hội nước Cộng hòa xã hội chủ nghĩa Việt Nam;
          </p>
          <p>
            - Căn cứ Luật Thương mại năm 2005 và Luật Trật tự, an toàn giao thông đường bộ hiện hành;
          </p>
          <p>- Căn cứ nhu cầu, khả năng và sự thỏa thuận tự nguyện của hai bên.</p>
        </div>

        <p className="italic text-[12pt] mb-2.5">{headerDateLine}</p>

        {/* BÊN A */}
        <div className="space-y-0.5 mb-2.5 avoid-break">
          <p className="font-bold uppercase text-[12.5pt] mb-0.5">
            BÊN CHO THUÊ XE (Sau đây gọi tắt là Bên A):
          </p>
          <p>
            Tên đơn vị / Cá nhân:{' '}
            <span className="font-bold uppercase">
              {data.partyAName || '................................................................'}
            </span>
          </p>
          <p>
            Địa chỉ trụ sở:{' '}
            {data.partyAAddress || '..................................................................................'}
          </p>
          <div className="flex justify-between gap-4">
            <p className="flex-1">
              Người đại diện:{' '}
              <span className="font-bold">
                {data.partyARepresentative || '..............................'}
              </span>
            </p>
            <p className="flex-1">
              Chức vụ: {data.partyARole || '..........................'}
            </p>
          </div>
          <p>
            Số điện thoại liên hệ:{' '}
            <span className="font-bold">
              {data.partyAPhone || '..........................'}
            </span>
          </p>
        </div>

        {/* BÊN B */}
        <div className="space-y-0.5 mb-2.5 avoid-break">
          <p className="font-bold uppercase text-[12.5pt] mb-0.5">
            BÊN THUÊ XE (Sau đây gọi tắt là Bên B):
          </p>
          <div className="flex justify-between gap-4">
            <p className="flex-1">
              Ông / Bà:{' '}
              <span className="font-bold uppercase">
                {data.renterName || '........................................'}
              </span>
            </p>
            <p className="flex-1">
              Số điện thoại:{' '}
              <span className="font-bold">
                {data.renterPhone || '..........................'}
              </span>
            </p>
          </div>
          <p>
            Địa chỉ thường trú:{' '}
            {data.renterAddress || '..................................................................................'}
          </p>
          <div className="flex justify-between gap-4">
            <p className="flex-1">
              Số CCCD:{' '}
              <span className="font-bold">
                {data.cccdNumber || '..........................'}
              </span>
            </p>
            <p className="flex-1">
              Cấp ngày: {formatDateOnlyDisplay(data.cccdDate)}
            </p>
          </div>
          <p>
            Nơi cấp: {data.cccdPlace || '..................................................................................'}
          </p>
          <div className="flex justify-between gap-4">
            <p className="flex-1">
              Số giấy phép lái xe:{' '}
              <span className="font-bold">
                {data.licenseNumber || '..........................'}
              </span>
            </p>
            <p className="flex-1">
              Hạng bằng lái xe:{' '}
              <span className="font-bold uppercase">
                {data.licenseClass || '..............'}
              </span>
            </p>
          </div>
          {(data.guarantorName || data.guarantorPhone) && (
            <p>
              Người bảo lãnh / Liên hệ khẩn cấp: Ông/Bà{' '}
              <span className="font-bold">{data.guarantorName || '....................'}</span>
              {data.guarantorRelation ? ` (Quan hệ: ${data.guarantorRelation})` : ''} - Điện thoại:{' '}
              <span className="font-bold">{data.guarantorPhone || '....................'}</span>.
            </p>
          )}
        </div>

        <p className="italic text-[12pt] mb-2">
          Sau khi bàn bạc, hai bên thống nhất ký kết Hợp đồng thuê xe ô tô tự lái với các điều khoản cụ thể sau đây:
        </p>

        {/* ĐIỀU 1 */}
        <div className="space-y-1 mb-2.5 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 1. ĐỐI TƯỢNG VÀ HIỆN TRẠNG TÀI SẢN CHO THUÊ
          </p>
          <p className="text-justify">
            1.1. Bên A đồng ý cho Bên B thuê 01 (một) xe ô tô mang biển kiểm soát:{' '}
            <span className="plate-box font-bold text-[12.5pt] border border-black px-2 py-0.5 ml-1 inline-block rounded">
              {data.carPlate || '....................'}
            </span>
            {data.vehicleModel ? ` (${data.vehicleModel})` : ''}
          </p>
          <p className="text-justify">
            1.2. Xe được bàn giao trong tình trạng vận hành ổn định, đầy đủ giấy tờ lưu hành hợp lệ và trang bị thiết bị định vị hành trình, camera giám sát an toàn. Bên B cam kết tuyệt đối không tự ý tháo dỡ, ngắt nguồn, che khuất hoặc can thiệp vào hệ thống thiết bị này trong suốt thời gian thuê.
          </p>
        </div>

        {/* ĐIỀU 2 */}
        <div className="space-y-1 mb-1 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 2. THỜI HẠN THUÊ, ĐƠN GIÁ VÀ THANH TOÁN
          </p>
          <p>
            2.1. Thời gian bắt đầu nhận xe:{' '}
            <span className="font-bold">{formatDateTimeDisplay(data.rentStartDate)}</span>.
          </p>
          <p>
            2.2. Thời gian dự kiến trả xe:{' '}
            <span className="font-bold">{formatDateTimeDisplay(data.rentEndDate)}</span>
            {data.rentalDays && data.rentalDays > 0 ? (
              <span className="font-bold"> ({data.rentalDays} ngày)</span>
            ) : null}
            .
          </p>
          <p>
            2.3. Đơn giá thuê xe:{' '}
            <span className="font-bold">{formatMoneyValue(data.rentPrice)} VNĐ / ngày</span>
            {data.totalRental && data.totalRental > 0 ? (
              <>
                {' '}— Tổng tiền thuê dự kiến:{' '}
                <span className="font-bold">{formatMoneyValue(data.totalRental)} VNĐ</span>
              </>
            ) : null}
            .
          </p>
          <p className="text-justify">
            2.4. Tiền đặt cọc bảo đảm thực hiện hợp đồng:{' '}
            <span className="font-bold">{formatMoneyValue(data.depositAmount)} VNĐ</span>. Khoản đặt cọc này được Bên A hoàn trả cho Bên B sau khi thanh lý hợp đồng, kiểm tra nguyên trạng phương tiện và đối trừ đầy đủ các chi phí phát sinh hoặc khoản phạt vi phạm giao thông (nếu có).
          </p>
        </div>
      </div>

      {/* ==================== TRANG 2 ==================== */}
      <div className="contract-page a4-page page-2 bg-white mx-auto shadow-xl p-[14mm_18mm] w-full max-w-[210mm] min-h-[297mm] print:w-full print:max-w-none print:min-h-0 print:shadow-none print:p-0 print:m-0 print:block">
        {/* ĐIỀU 3 */}
        <div className="space-y-1 mb-3 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 3. QUYỀN VÀ NGHĨA VỤ CỦA CÁC BÊN
          </p>
          <p className="font-bold text-[12.5pt] mt-0.5">3.1. Quyền và nghĩa vụ của Bên A:</p>
          <ul className="list-disc pl-6 space-y-0.5 text-justify">
            <li>
              Bàn giao phương tiện đúng thời gian, địa điểm, đảm bảo an toàn kỹ thuật cùng giấy tờ lưu hành hợp lệ theo quy định pháp luật.
            </li>
            <li>
              Có quyền giám sát vị trí phương tiện nhằm bảo vệ tài sản hợp pháp; có quyền đơn phương chấm dứt hợp đồng và thu hồi xe ngay lập tức nếu Bên B vi phạm nghiêm trọng nghĩa vụ hợp đồng.
            </li>
          </ul>

          <p className="font-bold text-[12.5pt] mt-1.5">3.2. Quyền và nghĩa vụ của Bên B:</p>
          <ul className="list-disc pl-6 space-y-0.5 text-justify">
            <li>
              Thanh toán đầy đủ, đúng hạn tiền thuê xe, tiền đặt cọc và các khoản chi phí phát sinh (quá giờ, nhiên liệu, cầu đường, bến bãi).
            </li>
            <li>
              Chấp hành nghiêm Luật Trật tự, an toàn giao thông đường bộ; tự chịu hoàn toàn trách nhiệm dân sự, hành chính, hình sự và thanh toán toàn bộ tiền phạt nguội phát sinh trong thời gian thuê, kể cả trường hợp thông báo phạt nguội được gửi về sau ngày trả xe.
            </li>
            <li>
              Tuyệt đối không được cầm cố, thế chấp, cho thuê lại, chuyển giao xe cho bên thứ ba không có giấy phép lái xe hợp lệ, không sử dụng xe vào mục đích chở hàng cấm hoặc các hành vi vi phạm pháp luật.
            </li>
          </ul>
        </div>

        {/* ĐIỀU 4: BẢO VỆ PHÁP LÝ KHI BÊN B CÓ HÀNH VI VI PHẠM / CHIẾM ĐOẠT */}
        <div className="space-y-1 mb-3 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 4. BỒI THƯỜNG THIỆT HẠI VÀ XỬ LÝ HÀNH VI VI PHẠM
          </p>
          <p className="text-justify">
            4.1. Trường hợp phương tiện bị hư hỏng, mất phụ tùng hoặc xảy ra tai nạn do lỗi của Bên B trong thời gian thuê, Bên B phải bồi thường 100% chi phí sửa chữa, thay thế chính hãng và thanh toán tiền thuê xe cho những ngày phương tiện phải dừng hoạt động để khắc phục sự cố.
          </p>
          <p className="text-justify">
            4.2. Trường hợp Bên B tự ý tháo dỡ hoặc làm gián đoạn thiết bị định vị GPS, cố tình quá hạn không hoàn trả xe, cắt đứt liên lạc, hoặc có hành vi cầm cố, bán, chiếm đoạt phương tiện, Bên A có toàn quyền đơn phương thu hồi tài sản và lập hồ sơ trình báo cơ quan Công an có thẩm quyền xử lý theo quy định của Bộ luật Hình sự hiện hành. Bên B phải chịu toàn bộ trách nhiệm pháp lý và bồi thường 100% giá trị xe cùng mọi chi phí truy tìm, thu hồi và tố tụng phát sinh.
          </p>
        </div>

        {/* ĐIỀU 5: HÓA ĐƠN VAT */}
        <div className="space-y-1 mb-3 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 5. HÓA ĐƠN GIÁ TRỊ GIA TĂNG (VAT)
          </p>
          {data.requireInvoice ? (
            <>
              <p>Bên A thực hiện xuất hóa đơn giá trị gia tăng cho Bên B theo thông tin sau:</p>
              <ul className="list-disc pl-6 space-y-0.5">
                <li>
                  Tên đơn vị: <span className="font-bold">{data.companyName || '........................................'}</span>
                </li>
                <li>
                  Mã số thuế: <span className="font-bold">{data.taxCode || '........................'}</span>
                </li>
                <li>Địa chỉ: {data.companyAddress || '............................................................'}</li>
              </ul>
            </>
          ) : (
            <p className="text-justify">
              Hợp đồng này không yêu cầu xuất hóa đơn giá trị gia tăng. Trường hợp Bên B có nhu cầu xuất hóa đơn phát sinh sau thời điểm ký kết, Bên B có trách nhiệm thông báo trước khi thanh lý hợp đồng và thanh toán bổ sung thuế GTGT theo quy định hiện hành.
            </p>
          )}
        </div>

        {/* ĐIỀU 6: HIỆU LỰC & GIẢI QUYẾT TRANH CHẤP */}
        <div className="space-y-1 mb-5 avoid-break">
          <p className="font-bold uppercase text-[12.5pt]">
            ĐIỀU 6. HIỆU LỰC HỢP ĐỒNG VÀ GIẢI QUYẾT TRANH CHẤP
          </p>
          <p className="text-justify">
            6.1. Hai bên cam kết thực hiện nghiêm túc các điều khoản đã thỏa thuận. Mọi tranh chấp phát sinh ưu tiên giải quyết bằng thương lượng; trường hợp không đạt thỏa thuận, một trong hai bên có quyền khởi kiện tại Tòa án nhân dân có thẩm quyền nơi Bên A đặt trụ sở để giải quyết theo pháp luật Việt Nam.
          </p>
          <p className="text-justify">
            6.2. Hợp đồng này gồm 02 (hai) trang, được lập thành 02 (hai) bản có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản và có hiệu lực thi hành kể từ thời điểm hai bên ký tên xác nhận.
          </p>
        </div>

        {/* CHỮ KÝ HAI BÊN */}
        <div className="grid grid-cols-2 text-center mt-6 gap-6 avoid-break pb-4">
          <div>
            <p className="font-bold uppercase text-[12.5pt] mb-0.5">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11pt] mb-16">(Ký, đóng dấu và ghi rõ họ tên)</p>
            <p className="font-bold uppercase text-[12.5pt]">
              {data.partyARepresentative || '........................................'}
            </p>
          </div>
          <div>
            <p className="font-bold uppercase text-[12.5pt] mb-0.5">ĐẠI DIỆN BÊN B</p>
            <p className="italic text-[11pt] mb-1">(Ký và ghi rõ họ tên)</p>
            <div className="h-16 flex items-center justify-center mb-1">
              {data.signatureData ? (
                <img
                  src={data.signatureData}
                  alt="Chữ ký Bên B"
                  className="max-h-full max-w-full mix-blend-multiply object-contain"
                />
              ) : (
                <div className="w-full h-full border border-dashed border-slate-300 flex items-center justify-center text-slate-400 font-sans text-xs no-print">
                  Khu vực ký tên Bên B
                </div>
              )}
            </div>
            <p className="font-bold uppercase text-[12.5pt]">
              {data.renterName || '........................................'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
});

export default LegalContractDocument;
