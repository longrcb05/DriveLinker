import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const proxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
      '/bang_chung': {
        target: proxyTarget,
        changeOrigin: true,
        rewrite: (rawPath: string) => {
          const stripped = rawPath.replace(/^\/bang_chung\/+/, '');
          const parts = stripped.split('/').filter(Boolean);
          const knownFolders = new Set(['CanhBaoDo', 'CanhBaoCam', 'CanhBaoVang', 'Unknown']);
          if (parts.length >= 2 && knownFolders.has(parts[0])) {
            return `/api/tracking/ai-evidence/file?folder=${encodeURIComponent(parts[0])}&file=${encodeURIComponent(parts.slice(1).join('/'))}`;
          }
          const fileName = parts[parts.length - 1] || stripped;
          const upper = fileName.toUpperCase();
          let folder = 'CanhBaoVang';
          if (upper.startsWith('UNKNOWN_') || upper.includes('KHONG_THAY_KHUON_MAT')) {
            folder = 'Unknown';
          } else if (
            upper.startsWith('DO_') ||
            upper.startsWith('DANGER_') ||
            upper.includes('NGU_GAT') ||
            upper.includes('GUC_DAU') ||
            upper.includes('CANH_BAO_DO')
          ) {
            folder = 'CanhBaoDo';
          } else if (
            upper.startsWith('CAM_') ||
            upper.startsWith('ORANGE_') ||
            upper.includes('NGAP_SAU') ||
            upper.includes('NGAP_LIEN_TUC')
          ) {
            folder = 'CanhBaoCam';
          }
          return `/api/tracking/ai-evidence/file?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(fileName)}`;
        },
      },
      '/uploads': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
});
