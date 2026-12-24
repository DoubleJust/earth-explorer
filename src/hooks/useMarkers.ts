import { useCallback } from 'react';
import type { Marker } from '../lib/engine';
import { cleanMarkers, MARKERS_KEY, mergeById } from '../lib/records';
import { useStored } from './useStored';

const EMPTY: Marker[] = [];

/** 自訂標記，存在瀏覽器 localStorage（不會上傳到任何伺服器） */
export function useMarkers() {
  const { value: markers, update: setMarkers, recovered } = useStored<Marker[]>(MARKERS_KEY, cleanMarkers, EMPTY);

  const add = useCallback((m: Omit<Marker, 'id' | 'createdAt'>) => {
    const marker: Marker = { ...m, id: crypto.randomUUID(), createdAt: Date.now() };
    setMarkers((list) => [...list, marker]);
    return marker;
  }, [setMarkers]);

  const update = useCallback((id: string, patch: Partial<Marker>) => {
    setMarkers((list) => list.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  }, [setMarkers]);

  const remove = useCallback((id: string) => {
    setMarkers((list) => list.filter((m) => m.id !== id));
  }, [setMarkers]);

  /** 備份還原：同一個 id 以備份為準，其他保留 */
  const importMarkers = useCallback((incoming: Marker[]) => setMarkers((list) => mergeById(list, incoming)), [setMarkers]);

  return { markers, add, update, remove, importMarkers, recovered };
}
