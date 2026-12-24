import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, GestureController, nextLegIndex } from '../src/lib/gestures.ts';

type P = { x: number; y: number; z: number };
/** 合成的手：手腕在下、手指朝上。ext = 食指到小指是否伸直 */
function hand(ext: number[], thumb: [number, number] = [0.27, 0.65]): P[] {
  const lm: P[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  lm[0] = { x: 0.5, y: 0.8, z: 0 };
  [[0.42, 0.62], [0.46, 0.6], [0.5, 0.6], [0.54, 0.61]].forEach(([x, y], i) => {
    const dy = ext[i] ? [0, 0.07, 0.12, 0.16] : [0, 0.05, 0.01, -0.03];
    dy.forEach((d, k) => (lm[5 + i * 4 + k] = { x, y: y - d, z: -0.01 * k }));
  });
  lm[4] = { x: thumb[0], y: thumb[1], z: 0 };
  return lm;
}
const palm = () => hand([1, 1, 1, 1]);
const fist = () => hand([0, 0, 0, 0], [0.46, 0.66]);
const point = () => hand([1, 0, 0, 0], [0.49, 0.66]);
const pinch = () => {
  const h = hand([1, 0, 0, 0]);
  h[8] = { x: 0.38, y: 0.5, z: -0.08 };
  h[4] = { x: 0.375, y: 0.52, z: -0.075 };
  return h;
};
const shift = (h: P[], dx: number) => h.map((p) => ({ ...p, x: p.x + dx }));

function rig() {
  const log: string[] = [];
  let zoom = 3;
  const map = {
    getCanvas: () => ({ clientWidth: 400, clientHeight: 800 }),
    getMaxZoom: () => 20, getMinZoom: () => 0, getZoom: () => zoom, isMoving: () => false, panBy() {}, setZoom() {},
    easeTo(o: { zoom: number }) { log.push(o.zoom > zoom ? 'in' : 'out'); zoom = o.zoom; },
  };
  const acts = { step: (d: number) => (log.push(`step${d}`), 'A → B'), play: () => log.push('play'), pause: () => log.push('pause') };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = new GestureController({ map } as any, {} as any, acts as any, () => {}) as any;
  let t = 100_000;
  /** 以每秒 fps 格送入同一個手勢 ms 毫秒 */
  const feed = (h: P[] | null, ms: number, fps = 30) => {
    for (let i = 0; i < Math.round((ms * fps) / 1000); i++) c.handle(h ? [h] : [], (t += 1000 / fps));
  };
  return { log, feed };
}

test('手勢分類', () => {
  assert.deepEqual([palm(), fist(), point(), pinch()].map((h) => classify(h as never)), ['palm', 'fist', 'point', 'pinch']);
});
for (const fps of [30, 15]) {
  test(`連續捏合只會一直縮小（${fps} fps）`, () => {
    const { log, feed } = rig();
    feed(palm(), 400, fps);
    for (let i = 0; i < 4; i++) { feed(pinch(), 400, fps); feed(palm(), 400, fps); }
    assert.deepEqual(log, ['out', 'out', 'out', 'out']);
  });
  test(`捏住停一下再重複分開，只會一直放大（${fps} fps）`, () => {
    const { log, feed } = rig();
    feed(pinch(), 1700, fps);
    for (let i = 0; i < 4; i++) { feed(palm(), 400, fps); feed(pinch(), 400, fps); }
    assert.deepEqual(log, ['in', 'in', 'in', 'in']);
  });
}
test('捏住不會被當成握拳而暫停；真的握拳才暫停一次', () => {
  const { log, feed } = rig();
  feed(pinch(), 2000);
  assert.deepEqual(log, []);
  feed(fist(), 1500);
  assert.deepEqual(log, ['pause']);
});
test('往右揮一次、手收回來：只切一段', () => {
  const { log, feed } = rig();
  feed(point(), 200);
  for (let i = 0; i < 8; i++) feed(shift(point(), -i * 0.04), 34);
  feed(shift(point(), -0.28), 1000);
  for (let i = 0; i < 8; i++) feed(shift(point(), -0.28 + i * 0.04), 34);
  assert.deepEqual(log, ['step1']);
});
test('播完之後可以依序切過全部六段', () => {
  const segs = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}` }));
  let f = -1;
  const seen = segs.map(() => (f = nextLegIndex({ status: 'done', currentId: 's5' }, segs, f, 1)));
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5]);
});
