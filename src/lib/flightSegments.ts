import { legSegId, routeSegId, type FlightLeg, type QuickRoute, type Trip } from '../hooks/useFlights';
import type { Airport } from './airports';
import { distanceKm } from './flightGeo';
import type { FlightSegment } from './flightManager';

/** 地圖上的一段航線＋它在清單裡的身分（自訂航線，或哪趟旅行的第幾段） */
export interface SegmentInfo extends FlightSegment {
  kind: 'route' | 'trip';
  title: string;
  tripId?: string;
  legIndex?: number;
  legCount?: number;
  leg?: FlightLeg;
}

/** 依清單順序（自訂航線 → 各趟旅行）組出所有「顯示中」的航線；機場代碼找不到的略過 */
export function buildSegments(routes: QuickRoute[], trips: Trip[], airports: Map<string, Airport> | null): SegmentInfo[] {
  if (!airports) return [];
  const out: SegmentInfo[] = [];
  const make = (from: string, to: string) => {
    const a = airports.get(from);
    const b = airports.get(to);
    return a && b && a.iata !== b.iata ? { from: a, to: b, km: distanceKm(a, b) } : null;
  };
  for (const r of routes) {
    if (r.hidden) continue;
    const g = make(r.from, r.to);
    if (g) out.push({ ...g, id: routeSegId(r), color: r.color, kind: 'route', title: '自訂航線' });
  }
  for (const t of trips) {
    if (t.hidden) continue;
    t.legs.forEach((l, i) => {
      if (l.hidden) return;
      const g = make(l.from, l.to);
      if (g)
        out.push({ ...g, id: legSegId(t, l), color: t.color, kind: 'trip', title: t.name, tripId: t.id, legIndex: i, legCount: t.legs.length, leg: l });
    });
  }
  return out;
}

/** 找出某個航線 id 的資訊（隱藏的也找得到，給資訊頁用） */
export function findSegment(id: string, routes: QuickRoute[], trips: Trip[], airports: Map<string, Airport> | null) {
  const unhidden = buildSegments(
    routes.map((r) => ({ ...r, hidden: false })),
    trips.map((t) => ({ ...t, hidden: false, legs: t.legs.map((l) => ({ ...l, hidden: false })) })),
    airports,
  );
  return unhidden.find((s) => s.id === id) ?? null;
}
