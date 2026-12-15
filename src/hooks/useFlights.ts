import { useCallback, useEffect, useState } from 'react';

/** 航線顏色：藍、橘、青、黃、紫、粉、綠、紅 */
export const ROUTE_COLORS = ['#38bdf8', '#fb923c', '#22d3ee', '#facc15', '#a78bfa', '#f472b6', '#4ade80', '#f87171'];

/** 一段飛行（機場用 IATA 三碼）；航班編號、日期、時間都是使用者自己填的 */
export interface FlightLeg {
  id: string;
  from: string;
  to: string;
  flight?: string;
  date?: string;
  time?: string;
  hidden?: boolean;
}

export interface Trip {
  id: string;
  name: string;
  color: string;
  legs: FlightLeg[];
  hidden?: boolean;
  createdAt: number;
}

/** 「航線搜尋」加進來的單段航線 */
export interface QuickRoute {
  id: string;
  from: string;
  to: string;
  color: string;
  hidden?: boolean;
}

interface Stored {
  routes: QuickRoute[];
  trips: Trip[];
}

const KEY = 'earth-explorer.flights.v1';

function load(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    const d = raw ? (JSON.parse(raw) as Partial<Stored>) : {};
    return {
      routes: Array.isArray(d.routes) ? d.routes.filter((r) => typeof r?.id === 'string') : [],
      trips: Array.isArray(d.trips) ? d.trips.filter((t) => typeof t?.id === 'string' && Array.isArray(t.legs)) : [],
    };
  } catch {
    return { routes: [], trips: [] };
  }
}

export const newId = () => crypto.randomUUID();

/** 航線與旅行存在瀏覽器 localStorage（不會上傳到任何伺服器），重新整理後仍保留 */
export function useFlights() {
  const [data, setData] = useState<Stored>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      /* 隱私模式或空間不足時略過 */
    }
  }, [data]);

  const addRoute = useCallback((from: string, to: string) => {
    setData((d) => ({
      ...d,
      routes: [...d.routes, { id: newId(), from, to, color: ROUTE_COLORS[d.routes.length % ROUTE_COLORS.length] }],
    }));
  }, []);
  const removeRoute = useCallback((id: string) => setData((d) => ({ ...d, routes: d.routes.filter((r) => r.id !== id) })), []);
  const toggleRoute = useCallback(
    (id: string) => setData((d) => ({ ...d, routes: d.routes.map((r) => (r.id === id ? { ...r, hidden: !r.hidden } : r)) })),
    [],
  );
  const clearRoutes = useCallback(() => setData((d) => ({ ...d, routes: [] })), []);

  /** 新增或更新一趟旅行（依 id） */
  const saveTrip = useCallback((trip: Trip) => {
    setData((d) => {
      const exists = d.trips.some((t) => t.id === trip.id);
      return { ...d, trips: exists ? d.trips.map((t) => (t.id === trip.id ? trip : t)) : [...d.trips, trip] };
    });
  }, []);
  const removeTrip = useCallback((id: string) => setData((d) => ({ ...d, trips: d.trips.filter((t) => t.id !== id) })), []);
  const toggleTrip = useCallback(
    (id: string) => setData((d) => ({ ...d, trips: d.trips.map((t) => (t.id === id ? { ...t, hidden: !t.hidden } : t)) })),
    [],
  );
  const toggleLeg = useCallback(
    (tripId: string, legId: string) =>
      setData((d) => ({
        ...d,
        trips: d.trips.map((t) =>
          t.id === tripId ? { ...t, legs: t.legs.map((l) => (l.id === legId ? { ...l, hidden: !l.hidden } : l)) } : t,
        ),
      })),
    [],
  );

  return { routes: data.routes, trips: data.trips, addRoute, removeRoute, toggleRoute, clearRoutes, saveTrip, removeTrip, toggleTrip, toggleLeg };
}

export type FlightsApi = ReturnType<typeof useFlights>;

/** 地圖上每段航線的 id：自訂航線 r:<id>、旅行的一段 t:<旅行id>:<段id> */
export const routeSegId = (r: QuickRoute) => `r:${r.id}`;
export const legSegId = (t: Trip, l: FlightLeg) => `t:${t.id}:${l.id}`;
