/**
 * 3D 飛行弧線圖層（MapLibre 自訂 WebGL 圖層）。
 *
 * MapLibre 沒有「離地高度」的線，所以自己畫：
 * - 每條航線沿大圓取樣，每點依 sin 曲線抬高（起降貼地、中間最高），換成地球的單位球 3D 座標。
 * - 用 MapLibre 給自訂圖層的投影矩陣把 3D 點投到螢幕，再在螢幕上往兩側展開成固定像素寬的發光帶。
 * - 被地球擋住的部分（在地球背面）逐點用「視線是否先撞到地球」判斷後隱藏。
 * - 放大到 MapLibre 切成平面地圖時，改用 Web Mercator 座標，並跟著它的過渡比例混合。
 * - 飛機是一張貼圖（Billboard），永遠面向螢幕，機頭對準航線前進方向。
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import { drawPlane, PLANE_SILHOUETTE } from './planeShape';
import { arcApexMeters, arcHeight, greatCircle, sampleCount, toMercator, toSphere, type LonLat } from './flightGeo';

export interface ArcSpec {
  id: string;
  from: LonLat;
  to: LonLat;
  color: string;
  km: number;
}

interface BuiltArc {
  spec: ArcSpec;
  first: number;
  count: number;
  sphere: number[][];
  merc: number[][];
}

/** 每個頂點：sphere(3) nextSphere(3) merc(3) nextMerc(3) side(1) t(1) */
const STRIDE = 14;

const LINE_VS = `#version 300 es
precision highp float;
uniform mat4 u_globe;
uniform mat4 u_flat;
uniform float u_transition;
uniform vec3 u_cam;
uniform float u_occlude;
uniform vec2 u_viewport;
uniform float u_half_width;
in vec3 a_sphere;
in vec3 a_sphere_next;
in vec3 a_merc;
in vec3 a_merc_next;
in float a_side;
in float a_t;
out float v_side;
out float v_t;
out float v_hidden;

vec4 project(vec3 s, vec3 m) {
  vec4 g = u_globe * vec4(s, 1.0);
  if (u_transition > 0.999) return g;
  vec4 f = u_flat * vec4(m, 1.0);
  if (u_transition < 0.001) return f;
  return mix(f, g, u_transition);
}

// 從攝影機看向 p 的視線，是否在抵達 p 之前先穿過地球（半徑 1 的球）
float occluded(vec3 p) {
  if (u_occlude < 0.5) return 0.0;
  vec3 d = p - u_cam;
  float a = dot(d, d);
  float b = dot(u_cam, d);
  float c = dot(u_cam, u_cam) - 1.0;
  float disc = b * b - a * c;
  if (disc <= 0.0) return 0.0;
  float s = (-b - sqrt(disc)) / a;
  return (s > 0.0 && s < 0.998) ? 1.0 : 0.0;
}

void main() {
  vec4 c = project(a_sphere, a_merc);
  vec4 n = project(a_sphere_next, a_merc_next);
  vec2 sc = c.xy / c.w * u_viewport;
  vec2 sn = n.xy / n.w * u_viewport;
  vec2 dir = sn - sc;
  float len = length(dir);
  dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  c.xy += nrm * a_side * u_half_width / u_viewport * c.w;
  c.z = 0.0;
  v_side = a_side;
  v_t = a_t;
  v_hidden = occluded(a_sphere);
  gl_Position = c;
}`;

const LINE_FS = `#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float u_progress;
uniform float u_opacity;
in float v_side;
in float v_t;
in float v_hidden;
out vec4 fragColor;
void main() {
  if (v_hidden > 0.5 || v_t > u_progress) discard;
  float s = abs(v_side);
  float core = smoothstep(0.34, 0.12, s);
  float glow = exp(-s * s * 4.5);
  // 繪製中：前端那一小段比較亮，像彗星頭
  float head = u_progress < 1.0 ? smoothstep(0.08, 0.0, u_progress - v_t) : 0.0;
  vec3 col = mix(u_color, vec3(1.0), clamp(core * 0.7 + head * 0.5, 0.0, 1.0));
  float a = clamp(glow * 0.55 + core + head * glow * 0.4, 0.0, 1.0) * u_opacity;
  fragColor = vec4(col * a, a);
}`;

const PLANE_VS = `#version 300 es
precision highp float;
uniform mat4 u_globe;
uniform mat4 u_flat;
uniform float u_transition;
uniform vec3 u_cam;
uniform float u_occlude;
uniform vec2 u_viewport;
uniform float u_size;
uniform vec3 u_sphere;
uniform vec3 u_sphere_next;
uniform vec3 u_merc;
uniform vec3 u_merc_next;
in vec2 a_corner;
out vec2 v_uv;
out float v_hidden;

vec4 project(vec3 s, vec3 m) {
  vec4 g = u_globe * vec4(s, 1.0);
  if (u_transition > 0.999) return g;
  vec4 f = u_flat * vec4(m, 1.0);
  if (u_transition < 0.001) return f;
  return mix(f, g, u_transition);
}
float occluded(vec3 p) {
  if (u_occlude < 0.5) return 0.0;
  vec3 d = p - u_cam;
  float a = dot(d, d);
  float b = dot(u_cam, d);
  float c = dot(u_cam, u_cam) - 1.0;
  float disc = b * b - a * c;
  if (disc <= 0.0) return 0.0;
  float s = (-b - sqrt(disc)) / a;
  return (s > 0.0 && s < 0.998) ? 1.0 : 0.0;
}
void main() {
  vec4 c = project(u_sphere, u_merc);
  vec4 n = project(u_sphere_next, u_merc_next);
  vec2 dir = n.xy / n.w * u_viewport - c.xy / c.w * u_viewport;
  float len = length(dir);
  dir = len > 1e-4 ? dir / len : vec2(0.0, 1.0);
  vec2 right = vec2(dir.y, -dir.x);
  // 貼圖的機頭朝上（+y），旋轉到前進方向
  vec2 off = (right * a_corner.x + dir * a_corner.y) * u_size;
  c.xy += off / u_viewport * c.w;
  c.z = 0.0;
  v_uv = vec2(a_corner.x * 0.5 + 0.5, 0.5 - a_corner.y * 0.5);
  v_hidden = occluded(u_sphere);
  gl_Position = c;
}`;

// 貼圖通道：r = 機身亮度、g = 機身不透明度、b = 外圍光暈；光暈用航線顏色，機身帶一點航線色
const PLANE_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec3 u_color;
in vec2 v_uv;
in float v_hidden;
out vec4 fragColor;
void main() {
  if (v_hidden > 0.5) discard;
  vec4 t = texture(u_tex, v_uv);
  vec3 body = t.r * mix(vec3(1.0), u_color, 0.15);
  float ga = t.b * 0.9 * (1.0 - t.g);
  vec3 col = body * t.g + mix(u_color, vec3(1.0), 0.25) * ga;
  fragColor = vec4(col, t.g + ga);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** 飛機貼圖：r＝機身亮度、g＝機身不透明度、b＝光暈（外輪廓模糊），128×128，機頭朝上 */
function planeImage(): ImageData {
  const S = 128;
  const draw = (fn: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.translate(S * 0.14, S * 0.14);
    g.scale((S * 0.72) / 100, (S * 0.72) / 100);
    fn(g);
    return g.getImageData(0, 0, S, S).data;
  };
  const body = draw((g) => drawPlane(g));
  // 光暈：只畫影子（形狀本身移到畫面外），各瀏覽器都支援
  const glow = draw((g) => {
    g.shadowColor = '#fff';
    g.shadowBlur = 14;
    g.shadowOffsetX = 1000; // 影子的位移以像素計，不受 scale 影響
    g.translate(-1000 / ((S * 0.72) / 100), 0);
    g.fillStyle = '#fff';
    g.fill(new Path2D(PLANE_SILHOUETTE));
  });
  const out = new ImageData(S, S);
  for (let i = 0; i < out.data.length; i += 4) {
    const a = body[i + 3] / 255;
    const lum = a ? (body[i] * 0.3 + body[i + 1] * 0.59 + body[i + 2] * 0.11) / a / 255 : 0;
    out.data[i] = Math.min(255, Math.round(lum * 255));
    out.data[i + 1] = body[i + 3];
    out.data[i + 2] = glow[i + 3];
    out.data[i + 3] = 255;
  }
  return out;
}

type Mat = ArrayLike<number>;

function invert(m: Mat): Float64Array | null {
  const a = Array.from(m);
  const inv = new Float64Array(16);
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  if (!det) return null;
  for (let i = 0; i < 16; i++) inv[i] /= det;
  return inv;
}

const mulVec = (m: Mat, x: number, y: number, z: number): [number, number, number, number] => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
  m[3] * x + m[7] * y + m[11] * z + m[15],
];

export class FlightArcLayer implements CustomLayerInterface {
  readonly id = 'flight-arcs';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;

  private map?: MlMap;
  private lineProg?: WebGLProgram;
  private planeProg?: WebGLProgram;
  private vao?: WebGLVertexArrayObject;
  private buf?: WebGLBuffer;
  private planeVao?: WebGLVertexArrayObject;
  private planeTex?: WebGLTexture;
  private dirty = true;

  private arcs: BuiltArc[] = [];
  private progress = new Map<string, number>();
  private selectedId: string | null = null;
  private plane: { id: string; t: number } | null = null;

  // 給點擊判斷用：上一次繪製時的投影參數
  private last?: { globe: Mat; flat: Mat; transition: number; cam: number[] | null };

  setArcs(specs: ArcSpec[]) {
    this.arcs = [];
    let first = 0;
    for (const spec of specs) {
      const n = sampleCount(spec.km);
      const pts = greatCircle(spec.from, spec.to, n);
      const apex = arcApexMeters(spec.km);
      const sphere = pts.map((p, i) => toSphere(p, arcHeight(i / n, apex)));
      const merc = pts.map((p, i) => toMercator(p, arcHeight(i / n, apex)));
      this.arcs.push({ spec, first, count: pts.length * 2, sphere, merc });
      first += pts.length * 2;
    }
    this.dirty = true;
    this.map?.triggerRepaint();
  }

  /** 每條航線畫到哪裡（0→1）；沒設定就是 1（完整） */
  setProgress(id: string, p: number) {
    this.progress.set(id, p);
  }
  resetProgress() {
    this.progress.clear();
  }
  setSelected(id: string | null) {
    this.selectedId = id;
    this.map?.triggerRepaint();
  }
  /** 飛機在哪條航線的哪個位置；null 不顯示 */
  setPlane(plane: { id: string; t: number } | null) {
    this.plane = plane;
    this.map?.triggerRepaint();
  }

  onAdd(map: MlMap, gl: WebGL2RenderingContext) {
    this.map = map;

    this.lineProg = compile(gl, LINE_VS, LINE_FS);
    this.planeProg = compile(gl, PLANE_VS, PLANE_FS);
    this.buf = gl.createBuffer()!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const attr = (name: string, size: number, offset: number) => {
      const loc = gl.getAttribLocation(this.lineProg!, name);
      if (loc < 0) return;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    };
    attr('a_sphere', 3, 0);
    attr('a_sphere_next', 3, 3);
    attr('a_merc', 3, 6);
    attr('a_merc_next', 3, 9);
    attr('a_side', 1, 12);
    attr('a_t', 1, 13);

    this.planeVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.planeVao);
    const pbuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.planeProg, 'a_corner');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.planeTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.planeTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, planeImage());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.dirty = true;
  }

  onRemove(_map: MlMap, gl: WebGL2RenderingContext) {
    if (this.lineProg) gl.deleteProgram(this.lineProg);
    if (this.planeProg) gl.deleteProgram(this.planeProg);
    if (this.buf) gl.deleteBuffer(this.buf);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.planeVao) gl.deleteVertexArray(this.planeVao);
    if (this.planeTex) gl.deleteTexture(this.planeTex);

    this.last = undefined;
  }

  private upload(gl: WebGL2RenderingContext) {
    const total = this.arcs.reduce((s, a) => s + a.count, 0);
    const data = new Float32Array(Math.max(total, 1) * STRIDE);
    let o = 0;
    for (const a of this.arcs) {
      const n = a.sphere.length;
      for (let i = 0; i < n; i++) {
        // 下一點：最後一點用往外延伸的假想點，讓線寬方向正確
        const j = i < n - 1 ? i + 1 : i - 1;
        const flip = i < n - 1 ? 1 : -1;
        const s = a.sphere[i];
        const m = a.merc[i];
        const sn = flip > 0 ? a.sphere[j] : s.map((v, k) => 2 * v - a.sphere[j][k]);
        const mn = flip > 0 ? a.merc[j] : m.map((v, k) => 2 * v - a.merc[j][k]);
        for (const side of [-1, 1]) {
          data.set([...s, ...sn, ...m, ...mn, side, i / (n - 1)], o);
          o += STRIDE;
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf!);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    this.dirty = false;
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.lineProg || !this.planeProg) return;
    if (this.dirty) this.upload(gl);
    const d = args.defaultProjectionData;
    const transition = d.projectionTransition ?? 0;
    // 地球模式下，主矩陣把「單位球」投到螢幕；反推攝影機位置，用來判斷哪些點在地球背面
    let cam: number[] | null = null;
    if (transition > 0.5) {
      // 透視矩陣 M 把攝影機位置 C 投到 (0,0,z,0)，所以 [C,1] ∝ M⁻¹·(0,0,1,0)，也就是 M⁻¹ 的第 3 欄
      const inv = invert(d.mainMatrix);
      if (inv && inv[11]) cam = [inv[8] / inv[11], inv[9] / inv[11], inv[10] / inv[11]];
    }
    this.last = { globe: d.mainMatrix, flat: d.fallbackMatrix, transition, cam };
    if (!this.arcs.length) return;

    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    const dpr = W / (this.map?.getCanvas().clientWidth || W);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    const setCommon = (prog: WebGLProgram) => {
      gl.useProgram(prog);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'u_globe'), false, d.mainMatrix as Float32List);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'u_flat'), false, d.fallbackMatrix as Float32List);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_transition'), transition);
      gl.uniform3fv(gl.getUniformLocation(prog, 'u_cam'), cam ?? [0, 0, 10]);
      gl.uniform1f(gl.getUniformLocation(prog, 'u_occlude'), cam ? 1 : 0);
      gl.uniform2f(gl.getUniformLocation(prog, 'u_viewport'), W / 2, H / 2);
    };

    setCommon(this.lineProg);
    gl.bindVertexArray(this.vao!);
    const uColor = gl.getUniformLocation(this.lineProg, 'u_color');
    const uProgress = gl.getUniformLocation(this.lineProg, 'u_progress');
    const uOpacity = gl.getUniformLocation(this.lineProg, 'u_opacity');
    const uHalf = gl.getUniformLocation(this.lineProg, 'u_half_width');
    for (const a of this.arcs) {
      const p = this.progress.get(a.spec.id) ?? 1;
      if (p <= 0) continue;
      const sel = a.spec.id === this.selectedId;
      gl.uniform3fv(uColor, hexToRgb(a.spec.color));
      gl.uniform1f(uProgress, p);
      gl.uniform1f(uOpacity, this.selectedId && !sel ? 0.75 : 1);
      gl.uniform1f(uHalf, (sel ? 9 : 7) * dpr);
      gl.drawArrays(gl.TRIANGLE_STRIP, a.first, a.count);
    }

    // 飛機：播放中的那條，或沒在播放時停在選取航線的中間
    const plane = this.plane ?? (this.selectedId ? { id: this.selectedId, t: 0.5 } : null);
    const arc = plane && this.arcs.find((a) => a.spec.id === plane.id);
    if (plane && arc) {
      const n = arc.sphere.length;
      const f = Math.min(Math.max(plane.t, 0), 1) * (n - 1);
      const i = Math.min(Math.floor(f), n - 2);
      const k = f - i;
      const lerp = (pts: number[][]) => pts[i].map((v, c) => v + (pts[i + 1][c] - v) * k);
      setCommon(this.planeProg);
      gl.bindVertexArray(this.planeVao!);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.planeTex!);
      gl.uniform1i(gl.getUniformLocation(this.planeProg, 'u_tex'), 0);
      gl.uniform1f(gl.getUniformLocation(this.planeProg, 'u_size'), 20 * dpr);
      gl.uniform3fv(gl.getUniformLocation(this.planeProg, 'u_color'), hexToRgb(arc.spec.color));
      gl.uniform3fv(gl.getUniformLocation(this.planeProg, 'u_sphere'), lerp(arc.sphere));
      gl.uniform3fv(gl.getUniformLocation(this.planeProg, 'u_sphere_next'), arc.sphere[i + 1]);
      gl.uniform3fv(gl.getUniformLocation(this.planeProg, 'u_merc'), lerp(arc.merc));
      gl.uniform3fv(gl.getUniformLocation(this.planeProg, 'u_merc_next'), arc.merc[i + 1]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
  }

  /**
   * 點擊判斷：用上一次繪製時的投影，把每條弧線投到螢幕，找離點擊處最近、且在 tolerance 像素內的航線。
   * （弧線離地很高，不能用地面座標判斷）
   */
  pick(x: number, y: number, tolerance: number): string | null {
    const last = this.last;
    const canvas = this.map?.getCanvas();
    if (!last || !canvas) return null;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    const toScreen = (s: number[], m: number[]): [number, number] | null => {
      const g = mulVec(last.globe, s[0], s[1], s[2]);
      let c = g;
      if (last.transition < 0.999) {
        const f = mulVec(last.flat, m[0], m[1], m[2]);
        c = last.transition < 0.001 ? f : (f.map((v, i) => v + (g[i] - v) * last.transition) as typeof g);
      }
      if (c[3] <= 0) return null;
      if (last.cam) {
        const [cx, cy, cz] = last.cam;
        const dx = s[0] - cx, dy = s[1] - cy, dz = s[2] - cz;
        const a = dx * dx + dy * dy + dz * dz;
        const b = cx * dx + cy * dy + cz * dz;
        const cc = cx * cx + cy * cy + cz * cz - 1;
        const disc = b * b - a * cc;
        if (disc > 0) {
          const t = (-b - Math.sqrt(disc)) / a;
          if (t > 0 && t < 0.998) return null;
        }
      }
      return [((c[0] / c[3] + 1) / 2) * W, ((1 - c[1] / c[3]) / 2) * H];
    };
    let best: string | null = null;
    let bestD = tolerance;
    for (const a of this.arcs) {
      let prev: [number, number] | null = null;
      for (let i = 0; i < a.sphere.length; i++) {
        const p = toScreen(a.sphere[i], a.merc[i]);
        if (p && prev) {
          const dist = segDist(x, y, prev, p);
          if (dist < bestD) {
            bestD = dist;
            best = a.spec.id;
          }
        }
        prev = p;
      }
    }
    return best;
  }
}

function segDist(x: number, y: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}
