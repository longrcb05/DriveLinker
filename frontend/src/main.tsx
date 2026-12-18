import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initResponsiveViewport } from './config/viewportConfig';
import App from './App';
import 'leaflet/dist/leaflet.css';
import './theme-colors.css';
import './index.css';

// Khởi chạy cấu hình tự động co giãn theo kích thước màn hình trước lần render đầu tiên (tránh giật CLS)
initResponsiveViewport();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
