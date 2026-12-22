================================================================================
                        TÀI LIỆU HƯỚNG DẪN CÀI ĐẶT,
                  CẤU HÌNH, TRIỂN KHAI VÀ VẬN HÀNH HỆ THỐNG
                                 README.TXT
================================================================================

Tên đề tài tiếng Anh   : DriveLinker — Intelligent Rental Vehicle Management
                         and AI-Powered Driver Safety Monitoring System
Tên đề tài tiếng Việt  : DriveLinker — Hệ thống Quản lý Đội xe Cho thuê
                         Đa doanh nghiệp và Giám sát An toàn Tài xế bằng AI
Mã nhóm thực hiện      : C1SE.69 — Đồ án Capstone 1

Danh sách thành viên thực hiện:
  STT | Họ và tên              | Vai trò & Phân công chính
  ----+------------------------+------------------------------------------------
  01  | Nguyễn Nhật Long       | Nhóm trưởng · Phát triển Full-Stack & Tích hợp
  02  | Nguyễn Phạm Thiên Ân   | Phát triển Full-Stack & Bảo mật Backend / CSDL
  03  | Nguyễn Minh Toàn       | Kỹ sư Trí tuệ Nhân tạo · AI / Computer Vision
  04  | Nguyễn Ngọc Bằng       | Phát triển Frontend · Đội xe, Phân tích, i18n
  05  | Nhật Minh              | Phát triển Frontend · Quản trị hệ thống, Công nợ

Địa chỉ triển khai trực tuyến — Môi trường Production:
  - Ứng dụng Web Frontend trên Vercel      : https://drive-linker-update.vercel.app
  - Dịch vụ API Backend trên Render        : https://drivelinker-2hyz.onrender.com
  - Dịch vụ AI Engine trên Hugging Face    : https://longrcb05-drivelinker-ai.hf.space

================================================================================
MỤC LỤC
================================================================================

  1. Tổng quan kiến trúc và cấu trúc mã nguồn
  2. Yêu cầu hệ thống về phần mềm và phần cứng
  3. Hướng dẫn cài đặt môi trường và thư viện phụ thuộc
  4. Hướng dẫn cấu hình biến môi trường
  5. Hướng dẫn khởi tạo cơ sở dữ liệu và dữ liệu mẫu
  6. Hướng dẫn khởi chạy chương trình trên môi trường cục bộ
  7. Danh mục tài khoản kiểm thử
  8. Kịch bản kiểm chứng các chức năng trọng tâm
  9. Hướng dẫn triển khai lên môi trường thực tế
 10. Kiểm thử chất lượng mã nguồn và khắc phục sự cố thường gặp

================================================================================
1. TỔNG QUAN KIẾN TRÚC VÀ CẤU TRÚC MÃ NGUỒN
================================================================================

1.1. Sơ đồ kiến trúc tổng thể
--------------------------------------------------------------------------------

   +-----------------------------------+       +-----------------------------------+
   |   Ứng dụng Web Frontend           |       |   Camera Cabin / Trang /camera    |
   |   React 19 · Vite 8 · Tailwind v4 |       |   Webcam · GPS · MediaPipe Edge   |
   +-----------------+-----------------+       +----------+--------------+---------+
                     |                                    |              |
                     | HTTPS / REST API                   | WebSocket /  | IoT Sync
                     | JWT & Multi-Tenant                 | HTTP Analyze | Offline Queue
                     v                                    v              |
   +-----------------------------------+       +-------------------------+---------+
   |   Máy chủ Backend · backend-next  |<----->|   Dịch vụ AI · DriverLinkerAI     |
   |   Next.js App Router · Prisma ORM |       |   Python FastAPI · YOLOv8 · MP    |
   +-----------------+-----------------+       +-----------------------------------+
                     |
                     +---> PostgreSQL / Supabase — 19 bảng nghiệp vụ Multi-Tenant
                     +---> Cloudinary CDN — Lưu trữ ảnh bằng chứng AI & biên lai

1.2. Cấu trúc thư mục mã nguồn
--------------------------------------------------------------------------------
  drivelinker/
  ├── frontend/                  Phân hệ Giao diện Web gồm 16 màn hình song ngữ VI/EN
  │   ├── public/                Tài nguyên tĩnh, âm thanh cảnh báo và mô hình Edge AI
  │   ├── src/
  │   │   ├── api/               Lớp gọi API tập trung qua Axios Interceptors
  │   │   ├── components/        Các thành phần tái sử dụng: In A4, Thu hồi, Lộ trình
  │   │   ├── config/            Cấu hình co giãn hiển thị đa màn hình viewportConfig
  │   │   ├── context/           Quản lý ngữ cảnh ngôn ngữ song ngữ VI/EN
  │   │   ├── locales/           Tập tin từ điển ngôn ngữ vi.ts và en.ts
  │   │   ├── render/            10 màn hình Cổng Doanh nghiệp và 6 màn hình Admin
  │   │   ├── UI/                Khung bố cục chung và cơ chế phân quyền tuyến đường
  │   │   ├── utils/             Edge AI cục bộ, IndexedDB, Web Locks, GPS, đồng bộ tab
  │   │   └── theme-colors.css   Tập tin quản lý bảng màu tập trung toàn hệ thống
  │   └── .env.example           Mẫu cấu hình biến môi trường Frontend
  ├── backend-next/              Phân hệ Máy chủ API dùng Next.js App Router và TypeScript
  │   ├── prisma/                Lược đồ CSDL schema.prisma và dữ liệu mẫu seed.ts
  │   ├── src/
  │   │   ├── app/api/           Các điểm cuối REST API theo từng phân hệ nghiệp vụ
  │   │   ├── common/            Lớp bảo mật: RoleGuard, PlanGuard, RateLimiter, Geo
  │   │   ├── lib/               Kết nối Prisma Client và tích hợp Cloudinary
  │   │   └── */service/         Tầng xử lý logic nghiệp vụ chuyên biệt
  │   ├── tests/                 Bộ kiểm thử tự động API Smoke Test và Unit Test
  │   └── .env.example           Mẫu cấu hình biến môi trường Backend
  ├── DriverLinkerAI/            Phân hệ Trí tuệ Nhân tạo giám sát an toàn tài xế
  │   ├── api_server.py          Dịch vụ FastAPI gồm /ws/detect và /api/analyze-frame
  │   ├── main.py                Chương trình nhận diện trực tiếp qua OpenCV cục bộ
  │   ├── fatigue_manager.py     Bộ chấm điểm buồn ngủ thang 0-100 và phân tầng 3 mức
  │   ├── config.py              Tập tin cấu hình ngưỡng EAR, MAR, PERCLOS, Head Pose
  │   ├── Dockerfile             Cấu hình đóng gói container cho Hugging Face và VPS
  │   └── .env.example           Mẫu cấu hình biến môi trường AI cục bộ
  ├── scripts/run-all.js         Tập lệnh khởi chạy song song Backend và Frontend
  ├── nginx/default.conf         Cấu hình Reverse Proxy Nginx cho máy chủ VPS
  ├── docker-compose.yml         Cấu hình triển khai trọn bộ bằng Docker Compose
  ├── README.md                  Tài liệu giới thiệu tổng quan dự án
  └── readme.txt                 Tài liệu hướng dẫn cài đặt, cấu hình và vận hành này

================================================================================
2. YÊU CẦU HỆ THỐNG VỀ PHẦN MỀM VÀ PHẦN CỨNG
================================================================================

2.1. Yêu cầu phần mềm
--------------------------------------------------------------------------------
  - Hệ điều hành     : Windows 10/11 với PowerShell, macOS hoặc Ubuntu Linux.
  - Node.js          : Phiên bản từ 20.0.0 trở lên, khuyến nghị Node 20 LTS hoặc 22 LTS.
  - npm              : Phiên bản từ 10.0.0 trở lên, đi kèm bộ cài Node.js.
  - Cơ sở dữ liệu    : PostgreSQL 15+ cài đặt cục bộ hoặc tài khoản Supabase.
  - Python           : Phiên bản 3.10 hoặc 3.11, chỉ yêu cầu khi vận hành AI cục bộ.
  - Git              : Phiên bản hiện hành để quản lý mã nguồn.
  - Trình duyệt Web  : Google Chrome hoặc Microsoft Edge phiên bản mới nhất,
                       hỗ trợ WebAssembly, IndexedDB, BroadcastChannel, Camera và GPS.
  - Docker           : Docker Engine và Docker Compose, chỉ yêu cầu khi triển khai VPS.

2.2. Yêu cầu phần cứng tối thiểu
--------------------------------------------------------------------------------
  - Vi xử lý CPU     : Tối thiểu 4 nhân, từ Intel Core i5 hoặc AMD Ryzen 5 trở lên.
  - Bộ nhớ RAM       : Tối thiểu 8 GB, khuyến nghị 16 GB khi chạy đồng thời 3 phân hệ.
  - Dung lượng đĩa   : Còn trống tối thiểu 3 GB cho thư viện phụ thuộc và mô hình AI.
  - Thiết bị ngoại vi: Webcam trên Laptop hoặc Điện thoại phục vụ kiểm thử Camera AI.

Lệnh kiểm tra nhanh phiên bản môi trường đã cài đặt:
    node -v
    npm -v
    python --version
    git --version

================================================================================
3. HƯỚNG DẪN CÀI ĐẶT MÔI TRƯỜNG VÀ THƯ VIỆN PHỤ THUỘC
================================================================================

Bước 3.1. Chuẩn bị mã nguồn
--------------------------------------------------------------------------------
  Tải mã nguồn từ kho lưu trữ Git:
    git clone https://github.com/longrcb05/DriveLinker.git drivelinker
    cd drivelinker

  Trường hợp nhận gói mã nguồn nén định dạng .zip: thực hiện giải nén vào đường
  dẫn không chứa ký tự đặc biệt, sau đó mở Terminal hoặc PowerShell tại thư mục
  gốc drivelinker.

Bước 3.2. Cài đặt thư viện cho phân hệ Backend — thư mục backend-next
--------------------------------------------------------------------------------
    cd backend-next
    npm install
    cd ..

Bước 3.3. Cài đặt thư viện cho phân hệ Frontend — thư mục frontend
--------------------------------------------------------------------------------
    cd frontend
    npm install
    cd ..

Bước 3.4. Cài đặt thư viện cho phân hệ AI Python — thư mục DriverLinkerAI, tùy chọn
--------------------------------------------------------------------------------
  Ghi chú: Hệ thống đã tích hợp sẵn kết nối tới dịch vụ AI Cloud trên Hugging Face
  và mô hình Edge AI MediaPipe WebAssembly thực thi trực tiếp trên trình duyệt.
  Bước này chỉ cần thực hiện khi có nhu cầu vận hành máy chủ Python AI cục bộ.

  * Trên Windows PowerShell:
      cd DriverLinkerAI
      python -m venv .venv
      .\.venv\Scripts\Activate.ps1
      pip install --upgrade pip
      pip install -r requirements.txt
      cd ..

  * Trên macOS và Linux:
      cd DriverLinkerAI
      python3 -m venv .venv
      source .venv/bin/activate
      pip install --upgrade pip
      pip install -r requirements.txt
      cd ..

================================================================================
4. HƯỚNG DẪN CẤU HÌNH BIẾN MÔI TRƯỜNG
================================================================================

4.1. Cấu hình Backend — Tập tin backend-next/.env — Bắt buộc
--------------------------------------------------------------------------------
  Sao chép tập tin mẫu backend-next/.env.example thành backend-next/.env và cập
  nhật đầy đủ các giá trị tương ứng:

    DATABASE_URL="postgresql://<DB_USER>:<DB_PASSWORD>@localhost:5432/drivelinker?schema=public"
    JWT_SECRET="<CHUOI_BI_MAT_TOI_THIEU_32_KY_TU>"
    PORT=3000
    CORS_ORIGIN="http://localhost:5173,https://drive-linker-update.vercel.app"
    IOT_API_KEY="<KHOA_XAC_THUC_THIET_BI_IOT>"
    CRON_SECRET="<KHOA_BAO_MAT_CRON_JOB>"
    AI_SERVICE_URL="https://longrcb05-drivelinker-ai.hf.space"
    CLOUDINARY_CLOUD_NAME="<TEN_CLOUD_CLOUDINARY>"
    CLOUDINARY_API_KEY="<API_KEY_CLOUDINARY>"
    CLOUDINARY_API_SECRET="<API_SECRET_CLOUDINARY>"
    CLOUDINARY_FOLDER="drivelinker-evidence"

  Mô tả chi tiết các tham số:
    - DATABASE_URL   : Chuỗi kết nối PostgreSQL cục bộ hoặc Supabase Session Pooler
                       cổng 5432 kèm tham số ?sslmode=require.
    - JWT_SECRET     : Khóa bí mật phục vụ ký và xác thực JWT theo thuật toán HS256.
    - PORT           : Cổng lắng nghe của máy chủ Backend, mặc định 3000.
    - CORS_ORIGIN    : Danh sách tên miền Frontend được cấp phép gọi API.
    - IOT_API_KEY    : Khóa bảo mật cho các kết nối gửi dữ liệu từ thiết bị IoT/AI.
    - CRON_SECRET    : Khóa xác thực cho tác vụ định kỳ quét công nợ quá hạn.
    - AI_SERVICE_URL : Địa chỉ dịch vụ AI FastAPI trên Cloud hoặc http://localhost:8000.
    - CLOUDINARY_*   : Thông tin tài khoản Cloudinary dùng lưu trữ ảnh bằng chứng
                       và biên lai chuyển khoản. Khi không khai báo, hệ thống tự
                       động dự phòng lưu trữ ảnh trong PostgreSQL.

4.2. Cấu hình Frontend — Tập tin frontend/.env.local — Tùy chọn
--------------------------------------------------------------------------------
  Mặc định Frontend tự động kết nối tới http://localhost:3000/api và dịch vụ AI
  Cloud. Khi cần điều chỉnh địa chỉ máy chủ đích, tạo tập tin frontend/.env.local
  tham khảo từ frontend/.env.example:

    VITE_API_BASE_URL="http://localhost:3000/api"
    VITE_API_PROXY_TARGET="http://localhost:3000"
    VITE_AI_HTTP_URL="https://longrcb05-drivelinker-ai.hf.space"
    VITE_AI_WS_URL="wss://longrcb05-drivelinker-ai.hf.space/ws/detect"

4.3. Cấu hình AI cục bộ — Tập tin DriverLinkerAI/.env — Tùy chọn
--------------------------------------------------------------------------------
  Sao chép từ DriverLinkerAI/.env.example và khai báo thông tin thiết bị:

    BACKEND_URL=http://localhost:3000
    DEVICE_CODE=PI-001
    DEVICE_TOKEN=DeviceSecret@2026
    IOT_QUEUE_MAXSIZE=100

================================================================================
5. HƯỚNG DẪN KHỞI TẠO CƠ SỞ DỮ LIỆU VÀ DỮ LIỆU MẪU
================================================================================

Bước 5.1. Tạo cơ sở dữ liệu trống — Áp dụng với PostgreSQL cài đặt cục bộ
--------------------------------------------------------------------------------
  Sử dụng pgAdmin hoặc công cụ dòng lệnh psql để khởi tạo cơ sở dữ liệu:
    CREATE DATABASE drivelinker;

  Trường hợp sử dụng Supabase PostgreSQL đã có sẵn cơ sở dữ liệu postgres, thực
  hiện trực tiếp Bước 5.2.

Bước 5.2. Đồng bộ lược đồ Prisma và nạp dữ liệu khởi tạo
--------------------------------------------------------------------------------
  Thực thi các lệnh sau trong thư mục backend-next:
    cd backend-next
    npx prisma generate
    npx prisma db push
    npx prisma db seed
    cd ..

  Hoặc sử dụng tập lệnh tích hợp sẵn:
    cd backend-next
    npm run db:setup
    cd ..

  Kết quả dự kiến: Hệ thống khởi tạo đủ 19 bảng theo backend-next/prisma/schema.prisma
  và nạp sẵn tập dữ liệu mô phỏng trong 3 tháng gần nhất gồm 3 doanh nghiệp demo,
  đội xe, khách hàng, hợp đồng, lịch sử cảnh báo AI, kho thiết bị IoT, hóa đơn và
  tài khoản người dùng.

================================================================================
6. HƯỚNG DẪN KHỞI CHẠY CHƯƠNG TRÌNH TRÊN MÔI TRƯỜNG CỤC BỘ
================================================================================

6.1. Phương thức 1 — Khởi chạy đồng thời Backend và Frontend — Khuyến nghị
--------------------------------------------------------------------------------
    cd frontend
    npm run dev:all

  Tập lệnh scripts/run-all.js sẽ tự động kiểm tra trạng thái cổng và khởi chạy
  song song hai phân hệ chính:
    - Máy chủ Backend Next.js : http://localhost:3000
    - Ứng dụng Frontend Vite  : http://localhost:5173

6.2. Phương thức 2 — Khởi chạy độc lập từng phân hệ trên các cửa sổ riêng biệt
--------------------------------------------------------------------------------
  [Cửa sổ 1 — Máy chủ Backend API]
    cd backend-next
    npm run dev
    -> Xác nhận sẵn sàng khi hiển thị: "Ready ... Local: http://localhost:3000"

  [Cửa sổ 2 — Ứng dụng Web Frontend]
    cd frontend
    npm run dev
    -> Xác nhận sẵn sàng khi hiển thị: "Local: http://localhost:5173/"

  [Cửa sổ 3 — Dịch vụ AI cục bộ — Không bắt buộc]
    cd DriverLinkerAI
    .\.venv\Scripts\Activate.ps1
    uvicorn api_server:app --host 0.0.0.0 --port 8000
    Hoặc chạy ứng dụng OpenCV trực tiếp với webcam máy tính: python main.py

6.3. Danh mục đường dẫn truy cập các màn hình chính
--------------------------------------------------------------------------------
  Phân hệ / Chức năng               | Đường dẫn truy cập cục bộ
  ----------------------------------+---------------------------------------------
  Đăng nhập Cổng Doanh nghiệp       | http://localhost:5173/portal/login
  Bảng điều khiển Tổng quan         | http://localhost:5173/overview
  Quản lý Đội xe                    | http://localhost:5173/fleet
  Theo dõi & Giám sát AI            | http://localhost:5173/tracking
  Camera Cabin AI · Giả lập/Mobile  | http://localhost:5173/camera
  Phân tích & Xuất báo cáo Excel    | http://localhost:5173/analytics
  Đối tác & Hợp đồng thuê xe        | http://localhost:5173/partners
  Duyệt đơn giá · Quản lý/Admin     | http://localhost:5173/approvals
  Cài đặt Doanh nghiệp              | http://localhost:5173/settings
  Đăng nhập Cổng System Admin       | http://localhost:5173/overview/admin/login
  Cổng Quản trị Hệ thống lõi        | http://localhost:5173/overview/admin

================================================================================
7. DANH MỤC TÀI KHOẢN KIỂM THỬ — KHỞI TẠO TỪ PRISMA SEED
================================================================================

7.1. Tài khoản Cổng Doanh nghiệp — Đăng nhập tại /portal/login
--------------------------------------------------------------------------------
  Mã DN   | Tên đăng nhập | Mật khẩu | Vai trò     | Đơn vị doanh nghiệp
  --------+---------------+----------+-------------+--------------------------------
  CTA2026 | owner.an      | 123456   | ADMIN / QL  | Công ty Vận tải An Khang · PRO
  CTA2026 | staff.a       | 123456   | STAFF       | Công ty Vận tải An Khang · NV
  CTB2026 | owner.binh    | 123456   | ADMIN / QL  | Công ty Vận tải Bình Minh · Cơ bản
  CTB2026 | staff.b       | 123456   | STAFF       | Công ty Vận tải Bình Minh · NV
  CTC2026 | owner.c       | 123456   | ADMIN / QL  | Công ty Du lịch Cát Tường · PRO
  CTC2026 | staff.c       | 123456   | STAFF       | Công ty Du lịch Cát Tường · NV

7.2. Tài khoản Cổng System Admin — Đăng nhập tại /overview/admin/login
--------------------------------------------------------------------------------
  Tên đăng nhập | Mật khẩu     | Vai trò        | Phạm vi quản trị
  --------------+--------------+----------------+---------------------------------
  superadmin    | Password@123 | SUPER_ADMIN    | Quản trị tối cao toàn nền tảng
  adminan       | 123456       | SUPER_ADMIN    | Quản trị hệ thống
  adminlong     | 123456       | SUPER_ADMIN    | Quản trị hệ thống
  support.bang  | 123456       | SUPPORT_ADMIN  | Hỗ trợ kỹ thuật & Kho thiết bị
  billing.minh  | 123456       | BILLING_ADMIN  | Quản lý gói thuê & Công nợ

================================================================================
8. KỊCH BẢN KIỂM CHỨNG CÁC CHỨC NĂNG TRỌNG TÂM
================================================================================

  Kịch bản 1 — Cô lập dữ liệu đa doanh nghiệp Multi-Tenant và Phân quyền:
    - Đăng nhập với CTA2026 / owner.an / 123456 để xác nhận hệ thống chỉ hiển thị
      dữ liệu thuộc Công ty An Khang.
    - Đăng nhập với tài khoản nhân viên staff.a để kiểm chứng cơ chế giới hạn quyền:
      không hiển thị chức năng xóa xe, chặn truy cập vào /approvals và /settings.

  Kịch bản 2 — Vòng đời Hợp đồng thuê xe, Thu hồi 3 bước và In PDF A4:
    - Truy cập mục "Đối tác & Hợp đồng", chọn "Tạo hợp đồng mới", lựa chọn phương
      tiện đang ở trạng thái Sẵn sàng, xem trước bản in pháp lý khổ A4 và lưu lại.
    - Thực hiện quy trình bàn giao xe để trạng thái xe tự chuyển sang Đang cho thuê
      và kiểm chứng quy trình thu hồi 3 bước: Phát lệnh -> Nhận xe & ODO -> Nghiệm thu.

  Kịch bản 3 — Quy trình phê duyệt điều chỉnh đơn giá 2 cấp:
    - Sử dụng tài khoản staff.a gửi yêu cầu điều chỉnh đơn giá trên một hợp đồng.
    - Chuyển sang tài khoản quản lý owner.an, truy cập "Duyệt đơn giá" để đối chiếu
      mức giá cũ/mới và thực hiện Phê duyệt hoặc Từ chối kèm ghi chú lưu vết.

  Kịch bản 4 — Giám sát AI thời gian thực, Cảnh báo khẩn cấp và Chế độ Offline:
    - Tại màn hình "Theo dõi & AI" ở đường dẫn /tracking, chọn "Bật Camera" để mở
      song song màn hình giả lập Camera Cabin tại /camera.
    - Chọn một phương tiện thuộc CTA2026, kích hoạt camera và mô phỏng hành vi nhắm
      mắt kéo dài từ 1.5 giây hoặc ngáp từ 1.5 giây; quan sát chỉ số EAR/MAR, cảnh
      báo âm thanh, ảnh bằng chứng lưu Cloudinary và trạng thái đồng bộ về /tracking.
    - Chọn "Phát còi cabin khẩn cấp" trên /tracking để kiểm chứng tín hiệu cảnh báo
      tức thời trên /camera, hoạt động cả trong cùng trình duyệt lẫn xuyên thiết bị.
    - Tạm ngắt kết nối mạng hoặc bật chế độ Offline trong DevTools -> Network để
      kiểm chứng khả năng nhận diện Edge AI cục bộ và tự đồng bộ bù từ IndexedDB khi
      có kết nối mạng trở lại.

  Kịch bản 5 — Thống kê Phân tích và Xuất báo cáo Excel:
    - Truy cập mục "Phân tích" tại /analytics, lựa chọn khoảng thời gian thống kê,
      chuyển đổi giữa biểu đồ Đường và biểu đồ Cột, sau đó chọn "Xuất Báo Cáo Excel"
      để tải tập tin báo cáo định dạng .xlsx.

  Kịch bản 6 — Quản trị nền tảng lõi System Admin, VietQR và Chế độ Xem hộ:
    - Đăng nhập tại /overview/admin/login bằng tài khoản adminan / 123456.
    - Kiểm chứng 6 phân hệ quản trị: Tổng quan, Quản lý doanh nghiệp, Quản lý tài
      khoản, Công nợ & Thanh toán với tính năng gia hạn sinh mã VietQR động kèm đếm
      ngược 15 phút, Thống kê nền tảng và Quản lý Camera & Định vị.
    - Kích hoạt chế độ "Xem hộ" trên một doanh nghiệp để kiểm chứng cơ chế truy cập
      chỉ đọc SUPER_ADMIN_VIEW.

================================================================================
9. HƯỚNG DẪN TRIỂN KHAI LÊN MÔI TRƯỜNG THỰC TẾ
================================================================================

9.1. Phương án A — Triển khai Cloud phân tán theo kiến trúc đang vận hành
--------------------------------------------------------------------------------
  1. Cơ sở dữ liệu trên Supabase PostgreSQL:
     - Khởi tạo dự án PostgreSQL trên Supabase, lấy chuỗi kết nối Session Pooler
       cổng 5432 kèm tham số ?sslmode=require.
     - Thực thi lệnh đồng bộ lược đồ npx prisma db push và nạp dữ liệu mẫu
       npx prisma db seed hướng tới chuỗi kết nối này.

  2. Lưu trữ hình ảnh đám mây trên Cloudinary:
     - Đăng ký tài khoản Cloudinary và thu thập các thông số CLOUDINARY_CLOUD_NAME,
       CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.

  3. Dịch vụ AI trên Hugging Face Spaces với Docker SDK:
     - Khởi tạo Space mới với cấu hình SDK là Docker; tải lên toàn bộ mã nguồn và
       tập tin trọng số trong thư mục DriverLinkerAI/ gồm Dockerfile, api_server.py,
       requirements-cloud.txt, face_landmarker.task và yolov8n.pt hoặc best.pt.
     - Thu nhận địa chỉ dịch vụ công khai: https://<username>-drivelinker-ai.hf.space.

  4. Máy chủ Backend trên Render Web Service:
     - Liên kết kho lưu trữ GitHub với các thông số thiết lập:
         Root Directory : backend-next
         Build Command  : npm install && npm run build
         Start Command  : npm run start
     - Khai báo đầy đủ toàn bộ biến môi trường theo danh mục tại Mục 4.1.

  5. Giao diện Frontend trên Vercel:
     - Liên kết kho lưu trữ GitHub với các thông số thiết lập:
         Root Directory   : frontend
         Framework Preset : Vite
         Build Command    : npm run build
         Output Directory : dist
     - Khai báo các biến môi trường:
         VITE_API_BASE_URL = https://<ten-mien-backend-render>/api
         VITE_AI_HTTP_URL  = https://<username>-drivelinker-ai.hf.space
         VITE_AI_WS_URL    = wss://<username>-drivelinker-ai.hf.space/ws/detect

9.2. Phương án B — Triển khai tập trung trên máy chủ VPS bằng Docker Compose
--------------------------------------------------------------------------------
  1. Tạo tập tin .env tại thư mục gốc drivelinker/ chứa đầy đủ các biến môi trường
     theo cấu trúc khai báo trong docker-compose.yml gồm POSTGRES_*, DATABASE_URL,
     JWT_SECRET, CORS_ORIGIN, IOT_API_KEY, AI_SERVICE_URL, CLOUDINARY_*,
     CRON_SECRET, VITE_API_BASE_URL, VITE_AI_WS_URL và VITE_AI_HTTP_URL.
  2. Cập nhật tên miền và đường dẫn chứng chỉ SSL Let's Encrypt trong tập tin
     nginx/default.conf.
  3. Biên dịch và khởi chạy đồng bộ toàn bộ 5 dịch vụ container gồm PostgreSQL
     PostGIS, Backend, Frontend, AI Service và Nginx:
       docker compose up -d --build
  4. Khởi tạo cấu trúc bảng và nạp dữ liệu mẫu lần đầu trong container Backend:
       docker compose exec drivelinker-be npx prisma db push
       docker compose exec drivelinker-be npx prisma db seed

================================================================================
10. KIỂM THỬ CHẤT LƯỢNG MÃ NGUỒN VÀ KHẮC PHỤC SỰ CỐ THƯỜNG GẶP
================================================================================

10.1. Các lệnh kiểm tra chất lượng và kiểm thử tự động
--------------------------------------------------------------------------------
  - Kiểm tra quy chuẩn mã nguồn và biên dịch Frontend:
      cd frontend
      npm run lint
      npm run build

  - Kiểm tra biên dịch Backend:
      cd backend-next
      npm run build

  - Thực thi bộ kiểm thử API Smoke Test khi Backend đang hoạt động tại cổng 3000:
      cd backend-next
      node tests/api_smoke_test.mjs

10.2. Hướng dẫn khắc phục một số sự cố thường gặp
--------------------------------------------------------------------------------
  1. Xung đột cổng 3000 EADDRINUSE hoặc khóa tập tin Prisma EPERM:
     - Nguyên nhân: Đang tồn tại tiến trình Node.js cũ lắng nghe trên cổng 3000 và
       giữ khóa tập tin query_engine-windows.dll.node.
     - Biện pháp khắc phục trên Windows PowerShell:
         Get-NetTCPConnection -LocalPort 3000 -State Listen | Where-Object OwningProcess -gt 0 | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
       Sau đó thực thi lại lệnh npx prisma generate và npm run dev.

  2. Lỗi không kết nối được cơ sở dữ liệu P1001: Can't reach database server:
     - Nguyên nhân: Dịch vụ PostgreSQL cục bộ chưa khởi động hoặc giá trị
       DATABASE_URL trong backend-next/.env chưa chính xác.
     - Biện pháp khắc phục: Khởi động dịch vụ PostgreSQL cục bộ hoặc cập nhật lại
       chuỗi kết nối Supabase hợp lệ kèm ?sslmode=require, sau đó khởi động lại
       máy chủ Backend.

  3. Lỗi thiếu cột dữ liệu sau khi cập nhật mã nguồn mới từ Git:
     - Nguyên nhân: Lược đồ schema.prisma đã được bổ sung cột mới nhưng chưa đồng
       bộ xuống cơ sở dữ liệu hiện tại.
     - Biện pháp khắc phục: Chạy lần lượt npx prisma generate và npx prisma db push
       trong thư mục backend-next, sau đó khởi động lại dịch vụ.

  4. Trình duyệt trên thiết bị di động không cấp quyền Camera hoặc GPS tại /camera:
     - Nguyên nhân: Cơ chế bảo mật của trình duyệt yêu cầu giao thức HTTPS hoặc
       localhost để cấp quyền truy cập MediaDevices và Geolocation.
     - Biện pháp khắc phục: Truy cập ứng dụng thông qua tên miền có chứng chỉ SSL
       HTTPS và chấp thuận yêu cầu cấp quyền Camera cùng Vị trí trên trình duyệt.

================================================================================
                                    KẾT THÚC
================================================================================
