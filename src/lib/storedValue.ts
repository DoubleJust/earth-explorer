/**
 * 存在 localStorage 的一份資料。處理三種會弄丟紀錄的情況：
 * - 開了兩個分頁：每次修改都從「目前存著的最新內容」改起，不會用這個分頁的舊資料蓋掉別頁剛存的。
 * - 內容讀不出來或部分損壞：原始內容先另存一份（<key>.corrupt-<時間>），不會被空白資料覆蓋。
 * - 存檔失敗（空間不足、私密瀏覽）：畫面上的內容照常保留，並通知使用者備份。
 */
type Clean<T> = (raw: unknown) => { value: T; dropped: number };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

const CORRUPT = '.corrupt-';

export class StoredValue<T> {
  value: T;
  /** 讀取時有資料讀不出來（原始內容已另存） */
  recovered = false;
  private lastRaw: string | null = null;

  constructor(
    private key: string,
    private clean: Clean<T>,
    private empty: T,
    private store: Store | null,
  ) {
    this.value = empty;
    this.lastRaw = this.read();
    if (this.lastRaw !== null) this.value = this.parse(this.lastRaw);
  }

  private read(): string | null {
    try {
      return this.store?.getItem(this.key) ?? null;
    } catch {
      return null;
    }
  }

  private parse(raw: string): T {
    let result: { value: T; dropped: number };
    try {
      result = this.clean(JSON.parse(raw));
    } catch {
      result = { value: this.empty, dropped: 1 };
    }
    if (result.dropped) {
      this.recovered = true;
      this.keepCopy(raw);
    }
    return result.value;
  }

  private keepCopy(raw: string) {
    try {
      if (!this.store || Object.values(corruptCopies(this.store)).includes(raw)) return;
      this.store.setItem(`${this.key}${CORRUPT}${Date.now()}`, raw);
    } catch {
      /* 沒有空間另存；原本的內容在下一次修改之前都還在 */
    }
  }

  /** 別的分頁改過就讀進來；回傳內容是否有變 */
  sync(): boolean {
    const raw = this.read();
    // null：被清掉或讀不到，保留這一頁還有的資料
    if (raw === null || raw === this.lastRaw) return false;
    this.lastRaw = raw;
    this.value = this.parse(raw);
    return true;
  }

  /** 修改並存檔；回傳是否存成功 */
  update(fn: (cur: T) => T): boolean {
    this.sync();
    this.value = fn(this.value);
    const raw = JSON.stringify(this.value);
    try {
      if (!this.store) return false;
      this.store.setItem(this.key, raw);
      this.lastRaw = raw;
      return true;
    } catch {
      return false;
    }
  }
}

/** 之前另存的損壞內容（備份時一起放進去，之後還有機會救回來） */
export function corruptCopies(store: Pick<Storage, 'getItem' | 'key' | 'length'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.includes(CORRUPT)) out[k] = store.getItem(k) ?? '';
  }
  return out;
}
