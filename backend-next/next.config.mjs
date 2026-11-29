/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // CORS cho /api/:path* được xử lý động trong src/middleware.ts
  // để hỗ trợ https://drive-linker-update.vercel.app và localhost khi dev cùng Access-Control-Allow-Credentials: true
};

export default nextConfig;

