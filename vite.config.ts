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

// public/ 裡要一起預先快取的檔案（manifest 由下面的外掛產生，不在這裡）
const PUBLIC_FILES = [
  'airports.json',
  'airlines.json',
  'land-110m.json',
  'loading-globe.jpg',
  'icons/favicon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

const ICON_FILES = PUBLIC_FILES.filter((f) => f.startsWith('icons/'));
const hashFiles = (files: string[]) => {
  const h = createHash('sha256');
  for (const f of files) h.update(f).update(readFileSync(new URL(`./public/${f}`, import.meta.url)));
  return h.digest('hex').slice(0, 8);
};

/**
 * 圖示網址加上內容雜湊（?v=xxxx）：iPhone「加入主畫面」會依網址快取圖示，
 * 網址不變就一直用舊圖；換圖時雜湊跟著變，Safari 才會抓新的。
 */
function versionedIcons(): Plugin {
  const v = hashFiles(ICON_FILES);
  const manifest = () => {
    const m = JSON.parse(readFileSync(new URL('./manifest.template.webmanifest', import.meta.url), 'utf8'));
    for (const icon of m.icons) icon.src = `${icon.src}?v=${v}`;
    return JSON.stringify(m, null, 2);
  };
  return {
    name: 'earth-explorer-icons',
    transformIndexHtml: (html) =>
      html.replace(/(\.\/(?:icons\/[\w-]+\.png|manifest\.webmanifest))"/g, `$1?v=${v}"`),
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(manifest());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest() });
    },
  };
}

/** 建置時產生 sw.js：填入這次建置的所有檔案與版本號（不用第三方 PWA 套件） */
function serviceWorker(): Plugin {
  return {
    name: 'earth-explorer-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = [...Object.keys(bundle).filter((f) => f !== 'sw.js'), ...PUBLIC_FILES]
        .map((f) => `./${f}`)
        .sort();
      // 版本號要包含 public/ 檔案的「內容」：它們檔名固定，換圖示或更新機場資料時檔名不變，
      // 只看檔名的話版本號不變，舊的 service worker 會一直給舊檔案
      const version = createHash('sha256').update(files.join('\n')).update(hashFiles(PUBLIC_FILES)).digest('hex').slice(0, 10);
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
  plugins: [react(), tailwindcss(), versionedIcons(), serviceWorker()],
  server: { port: 5174 },
});
