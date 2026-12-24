import { useCallback, useEffect, useRef, useState } from 'react';
import { StoredValue } from '../lib/storedValue';

function browserStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** localStorage 裡的一份資料＋React 狀態；其他分頁修改時跟著更新 */
export function useStored<T>(key: string, clean: (raw: unknown) => { value: T; dropped: number }, empty: T) {
  const ref = useRef<StoredValue<T> | null>(null);
  ref.current ??= new StoredValue(key, clean, empty, browserStore());
  const stored = ref.current;
  const [value, setValue] = useState(stored.value);

  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === key && stored.sync()) setValue(stored.value);
    };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, [key, stored]);

  const update = useCallback(
    (fn: (cur: T) => T) => {
      // 存不進去：通知畫面提示使用者先備份（App 監聽這個事件）
      if (!stored.update(fn)) window.dispatchEvent(new Event('earth-explorer:storage-error'));
      setValue(stored.value);
    },
    [stored],
  );

  return { value, update, recovered: stored.recovered };
}
