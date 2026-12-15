/**
 * 星空＋銀河背景（MapLibre 自訂 WebGL 圖層，放在所有圖層最底下）。
 *
 * - 每個像素依攝影機反推「看出去的方向」，所以星空固定在地球的座標系裡：轉動地球時星空跟著轉。
 * - 星星：在方向空間切格子，每格用雜湊決定有沒有星星、位置、亮度、顏色（程式產生，不用下載圖片）。
 * - 銀河：開頁時用雜訊在銀河座標上算一張低解析度貼圖（亮帶、中心較寬較暖、暗塵帶），
 *   再用標準的赤道→銀河座標旋轉矩陣貼到天空上。
 * - 疊加方式是「加光」，不會蓋掉 MapLibre 的大氣光暈；地球本身畫在它上面。
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';

const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_ndc;
void main() {
  v_ndc = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform mat4 u_inv;
uniform vec3 u_cam;
uniform sampler2D u_mw;
uniform float u_px;
uniform float u_opacity;
in vec2 v_ndc;
out vec4 fragColor;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// 一層星星：方向空間切成 1/scale 弧度的格子，density 比例的格子裡有一顆星
vec3 stars(vec3 d, float scale, float density, float sizePx, float minB) {
  vec3 c = floor(d * scale);
  float h = hash13(c);
  if (h > density) return vec3(0.0);
  vec3 sp = normalize((c + 0.3 + 0.4 * hash33(c)) / scale);
  float ang = length(d - sp);
  float r = max(sizePx * u_px, 1e-6);
  float b = minB + (1.0 - minB) * pow(hash13(c + 11.7), 3.0);
  float core = 1.0 - smoothstep(0.0, r, ang);
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.86, 0.7), hash13(c + 3.1));
  return tint * b * core * core;
}

void main() {
  vec4 far = u_inv * vec4(v_ndc, 1.0, 1.0);
  vec3 d = normalize(far.xyz / far.w - u_cam);
  // MapLibre 地球座標（y 朝北極）→ 赤道座標（x 朝經度 0、y 朝東經 90、z 朝北）→ 銀河座標
  vec3 e = vec3(d.z, d.x, d.y);
  vec3 g = vec3(
    dot(vec3(-0.0548755604, -0.8734370902, -0.4838350155), e),
    dot(vec3(0.4941094279, -0.4448296300, 0.7469822445), e),
    dot(vec3(-0.8676661490, -0.1980763734, 0.4559837762), e));
  float l = atan(g.y, g.x);
  float b = asin(clamp(g.z, -1.0, 1.0));
  vec3 mw = texture(u_mw, vec2(l / 6.2831853 + 0.5, 0.5 - b / 3.1415927)).rgb;

  vec3 col = mw * 0.42;
  col += stars(d, 55.0, 0.10, 2.6, 0.6) * 1.3;
  col += stars(d, 120.0, 0.16, 1.8, 0.35);
  col += stars(d, 260.0, 0.10, 1.2, 0.15) * 0.6;
  // 銀河附近星星比較密
  col += stars(d, 220.0, 0.35, 1.0, 0.1) * 0.5 * smoothstep(0.02, 0.25, dot(mw, vec3(0.33)));
  col *= u_opacity;
  fragColor = vec4(col, 0.0);
}`;

/** 3D 值雜訊（平滑插值），用來畫銀河的雲氣 */
function makeNoise(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = s(x - xi), yf = s(y - yi), zf = s(z - zi);
    const L = (a: number, b: number, t: number) => a + (b - a) * t;
    const c = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz);
    return L(
      L(L(c(0, 0, 0), c(1, 0, 0), xf), L(c(0, 1, 0), c(1, 1, 0), xf), yf),
      L(L(c(0, 0, 1), c(1, 0, 1), xf), L(c(0, 1, 1), c(1, 1, 1), xf), yf),
      zf,
    );
  };
  return (x: number, y: number, z: number, oct = 5) => {
    let v = 0, a = 0.5, f = 1;
    for (let i = 0; i < oct; i++, a *= 0.5, f *= 2.03) v += a * noise(x * f, y * f, z * f);
    return v;
  };
}

/** 銀河貼圖（銀河座標的等距圓柱投影，寬 = 經度 l、高 = 緯度 b） */
function milkyWay(w: number, h: number): Uint8Array {
  const fbm = makeNoise(7);
  const fbm2 = makeNoise(19);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const b = (0.5 - (y + 0.5) / h) * Math.PI;
    const cb = Math.cos(b);
    for (let x = 0; x < w; x++) {
      const l = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
      const i = (y * w + x) * 4;
      // 只在銀河帶附近計算雜訊，省時間
      if (Math.abs(b) > 0.6) {
        out[i + 3] = 255;
        continue;
      }
      const px = Math.cos(l) * cb, py = Math.sin(l) * cb, pz = Math.sin(b);
      const core = Math.exp(-((l / 0.75) ** 2));
      const width = 0.09 + 0.11 * core;
      const band = Math.exp(-((b / width) ** 2)) * (0.5 + 0.5 * core);
      const halo = Math.exp(-((b / (width * 2.6)) ** 2)) * 0.18;
      const cloud = fbm(px * 4 + 10, py * 4, pz * 4);
      const dust = Math.exp(-(((b - 0.012) / (0.03 + 0.03 * core)) ** 2)) * Math.max(0, fbm2(px * 7, py * 7, pz * 7) - 0.32) * 2.2;
      const v = Math.max(0, (band * (0.35 + 0.9 * cloud) + halo * cloud) * (1 - Math.min(0.85, dust)));
      const warm = core * 0.9;
      const r = v * (0.62 + 0.38 * warm);
      const g = v * (0.68 + 0.17 * warm);
      const bl = v * (1.0 - 0.35 * warm);
      out[i] = Math.min(255, r * 255);
      out[i + 1] = Math.min(255, g * 255);
      out[i + 2] = Math.min(255, bl * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

const invert = (m: ArrayLike<number>): Float32Array | null => {
  const a = Array.from(m);
  const o = new Float64Array(16);
  o[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  o[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  o[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  o[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  o[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  o[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  o[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  o[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  o[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  o[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  o[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  o[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  o[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  o[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  o[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  o[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const det = a[0] * o[0] + a[1] * o[4] + a[2] * o[8] + a[3] * o[12];
  if (!det) return null;
  return Float32Array.from(o, (v) => v / det);
};

const MW_W = 768;
const MW_H = 384;
let mwData: Uint8Array | null = null;

export class StarfieldLayer implements CustomLayerInterface {
  readonly id = 'starfield';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private prog?: WebGLProgram;
  private vao?: WebGLVertexArrayObject;
  private tex?: WebGLTexture;
  private map?: MlMap;

  onAdd(map: MlMap, gl: WebGL2RenderingContext) {
    this.map = map;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'starfield shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    this.prog = p;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    mwData ??= milkyWay(MW_W, MW_H);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, MW_W, MW_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, mwData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  onRemove(_map: MlMap, gl: WebGL2RenderingContext) {
    if (this.prog) gl.deleteProgram(this.prog);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.tex) gl.deleteTexture(this.tex);
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const d = args.defaultProjectionData;
    // 放大到平面地圖時看不到太空，不畫
    const transition = d.projectionTransition ?? 0;
    if (!this.prog || transition < 0.5) return;
    const inv = invert(d.mainMatrix);
    if (!inv || !inv[11]) return;
    const cam = [inv[8] / inv[11], inv[9] / inv[11], inv[10] / inv[11]];
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao!);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.prog, 'u_inv'), false, inv);
    gl.uniform3fv(gl.getUniformLocation(this.prog, 'u_cam'), cam);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'u_px'), args.fov / gl.drawingBufferHeight);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'u_opacity'), Math.min(1, (transition - 0.5) * 2));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex!);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'u_mw'), 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    void this.map;
  }
}
