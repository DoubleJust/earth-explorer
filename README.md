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

## 夜景模式（Earth at Night）

右上角（手機在搜尋欄下方）的「白天／夜景」切換，切換時畫面淡出淡入。

- **畫面組成**：白天那一側是 Esri 衛星影像；夜晚那一側疊上 NASA Black Marble 2016 夜間燈光，晨昏帶平滑過渡。地形、3D 傾斜、旋轉、縮放、搜尋、標記照常可用。
- **晨昏線**：依模擬時間（UTC）計算太陽直射點（USNO 低精度太陽位置公式，誤差約 0.01°），每張燈光圖磚逐點算太陽高度角：地平線上 3° 以上全透明、地平線下 8° 以下全亮。
- **時間面板**：顯示 UTC 與本地時間；播放／暫停、速度（即時、1 分/秒、10 分/秒、1 小時/秒）、拖曳調整一天中的時刻、±1 小時、±1 天、「現在」。
- **放大後的深色街道圖**：NASA 燈光約 500 m 一個像素，放大會糊成光斑；所以 zoom 8.5 → 10 之間，畫面中心若是夜晚，就把燈光淡出、換成深色向量街道圖（暖色發光道路、深色建築、米白地名，`src/lib/nightStreets.ts`）。畫面中心是白天時維持衛星影像。
- **全球燈光**：勾選後不分晝夜顯示全球燈光（類似 NASA 的 Earth at Night 合成圖）。

### 資料來源與限制

| 項目 | 內容 |
|---|---|
| 圖層 | NASA GIBS `VIIRS_Black_Marble`（2016-01-01），Web Mercator 圖磚 |
| 網址 | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png` |
| 金鑰 | 不需要；允許跨網域讀取像素 |
| 授權 | NASA 影像原則上不受著作權限制，可自由使用，需標示來源（已放在地圖右下角版權標示） |
| 解析度 | 最大 zoom 8（約 500 m／像素）；再放大時沿用 zoom 8 影像放大，會變模糊 |
| 年份 | 2016 年合成圖，不是即時燈光；之後新蓋的城市不會出現 |

替代方案：同一服務的 `VIIRS_CityLights_2012`（2012 年，JPEG）；需要較新或每日資料時，可用 NASA Black Marble VNP46 產品（需 Earthdata 帳號下載後自行切圖磚）。

### 相關檔案

- `src/lib/nightLights.ts`：太陽位置計算、`night://` 圖磚協定（取 Black Marble 原圖 → 依時間算透明度 → 回傳 ImageBitmap）
- `src/lib/engine.ts`：`setNightMode()`、`setSimTime()`、`setNightAllLights()`；夜景樣式（衛星影像＋燈光圖層、夜間大氣光暈）
- `src/components/NightMode.tsx`：白天／夜景切換鈕、時間面板
- `src/App.tsx`、`src/components/ControlPanel.tsx`、`src/components/InfoCard.tsx`：接上切換狀態、圖層選單提示、手機版卡片位置

## 飛行路線（3D Flight Routes）

右側工具列的飛機按鈕打開「飛行路線」面板（電腦在左上、手機在下方）。

- **3D 弧線**：兩個機場之間沿大圓（地表最短路徑）取樣，每點依 sin 曲線抬高（起降貼地、中間最高，最高點約為距離的 14%，上限 1,600 km），再畫成發光線條。地面另有一條同色虛線是航線在地表的投影。被地球擋住的部分會自動隱藏，跨換日線的航線（例如台北→洛杉磯）也連續。
- **飛機**：沿著弧線飛行，機頭對準前進方向；沒在播放時，選取的航線中間會停一架飛機。
- **航線搜尋**：Departure／Destination 輸入 IATA 三碼（TPE、NRT、FRA、LHR）、機場名稱、城市（英文，或台北、東京、巴黎等常用中文名）、國家（例如「日本」）。Add Route 新增、Clear Routes 清除全部自訂航線。可同時顯示多條。
- **My Travel Routes**：新增旅行名稱、顏色，逐段填出發／抵達機場、航班編號、日期、時間；或在「快速輸入」打 `TPE → IST → ATH → DBV → VIE → MUC → TPE` 按「套用」自動拆成各段。每趟旅行一個顏色，整趟或單一段都可以隱藏；可編輯、刪除。
- **點擊航線**：點地球上的弧線或機場點，面板顯示航線名稱、出發地、目的地、國家、大圓距離（km／mi）、航班資訊，攝影機平滑移到能看到整段的傾斜視角。
- **播放**：依序播放全部顯示中的航線（或單一旅行、單一段）：每段先移動攝影機，再逐步畫線、飛機同步飛過去；可暫停、繼續、重播、停止。
- **儲存**：所有航線與旅行存在瀏覽器 LocalStorage（`earth-explorer.flights.v1`），重新整理後仍在；不會上傳到任何伺服器。換手機或清除瀏覽器資料就不會保留。

### 機場資料

| 項目 | 內容 |
|---|---|
| 來源 | [OurAirports](https://ourairports.com/data/) `airports.csv`（公共領域） |
| 收錄 | 有 IATA 三碼的大型、中型機場，以及有定期航班的小型機場，共約 5,300 座 |
| 欄位 | IATA、機場名稱、城市、國家代碼、緯度、經度、規模 |
| 檔案 | `public/airports.json`（約 390 KB，gzip 後約 150 KB），第一次打開面板或已有航線時才下載，之後離線可用 |
| 更新 | 下載最新 `airports.csv` 後執行 `python -I scripts/build-airports.py <airports.csv> public/airports.json` |
| 金鑰 | 不需要 |

中文城市名稱只是對照表（`src/lib/zhAirportNames.ts`），座標一律來自 OurAirports；國名用瀏覽器內建的繁中翻譯。

**注意**：航線是使用者自行建立的視覺化路線，不代表航空公司實際提供該航班；航班編號、日期、時間都是使用者自己輸入的紀錄，App 不會自行產生航班資訊。要顯示真實航班（時刻、延誤、即時位置）需要另外串接航班資料 API（通常要金鑰與付費方案）。

### 技術說明與相關檔案

這個版本用 MapLibre GL（不是 Cesium），所以 3D 弧線用 MapLibre 的自訂 WebGL 圖層自己畫：地球投影下 MapLibre 提供「單位球 → 螢幕」的矩陣，把每個點的經緯度（Cartographic）加上高度換成 3D 座標後投影，再在螢幕上展開成固定像素寬的發光帶；飛機是面向螢幕的貼圖（Billboard）。放大到 MapLibre 切成平面地圖時改用 Web Mercator 座標並跟著過渡比例混合。

- `src/lib/flightGeo.ts`：大圓距離（haversine）、大圓插值、弧線高度、座標轉換
- `src/lib/flightLayer.ts`：3D 弧線與飛機的 WebGL 圖層、點擊判斷
- `src/lib/flightManager.ts`：地面虛線、機場點與標籤、攝影機取景、播放器（逐段繪製、暫停、重播）
- `src/lib/airports.ts`、`src/lib/zhAirportNames.ts`：機場資料載入與搜尋
- `src/lib/flightSegments.ts`、`src/hooks/useFlights.ts`：航線／旅行資料與 LocalStorage
- `src/components/FlightPanel.tsx`：面板（搜尋、My Travel Routes、旅行編輯、航線資訊、播放控制）
- `scripts/build-airports.py`：從 OurAirports 產生 `public/airports.json`

### 個人飛行紀錄（2026-12 更新）

- **飛行時間**：每段可填「飛行時間（時／分）」；沒填的段在統計時用距離估計（800 km/h ＋ 30 分鐘），護照上會標「≈」。
- **航空公司**：輸入航班編號（BR198、JX 800、EVA198 都可以）自動帶出航空公司名稱與 logo，顯示在 My Travel Routes 與航線資訊。
  - 名稱：`public/airlines.json`，由 `scripts/build-airlines.py` 從 OpenFlights（ODbL）產生，並手動更新現役航空公司（例如 JX 星宇、IT 台灣虎航）。
  - Logo：`https://pics.avs.io/200/70/<IATA兩碼>.png`（只送出航空公司代碼）。
- **備份／還原**：「備份」把所有航線與旅行存成一個 JSON 檔（iPhone 會存到「檔案」App，可放 iCloud Drive）；「還原」讀回備份檔，同一筆以備份為準、其他保留。換手機或瀏覽器資料被清除時用它搬資料。
- **飛行護照（英文）**：「飛行護照」按鈕產生 1125×2000 的 PNG：世界地圖與航線、去過國家的國旗、FLIGHTS／FLIGHT DISTANCE／FLIGHT TIME／AIRPORTS／AIRLINES、護照機讀碼風格的兩行字。可選要算哪些旅行、英文名字、頭像照片（照片不儲存）。手機用分享選單（可存到照片），電腦直接下載 PNG。圖片在裝置上產生，不上傳；地圖輪廓為 Natural Earth 1:110m（公共領域，`public/land-110m.json`，`scripts/build-land.py`），Miller 圓柱投影（北緯 84° 到南緯 57°），接縫優先放大西洋（美洲在右），有航線跨大西洋才改放太平洋；國旗圖片來自 flagcdn.com。
- **鏡頭跟著飛機**：播放面板的攝影機按鈕（預設開）。每段先移到出發機場，畫線時地圖中心平滑跟著飛機、稍微拉近；手動拖曳或縮放後，這一段就不再搶鏡頭；全部播完拉遠看到所有航線。關掉則每段都取景整條航線。
- **飛機圖案**：俯視客機（後掠翼、雙發動機、駕駛艙窗），金屬漸層機身＋航線顏色的光暈（`src/lib/planeShape.ts`）。

## 星空背景與載入畫面

- **星空＋銀河**（`src/lib/starfield.ts`）：最底層的自訂 WebGL 圖層，逐像素反推視線方向，星空固定在地球座標系，轉動地球時星空跟著轉。星星由雜湊在方向空間產生；銀河是第一次繪製時用 GPU 算的 4096×1024 貼圖（只涵蓋銀河帶 ±34°，含成團星雲、細碎顆粒、暗塵帶；雜訊用整數雜湊，避免 GPU 浮點誤差造成方塊），依標準赤道→銀河座標旋轉貼上。疊加方式是加光，不影響地球邊緣的大氣光暈；放大到平面地圖時不畫。
- **載入畫面**：金屬地球圖（`public/loading-globe.jpg`），邊緣用放射狀遮罩淡進背景。
- **本機快取狀態**：圖層選單底部顯示快取的圖磚數、占用空間，以及瀏覽器是否同意「持續保存」（開頁時會請求，空間不足時才不會被自動清掉）。
