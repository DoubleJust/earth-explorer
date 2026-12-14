# Earth Explorer · MapLibre 版

和 `earth-explorer/`（CesiumJS 版）功能與介面相同，地圖引擎換成 **MapLibre GL JS**（開源向量地圖程式庫），
用來比較「好看、輕快、適合手機」的做法。全部資料來源免金鑰。

```powershell
cd earth-explorer-maplibre
npm install
npm run dev
```

開啟 <http://localhost:5174>（Cesium 版是 5173，兩個可以同時開來比較）。

## 和 Cesium 版的差異

| | Cesium 版 | MapLibre 版 |
|---|---|---|
| 地圖 | 預先繪好的圖片圖磚 | **向量圖磚**，瀏覽器即時繪製，文字任何縮放都清楚 |
| 地名 | 英文為主 | **優先顯示繁體中文**（`name:zh-Hant` → `name:zh` → 當地名稱） |
| 建置大小 | 約 12 MB（程式 gzip 約 1.2 MB） | **約 2 MB**（程式 gzip 約 0.5 MB） |
| 3D | 完整 3D 引擎、自由視角、地形最真實 | 地球模式 + 3D 地形 + 傾斜（最大 80°） |
| 衛星影像 | Esri（可選 Bing／ion） | Esri + 向量中文地名疊加 |

## 資料來源

- 向量地圖與樣式：[OpenFreeMap](https://openfreemap.org/)（Liberty、Bright 樣式，資料 © OpenStreetMap contributors）
- 衛星影像：Esri World Imagery
- 地形：AWS Terrain Tiles（Terrarium）
- 搜尋：OSM Nominatim／Photon

## 主要檔案

- `src/lib/engine.ts`：MapLibre 引擎，提供與 Cesium 版相同的方法（UI 元件因此可共用）
- `src/lib/layerDefs.ts`：街道地圖／淺色地圖／衛星影像
- 其餘 `components/`、`hooks/`、`geocode.ts` 與 Cesium 版相同

## PWA（可安裝到手機桌面、離線開啟）

只有正式版（`npm run build`）會啟用，開發模式不會快取，避免改了程式卻看到舊版。

- **安裝**：手機用 Chrome / Safari 開網址 → 選單「加到主畫面」，之後會像 App 一樣全螢幕開啟。
- **第二次起秒開**：程式本體（約 2 MB）安裝時一次存進手機；之後只檢查有沒有新版（最多等 3 秒，網路慢就直接用手機裡的版本）。
- **看過的地圖會留著**：地圖圖磚、字型、衛星影像、地形由網頁本身（`src/lib/tileCache.ts`，`cached://` 自訂協定）存進 Cache Storage，最多 4000 張（約 100–200 MB 以內），超過自動刪最舊的。不靠 service worker，因為 iPhone Safari 不一定把地圖 Web Worker 的請求交給它。主控台輸入 `__tileStats` 可看快取命中數。
- **搜尋需要網路**：Nominatim / Photon 不快取。
- 相關檔案：`sw-template.js`（快取規則）、`vite.config.ts` 內的 `serviceWorker()`（建置時填入檔案清單與版本號）、`public/manifest.webmanifest`、`public/icons/`。

## 發佈到 GitHub Pages

`vite.config.ts` 用相對路徑（`base: './'`），放在 `https://<帳號>.github.io/<repo>/` 底下也能運作。

1. 在 GitHub 建一個新的 repo，把這個資料夾推上去（`main` 分支）。
2. repo 的 **Settings → Pages → Source** 選 **GitHub Actions**。
3. 之後每次推到 `main`，`.github/workflows/deploy.yml` 會自動建置並發佈，約 1–2 分鐘。
