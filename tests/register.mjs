// 讓 Node 直接跑 src/ 的 TypeScript：補上省略的 .ts 副檔名，並提供建置時才有的常數與瀏覽器物件
import { registerHooks } from 'node:module';

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(`${spec}.ts`, ctx);
    return next(spec, ctx);
  },
});

globalThis.__MEDIAPIPE_VERSION__ = 'test';

export class MemoryStorage {
  #m = new Map();
  failing = false;
  get length() {
    return this.#m.size;
  }
  key(i) {
    return [...this.#m.keys()][i] ?? null;
  }
  getItem(k) {
    return this.#m.get(k) ?? null;
  }
  setItem(k, v) {
    if (this.failing) throw new Error('QuotaExceededError');
    this.#m.set(k, String(v));
  }
  removeItem(k) {
    this.#m.delete(k);
  }
  clear() {
    this.#m.clear();
  }
}
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });
