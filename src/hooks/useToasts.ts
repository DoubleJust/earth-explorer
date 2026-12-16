import { useCallback, useRef, useState } from 'react';

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error' | 'success';
  /** 例如「復原」：按了執行並關閉提示 */
  action?: { label: string; run: () => void };
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const push = useCallback(
    (message: string, tone: Toast['tone'] = 'info', action?: Toast['action']) => {
      const id = next.current++;
      setToasts((t) => [...t.filter((x) => x.message !== message), { id, message, tone, action }].slice(-3));
      setTimeout(() => dismiss(id), action ? 6000 : tone === 'error' ? 6000 : 3500);
    },
    [dismiss],
  );

  return { toasts, push, dismiss };
}
