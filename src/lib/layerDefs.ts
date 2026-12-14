// 底圖清單（不依賴 MapLibre，讓主程式不必等地圖程式庫載入）

export type BaseLayerId = 'street' | 'bright' | 'satellite';

export interface BaseLayerDef {
  id: BaseLayerId;
  name: string;
  hint: string;
  /** 底圖本身已有地名（衛星影像的地名可開關） */
  hasOwnLabels: boolean;
}

export const BASE_LAYERS: BaseLayerDef[] = [
  { id: 'street', name: '街道地圖', hint: 'OpenFreeMap Liberty · 向量 · 免金鑰', hasOwnLabels: true },
  { id: 'bright', name: '經典地圖', hint: 'OpenFreeMap Bright · 向量 · 類 OSM 官網配色', hasOwnLabels: true },
  { id: 'satellite', name: '衛星影像', hint: 'Esri World Imagery + 向量地名', hasOwnLabels: false },
];

export const availableBaseLayers = () => BASE_LAYERS;
export const defaultBaseLayer = (): BaseLayerId => 'street';
export const layerHasOwnLabels = (id: BaseLayerId) => BASE_LAYERS.find((l) => l.id === id)?.hasOwnLabels ?? false;
