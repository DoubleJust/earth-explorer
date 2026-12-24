/** 旅行編輯的純邏輯（不碰畫面），方便自動測試 */
import type { FlightLeg } from '../hooks/useFlights';
import { lookupKeyOf } from './records';

/**
 * 修改一段航程。航班號或日期改了，原本自動帶入的資料就不屬於這一班了：
 * 換航班號 → 機場與時間全部清掉；只換日期 → 機場留著，時間清掉。使用者自己填的不動。
 */
export function patchLeg(leg: FlightLeg, p: Partial<FlightLeg>): FlightLeg {
  const next = { ...leg, ...p };
  if (p.auto !== undefined || !leg.auto || !('flight' in p || 'date' in p)) return next;
  if (lookupKeyOf(next.flight, next.date) === leg.auto) return next;
  const sameFlight = lookupKeyOf(next.flight) === lookupKeyOf(leg.auto.split('|')[0]);
  return {
    ...next,
    ...(sameFlight ? {} : { from: '', to: '' }),
    time: undefined,
    arrive: undefined,
    duration: undefined,
    auto: undefined,
  };
}

const filled = (l: FlightLeg) => !!(l.flight || l.date || l.time || l.arrive || l.duration);

/**
 * 套用快速行程。機場沒變、或原本還沒填機場的那段，保留已填的航班與日期；
 * 機場換了的那段，舊航班與時間不再適用，只留日期。lost：會失去已填資料的段數（段號從 1 起算）。
 */
export function applyCodes(legs: FlightLeg[], codes: string[], makeId: () => string): { legs: FlightLeg[]; lost: number[] } {
  const lost: number[] = [];
  const next = codes.slice(1).map((to, i): FlightLeg => {
    const from = codes[i];
    const old = legs[i];
    if (!old) return { id: makeId(), from, to };
    if ((old.from === from && old.to === to) || (!old.from && !old.to)) return { ...old, from, to };
    if (old.flight || old.time || old.arrive || old.duration) lost.push(i + 1);
    return { id: old.id, from, to, date: old.date, hidden: old.hidden };
  });
  legs.slice(next.length).forEach((l, i) => filled(l) && lost.push(next.length + i + 1));
  return { legs: next, lost };
}

export function splitArrive(v?: string): { time: string; day: number } {
  const m = v?.match(/^(\d{2}:\d{2})([+-]\d)?$/);
  return m ? { time: m[1], day: Number(m[2] ?? 0) } : { time: '', day: 0 };
}
export const joinArrive = (time: string, day: number): string | undefined =>
  time ? `${time}${day ? `${day > 0 ? '+' : '-'}${Math.abs(day)}` : ''}` : undefined;
/** 「07:10（+1 天）」 */
export function fmtArrive(v: string) {
  const { time, day } = splitArrive(v);
  return day ? `${time}（${day > 0 ? '+' : '−'}${Math.abs(day)} 天）` : time || v;
}

// ───────── 草稿：編輯到一半離開（關面板、App 被系統關掉）時保留 ─────────

const DRAFT_KEY = 'earth-explorer.trip-drafts.v1';
export interface TripDraft {
  name: string;
  color: string;
  legs: FlightLeg[];
  itinerary: string;
}
/** 新旅行的草稿用 'new'，編輯既有旅行用它的 id */
export type DraftId = string;

export function readDrafts(): Record<DraftId, TripDraft> {
  try {
    const all = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Record<string, TripDraft>;
    const out: Record<string, TripDraft> = {};
    for (const [id, d] of Object.entries(all)) {
      if (typeof d?.name !== 'string' || !/^#[0-9a-f]{6}$/i.test(d.color) || !Array.isArray(d.legs)) continue;
      const legs = d.legs.filter((l) => typeof l?.id === 'string' && typeof l.from === 'string' && typeof l.to === 'string');
      if (legs.length) out[id] = { name: d.name, color: d.color, legs, itinerary: typeof d.itinerary === 'string' ? d.itinerary : '' };
    }
    return out;
  } catch {
    return {};
  }
}
export function writeDraft(id: DraftId, draft: TripDraft | null) {
  try {
    const all = readDrafts();
    if (draft) all[id] = draft;
    else delete all[id];
    if (Object.keys(all).length) localStorage.setItem(DRAFT_KEY, JSON.stringify(all));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* 草稿存不了不影響編輯 */
  }
}
