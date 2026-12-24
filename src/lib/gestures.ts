/**
 * 手勢模式：用前鏡頭辨識手勢來轉動／縮放地球、切換與播放航段。
 *
 * - 手部辨識用 Google MediaPipe HandLandmarker（@mediapipe/tasks-vision，版本固定在 package.json）。
 *   影像只在本機分析，不會上傳。
 * - wasm 與模型放在自己的網站上（vite.config.ts 的 mediapipeAssets()、public/models/），不從 CDN 載入。
 * - MediaPipe 會固定把使用統計送到 Google（odml.pa.googleapis.com），而且沒有關閉選項；
 *   載入前先裝上 blockMediapipeTelemetry()，讓那個請求直接失敗，記錄器失敗一次就會自己停掉。
 * - 關掉手勢模式時立刻停掉鏡頭並釋放辨識器。
 */
import type { HandLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { EarthEngine } from './engine';

export const MEDIAPIPE_VERSION = __MEDIAPIPE_VERSION__;
const TELEMETRY_HOST = 'odml.pa.googleapis.com';

let telemetryBlocked = false;
/** 攔下 MediaPipe 的使用統計請求（只擋這一個網域，其他請求照常） */
export function blockMediapipeTelemetry() {
  if (telemetryBlocked) return;
  telemetryBlocked = true;
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    try {
      if (new URL(url, location.href).hostname === TELEMETRY_HOST) {
        console.debug('[gestures] 已擋下 MediaPipe 使用統計');
        return Promise.reject(new TypeError('blocked by Earth Explorer'));
      }
    } catch {
      /* 網址解析失敗就照常送出 */
    }
    return orig(input, init);
  };
}

export type GestureName = 'none' | 'palm' | 'pinch' | 'fist' | 'point' | 'thumbsUp' | 'twoHands';

export const GESTURE_LABELS: Record<GestureName, string> = {
  none: '沒有看到手',
  palm: '張開手掌：轉動地球',
  pinch: '拇指碰食指：分開放大、捏合縮小',
  fist: '握拳：暫停',
  point: '比食指：左右揮切換航段',
  thumbsUp: '比讚：播放',
  twoHands: '雙手張開：拉開放大、靠近縮小',
};

export interface GestureState {
  phase: 'loading' | 'camera' | 'running' | 'error';
  gesture: GestureName;
  hands: number;
  message?: string;
  /** 剛觸發的動作（顯示在預覽下方約一秒） */
  action?: string;
}

export interface GestureActions {
  /** 下一段／上一段航線（dir = 1 / -1）；回傳要顯示的航段名稱，沒有航線時回傳 null */
  step: (dir: 1 | -1) => string | null;
  play: () => void;
  pause: () => void;
}

/**
 * 揮動後要切到哪一段：播放中／暫停中從正在播的那段算起，其他時候從上次揮到的那段（focus）算起。
 * 播完後播放器仍記著最後一段，以前一律從那段算，結果只會在它的前一段與後一段之間來回。
 */
export function nextLegIndex(
  play: { status: string; currentId: string | null },
  segments: { id: string }[],
  focus: number,
  dir: 1 | -1,
) {
  const n = segments.length;
  const active = play.status === 'playing' || play.status === 'paused';
  const cur = active && play.currentId ? segments.findIndex((s) => s.id === play.currentId) : focus;
  return cur < 0 ? (dir > 0 ? 0 : n - 1) : (cur + dir + n) % n;
}

type P = NormalizedLandmark;
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
/** 含深度的距離：指尖朝向鏡頭時，平面上看起來很近，要靠 z 分辨 */
const dist3 = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));

/** 拇指與食指：捏合（指尖相碰）或分開；食指縮回掌心時兩者都不算（那是握拳） */
export function thumbIndex(lm: P[]): 'closed' | 'open' | null {
  const size = dist(lm[0], lm[9]) || 1e-3;
  if (dist3(lm[8], lm[5]) / size < 0.45) return null;
  const d = dist3(lm[4], lm[8]) / size;
  if (d < 0.3) return 'closed';
  if (d > 0.65) return 'open';
  return null;
}

/** 手指伸直：指尖離手腕比第二指節遠 */
function extended(lm: P[], tip: number, pip: number) {
  return dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.12;
}

export function classify(lm: P[]): GestureName {
  const size = dist(lm[0], lm[9]) || 1e-3; // 手腕到中指根部：手的大小
  const idx = extended(lm, 8, 6);
  const mid = extended(lm, 12, 10);
  const ring = extended(lm, 16, 14);
  const pinky = extended(lm, 20, 18);
  const thumbOut = dist(lm[4], lm[5]) / size > 0.75;
  const curled = !idx && !mid && !ring && !pinky;

  // 捏合放在握拳之前判斷：捏著的時候中指以後可能彎著，不能被當成握拳而觸發暫停
  if (thumbIndex(lm) === 'closed') return 'pinch';
  if (curled && thumbOut && lm[4].y < lm[5].y - 0.25 * size && lm[4].y < lm[0].y) return 'thumbsUp';
  if (curled) return 'fist';
  if (idx && !mid && !ring && !pinky) return 'point';
  if (idx && mid && ring && pinky) return 'palm';
  return 'none';
}

/** 手掌中心：手腕與四個指根的平均，比指尖穩定 */
function palmCenter(lm: P[]) {
  const ids = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;
  for (const i of ids) {
    x += lm[i].x;
    y += lm[i].y;
  }
  return { x: x / ids.length, y: y / ids.length };
}

const CONFIRM_FRAMES = 3; // 同一個手勢連續幾格才算數，避免一閃而過的誤判
const HOLD_MS = 600; // 比讚、握拳要維持多久才觸發
const SWIPE_COOLDOWN_MS = 1200;
const SWIPE_WINDOW_MS = 500; // 這段時間內食指尖左右移動超過 SWIPE_DIST（畫面寬的比例）就算揮動
const SWIPE_DIST = 0.15;
const TRANSITION_MS = 1200; // 分開↔捏合要在這段時間內完成才算縮放手勢
const ZOOM_REVERSE_MS = 1500; // 縮放後這段時間內的反方向動作只是把手指放回原位，不算數，才能連續放大或縮小
const IDLE_DETECT_MS = 120; // 畫面裡沒有手時，辨識放慢省電
const MAX_DETECT_ERRORS = 5;
const REVERSE_BLOCK_MS = 2000; // 揮完手往回收的動作不算反方向揮動

export class GestureController {
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private frame = 0;
  private stopped = false;
  private lastVideoTime = -1;
  private state: GestureState = { phase: 'loading', gesture: 'none', hands: 0 };
  // 手勢判斷的暫存
  private candidate: GestureName = 'none';
  private candidateCount = 0;
  private gesture: GestureName = 'none';
  private gestureSince = 0;
  private holdFired = false;
  private smooth: { x: number; y: number } | null = null;
  private twoHandDist = 0;
  private swipeTrail: { t: number; x: number }[] = [];
  private lastSwipe = 0;
  private lastPointAt = 0;
  private lastSwipeDir = 0;
  private lastOpenAt = -1e9;
  private lastPinchAt = -1e9;
  private openFrames = 0;
  private lastZoomAt = -1e9;
  private lastZoomDir = 0;
  private nextDetectAt = 0;
  private lastHandAt = 0;
  private errors = 0;
  private actionUntil = 0;
  lastLandmarks: P[][] = [];

  constructor(
    private engine: EarthEngine,
    private video: HTMLVideoElement,
    private actions: GestureActions,
    private onState: (s: GestureState) => void,
  ) {}

  private emit(patch: Partial<GestureState>) {
    this.state = { ...this.state, ...patch };
    this.onState(this.state);
  }

  async start() {
    try {
      blockMediapipeTelemetry();
      this.emit({ phase: 'loading', message: '載入手勢辨識（第一次約 20 MB）…' });
      const base = new URL(`./mediapipe/${MEDIAPIPE_VERSION}`, document.baseURI).href;
      const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
      const fileset = await FilesetResolver.forVisionTasks(base);
      const opts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: new URL('./models/hand_landmarker.task', document.baseURI).href, delegate },
        runningMode: 'VIDEO' as const,
        numHands: 2,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.5,
      });
      let lm: HandLandmarker;
      try {
        lm = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch {
        lm = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
      }
      if (this.stopped) {
        lm.close();
        return;
      }
      this.landmarker = lm;

      this.emit({ phase: 'camera', message: '請允許使用鏡頭' });
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      // 鏡頭被系統收回（切到別的 App、別的程式搶走）：說清楚，不要停在最後一格
      stream.getVideoTracks()[0]?.addEventListener('ended', () => this.fail('鏡頭已中斷，請關閉再重新打開手勢模式'));
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await this.video.play();
      this.emit({ phase: 'running', message: undefined });
      this.loop();
    } catch (e) {
      if (this.stopped) return;
      const name = (e as { name?: string })?.name;
      const message =
        name === 'NotAllowedError'
          ? '沒有鏡頭權限：請在瀏覽器設定允許這個網站使用鏡頭'
          : name === 'NotFoundError'
            ? '找不到鏡頭'
            : '手勢辨識載入失敗，請稍後再試';
      this.emit({ phase: 'error', message });
      this.release();
    }
  }

  private fail(message: string) {
    if (this.stopped || this.state.phase === 'error') return;
    this.emit({ phase: 'error', message, gesture: 'none', hands: 0, action: undefined });
    this.lastLandmarks = [];
    this.release();
  }

  stop() {
    this.stopped = true;
    this.release();
  }

  private release() {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.landmarker?.close();
    this.landmarker = null;
  }

  private loop = () => {
    if (this.stopped || !this.landmarker) return;
    const v = this.video;
    const start = performance.now();
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime && start >= this.nextDetectAt) {
      this.lastVideoTime = v.currentTime;
      try {
        const res = this.landmarker.detectForVideo(v, start);
        this.lastLandmarks = res.landmarks;
        this.handle(res.landmarks, start);
        this.errors = 0;
        if (res.landmarks.length) this.lastHandAt = start;
      } catch (e) {
        console.warn('[gestures] 辨識失敗', e);
        // 偶爾一格失敗就略過；連續失敗就停下來並關掉鏡頭
        if (++this.errors >= MAX_DETECT_ERRORS) {
          this.fail('手勢辨識發生錯誤，已關閉鏡頭；請重新打開手勢模式');
          return;
        }
      }
      // 辨識跟畫面共用同一個執行緒：每次辨識後至少空出相同的時間給地圖；一秒沒看到手就放慢
      const end = performance.now();
      this.nextDetectAt = end - this.lastHandAt > 1000 ? end + IDLE_DETECT_MS : end + (end - start);
    }
    this.frame = requestAnimationFrame(this.loop);
  };

  private zoomStep(dir: 1 | -1, now: number) {
    if (dir === -this.lastZoomDir && now - this.lastZoomAt < ZOOM_REVERSE_MS) return;
    this.lastZoomDir = dir;
    this.lastZoomAt = now;
    const map = this.engine.map;
    const z = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), map.getZoom() + dir * 1.2));
    map.easeTo({ zoom: z, duration: 600 });
    // 用掉這次轉換，避免來回抖動時連續觸發
    this.lastOpenAt = this.lastPinchAt = -1e9;
    this.flash(dir > 0 ? '放大 ＋' : '縮小 －', now);
  }

  private flash(text: string, now: number) {
    this.actionUntil = now + 1200;
    this.emit({ action: text });
  }

  private handle(hands: P[][], now: number) {
    if (this.state.action && now > this.actionUntil) this.emit({ action: undefined });
    const map = this.engine.map;
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    // 兩隻手都張開：兩手距離變大放大、變小縮小
    if (hands.length === 2) {
      const a = palmCenter(hands[0]);
      const b = palmCenter(hands[1]);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const open = classify(hands[0]) === 'palm' && classify(hands[1]) === 'palm';
      if (open && this.twoHandDist > 0) {
        const dz = Math.log2(d / this.twoHandDist) * 2.2;
        if (Math.abs(dz) > 0.01) map.setZoom(Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), map.getZoom() + dz)));
      }
      this.twoHandDist = open ? d : 0;
      this.smooth = null;
      this.setGesture(open ? 'twoHands' : 'none', now, 2);
      return;
    }
    this.twoHandDist = 0;

    if (hands.length === 0) {
      this.smooth = null;
      this.swipeTrail = [];
      this.setGesture('none', now, 0);
      return;
    }

    const lm = hands[0];
    const raw = classify(lm);
    // 連續幾格同一手勢才切換
    if (raw === this.candidate) this.candidateCount++;
    else {
      this.candidate = raw;
      this.candidateCount = 1;
    }
    const g = this.candidateCount >= CONFIRM_FRAMES ? raw : this.gesture;
    this.setGesture(g, now, 1);
    // 拇指食指分開（連續幾格才算）：剛捏合過就放大，否則記下時間，之後捏合時縮小
    if (thumbIndex(lm) === 'open') {
      if (++this.openFrames === CONFIRM_FRAMES && now - this.lastPinchAt < TRANSITION_MS) this.zoomStep(1, now);
      if (this.openFrames >= CONFIRM_FRAMES) this.lastOpenAt = now;
    } else {
      this.openFrames = 0;
    }

    // 手掌中心（前鏡頭畫面左右相反：使用者往右移，影像 x 變小）
    const c = palmCenter(lm);
    const p = { x: 1 - c.x, y: c.y };
    const prev = this.smooth;
    const s = prev ? { x: prev.x + (p.x - prev.x) * 0.5, y: prev.y + (p.y - prev.y) * 0.5 } : p;
    this.smooth = s;
    const dx = prev ? s.x - prev.x : 0;
    const dy = prev ? s.y - prev.y : 0;
    const DEAD = 0.003; // 很小的抖動不動

    // 鏡頭正在飛（切換航段、縮放動畫）時不轉動地球，否則手一放下變成張開手掌就會把飛行打斷
    const busy = map.isMoving();
    if (g === 'palm' && prev && !busy) {
      const mx = Math.abs(dx) > DEAD ? dx : 0;
      const my = Math.abs(dy) > DEAD ? dy : 0;
      // 像抓著地球拖：手往右，地球往右轉
      if (mx || my) map.panBy([-mx * w * 1.6, -my * h * 1.6], { duration: 0 });
    }

    // 比食指左右揮：切換航段。追蹤食指尖（揮動時指尖移動比手掌大）；
    // 快速揮動時影像模糊，中間幾格認不出食指也不中斷
    if (raw === 'point' || g === 'point') this.lastPointAt = now;
    if (now - this.lastPointAt < 250) {
      this.swipeTrail.push({ t: now, x: 1 - lm[8].x });
      this.swipeTrail = this.swipeTrail.filter((q) => now - q.t < SWIPE_WINDOW_MS);
      const xs = this.swipeTrail.map((q) => q.x);
      const last = xs[xs.length - 1];
      const moved = last - (last > xs[0] ? Math.min(...xs) : Math.max(...xs));
      const dir = moved > 0 ? 1 : -1;
      const reverse = dir === -this.lastSwipeDir && now - this.lastSwipe < REVERSE_BLOCK_MS;
      if (now - this.lastSwipe > SWIPE_COOLDOWN_MS && !reverse && Math.abs(moved) > SWIPE_DIST) {
        this.lastSwipe = now;
        this.lastSwipeDir = dir;
        this.swipeTrail = [];
        const name = this.actions.step(dir);
        this.flash(name ? `${dir > 0 ? '下一段 ▶' : '◀ 上一段'} ${name}` : '還沒有航線可以切換', now);
      }
    } else {
      this.swipeTrail = [];
    }

    // 比讚、握拳：維持一下才觸發，每次只觸發一次
    if ((g === 'thumbsUp' || g === 'fist') && !this.holdFired && now - this.gestureSince > HOLD_MS) {
      this.holdFired = true;
      if (g === 'thumbsUp') {
        this.actions.play();
        this.flash('▶ 播放', now);
      } else {
        this.actions.pause();
        this.flash('⏸ 暫停', now);
      }
    }
  }

  private setGesture(g: GestureName, now: number, hands: number) {
    if (g !== this.gesture) {
      // 拇指食指分開 → 捏合：縮小
      if (hands === 1 && g === 'pinch' && now - this.lastOpenAt < TRANSITION_MS) this.zoomStep(-1, now);
      this.gesture = g;
      this.gestureSince = now;
      this.holdFired = false;
    }
    if (g === 'pinch') this.lastPinchAt = now;
    if (g !== this.state.gesture || hands !== this.state.hands) this.emit({ gesture: g, hands });
  }
}

/** 畫手部骨架（預覽畫面用，左右翻轉成鏡像） */
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
export function drawHands(ctx: CanvasRenderingContext2D, hands: P[][]) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.9)';
  ctx.fillStyle = '#fde68a';
  for (const lm of hands) {
    ctx.beginPath();
    for (const [a, b] of BONES) {
      ctx.moveTo((1 - lm[a].x) * w, lm[a].y * h);
      ctx.lineTo((1 - lm[b].x) * w, lm[b].y * h);
    }
    ctx.stroke();
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc((1 - p.x) * w, p.y * h, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
