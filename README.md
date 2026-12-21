# Earth Explorer · MapLibre 版

互動式 3D 地球 PWA：搜尋地點、街道／衛星底圖、3D 地形、自訂標記、夜景模式、3D 飛行路線與個人飛行紀錄。
地圖引擎是 **MapLibre GL JS**（開源向量地圖程式庫），全部資料來源免金鑰。

- 網址：<https://doublejust.github.io/earth-explorer/>（推到 `main` 由 GitHub Actions 自動發佈）
- 本機開發：

```powershell
cd earth-explorer-maplibre
npm install
npm run dev
```

開啟 <http://localhost:5174>。版本號（git commit 短碼＋建置時間）顯示在圖層選單底部，方便確認手機上跑的是哪一版。

## 和 Cesium 版的差異

最早同時做了 Cesium 版（`earth-explorer/`，只在本機）與這個版本比較，之後以這個版本為主，新功能只加在這裡。

| | Cesium 版 | MapLibre 版 |
|---|---|---|
| 地圖 | 預先繪好的圖片圖磚 | **向量圖磚**，瀏覽器即時繪製，文字任何縮放都清楚 |
| 地名 | 英文為主 | **優先顯示繁體中文**（`name:zh-Hant` → `name:zh` → 當地名稱） |
| 建置大小 | 約 12 MB（程式 gzip 約 1.2 MB） | **約 3.3 MB**（含機場、航空公司、陸地輪廓資料；程式 gzip 約 0.4 MB） |
| 3D | 完整 3D 引擎、自由視角、地形最真實 | 地球模式 + 3D 地形 + 傾斜（最大 80°）；航線、星空用自訂 WebGL 圖層 |
| 衛星影像 | Esri（可選 Bing／ion） | Esri + 向量中文地名疊加 |

## 資料來源

全部免金鑰。

| 用途 | 來源 | 授權／備註 |
|---|---|---|
| 向量地圖與樣式 | [OpenFreeMap](https://openfreemap.org/)（Liberty、Bright） | 資料 © OpenStreetMap contributors |
| 衛星影像 | Esri World Imagery | 需標示來源（已放在右下角） |
| 地形 | AWS Terrain Tiles（Terrarium） | |
| 地點搜尋 | OSM Nominatim（主要）＋Photon（補城市候選、備援） | 一律走網路，不快取 |
| 夜間燈光 | NASA GIBS `VIIRS_Black_Marble`（2016） | NASA 影像可自由使用，需標示來源 |
| 機場 | [OurAirports](https://ourairports.com/data/) | 公共領域；`public/airports.json` |
| 航空公司名稱 | [OpenFlights](https://github.com/jpatokal/openflights) `airlines.dat`＋手動更新 | ODbL；`public/airlines.json` |
| 航空公司 logo | `https://pics.avs.io/200/70/<IATA兩碼>.png` | 只送出航空公司代碼 |
| 護照地圖輪廓 | Natural Earth 1:110m 陸地（world-atlas） | 公共領域；`public/land-110m.json` |
| 護照國旗 | `https://flagcdn.com/w80/<國家代碼>.png` | 只送出國家代碼 |
| 航班查詢（選用） | [AeroDataBox](https://aerodatabox.com/)（經 RapidAPI，使用者自己的免費金鑰） | 只送出航班號與日期；免費方案需標示來源（查詢結果下方有標） |
| 手勢辨識 | Google MediaPipe `@mediapipe/tasks-vision` 1.3.0（npm，固定版本）＋ Hand Landmarker 模型（float16 v1） | Apache-2.0；wasm 與模型放在本站，不走 CDN（見「手勢模式」） |

`public/*.json` 用 `scripts/` 裡的 Python 腳本從原始資料產生（用法寫在各腳本開頭）。

## 主要檔案

| 檔案 | 內容 |
|---|---|
| `src/App.tsx` | 畫面組合與狀態（選取、標記、夜景、飛行路線） |
| `src/lib/engine.ts` | MapLibre 引擎：樣式（底圖、地名、地形、夜景）、攝影機、點擊、標記；掛上飛行路線與星空圖層 |
| `src/lib/layerDefs.ts` | 底圖清單：街道地圖（Liberty）／經典地圖（Bright）／衛星影像 |
| `src/lib/tileCache.ts` | `cached://` 圖磚快取、本機儲存狀態 |
| `src/lib/geocode.ts` | 地點搜尋與反查地名 |
| `src/components/` | 搜尋列、右側控制列（含圖層選單、工具列說明）、資訊卡（含飛行面板裡的地點小卡）、狀態列、提示訊息（可帶「復原」）、載入畫面、夜景、飛行路線面板、護照匯出、手勢模式 |
| `src/hooks/` | 標記與航線的 LocalStorage、網路狀態、提示訊息 |

夜景、飛行路線、星空的檔案列在各自的段落。

## 地點搜尋

按 Enter 才查詢（Nominatim 規範不可邊打字邊查，程式內也限制每秒一次）。同時向 Photon 只查地名類（城市、行政區），
名稱以查詢字開頭的城市排最前，例如搜「京都」先到京都市，而不是京都車站；同類、相距 1 km 內的重複結果只留一筆。

## 手機版面

- 手機不顯示放大／縮小按鈕（用雙指縮放）。開著飛行路線面板時，右側工具列只留指北針與最後一組按鈕，面板最高只長到工具列下方，不會蓋住按鈕。
- 夜景時間面板在手機上預設收成一行（時間＋播放鍵），按 ⌃ 展開、⌄ 收合；展開的完整面板會擋住大半個地球。
- 版權標示第一次載入完收成 ⓘ，點了才展開。
- 編輯旅行時編輯器佔滿畫面，「儲存」固定在底部。
- 夜景時間面板（收合或展開）若會碰到右側工具列（螢幕較矮的手機），面板右邊自動讓出工具列的寬度；大螢幕手機維持全寬。
- 不支援網頁全螢幕的瀏覽器（iPhone，加到主畫面後本來就是全螢幕）不顯示全螢幕按鈕。
- 提示訊息出現在搜尋列下方、工具列左邊；新增標記的提示條在畫面下方，標記資訊卡出現時顏色選單自動收起。

## 操作細節

- **工具列**：「3D」按鈕固定顯示 3D，亮起代表目前是傾斜視角。觸控裝置按鈕 44 px（滑鼠 32–40 px）。觸控裝置第一次開啟時顯示一次工具列說明，圖層選單底部可以再打開。
- **飛行路線面板開著時點地圖**：地點資訊顯示成面板頂端的小卡（可新增標記、看詳細、關閉），面板不會收起。
- **旅行列**：播放、顯示／隱藏直接按；編輯、刪除收在「⋯」選單裡。
- **對比**：白天模式面板背景約 80% 不透明，夜景模式維持較透明；次要文字至少 slate-300、最小 12 px。
- **Esc**：關閉圖層選單、「⋯」選單、飛行護照對話框；回到航線清單、關閉飛行路線面板、關閉地點／標記資訊卡（正在輸入文字時不攔截）。飛行護照對話框開啟時焦點移入、Tab 只在對話框裡循環。
- **存檔失敗**：航線或標記寫入瀏覽器失敗（空間不足、私密瀏覽）時提示一次，建議先備份。

## PWA（可安裝到手機桌面、離線開啟）

只有正式版（`npm run build`）會啟用，開發模式不會快取，避免改了程式卻看到舊版。

- **安裝**：手機用 Safari / Chrome 開網址 → 「加入主畫面」，之後會像 App 一樣全螢幕開啟。
- **第二次起秒開**：程式本體、機場／航空公司／陸地資料、載入畫面圖片安裝時一次存進手機；之後開頁只檢查有沒有新版（最多等 3 秒，網路慢就直接用手機裡的版本）。
- **看過的地圖會留著**：地圖圖磚、字型、衛星影像、地形由網頁本身（`src/lib/tileCache.ts`，`cached://` 自訂協定）存進 Cache Storage，最多 4000 張，超過自動刪最舊的。不靠 service worker，因為 iPhone Safari 不一定把地圖 Web Worker 的請求交給它。主控台輸入 `__tileStats` 可看快取命中數。
- **持續保存**：開頁時請瀏覽器把本站資料標成「持續保存」（空間不足時不會被自動清掉）；圖層選單底部顯示快取圖磚數、占用空間與是否持續保存。
- **新版一定會生效**：
  - service worker 的版本號同時看檔名與 `public/` 檔案的**內容**（圖示、機場資料這類檔名固定的檔案換內容也會觸發更新），預先快取時跳過瀏覽器 HTTP 快取。
  - 圖示與 manifest 網址加上內容雜湊（`?v=…`）：iPhone「加入主畫面」依網址記住圖示，換圖後網址跟著變才會抓新圖。已經加到主畫面的圖示不會自動換，要移除後重新加入。
- 相關檔案：`sw-template.js`（快取規則）；`vite.config.ts` 的 `serviceWorker()`（填入檔案清單與版本號）與 `versionedIcons()`（圖示網址加版本、由 `manifest.template.webmanifest` 產生 manifest）；`public/icons/`。

## 發佈到 GitHub Pages

`vite.config.ts` 用相對路徑（`base: './'`），放在 `https://<帳號>.github.io/<repo>/` 底下也能運作。

1. 在 GitHub 建一個新的 repo，把這個資料夾推上去（`main` 分支）。
2. repo 的 **Settings → Pages → Source** 選 **GitHub Actions**。
3. 之後每次推到 `main`，`.github/workflows/deploy.yml` 會自動建置並發佈，約 1–2 分鐘。

## 夜景模式（Earth at Night）

右上角（手機在搜尋欄下方）的「白天／夜景」切換，切換時畫面淡出淡入。

- **畫面組成**：白天那一側是 Esri 衛星影像；夜晚那一側疊上 NASA Black Marble 2016 夜間燈光，晨昏帶平滑過渡。地形、3D 傾斜、旋轉、縮放、搜尋、標記、航線照常可用。
- **晨昏線**：依模擬時間（UTC）計算太陽直射點（USNO 低精度太陽位置公式，誤差約 0.01°），每張燈光圖磚逐點算太陽高度角：地平線上 3° 以上全透明、地平線下 8° 以下全亮。
- **不閃爍**：燈光圖磚底下墊一層「深夜底色」（GPU 直接畫的多邊形），圖磚還沒算好時是暗的，不會露出白天影像；地圖移動中不換時間參數，停下來才換。
- **時間面板**：手機在狀態列上方；電腦寬螢幕在底部置中、較窄螢幕在左下。顯示 UTC 與本地時間；預設停在現在時間；播放／暫停、速度（即時、1 分/秒、10 分/秒、1 小時/秒）、拖曳調整一天中的時刻、±1 小時、±1 天、「現在」。
- **放大後的深色街道圖**：NASA 燈光約 500 m 一個像素，放大會糊成光斑；所以 zoom 8.5 → 10 之間，畫面中心若是夜晚（或勾了全球燈光），就把燈光淡出、換成深色向量街道圖（暖色發光道路、深色建築、米白地名）。畫面中心是白天時維持衛星影像。
- **全球燈光**：勾選後不分晝夜顯示全球燈光（類似 NASA 的 Earth at Night 合成圖）。和播放互斥：開始播放會取消勾選，勾選會暫停播放。

### 燈光資料的限制

| 項目 | 內容 |
|---|---|
| 圖層 | NASA GIBS `VIIRS_Black_Marble`（2016-01-01），Web Mercator 圖磚 |
| 網址 | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png` |
| 金鑰 | 不需要；允許跨網域讀取像素 |
| 解析度 | 最大 zoom 8（約 500 m／像素）；再放大時沿用 zoom 8 影像，所以放大後改用深色街道圖 |
| 年份 | 2016 年合成圖，不是即時燈光；之後新蓋的城市不會出現 |

替代方案：同一服務的 `VIIRS_CityLights_2012`（2012 年，JPEG）；需要較新或每日資料時，可用 NASA Black Marble VNP46 產品（需 Earthdata 帳號下載後自行切圖磚）。

### 相關檔案

- `src/lib/nightLights.ts`：太陽位置計算、`night://` 圖磚協定（取 Black Marble 原圖 → 依時間算透明度 → 回傳 ImageBitmap）、深夜底色多邊形
- `src/lib/nightStreets.ts`：放大後的深色街道圖層
- `src/lib/engine.ts`：`setNightMode()`、`setSimTime()`、`setNightAllLights()`；夜景樣式
- `src/components/NightMode.tsx`：白天／夜景切換鈕、時間面板

## 飛行路線（3D Flight Routes）

右側工具列的飛機按鈕打開「飛行路線」面板（電腦在左上、手機在下方）。

- **3D 弧線**：兩個機場之間沿大圓（地表最短路徑）取樣，每點依 sin 曲線抬高（起降貼地、中間最高，最高點約為距離的 14%，上限 1,600 km），再畫成發光線條。地面另有一條同色虛線是航線在地表的投影。被地球擋住的部分自動隱藏，跨換日線的航線（例如台北→洛杉磯）也連續。
- **飛機**：俯視客機圖案（後掠翼、雙發動機、駕駛艙窗），金屬漸層機身＋航線顏色的光暈；沿弧線飛行，機頭對準前進方向。沒在播放時，選取的航線中間會停一架飛機。
- **航線搜尋**：Departure／Destination 輸入 IATA 三碼（TPE、NRT、FRA、LHR）、機場名稱、城市（英文，例如 Tokyo 會同時列出羽田與成田；或台北、東京、巴黎等常用中文名）、國家（例如「日本」）。Add Route 新增後攝影機移過去；Clear Routes 清除全部自訂航線（會確認）；單條刪除後提示裡有「復原」。可同時顯示多條。
- **點擊航線**：點地球上的弧線或機場點，面板顯示航線名稱、出發地、目的地、國家、大圓距離（km／mi）、航班與航空公司、飛行時間，攝影機平滑移到能看到整段的傾斜視角。
- **播放**：依序播放全部顯示中的航線（或單一旅行、單一段）：每段先移動攝影機，再逐步畫線、飛機同步飛過去；可暫停、繼續、重播、停止。
- **鏡頭跟著飛機**：播放列的攝影機按鈕（預設開，記在這台裝置）。每段先移到出發機場，畫線時地圖中心平滑跟著飛機、稍微拉近；手動拖曳或縮放後，這一段就不再搶鏡頭；全部播完拉遠看到所有航線。關掉則每段都取景整條航線。

### My Travel Routes（個人飛行紀錄）

- **旅行**：名稱、顏色（新旅行預設挑還沒用過的顏色），逐段填出發／抵達機場、航班編號、日期、起飛時間、飛行時間（時／分）。也可以在「快速輸入」打 `TPE → IST → ATH → DBV → VIE → MUC → TPE`、`台北 → 馬尼拉 → Brisbane → TPE` 按「套用」自動拆成各段（城市名取主要機場；找不到的名稱會列出來）。套用後段數變少、會丟掉已填的航班時先確認；有改動時按返回或取消也會確認。整趟或單一段都可以隱藏；編輯、刪除在旅行列的「⋯」選單裡；存好後自動播放。每一段都隱藏時按播放會提示。
- **航空公司**：輸入航班編號（BR198、JX 800、EVA198 都可以）自動帶出航空公司名稱與 logo，顯示在旅行清單、每一段與航線資訊；查不到的代碼會註明，不會亂配。
- **航班查詢（選用）**：在旅行編輯畫面上方設定 AeroDataBox 金鑰後，每段填好航班號與日期，停手 1.2 秒就自動查詢（也可以按「查詢航班」），帶入出發／抵達機場、起飛時間、抵達時間（跨日標 +1）與表定飛行時間。同一個班號有多段（經停）時列出讓你選；共用班號（codeshare）只留實際營運的那筆。
  - 金鑰：到 RapidAPI 的 AeroDataBox 訂閱免費 Basic 方案（每次查詢用 2 單位，每月 400 單位，約 200 次），把 X-RapidAPI-Key 貼進設定。金鑰只存在這台裝置，不寫進程式碼（AeroDataBox 條款禁止把金鑰公開在 GitHub 原始碼裡）、不放進備份檔。
  - 額度：打開舊行程編輯時不會自動查；結果（含查不到）在本機快取 7 天（條款對快取的上限），重查同一班不再用額度。
  - 可查的日期範圍：前後約一年（依方案）；時間是表定時間，不是實際起降。
  - 錯誤時會說明原因：金鑰無效或沒訂閱、額度用完、查不到班次、網路問題。
  - RapidAPI 允許瀏覽器直接呼叫（CORS），不需要後端。相關檔案：`src/lib/flightLookup.ts`、`src/components/FlightLookup.tsx`。
- **飛行時間**：沒填的段用距離估計（800 km/h ＋ 30 分鐘），編輯時在欄位旁顯示「估計約…」、統計時標「≈」。
- **儲存**：資料只存在這台裝置瀏覽器的 LocalStorage，重新整理後仍在，不會上傳到任何伺服器（航班查詢只送出航班號與日期）：
  - `earth-explorer.flights.v1`：自訂航線與旅行
  - `earth-explorer.markers.v1`：地圖標記
  - `earth-explorer.passport-name`：飛行護照上的英文名字
  - `earth-explorer.follow-plane`、`earth-explorer.toolbar-help`：鏡頭跟隨開關、工具列說明是否看過
  - `earth-explorer.aerodatabox-key`、`earth-explorer.flight-lookup-cache.v1`：航班查詢金鑰（不進備份）與 7 天查詢快取
- **備份／還原**：「備份」把所有航線、旅行與地圖標記存成一個 JSON 檔（iPhone 會存到「檔案」App，可放 iCloud Drive）；「還原」讀回備份檔，同一筆以備份為準、其他保留（也讀得懂只有航線與旅行的舊版備份）。換手機或瀏覽器資料被清除時用它搬資料。
- **飛行護照（英文）**：產生 1125×2000 的 PNG：
  - 世界地圖（Miller 圓柱投影，北緯 84° 到南緯 57°；左右接縫優先放大西洋、美洲在右，有航線跨大西洋才改放太平洋）與航線、機場點。
  - 去過國家的國旗；FLIGHTS／FLIGHT DISTANCE／FLIGHT TIME／AIRPORTS／AIRLINES；護照機讀碼風格的兩行字（英文名字、第一次飛行日期、國家數、最常出現的機場）。
  - 可選要算哪些旅行、英文名字、頭像照片（照片只用在這張圖，不儲存；沒選就用 App 圖示）。
  - 手機用分享選單（可存到照片），電腦直接下載 PNG。圖片在裝置上產生，不上傳。

**注意**：航線是使用者自行建立的視覺化路線，不代表航空公司實際提供該航班；航班編號、日期、時間是使用者輸入的紀錄；有設定金鑰時可以用航班查詢帶入表定時刻，但不顯示延誤或即時位置。

### 機場與航空公司資料

| 項目 | 內容 |
|---|---|
| 機場 | OurAirports：有 IATA 三碼的大型、中型機場，以及有定期航班的小型機場，約 5,300 座；欄位 IATA、名稱、城市、國家代碼、經緯度、規模 |
| 機場檔案 | `public/airports.json`（約 390 KB，gzip 約 150 KB），第一次打開面板或已有航線時才下載；更新：`python -I scripts/build-airports.py <airports.csv> public/airports.json` |
| 中文名稱 | `src/lib/zhAirportNames.ts` 只是常用城市／機場的中文對照，座標一律來自 OurAirports；國名用瀏覽器內建的繁中翻譯 |
| 航空公司 | OpenFlights 現役、有 IATA 兩碼與 ICAO 三碼、名稱正常的航空公司約 780 家（沒有 ICAO 碼或名稱就是代碼本身的多半是無效資料，略過）；OpenFlights 多年沒更新，`scripts/build-airlines.py` 的 `OVERRIDES` 手動補上現役或代碼已換人的公司（例如 JX 星宇、IT 台灣虎航、TR 酷航） |
| 航空公司檔案 | `public/airlines.json`（約 30 KB）；更新：`python -I scripts/build-airlines.py <airlines.dat> public/airlines.json` |

### 技術說明與相關檔案

3D 弧線用 MapLibre 的自訂 WebGL 圖層自己畫：地球投影下 MapLibre 提供「單位球 → 螢幕」的矩陣，把每個點的經緯度（Cartographic）加上高度換成 3D 座標後投影，再在螢幕上展開成固定像素寬的發光帶；飛機是面向螢幕的貼圖（Billboard）。放大到 MapLibre 切成平面地圖時改用 Web Mercator 座標並跟著過渡比例混合。點擊判斷用上一次繪製的投影矩陣在 CPU 上投影弧線點。

- `src/lib/flightGeo.ts`：大圓距離（haversine）、大圓插值、弧線高度、座標轉換
- `src/lib/flightLayer.ts`：3D 弧線與飛機的 WebGL 圖層、點擊判斷
- `src/lib/planeShape.ts`：飛機外形（3D 貼圖與護照共用）
- `src/lib/flightManager.ts`：地面虛線、機場點與標籤、攝影機取景、播放器、鏡頭跟隨
- `src/lib/airports.ts`、`src/lib/zhAirportNames.ts`：機場資料載入與搜尋
- `src/lib/airlines.ts`：航班編號 → 航空公司、logo 網址
- `src/lib/flightSegments.ts`、`src/lib/flightStats.ts`、`src/hooks/useFlights.ts`：航線／旅行資料、飛行時間估計、LocalStorage 與備份還原
- `src/lib/passport.ts`、`src/components/PassportDialog.tsx`：飛行護照的繪製與匯出
- `src/components/FlightPanel.tsx`：面板（搜尋、My Travel Routes、旅行編輯、航線資訊、播放控制）
- `scripts/build-airports.py`、`scripts/build-airlines.py`、`scripts/build-land.py`：產生 `public/` 的資料檔

## 手勢模式（用鏡頭的手勢操作）

工具列的 ✋ 按鈕：用前鏡頭辨識手勢，另一種看航線的方式（適合展示、放在桌上邊看邊講）。觸控、滑鼠操作照常可用。

| 手勢 | 動作 |
|---|---|
| 🖐️ 張開手掌移動 | 轉動地球（像抓著地球拖） |
| 🤏 拇指和食指從分開變捏合 | 縮小一級 |
| 拇指和食指從捏合變分開 | 放大一級 |
| 🙌 雙手張開，拉開／靠近 | 放大／縮小 |
| ☝️ 比食指左右揮 | 下一段／上一段航線（鏡頭飛過去，預覽下方顯示「下一段 ▶ TPE → NRT（2/5）」） |
| 👍 比讚維持約 0.6 秒 | 播放（暫停中就繼續；揮到某段後比讚，從那段播到最後） |
| ✊ 握拳維持約 0.6 秒 | 暫停；握著拳移動手不會轉動地球，可以用來把手移回中間 |

- 左上角有鏡頭預覽（鏡像）、手部骨架與目前辨識到的手勢；同一手勢連續 3 格才算數，手掌位置有平滑與小幅抖動忽略。
- **捏合**：只看拇指尖與食指尖的距離（含深度），其他手指張開或彎著都可以；食指縮回掌心時不算（那是握拳）。捏合在握拳之前判斷，捏著不會被當成握拳而觸發暫停。分開↔捏合要在 1.2 秒內完成才算。一捏一放會縮小再放大，要連續放大就重複「捏住 → 分開」。（以前用五指靠攏，常被認成握拳而誤觸發暫停。）
- **揮動**：追蹤食指尖，0.5 秒內左右移動超過畫面寬的 15% 才算；快速揮動時影像模糊、中間幾格認不出食指也不中斷，慢慢移動不會觸發。揮完 2 秒內往反方向的動作（手收回來）不算，所以連續往同一個方向揮可以一段一段往下切。
- **切到哪一段**：沒有在播放時從上次揮到的那段往前／往後算；播放中或暫停中從正在播的那段算。（以前播完後一律從最後播的那段算，只會在它的前後兩段之間來回。）
- **鏡頭飛行中不轉地球**：切換航段或縮放動畫進行時，張開手掌不會轉動地球（以前揮完手一放下變成張開手掌，會把飛行打斷，看起來像沒反應）。
- **隱私**：影像只在裝置上分析，不上傳。MediaPipe 會固定把使用統計（作業系統類型、套件版本、功能名稱、效能數字）送到 Google 的 `odml.pa.googleapis.com`，而且沒有關閉選項；`blockMediapipeTelemetry()` 在載入前包住 `fetch`，只擋這一個網域，記錄器第一次送出失敗就自己停掉（主控台會出現「已擋下 MediaPipe 使用統計」）。
- **下載與快取**：第一次開啟才下載 wasm（約 15 MB，壓縮後約 4.3 MB）與模型（約 7.8 MB）；service worker 存進 `gesture-<版本>` 快取，之後離線也能用，升級 MediaPipe 版本時自動刪舊的。這些檔案不在預先快取清單裡，不影響平常開 App 的速度。
- **鏡頭**：關掉手勢模式就停掉鏡頭並釋放辨識器。沒有權限、找不到鏡頭時面板會說明原因。GPU 加速失敗時自動改用 CPU。
- **升級 MediaPipe**：改 `package.json` 的固定版本前先重新審查（它沒有相依套件、沒有安裝腳本；重點看使用統計的網址與送出方式有沒有變），用 `npm install --ignore-scripts`；版本號會自動帶進 wasm 路徑與快取名稱。模型授權依 Hugging Face 上的官方模型卡為 Apache-2.0，Google 原始 PDF 未確認。
- 相關檔案：`src/lib/gestures.ts`（手勢判斷、地球操作、擋使用統計）、`src/components/GesturePanel.tsx`（預覽與說明）、`vite.config.ts` 的 `mediapipeAssets()`（把 wasm 從 node_modules 放到 `mediapipe/<版本>/`）、`public/models/hand_landmarker.task`。

## 星空背景與載入畫面

- **星空＋銀河**（`src/lib/starfield.ts`）：最底層的自訂 WebGL 圖層，逐像素反推視線方向，星空固定在地球座標系，轉動地球時星空跟著轉。星星由雜湊在方向空間產生；銀河是第一次繪製時用 GPU 算的 4096×1024 貼圖（只涵蓋銀河帶 ±34°，含成團星雲、細碎顆粒、暗塵帶），依標準赤道→銀河座標旋轉貼上。疊加方式是加光，不影響地球邊緣的大氣光暈；放大到平面地圖時不畫。星星與銀河是程式產生的效果，不是真實星圖。
  - 雜訊用整數雜湊：浮點雜湊在大座標下 GPU 精度不一致，相鄰格子接不起來，天空會出現方塊。
  - 換樣式時圖層會被移除再加回來，銀河貼圖要重新產生。
- **載入畫面**：金屬地球圖（`public/loading-globe.jpg`），邊緣用放射狀遮罩淡進背景，輕輕浮動。
