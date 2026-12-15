/**
 * 星空＋銀河背景（MapLibre 自訂 WebGL 圖層，放在所有圖層最底下）。
 *
 * - 每個像素依攝影機反推「看出去的方向」，所以星空固定在地球的座標系裡：轉動地球時星空跟著轉。
 * - 星星：在方向空間切格子，每格用雜湊決定有沒有星星、位置、亮度、顏色（程式產生，不用下載圖片）。
 * - 銀河：第一次繪製時用 GPU 在銀河座標上算一張 4096×1024 的高解析度貼圖（只涵蓋銀河帶 ±34°）：
 *   亮帶、中心較寬較暖、成團的星雲、細碎的顆粒、暗塵帶；再用標準的赤道→銀河座標旋轉矩陣貼到天空上。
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
const float BMAX = 0.6;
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
  vec3 mw = abs(b) < BMAX ? texture(u_mw, vec2(l / 6.2831853 + 0.5, b / (2.0 * BMAX) + 0.5)).rgb : vec3(0.0);
  mw *= 1.0 - smoothstep(BMAX * 0.85, BMAX, abs(b));

  vec3 col = mw * 0.7;
  col += stars(d, 55.0, 0.10, 2.6, 0.6) * 1.3;
  col += stars(d, 120.0, 0.16, 1.8, 0.35);
  col += stars(d, 260.0, 0.10, 1.2, 0.15) * 0.6;
  // 銀河附近星星比較密
  col += stars(d, 220.0, 0.35, 1.0, 0.1) * 0.5 * smoothstep(0.02, 0.25, dot(mw, vec3(0.33)));
  col *= u_opacity;
  fragColor = vec4(col, 0.0);
}`;

/** 銀河貼圖產生器：輸出銀河座標 l（橫向 360°）× b（縱向 ±BMAX）的顏色 */
const GEN_FS = `#version 300 es
precision highp float;
const float BMAX = 0.6;
in vec2 v_ndc;
out vec4 o;
// 整數雜湊（PCG3D）：同一個格點不論從哪一格算都得到完全相同的值。
// 之前用浮點雜湊，大座標下 GPU 對同一格點的計算精度不一致，相鄰格子接不起來，天空會出現方塊。
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
float h(vec3 p) {
  uvec3 u = uvec3(ivec3(p) + 65536);
  return float(pcg3d(u).x >> 8u) / 16777215.0;
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h(i), h(i + vec3(1, 0, 0)), f.x), mix(h(i + vec3(0, 1, 0)), h(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h(i + vec3(0, 0, 1)), h(i + vec3(1, 0, 1)), f.x), mix(h(i + vec3(0, 1, 1)), h(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p, int oct) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 9; i++) {
    if (i >= oct) break;
    v += a * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return v;
}
void main() {
  vec2 uv = v_ndc * 0.5 + 0.5;
  float l = (uv.x - 0.5) * 6.2831853;
  float b = (uv.y - 0.5) * 2.0 * BMAX;
  vec3 p = vec3(cos(l) * cos(b), sin(l) * cos(b), sin(b));
  float core = exp(-pow(l / 0.75, 2.0));
  float width = 0.06 + 0.085 * core;
  float band = exp(-pow(b / width, 2.0)) * (0.45 + 0.55 * core);
  float halo = exp(-pow(b / (width * 2.4), 2.0)) * 0.08;
  float cloud = fbm(p * 6.0 + 10.0, 8);
  float clumps = pow(clamp(cloud * 1.4 - 0.28, 0.0, 1.0), 1.9);
  // 細碎顆粒：大量看不清的遠方恆星
  float grain = fbm(p * 90.0, 3);
  float specks = pow(clamp(grain * 1.6 - 0.45, 0.0, 1.0), 2.0);
  // 暗塵帶：沿著銀河中線、形狀不規則
  float lane = exp(-pow((b - 0.012 + 0.02 * (fbm(p * 5.0, 3) - 0.5)) / (0.022 + 0.03 * core), 2.0));
  float dust = lane * smoothstep(0.38, 0.7, fbm(p * 16.0 + 3.0, 7));
  float v = (band * (0.2 + 1.3 * clumps) * (0.6 + 0.8 * specks) + halo * cloud) * (1.0 - 0.92 * dust);
  vec3 col = mix(vec3(0.60, 0.69, 1.0), vec3(1.0, 0.84, 0.64), core * 0.85) * v;
  o = vec4(col, 1.0);
}`;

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

const MW_W = 4096;
const MW_H = 1024;

export class StarfieldLayer implements CustomLayerInterface {
  readonly id = 'starfield';
  readonly type = 'custom' as const;
  readonly renderingMode = '2d' as const;
  private prog?: WebGLProgram;
  private gen?: WebGLProgram;
  private mwReady = false;
  private vao?: WebGLVertexArrayObject;
  private tex?: WebGLTexture;
  private map?: MlMap;

  onAdd(map: MlMap, gl: WebGL2RenderingContext) {
    this.map = map;
    // 換樣式時圖層會被移除再加回來（貼圖也重建）：一定要重新產生銀河，否則畫到的是未初始化的貼圖（會出現方塊）
    this.mwReady = false;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'starfield shader');
      return s;
    };
    const link = (fs: string) => {
      const prog = gl.createProgram()!;
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      return prog;
    };
    const p = link(FS);
    this.prog = p;
    this.gen = link(GEN_FS);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, MW_W, MW_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    // 不用 mipmap：天空上只會被放大；mipmap 在 atan 接縫與銀河帶邊界算出錯誤的層級，會出現方塊
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /**
   * 用 GPU 把銀河畫進貼圖（只做一次）。在 render 裡做：MapLibre 在自訂圖層 render 之後會重設自己的 GL 狀態，
   * 這裡仍把 framebuffer、viewport、裁切測試還原成原本的值。
   */
  private generate(gl: WebGL2RenderingContext) {
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevVp = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex!, 0);
    gl.viewport(0, 0, MW_W, MW_H);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.useProgram(this.gen!);
    gl.bindVertexArray(this.vao!);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
    gl.deleteFramebuffer(fb);
    gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    this.mwReady = true;
  }

  onRemove(_map: MlMap, gl: WebGL2RenderingContext) {
    if (this.prog) gl.deleteProgram(this.prog);
    if (this.gen) gl.deleteProgram(this.gen);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.tex) gl.deleteTexture(this.tex);
  }

  render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const d = args.defaultProjectionData;
    // 放大到平面地圖時看不到太空，不畫
    const transition = d.projectionTransition ?? 0;
    if (!this.prog || transition < 0.5) return;
    if (!this.mwReady) this.generate(gl);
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
