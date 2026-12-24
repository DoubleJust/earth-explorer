/**
 * 「飛行護照」圖片（英文版，1125×2000 PNG）：世界地圖＋航線、去過的國旗、飛行統計、護照機讀碼風格的兩行字。
 * 全部在這台裝置的 canvas 上畫，不會上傳。需要網路的只有：陸地輪廓（本站檔案）、國旗圖（flagcdn.com，只送出國家代碼）。
 */
import type { FlightLeg, Trip } from '../hooks/useFlights';
import { airlineFromFlight, type AirlineDb } from './airlines';
import type { Airport } from './airports';
import { distanceKm, greatCircle } from './flightGeo';
import { estimateMinutes } from './flightStats';
import { drawPlane } from './planeShape';

export interface PassportInput {
  trips: Trip[];
  airports: Map<string, Airport>;
  airlines: AirlineDb | null;
  name: string;
  photo: HTMLImageElement | null;
}

export interface PassportStats {
  flights: number;
  km: number;
  minutes: number;
  estimated: boolean;
  airports: number;
  airlines: number;
  countries: string[];
  home: string;
  firstDate: string | null;
}

const W = 1125;
const H = 2000;
const BLUE = '#2b45c8';
const SANS = '"SF Pro Display", -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

type Leg = { leg: FlightLeg; a: Airport; b: Airport; km: number };

function collectLegs(trips: Trip[], airports: Map<string, Airport>): Leg[] {
  const out: Leg[] = [];
  for (const t of trips)
    for (const leg of t.legs) {
      const a = airports.get(leg.from);
      const b = airports.get(leg.to);
      if (a && b && a !== b) out.push({ leg, a, b, km: distanceKm(a, b) });
    }
  return out;
}

export function passportStats(trips: Trip[], airports: Map<string, Airport>, airlines: AirlineDb | null): PassportStats {
  const legs = collectLegs(trips, airports);
  const ap = new Map<string, number>();
  const al = new Set<string>();
  const countries: string[] = [];
  let km = 0;
  let minutes = 0;
  let estimated = false;
  const dates: string[] = [];
  for (const { leg, a, b, km: d } of legs) {
    km += d;
    if (leg.duration) minutes += leg.duration;
    else {
      minutes += estimateMinutes(d);
      estimated = true;
    }
    for (const x of [a, b]) {
      ap.set(x.iata, (ap.get(x.iata) ?? 0) + 1);
      if (!countries.includes(x.country)) countries.push(x.country);
    }
    const airline = airlineFromFlight(airlines, leg.flight);
    if (airline) al.add(airline.iata);
    if (leg.date) dates.push(leg.date);
  }
  const home = [...ap.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'XXX';
  dates.sort();
  return { flights: legs.length, km, minutes, estimated, airports: ap.size, airlines: al.size, countries, home, firstDate: dates[0] ?? null };
}

let landPromise: Promise<number[][]> | null = null;
function loadLand() {
  if (!landPromise) {
    landPromise = fetch(`${import.meta.env.BASE_URL}land-110m.json`).then((r) => {
      if (!r.ok) throw new Error('land');
      return r.json() as Promise<number[][]>;
    });
    landPromise.catch(() => (landPromise = null));
  }
  return landPromise;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
    window.setTimeout(() => resolve(null), 8000);
  });
}

const ddMMMyy = (d: Date) => `${String(d.getDate()).padStart(2, '0')}${MONTHS[d.getMonth()]}${String(d.getFullYear()).slice(-2)}`;

/** 護照機讀碼風格：左段＋「<」填滿＋右段 */
const MRZ_LEN = 50;
function mrz(left: string, right: string, len = MRZ_LEN) {
  const l = left.slice(0, len - right.length - 1);
  return l + '<'.repeat(len - l.length - right.length) + right;
}
/** 第一行：名字太長時縮短名字，日期一定完整；沒有任何日期就不寫 SINCE */
export function passportLine1(rawName: string, firstDate: string | null | undefined, countries: number) {
  const name = rawName.toUpperCase().replace(/[^A-Z]+/g, '<').replace(/^<|<$/g, '') || 'TRAVELER';
  const right = `${countries}COUNTRIES<<<`;
  const since = firstDate ? `<<SINCE${ddMMMyy(new Date(`${firstDate}T00:00:00`))}` : '';
  const room = MRZ_LEN - right.length - 1 - 'ALLTIME<<'.length - since.length;
  return mrz(`ALLTIME<<${name.slice(0, room).replace(/<+$/, '')}${since}`, right);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 防偽底紋：很淡的波浪線 */
function guilloche(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, gap: number, amp: number) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  for (let yy = y - amp; yy < y + h + amp; yy += gap) {
    ctx.beginPath();
    for (let xx = x; xx <= x + w; xx += 8) {
      const v = yy + Math.sin((xx / w) * Math.PI * 3 + yy * 0.02) * amp;
      if (xx === x) ctx.moveTo(xx, v);
      else ctx.lineTo(xx, v);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 地圖中心經度：地圖左右的接縫優先放在大西洋（西經 25°，美洲在右邊，跟範例一樣），
 * 有航線跨大西洋就改放太平洋（東經 170°）；兩邊都有航線時，放在航線最少經過的經度。
 */
function mapCenterLon(legs: Leg[]): number {
  const crossings = (seam: number) => {
    let n = 0;
    for (const l of legs) {
      const pts = greatCircle(l.a, l.b, 48);
      for (let i = 1; i < pts.length; i++) {
        const a = ((((pts[i - 1].lon - seam + 180) % 360) + 360) % 360) - 180;
        const b = ((((pts[i].lon - seam + 180) % 360) + 360) % 360) - 180;
        if (Math.sign(a) !== Math.sign(b) && Math.abs(a - b) < 90) n++;
      }
    }
    return n;
  };
  for (const seam of [-25, 170]) if (!crossings(seam)) return seam + 180 > 180 ? seam - 180 : seam + 180;
  let best = -25;
  let bestN = Infinity;
  for (let seam = -180; seam < 180; seam += 5) {
    const n = crossings(seam);
    if (n < bestN) {
      bestN = n;
      best = seam;
    }
  }
  return best + 180 > 180 ? best - 180 : best + 180;
}

export async function renderPassport(input: PassportInput): Promise<HTMLCanvasElement> {
  const { trips, airports, airlines } = input;
  const legs = collectLegs(trips, airports);
  const stats = passportStats(trips, airports, airlines);
  const [land, icon] = await Promise.all([loadLand(), loadImage(`${import.meta.env.BASE_URL}icons/icon-192.png`)]);
  const flags = await Promise.all(stats.countries.map((c) => loadImage(`https://flagcdn.com/w80/${c.toLowerCase()}.png`)));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fbfbf9');
  bg.addColorStop(1, '#f1f0ec');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 護照本體（上下兩頁）
  const x0 = 36;
  const y0 = 250;
  const cw = W - 72;
  const ch = 1450;
  const fold = y0 + 780;
  ctx.save();
  ctx.shadowColor = 'rgba(30,41,59,0.18)';
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 18;
  roundRect(ctx, x0, y0, cw, ch, 44);
  ctx.fillStyle = '#f6f5f0';
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRect(ctx, x0, y0, cw, ch, 44);
  ctx.clip();
  // 上頁：淡綠灰底＋波紋
  const top = ctx.createLinearGradient(0, y0, 0, fold);
  top.addColorStop(0, '#eef3ef');
  top.addColorStop(1, '#f3f3ee');
  ctx.fillStyle = top;
  ctx.fillRect(x0, y0, cw, fold - y0);
  guilloche(ctx, x0, y0, cw, fold - y0, 'rgba(120,150,140,0.09)', 14, 10);
  // 下頁
  ctx.fillStyle = '#f7f5ef';
  ctx.fillRect(x0, fold, cw, y0 + ch - fold);
  // 下頁底紋：機場代碼（只畫在下頁）
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, fold, cw, y0 + ch - fold);
  ctx.clip();
  ctx.translate(x0 + cw / 2, fold + 330);
  ctx.rotate(-0.42);
  ctx.font = `600 26px ${MONO}`;
  ctx.fillStyle = 'rgba(100,116,139,0.045)';
  const codes = [...new Set(legs.flatMap((l) => [l.a.iata, l.b.iata]))];
  const filler = ['LHR', 'NRT', 'JFK', 'CDG', 'SIN', 'DXB', 'HKG', 'LAX', 'FRA', 'ICN', 'SYD', 'AMS', 'IST', 'BKK', 'YVR', 'MUC'];
  const pool = [...codes, ...filler];
  let k = 0;
  for (let yy = -620; yy < 620; yy += 38) {
    let line = '';
    for (let i = 0; i < 40; i++) line += pool[(k++ * 7) % pool.length] + ' ';
    ctx.fillText(line, -900 + ((yy / 38) % 3) * 30, yy);
  }
  ctx.restore();
  // 摺線
  const foldGrad = ctx.createLinearGradient(0, fold - 22, 0, fold + 22);
  foldGrad.addColorStop(0, 'rgba(0,0,0,0)');
  foldGrad.addColorStop(0.5, 'rgba(30,41,59,0.10)');
  foldGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = foldGrad;
  ctx.fillRect(x0, fold - 22, cw, 44);
  ctx.restore();

  // 上緣小飛機帶＋常用機場代碼
  ctx.save();
  const stripY = y0 + 58;
  let sx = x0 + 30;
  let n = 0;
  while (sx < x0 + cw - 40) {
    const hue = (n * 18) % 360;
    const alpha = 0.35 + 0.35 * Math.abs(Math.sin(n * 0.5));
    if (n % 7 === 4) {
      ctx.font = `600 30px ${SANS}`;
      ctx.fillStyle = `hsla(${230 + (hue % 60)},70%,65%,${alpha + 0.1})`;
      ctx.fillText(stats.home, sx, stripY + 11);
      sx += ctx.measureText(stats.home).width + 26;
    } else {
      ctx.save();
      ctx.translate(sx, stripY - 13);
      ctx.translate(13, 13);
      ctx.rotate(Math.PI / 2);
      ctx.translate(-13, -13);
      ctx.scale(0.26, 0.26);
      drawPlane(ctx, { mono: `hsla(${200 + (hue % 100)},70%,65%,${alpha})` });
      ctx.restore();
      sx += 46;
    }
    n++;
  }
  ctx.restore();

  // 左側直書淡字
  ctx.save();
  ctx.translate(x0 + 52, y0 + 150);
  ctx.rotate(Math.PI / 2);
  ctx.font = `700 46px ${SANS}`;
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(100,116,139,0.25)';
  ctx.strokeText('EARTH EXPLORER', 0, 0);
  ctx.restore();

  // 世界地圖（等距圓柱投影，經度中心取航線的平均經度）
  const mx = x0 + 90;
  const mw = cw - 120;
  // Miller 圓柱投影：高緯度往上拉長（跟一般世界地圖、範例圖一樣），北極圈的陸地不會被壓扁；南極洲不畫
  const latTop = 84;
  const latBot = -57;
  const miller = (lat: number) => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * ((lat * Math.PI) / 180)));
  const yTop = miller(latTop);
  const yBot = miller(latBot);
  const mh = (mw * (yTop - yBot)) / (2 * Math.PI);
  const my = y0 + 100;
  const lon0 = mapCenterLon(legs);
  const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
  const px = (lon: number) => mx + ((lon - lon0 + 180) / 360) * mw;
  const py = (lat: number) => my + ((yTop - miller(Math.max(latBot - 3, Math.min(latTop + 3, lat)))) / (yTop - yBot)) * mh;

  ctx.save();
  ctx.beginPath();
  ctx.rect(mx, my, mw, mh);
  ctx.clip();
  const landPath = new Path2D();
  for (const ring of land) {
    // 每個環的經度連續展開，再畫三份（左移、原位、右移）以處理跨地圖邊界
    const pts: [number, number][] = [];
    let prev = wrap(ring[0] - lon0) + lon0;
    for (let i = 0; i < ring.length; i += 2) {
      let lon = ring[i];
      while (lon - prev > 180) lon -= 360;
      while (lon - prev < -180) lon += 360;
      prev = lon;
      pts.push([lon, ring[i + 1]]);
    }
    for (const shift of [-360, 0, 360]) {
      pts.forEach(([lon, lat], i) => (i ? landPath.lineTo(px(lon + shift), py(lat)) : landPath.moveTo(px(lon + shift), py(lat))));
      landPath.closePath();
    }
  }
  ctx.clip(landPath, 'evenodd');
  const hatch = ctx.createLinearGradient(mx, 0, mx + mw, 0);
  hatch.addColorStop(0, '#a78bfa');
  hatch.addColorStop(0.35, '#c084fc');
  hatch.addColorStop(0.6, '#93c5fd');
  hatch.addColorStop(1, '#6ee7b7');
  ctx.strokeStyle = hatch;
  ctx.lineWidth = 2.4;
  ctx.globalAlpha = 0.75;
  for (let yy = my; yy < my + mh; yy += 5.2) {
    ctx.beginPath();
    for (let xx = mx; xx <= mx + mw; xx += 24) {
      const v = yy + Math.sin(xx * 0.012 + yy * 0.05) * 1.4;
      if (xx === mx) ctx.moveTo(xx, v);
      else ctx.lineTo(xx, v);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 航線
  ctx.save();
  ctx.beginPath();
  ctx.rect(mx - 12, my - 12, mw + 24, mh + 24);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(240,128,48,0.85)';
  ctx.lineWidth = 3.2;
  for (const l of legs) {
    const pts = greatCircle(l.a, l.b, 64);
    ctx.beginPath();
    let last: number | null = null;
    for (const p of pts) {
      const lon = wrap(p.lon - lon0) + lon0;
      if (last === null || Math.abs(lon - last) > 180) ctx.moveTo(px(lon), py(p.lat));
      else ctx.lineTo(px(lon), py(p.lat));
      last = lon;
    }
    ctx.stroke();
  }
  const seen = new Set<string>();
  for (const l of legs)
    for (const a of [l.a, l.b]) {
      if (seen.has(a.iata)) continue;
      seen.add(a.iata);
      const x = px(wrap(a.lon - lon0) + lon0);
      const y = py(a.lat);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#e5484d';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#9b1c1c';
      ctx.stroke();
    }
  ctx.restore();

  // 國旗列
  const fr = 27;
  const step = fr * 1.55;
  const maxFlags = Math.min(stats.countries.length, Math.floor((cw - 120) / step));
  let fx = x0 + cw / 2 - ((maxFlags - 1) * step) / 2;
  const fy = my + mh + 70;
  for (let i = 0; i < maxFlags; i++) {
    const img = flags[i];
    ctx.save();
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.clip();
    if (img) {
      const s = (fr * 2) / Math.min(img.width, img.height);
      ctx.drawImage(img, fx - (img.width * s) / 2, fy - (img.height * s) / 2, img.width * s, img.height * s);
    } else {
      ctx.fillStyle = '#334155';
      ctx.font = `700 20px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(stats.countries[i], fx, fy + 7);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    fx += step;
  }

  // 標題
  const lx = x0 + 44;
  ctx.fillStyle = BLUE;
  ctx.font = `800 60px ${SANS}`;
  ctx.fillText('MY FLIGHT PASSPORT', lx, fold + 110);
  ctx.fillStyle = 'rgba(100,116,139,0.75)';
  ctx.font = `500 30px ${SANS}`;
  ctx.fillText('PASSPORT · PASSEPORT · PASAPORTE', lx, fold + 156);

  // 頭像（使用者照片，沒有就用 App 圖示）
  const avatar = input.photo ?? icon;
  if (avatar) {
    const ax = x0 + cw - 92;
    const ay = fold + 100;
    const r = 46;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ax, ay, r, 0, Math.PI * 2);
    ctx.clip();
    const s = (r * 2) / Math.min(avatar.width, avatar.height);
    ctx.drawImage(avatar, ax - (avatar.width * s) / 2, ay - (avatar.height * s) / 2, avatar.width * s, avatar.height * s);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(ax, ay, r, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  // 統計
  const label = (t: string, x: number, y: number) => {
    ctx.fillStyle = BLUE;
    ctx.font = `700 36px ${SANS}`;
    ctx.fillText(t, x, y);
  };
  /** 數字大、單位小，例如 73,908 km、4d 16h */
  const value = (parts: [string, boolean][], x: number, y: number, big: number) => {
    let cx = x;
    for (const [t, isBig] of parts) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `${isBig ? 800 : 500} ${isBig ? big : Math.round(big * 0.62)}px ${SANS}`;
      ctx.fillText(t, cx, y);
      cx += ctx.measureText(t).width;
    }
  };
  const c2 = x0 + 440;
  const c3 = x0 + cw - 200;
  label('FLIGHTS', lx, fold + 250);
  value([[String(stats.flights), true]], lx, fold + 340, 82);
  label('FLIGHT DISTANCE', c2, fold + 250);
  value(
    [
      [Math.round(stats.km).toLocaleString('en-US'), true],
      [' km', false],
    ],
    c2,
    fold + 340,
    82,
  );
  label('FLIGHT TIME', lx, fold + 430);
  const d = Math.floor(stats.minutes / 1440);
  const h = Math.floor((stats.minutes % 1440) / 60);
  const m = Math.round(stats.minutes % 60);
  const timeParts: [string, boolean][] = d
    ? [
        [String(d), true],
        ['d ', false],
        [String(h), true],
        ['h', false],
      ]
    : [
        [String(h), true],
        ['h ', false],
        [String(m), true],
        ['m', false],
      ];
  if (stats.estimated) timeParts.unshift(['≈', false]);
  value(timeParts, lx, fold + 510, 64);
  label('AIRPORTS', c2, fold + 430);
  value([[String(stats.airports), true]], c2, fold + 510, 64);
  label('AIRLINES', c3, fold + 430);
  value([[stats.airlines ? String(stats.airlines) : '—', true]], c3, fold + 510, 64);

  // 機讀碼風格兩行
  const line1 = passportLine1(input.name, stats.firstDate, stats.countries.length);
  const line2 = mrz(`ISSUED${ddMMMyy(new Date())}<<${stats.home}`, 'EARTHEXPLORER');
  ctx.fillStyle = '#111827';
  let fs = 34;
  ctx.font = `500 ${fs}px ${MONO}`;
  while (ctx.measureText(line1).width > cw - 88 && fs > 18) ctx.font = `500 ${--fs}px ${MONO}`;
  ctx.fillText(line1, lx, fold + 600);
  ctx.fillText(line2, lx, fold + 600 + fs * 1.25);

  // 頁尾說明
  ctx.fillStyle = 'rgba(100,116,139,0.8)';
  ctx.font = `400 24px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    stats.estimated ? 'Flights recorded by the traveler · ≈ includes estimated flight time' : 'Flights recorded by the traveler',
    W / 2,
    y0 + ch + 70,
  );
  ctx.textAlign = 'left';

  return canvas;
}
