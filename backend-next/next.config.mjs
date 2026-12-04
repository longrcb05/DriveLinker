import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' } : {}),
  outputFileTracingRoot: __dirname,
  reactStrictMode: true,
  // CORS cho /api/:path* được xử lý động trong src/middleware.ts
  // để hỗ trợ https://drive-linker-update.vercel.app và localhost khi dev cùng Access-Control-Allow-Credentials: true
};

export default nextConfig;

