import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);

// 請瀏覽器把本站資料（圖磚快取、航線紀錄）標成「持續保存」，空間不足時才不會被自動清掉。
// Chrome 會依使用情況（加入書籤、安裝成 App、常常開）自動決定要不要同意，不會跳視窗。
void navigator.storage?.persist?.().catch(() => false);

// PWA：只在正式版註冊 service worker（開發模式不快取，避免改了程式卻看到舊版）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        // 手機常把 App 放背景很久：每次切回來就檢查有沒有新版
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch((err) => {
        console.warn('Service worker 註冊失敗', err);
      });
  });
}
