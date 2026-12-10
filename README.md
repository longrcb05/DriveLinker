<a id="readme-top"></a>

<div align="center">

<img src="./frontend/public/icon-192.png" alt="DriveLinker Logo" width="96" height="96" />

# DriveLinker — Fleet Intelligence & AI Driver Safety

**`DRIVE SAFE · ARRIVE ALIVE`**

*Nền tảng **Quản lý Đội xe Đa doanh nghiệp (Multi-Tenant SaaS)** kết hợp **AI Giám sát An toàn Tài xế Thời gian thực**, **Định vị GPS vệ tinh độ chính xác cao (`<= 100m`)**, **Hoạt động Offline tự đồng bộ** và **Lưu trữ Ảnh bằng chứng trên Cloudinary CDN**.*

<p>
  <a href="https://drive-linker-update.vercel.app" target="_blank">
    <img src="https://img.shields.io/badge/LIVE_DEMO-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo" />
  </a>
  <a href="https://drivelinker-2hyz.onrender.com" target="_blank">
    <img src="https://img.shields.io/badge/BACKEND_API-Render-46E3B7?style=for-the-badge&logo=render&logoColor=0F172A" alt="Backend API" />
  </a>
  <a href="https://huggingface.co/spaces/longrcb05/drivelinker-ai" target="_blank">
    <img src="https://img.shields.io/badge/AI_ENGINE-Hugging_Face-FFD21E?style=for-the-badge&logo=huggingface&logoColor=0F172A" alt="AI Engine" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0F172A" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js" />
  <img src="https://img.shields.io/badge/Prisma-5-2D3748?style=flat-square&logo=prisma&logoColor=white" alt="Prisma" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Cloudinary-CDN-3448C5?style=flat-square&logo=cloudinary&logoColor=white" alt="Cloudinary" />
  <img src="https://img.shields.io/badge/Python-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/MediaPipe-Face_AI-0097A7?style=flat-square&logo=google&logoColor=white" alt="MediaPipe" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-3.x-38B2AC?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
</p>

[Đội ngũ phát triển](#-đội-ngũ-phát-triển-5-thành-viên) •
[Tính năng nổi bật](#-tính-năng-nổi-bật) •
[Kiến trúc hệ thống](#-kiến-trúc-hệ-thống) •
[Hệ thống cảnh báo AI](#-hệ-thống-cảnh-báo-ai-4-cấp-độ) •
[Cài đặt & Chạy Local](#-hướng-dẫn-cài-đặt--khởi-chạy-local)

</div>

---

## 👥 Đội ngũ phát triển (5 Thành viên)

<div align="center">

<table>
  <tr>
    <td align="center" width="20%">
      <a href="https://github.com/longrcb05">
        <img src="https://github.com/longrcb05.png?size=120" width="84" height="84" style="border-radius:50%" alt="Nguyễn Nhật Long" /><br />
        <sub><b>Nguyễn Nhật Long</b></sub>
      </a><br />
      <img src="https://img.shields.io/badge/Full--Stack_%26_Integration-0284C7?style=flat-square" alt="Role" /><br />
      <sub><code>@longrcb05</code></sub>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/Thienan1309">
        <img src="https://github.com/Thienan1309.png?size=120" width="84" height="84" style="border-radius:50%" alt="Nguyễn Phạm Thiên Ân" /><br />
        <sub><b>Nguyễn Phạm Thiên Ân</b></sub>
      </a><br />
      <img src="https://img.shields.io/badge/Full--Stack_%26_Security-7C3AED?style=flat-square" alt="Role" /><br />
      <sub><code>@Thienan1309</code></sub>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/NguyenMinhToan2501">
        <img src="https://github.com/NguyenMinhToan2501.png?size=120" width="84" height="84" style="border-radius:50%" alt="Nguyễn Minh Toàn" /><br />
        <sub><b>Nguyễn Minh Toàn</b></sub>
      </a><br />
      <img src="https://img.shields.io/badge/AI_Engineer-DC2626?style=flat-square" alt="Role" /><br />
      <sub><code>@NguyenMinhToan2501</code></sub>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/ngocbang1101">
        <img src="https://github.com/ngocbang1101.png?size=120" width="84" height="84" style="border-radius:50%" alt="Nguyễn Ngọc Bằng" /><br />
        <sub><b>Nguyễn Ngọc Bằng</b></sub>
      </a><br />
      <img src="https://img.shields.io/badge/Frontend_Developer-059669?style=flat-square" alt="Role" /><br />
      <sub><code>@ngocbang1101</code></sub>
    </td>
    <td align="center" width="20%">
      <a href="https://github.com/NhatMinh2004">
        <img src="https://github.com/NhatMinh2004.png?size=120" width="84" height="84" style="border-radius:50%" alt="Nhật Minh" /><br />
        <sub><b>Nhật Minh</b></sub>
      </a><br />
      <img src="https://img.shields.io/badge/Frontend_Developer-EA580C?style=flat-square" alt="Role" /><br />
      <sub><code>@NhatMinh2004</code></sub>
    </td>
  </tr>
</table>

</div>

| STT | Thành viên | Vai trò chính | Phân công chi tiết |
| :-: | :--- | :--- | :--- |
| **01** | **Nguyễn Nhật Long** (`@longrcb05`) | **Full-Stack & System Integration** | Tích hợp hệ thống FE–BE–AI, Live Tracking, Camera AI & Offline Auto-Sync (IndexedDB), GPS vệ tinh & Reverse Geocoding (`<= 100m`), Cloudinary CDN, Mobile UI/UX & PWA, Triển khai Cloud |
| **02** | **Nguyễn Phạm Thiên Ân** (`@Thienan1309`) | **Full-Stack & Security Lead** | Kiến trúc Backend Next.js API, Prisma ORM & PostgreSQL, Bảo mật JWT & Multi-Tenant Isolation, Quản lý Hợp đồng, Core Admin, Seed dữ liệu & Triển khai |
| **03** | **Nguyễn Minh Toàn** (`@NguyenMinhToan2501`) | **AI Engineer** | Phát triển module `DriverLinkerAI` (MediaPipe Face Landmarker, EAR/MAR/Head Pitch, YOLOv8), logic cảnh báo đa cấp, định vị thiết bị & triển khai Hugging Face Spaces |
| **04** | **Nguyễn Ngọc Bằng** (`@ngocbang1101`) | **Frontend Developer** | Giao diện Admin Portal, Quản lý Đội xe, Báo cáo & Phân tích hành vi, Đa ngôn ngữ (VI/EN), tối ưu trải nghiệm người dùng |
| **05** | **Nhật Minh** (`@NhatMinh2004`) | **Frontend Developer** | Giao diện Core Admin, Quản lý Doanh nghiệp đối tác, Gói thuê bao & Doanh thu hệ thống (Billing / Revenue) |

---

## ✨ Tính năng nổi bật

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🤖 Giám sát An toàn Tài xế bằng AI</h3>
      <ul>
        <li>Theo dõi thời gian thực các chỉ số <b>EAR</b> (mắt), <b>MAR</b> (miệng), <b>Head Pitch</b> (góc cúi đầu) trên khung hình chuẩn <code>640×480</code>.</li>
        <li>Ghi lại đúng <b>ảnh bằng chứng khoảnh khắc vi phạm (Peak Frame)</b> kèm thông số EAR/MAR/thời lượng chính xác.</li>
        <li>Cảnh báo âm thanh cabin, rung Haptic trên điện thoại và hỗ trợ điều phối viên bấm <b>Phát còi cabin khẩn cấp</b> từ xa.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>📡 Chế độ Ngoại tuyến (Offline-First) & Tự đồng bộ</h3>
      <ul>
        <li>Khi mất Internet, Camera tự chuyển sang <b>Offline Browser AI</b> (MediaPipe cục bộ) và phát <b>tiếng bíp cảnh báo tín hiệu</b> (mất mạng / có mạng lại).</li>
        <li>Toàn bộ ảnh bằng chứng, cảnh báo và lộ trình GPS vệ tinh được lưu an toàn trong <b>IndexedDB</b>.</li>
        <li><b>Tự động đồng bộ 100%</b> ngay khi có mạng trở lại mà tài xế không cần thao tác tay.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📍 Định vị GPS & Xem lại lộ trình</h3>
      <ul>
        <li>Lọc sai số GPS vệ tinh chặt <b><code>&lt;= 100m</code></b> (khóa GNSS <code>&lt;= 35m</code>), chặn nhiễu IP/trạm phát sóng và chốt chính xác điểm dừng cuối cùng.</li>
        <li>Phân giải tọa độ sang địa chỉ thực tế chuẩn từng <b>1–2 số nhà</b> với <b>ArcGIS World ReverseGeocode</b> + fallback <b>Nominatim <code>zoom=17</code></b>.</li>
        <li>Xem lại hành trình với 5 mốc thời gian (<code>1h · 4h · 8h · 24h · Tùy chọn</code>), bản đồ Thường / Vệ tinh và thống kê quãng đường – tốc độ.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>☁️ Cloudinary CDN & Multi-Tenant SaaS</h3>
      <ul>
        <li>Đẩy ảnh bằng chứng AI trực tiếp lên <b>Cloudinary CDN</b> (<code>org_&lt;id&gt;/&lt;MucCanhBao&gt;</code>) — giải phóng hoàn toàn dung lượng ảnh nhị phân khỏi PostgreSQL, kèm cơ chế tự động fallback về DB khi Cloud gián đoạn.</li>
        <li>Cô lập dữ liệu hoàn toàn giữa các doanh nghiệp (<b>Multi-Tenant</b>), đầy đủ phân hệ Đội xe, Hợp đồng, Duyệt đơn giá, Phân tích và Chuông cảnh báo đếm ngược mỗi <code>8s</code>.</li>
        <li>Tối ưu giao diện <b>Mobile Responsive & PWA</b> (thêm ra màn hình chính iOS/Android với biểu tượng DriveLinker).</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🚨 Hệ thống Cảnh báo AI (4 Cấp độ)

| Cấp độ | Hành vi phát hiện | Phản ứng tự động | Thư mục lưu Cloudinary |
| :--- | :--- | :--- | :--- |
| 🔴 **Cảnh báo Đỏ** *(Khẩn cấp)* | Ngủ gật kéo dài (`>= 1.5s`), Gục đầu nhắm mắt (`>= 0.7s`) | Kích hoạt còi báo động khẩn cấp Cabin + Rung mạnh + Ghi bằng chứng | `.../CanhBaoDo/` |
| 🟠 **Cảnh báo Cam** *(Nguy hiểm)* | Ngáp sâu kéo dài (`>= 3.0s`), Lặp lại 5 lần cảnh báo Vàng / 10 phút | Phát giọng nói nhắc tài xế tập trung + Ghi bằng chứng | `.../CanhBaoCam/` |
| 🟡 **Cảnh báo Vàng** *(Lưu ý)* | Chớp mắt chậm (`>= 0.33s`), Ngáp nhẹ / dấu hiệu mệt mỏi sớm | Hiển thị cảnh báo đèn vàng Taplo Cabin + Ghi bằng chứng | `.../CanhBaoVang/` |
| ⚫ **Unknown** *(Mất tín hiệu mặt)* | Camera bị che khuất / không phát hiện khuôn mặt tài xế | Phát cảnh báo giọng nói nhắc chỉnh lại góc Camera + Ghi bằng chứng | `.../Unknown/` |

---

## 🏗️ Kiến trúc hệ thống

```mermaid
flowchart LR
    subgraph Client["📱 Driver Camera & Fleet Web (Vercel)"]
        CAM["DriverCamera (/camera)<br/>WebSocket + Offline AI + GNSS GPS"]
        IDB[("IndexedDB<br/>Hàng đợi Offline Auto-Sync")]
        WEB["Dashboard & LiveTracking<br/>Bản đồ Leaflet + Route Playback"]
    end

    subgraph AI["🧠 AI Inference (Hugging Face Spaces)"]
        HF["DriverLinkerAI (FastAPI)<br/>MediaPipe Face Landmarker<br/>EAR / MAR / Pitch"]
    end

    subgraph Backend["⚙️ Backend API (Render)"]
        API["Next.js App Router API<br/>JWT Multi-Tenant · TrackingService<br/>EvidenceService · ReverseGeocode"]
    end

    subgraph Cloud["☁️ Cloud Storage & Database"]
        CLD[("Cloudinary CDN<br/>Ảnh bằng chứng AI")]
        DB[("Supabase PostgreSQL<br/>Metadata · GPS Logs · Alerts")]
    end

    CAM -- "Khung hình 640×480 (WS)" --> HF
    CAM -. "Khi mất mạng" .-> IDB
    IDB -. "Tự đồng bộ khi có mạng" .-> API
    HF -- "Telemetry + Peak Evidence" --> API
    CAM -- "GPS (<=100m) + Offline Sync" --> API
    API -- "1. Upload trực tiếp" --> CLD
    API -- "2. Lưu URL + Metadata" --> DB
    WEB -- "REST API (Polling / Auth)" --> API
    WEB -- "Tải ảnh trực tiếp từ CDN" --> CLD
```

---

## 🧰 Công nghệ & Hạ tầng triển khai

| Thành phần | Stack công nghệ | Môi trường Production |
| :--- | :--- | :--- |
| **Frontend** (`frontend/`) | React 19, TypeScript, Vite 8, Tailwind CSS, Leaflet, Recharts, MediaPipe Tasks Vision | [Vercel](https://drive-linker-update.vercel.app) |
| **Backend** (`backend-next/`) | Next.js 16 (App Router), TypeScript, Prisma 5, Zod, `jose` (JWT), `bcryptjs` | [Render](https://drivelinker-2hyz.onrender.com) |
| **AI Service** (`DriverLinkerAI/`) | Python 3.10+, FastAPI, WebSocket, OpenCV, MediaPipe, Pillow | [Hugging Face Spaces](https://huggingface.co/spaces/longrcb05/drivelinker-ai) |
| **Database** | PostgreSQL (Session Pooler) | **Supabase** |
| **Media CDN** | Signed SHA-1 REST Upload API (Zero external SDK) | **Cloudinary** |

---

## 📁 Cấu trúc thư mục

```text
DriveLinker/
├── frontend/                     # React + TypeScript + Vite Web App & PWA
│   ├── public/                   # PWA icons (192/512/apple-touch-icon), manifest, âm thanh cảnh báo
│   └── src/
│       ├── api/                  # Axios client, auth, dashboard, tracking, contract services
│       ├── components/           # VehicleRoutePlayback, FleetAlertBell, Modals...
│       ├── render/               # Overview, LiveTracking, DriverCamera, Fleet, Analytics, Admin...
│       └── utils/                # localOfflineAiEngine, offlineSyncManager, reverseGeocode...
├── backend-next/                 # Next.js Backend API & Prisma ORM
│   ├── prisma/                   # schema.prisma (Multi-Tenant + AiEvidenceImage) & seed.ts
│   ├── scripts/                  # migrate-evidence-to-cloudinary.ts
│   └── src/
│       ├── app/api/              # REST Endpoints (/auth, /tracking, /ai, /alerts, /dashboard, /admin...)
│       ├── lib/                  # prisma.ts, cloudinaryStorage.ts
│       └── tracking/             # TrackingService (GPS <= 100m), EvidenceService (Cloudinary + DB fallback)
├── DriverLinkerAI/               # Python AI Engine (api_server.py cho Cloud & main.py cho Localhost)
└── README.md
```

---

## 🚀 Hướng dẫn Cài đặt & Khởi chạy (Local)

### Yêu cầu môi trường
- **Node.js** `>= 18.x` *(khuyên dùng Node 20 / 22)*
- **Python** `3.10+` *(chỉ cần khi chạy AI Server cục bộ)*
- **PostgreSQL** cục bộ hoặc chuỗi kết nối **Supabase**

### 1. Tải mã nguồn
```bash
git clone https://github.com/longrcb05/DriveLinker.git
cd DriveLinker
```

### 2. Khởi chạy Backend (`backend-next`)
```bash
cd backend-next
npm install
npx prisma generate
npx prisma db push
npm run dev
```
> Backend chạy tại `http://localhost:3000`.

<details>
<summary><b>🔑 Xem danh sách biến môi trường mẫu (<code>backend-next/.env</code>)</b></summary>

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require"
JWT_SECRET="your-strong-jwt-secret"

# Lưu trữ ảnh bằng chứng AI trên Cloudinary (miễn phí)
CLOUDINARY_CLOUD_NAME="your_cloud_name"
CLOUDINARY_API_KEY="your_api_key"
CLOUDINARY_API_SECRET="your_api_secret"
CLOUDINARY_FOLDER="drivelinker-evidence"
```

</details>

### 3. Khởi chạy Frontend (`frontend`)
```bash
cd frontend
npm install
npm run dev
```
> Frontend chạy tại `http://localhost:5173`.

### 4. Khởi chạy AI Server cục bộ (`DriverLinkerAI` — tùy chọn)
```bash
cd DriverLinkerAI
pip install -r requirements-cloud.txt
uvicorn api_server:app --host 0.0.0.0 --port 7860
```

---

## 🔧 Xử lý lỗi thường gặp (Troubleshooting)

<details>
<summary><b>1. Lỗi màn hình trắng trang Overview / <code>Invalid hook call</code></b></summary>

Xung đột cache giữa `react-leaflet` và Vite. Tắt server (`Ctrl + C`), xóa `frontend/node_modules` và `package-lock.json`, sau đó chạy lại:
```bash
cd frontend
npm install
npm run dev --force
```

</details>

<details>
<summary><b>2. Lỗi <code>TS6133: '...' is declared but its value is never read</code> khi build</b></summary>

TypeScript bật kiểm tra chặt biến/import thừa. Mở file báo lỗi trong VS Code, nhấn `Shift + Alt + O` để dọn import thừa, lưu file và chạy lại `npm run build`.

</details>

<details>
<summary><b>3. Lỗi <code>P1001: Can't reach database server</code> khi chạy <code>prisma db push</code></b></summary>

Dịch vụ PostgreSQL cục bộ đang tắt hoặc chưa trỏ đúng Supabase. Bật PostgreSQL local hoặc truyền chuỗi kết nối Supabase (`?sslmode=require`) vào `DATABASE_URL` trước khi chạy `npx prisma db push`.

</details>

---

<div align="center">

**DriveLinker** · Built with ❤️ by **5 Capstone 1 Members**

[![Back to Top](https://img.shields.io/badge/⬆_Lên_đầu_trang-0F172A?style=for-the-badge)](#readme-top)

</div>
