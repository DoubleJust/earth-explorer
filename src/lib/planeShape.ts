/**
 * 飛機外形（俯視、機頭朝上，100×100 座標）：後掠主翼、翼下兩具發動機、後掠水平尾翼。
 * 3D 航線上的飛機貼圖與飛行護照上的小飛機共用。
 */
export const PLANE_PARTS = {
  fuselage: 'M50 3C54.6 3 55.8 9.5 55.8 16V73C55.8 81 53.4 90.5 50 96.5C46.6 90.5 44.2 81 44.2 73V16C44.2 9.5 45.4 3 50 3Z',
  wings: 'M55.5 35.5L94 58.5V63.5L55.5 52.5ZM44.5 35.5L6 58.5V63.5L44.5 52.5Z',
  tail: 'M54.5 79L72 89.5V93L54.5 87.5ZM45.5 79L28 89.5V93L45.5 87.5Z',
  engines: 'M65.2 38.5a3.2 3.2 0 0 1 6.4 0V50a3.2 3.2 0 0 1-6.4 0ZM28.4 38.5a3.2 3.2 0 0 1 6.4 0V50a3.2 3.2 0 0 1-6.4 0Z',
  cockpit: 'M46.4 12.2Q50 9.6 53.6 12.2L53.2 14.6Q50 12.8 46.8 14.6Z',
};

/** 整架飛機的外輪廓（填色用） */
export const PLANE_SILHOUETTE = [PLANE_PARTS.fuselage, PLANE_PARTS.wings, PLANE_PARTS.tail, PLANE_PARTS.engines].join(' ');

/**
 * 畫一架有金屬質感的飛機（白～淺灰漸層、深色駕駛艙與發動機進氣口）。
 * ctx 已經 translate/scale 好，飛機在 0..100 的座標裡。
 */
export function drawPlane(ctx: CanvasRenderingContext2D, opts: { mono?: string } = {}) {
  const P = (d: string) => new Path2D(d);
  if (opts.mono) {
    ctx.fillStyle = opts.mono;
    ctx.fill(P(PLANE_SILHOUETTE));
    return;
  }
  // 主翼與尾翼：由翼根亮到翼尖稍暗
  const wing = ctx.createLinearGradient(0, 0, 100, 0);
  wing.addColorStop(0, '#c9d3e0');
  wing.addColorStop(0.5, '#ffffff');
  wing.addColorStop(1, '#c9d3e0');
  ctx.fillStyle = wing;
  ctx.fill(P(PLANE_PARTS.wings));
  ctx.fill(P(PLANE_PARTS.tail));
  // 發動機
  ctx.fillStyle = '#9aa7b8';
  ctx.fill(P(PLANE_PARTS.engines));
  ctx.fillStyle = '#334155';
  ctx.fillRect(65.6, 35.6, 5.6, 1.6);
  ctx.fillRect(28.8, 35.6, 5.6, 1.6);
  // 機身：左右邊緣暗、中線亮，像圓柱
  const body = ctx.createLinearGradient(44, 0, 56, 0);
  body.addColorStop(0, '#b7c2d1');
  body.addColorStop(0.45, '#ffffff');
  body.addColorStop(1, '#aab6c6');
  ctx.fillStyle = body;
  ctx.fill(P(PLANE_PARTS.fuselage));
  // 駕駛艙窗
  ctx.fillStyle = '#1e293b';
  ctx.fill(P(PLANE_PARTS.cockpit));
  // 細邊線，讓飛機在亮色衛星圖上也看得清楚
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(15,23,42,0.45)';
  ctx.stroke(P(PLANE_SILHOUETTE));
}
