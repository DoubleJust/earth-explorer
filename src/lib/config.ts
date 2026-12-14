/** MapLibre 版的全域設定與資料來源（全部免金鑰） */

export const IS_MOBILE =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768);

/** 首頁視角中心（經度、緯度） */
export const HOME_VIEW = { lon: 120, lat: 20 };

export const URLS = {
  // OpenFreeMap：免費、免金鑰的 OpenStreetMap 向量圖磚與樣式
  styleLiberty: 'https://tiles.openfreemap.org/styles/liberty',
  styleBright: 'https://tiles.openfreemap.org/styles/bright',
  esriImagery:
    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  terrarium: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  nominatim: 'https://nominatim.openstreetmap.org',
  photon: 'https://photon.komoot.io',
} as const;

export const MARKER_COLORS = [
  { id: 'red', hex: '#ef4444', name: '紅' },
  { id: 'orange', hex: '#f97316', name: '橘' },
  { id: 'yellow', hex: '#eab308', name: '黃' },
  { id: 'green', hex: '#22c55e', name: '綠' },
  { id: 'cyan', hex: '#06b6d4', name: '青' },
  { id: 'blue', hex: '#3b82f6', name: '藍' },
  { id: 'violet', hex: '#8b5cf6', name: '紫' },
  { id: 'pink', hex: '#ec4899', name: '粉' },
] as const;
