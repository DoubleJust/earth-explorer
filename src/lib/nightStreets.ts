/**
 * 夜景模式放大後的「深色街道地圖」。
 *
 * NASA Black Marble 約 500 m 一個像素，放大到城市層級會糊成光斑；
 * 所以 zoom 8.5 → 10 之間把燈光淡出、改顯示這組深色向量地圖：
 * 深色地面與建築、暖色發光的道路、米白色地名。遠看是真實衛星燈光，近看是清楚的夜間街道。
 *
 * 圖層取自原本的 OpenFreeMap 向量樣式（同一份 OpenStreetMap 資料），只改顏色與透明度。
 */
import type { ExpressionSpecification, LayerSpecification } from 'maplibre-gl';

export const NIGHT_STREET_PREFIX = 'nightst-';
/** 從這個 zoom 開始淡入，到 FULL 完全顯示 */
const FADE_START = 8.5;
const FADE_FULL = 10;

type AnyLayer = LayerSpecification & {
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  minzoom?: number;
  'source-layer'?: string;
};

/** 衛星標籤已經有的圖層（地名、國界、水域名、機場），這裡不重複 */
const DUPLICATE_OF_SAT_LABELS = /^(label_|water_name|airport|boundary)/;
/** 用不到或在深色底上不好看的圖層 */
const SKIP = /hatching|road_area_pattern|one_way_arrow|shield|^poi_|park_outline|^background$|^natural_earth$/;

function roadColor(id: string): string {
  if (/casing/.test(id)) return '#05070b';
  if (/major_rail|transit_rail/.test(id)) return '#3b3f4a';
  if (/path_pedestrian/.test(id)) return '#4a3b28';
  if (/motorway/.test(id)) return '#ffb547';
  if (/trunk_primary/.test(id)) return '#f2a541';
  if (/secondary_tertiary/.test(id)) return '#d68b3a';
  if (/service_track/.test(id)) return '#6e5230';
  return '#a8743a'; // minor、street、link
}

function fillColor(id: string): string {
  if (/^water/.test(id)) return '#0a1424';
  if (/building/.test(id)) return '#1a1f29';
  if (/ice/.test(id)) return '#1a2230';
  if (/park|wood|grass|wetland/.test(id)) return '#0f1a14';
  if (/residential/.test(id)) return '#141820';
  if (/aeroway/.test(id)) return '#1c212b';
  return '#11151c';
}

/** 依畫面中心的夜晚程度 f（0–1）算出透明度：zoom 越大越清楚 */
export function streetOpacity(f: number): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], FADE_START, 0, FADE_FULL, f];
}
/** NASA 燈光的透明度：放大後淡出（只在夜晚那一側換成街道圖） */
export function lightsOpacity(f: number): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], FADE_START + 0.5, 1, FADE_FULL + 0.5, 1 - f];
}

const OPACITY_PROPS: Record<string, string[]> = {
  background: ['background-opacity'],
  fill: ['fill-opacity'],
  line: ['line-opacity'],
  symbol: ['text-opacity', 'icon-opacity'],
  'fill-extrusion': ['fill-extrusion-opacity'],
};

export interface NightStreetLayer {
  id: string;
  props: string[];
}

/** 由原本的向量樣式產生深色街道圖層；回傳圖層與之後要更新透明度的清單 */
export function buildNightStreets(
  baseLayers: LayerSpecification[],
  f: number,
  showLabels: boolean,
): { layers: LayerSpecification[]; handles: NightStreetLayer[] } {
  const opacity = streetOpacity(f);
  const layers: LayerSpecification[] = [
    {
      id: `${NIGHT_STREET_PREFIX}bg`,
      type: 'background',
      minzoom: FADE_START,
      paint: { 'background-color': '#0b0e14', 'background-opacity': opacity },
    },
  ];
  for (const src of baseLayers as AnyLayer[]) {
    if (SKIP.test(src.id) || DUPLICATE_OF_SAT_LABELS.test(src.id)) continue;
    if (!OPACITY_PROPS[src.type] || src.type === 'background') continue;
    const l = structuredClone(src) as AnyLayer;
    l.id = NIGHT_STREET_PREFIX + src.id;
    l.minzoom = Math.max(src.minzoom ?? 0, FADE_START);
    const paint: Record<string, unknown> = { ...(l.paint ?? {}) };
    switch (l.type) {
      case 'fill':
        delete paint['fill-pattern'];
        paint['fill-color'] = fillColor(src.id);
        paint['fill-outline-color'] = 'rgba(0,0,0,0)';
        paint['fill-opacity'] = opacity;
        break;
      case 'fill-extrusion':
        paint['fill-extrusion-color'] = '#1d2230';
        paint['fill-extrusion-opacity'] = opacity;
        break;
      case 'line':
        delete paint['line-pattern'];
        paint['line-color'] = /waterway/.test(src.id) ? '#12304d' : /aeroway/.test(src.id) ? '#2a2f3a' : roadColor(src.id);
        paint['line-opacity'] = opacity;
        // 主要道路加一點光暈
        if (/motorway|trunk_primary/.test(src.id) && !/casing/.test(src.id)) paint['line-blur'] = 0.6;
        break;
      case 'symbol':
        paint['text-color'] = '#f3e3c3';
        paint['text-halo-color'] = 'rgba(0,0,0,0.85)';
        paint['text-halo-width'] = 1.3;
        paint['text-opacity'] = opacity;
        paint['icon-opacity'] = opacity;
        l.layout = { ...(l.layout ?? {}), visibility: showLabels ? 'visible' : 'none' };
        break;
    }
    l.paint = paint;
    layers.push(l as LayerSpecification);
  }
  const handles = layers.map((l) => ({ id: l.id, props: OPACITY_PROPS[l.type] ?? [] }));
  return { layers, handles };
}
