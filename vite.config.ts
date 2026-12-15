import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';

// 版本號：git commit 短碼＋建置時間，顯示在圖層選單底部，方便確認手機上跑的是哪一版
function appVersion() {
  let sha = 'dev';
  try {
    sha = execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    /* 沒有 git 時用 dev */
  }
  const t = new Date(Date.now() + 8 * 3600_000).toISOString().slice(5, 16).replace('T', ' ');
  return `${sha} · ${t}`;
}

// public/ 裡要一起預先快取的檔案
const PUBLIC_FILES = [
  'manifest.webmanifest',
  'airports.json',
  'icons/favicon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

/** 建置時產生 sw.js：填入這次建置的所有檔案與版本號（不用第三方 PWA 套件） */
function serviceWorker(): Plugin {
  return {
    name: 'earth-explorer-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = [...Object.keys(bundle).filter((f) => f !== 'sw.js'), ...PUBLIC_FILES]
        .map((f) => `./${f}`)
        .sort();
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 10);
      const source = readFileSync(new URL('./sw-template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__ASSETS__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // 相對路徑：放在 GitHub Pages 的 /<repo>/ 子路徑下也能用
  base: './',
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [react(), tailwindcss(), serviceWorker()],
  server: { port: 5174 },
});
