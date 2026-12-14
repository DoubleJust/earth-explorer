import { useCallback, useEffect, useState } from 'react';
import type { Marker } from '../lib/engine';

const KEY = 'earth-explorer.markers.v1';

function load(): Marker[] {
  try {
    const raw = localStorage.getItem(KEY);
    const data = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(data) ? (data as Marker[]).filter((m) => typeof m?.id === 'string') : [];
  } catch {
    return [];
  }
}

/** 自訂標記，存在瀏覽器 localStorage（不會上傳到任何伺服器） */
export function useMarkers() {
  const [markers, setMarkers] = useState<Marker[]>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(markers));
    } catch {
      /* 隱私模式或空間不足時略過 */
    }
  }, [markers]);

  const add = useCallback((m: Omit<Marker, 'id' | 'createdAt'>) => {
    const marker: Marker = { ...m, id: crypto.randomUUID(), createdAt: Date.now() };
    setMarkers((list) => [...list, marker]);
    return marker;
  }, []);

  const update = useCallback((id: string, patch: Partial<Marker>) => {
    setMarkers((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, []);

  const remove = useCallback((id: string) => {
    setMarkers((list) => list.filter((m) => m.id !== id));
  }, []);

  return { markers, add, update, remove };
}
