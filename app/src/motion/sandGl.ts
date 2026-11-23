import { STRIDE } from "./sandField";

export type Motion = "drift" | "settle" | "drain";
const VARIANT: Readonly<Record<Motion, number>> = { drift: 0, settle: 1, drain: 2 };

const QUAD_VS = "attribute vec2 aPos; void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }";

const HEAD = `precision highp float;
uniform vec2 uOff;
uniform vec2 uSize;
uniform vec2 uCanvas;
uniform vec2 uGrid;
uniform float uStep;
uniform float uP;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

const STILL_FS = `${HEAD}
uniform sampler2D uFrom;
void main() {
  vec2 top = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y) - uOff;
  vec4 c = texture2D(uFrom, top / uSize);
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}`;

const GROUND_FS = `${HEAD}
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform sampler2D uGroundA;
uniform sampler2D uGroundB;
uniform sampler2D uOrd;
void main() {
  vec2 top = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y) - uOff;
  vec2 cell = floor(top / uStep);
  vec2 cuv = (cell + 0.5) / uGrid;
  vec2 uv = top / uSize;
  vec4 o = texture2D(uOrd, cuv);
  float at = 0.06 + o.r * 0.6 + hash(cell) * 0.12;
  vec4 c = uP >= at ? (o.b > 0.5 ? texture2D(uGroundB, cuv) : texture2D(uTo, uv)) : (o.g > 0.5 ? texture2D(uGroundA, cuv) : texture2D(uFrom, uv));
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}`;

const SAND_VS = `${HEAD}
attribute vec2 aS;
attribute vec2 aE;
attribute vec4 aInfo;
attribute vec4 aRand;
attribute vec2 aOrd;
uniform vec2 uOrigin;
uniform int uVariant;
uniform int uPass;
varying vec2 vS;
varying vec2 vE;
varying float vMix;
varying float vAlpha;
varying float vGlint;
varying float vLoose;
const float PI = 3.14159265;
float c01(float x) { return clamp(x, 0.0, 1.0); }
float ease(float t) { return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0; }
vec2 perp(vec2 v) { return vec2(-v.y, v.x); }
void main() {
  vec2 S = aS;
  vec2 E = aE;
  float hasA = aInfo.x;
  float hasB = aInfo.y;
  vec4 r = aRand;
  float P = uP;
  vec2 pos = S;
  float mixT = 0.0;
  float alpha = 1.0;
  float glint = 0.0;
  float scale = 1.0;
  if (uVariant == 0) {
    float d = aOrd.y * 0.45 + r.x * 0.08;
    float t = ease(c01((P - d) / 0.47));
    vec2 D = E - S;
    float len = length(D) + 0.001;
    float arc = sin(PI * t) * (r.y * 2.0 - 1.0) * min(40.0, len * 0.35 + 4.0);
    pos = S + D * t + perp(D) / len * arc;
    mixT = t;
    glint = sin(PI * t) * 0.4;
    alpha = mix(hasA, hasB, t);
    if (uPass == 1) alpha = 0.0;
  } else if (uPass == 0 && uVariant == 1) {
    float tl = c01((P - aOrd.x * 0.5) / 0.22);
    pos = S - vec2(0.0, tl * 5.0);
    scale = 1.0 + tl * 0.6;
    alpha = hasA * (1.0 - tl);
    glint = tl * 0.3;
  } else if (uPass == 0) {
    float d = aOrd.x * 0.3 + r.x * 0.08;
    float t = c01((P - d) / 0.36);
    float u = t * t * t;
    pos = mix(S, uOrigin + (r.zw - 0.5) * 6.0, u);
    alpha = hasA * (1.0 - smoothstep(0.75, 1.0, t));
    scale = 1.0 - 0.4 * u;
    glint = u * 0.6;
  } else {
    float start = uVariant == 2 ? 0.4 : 0.28;
    float tEnd = start + aOrd.y * (0.9 - start) + r.z * 0.06;
    float tau = c01((tEnd - P) / 0.26);
    pos = E - vec2(0.0, tau * 10.0) + (r.zw - 0.5) * tau * 6.0;
    scale = 1.0 + tau * 1.4;
    alpha = hasB * (1.0 - tau);
    glint = tau * 0.5;
    mixT = 1.0;
  }
  float loose = c01(min(length(pos - S), length(pos - E)) * 0.5);
  scale *= 1.0 + 0.3 * loose;
  vec2 c = uOff + (pos + 0.5) * uStep;
  gl_Position = vec4(c.x / uCanvas.x * 2.0 - 1.0, 1.0 - c.y / uCanvas.y * 2.0, 0.0, 1.0);
  gl_PointSize = uStep * scale;
  vS = S;
  vE = E;
  vMix = mixT;
  vAlpha = alpha;
  vGlint = glint;
  vLoose = c01(loose * 2.0 + (scale - 1.0) * 4.0);
}`;

const SAND_FS = `${HEAD}
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform sampler2D uGroundA;
uniform sampler2D uGroundB;
uniform vec3 uInk;
varying vec2 vS;
varying vec2 vE;
varying float vMix;
varying float vAlpha;
varying float vGlint;
varying float vLoose;
void main() {
  if (vAlpha <= 0.001) discard;
  vec2 pc = gl_PointCoord;
  vec4 a = texture2D(uFrom, (vS + pc) * uStep / uSize);
  vec4 b = texture2D(uTo, (vE + pc) * uStep / uSize);
  vec4 col = mix(a, b, vMix);
  vec4 ground = vMix < 0.5 ? texture2D(uGroundA, (vS + 0.5) / uGrid) : texture2D(uGroundB, (vE + 0.5) / uGrid);
  float inkMix = clamp(length(col.rgb - ground.rgb) * 7.0 + abs(col.a - ground.a) * 7.0, 0.0, 1.0);
  vec3 rgb = mix(col.rgb, uInk, vGlint * inkMix);
  float alpha = col.a * vAlpha * mix(1.0, inkMix, vLoose);
  gl_FragColor = vec4(rgb * alpha, alpha);
}`;

const UNITS = { from: 0, to: 1, groundA: 2, groundB: 3, ord: 4 } as const;
type Unit = keyof typeof UNITS;

/** The region in device pixels of the overlay canvas, from its top left. */
export interface DeviceRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SandScene {
  readonly region: DeviceRect;
  /** The size of a cell in device pixels. */
  readonly step: number;
  readonly grid: readonly [number, number];
  readonly motion: Motion;
  /** The drain point and the cloud of grains with no end, in cells from the region's top left. */
  readonly origin: readonly [number, number];
  readonly count: number;
}

export interface SandRenderer {
  /** Shows `from` over the region and nothing else: the first frame, while the new picture is on its way. */
  readonly still: (region: DeviceRect, from: TexImageSource | null) => void;
  readonly load: (images: { readonly from: TexImageSource | null; readonly to: TexImageSource | null }, cells: { readonly groundA: Uint8Array; readonly groundB: Uint8Array; readonly ord: Uint8Array; readonly grains: Float32Array }, scene: SandScene) => void;
  readonly draw: (p: number) => void;
  readonly dispose: () => void;
}

type Program = { readonly prog: WebGLProgram; readonly u: (name: string) => WebGLUniformLocation | null };

const parseInk = (css: string): [number, number, number] => {
  const m = css.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  return m.length >= 3 ? [m[0] / 255, m[1] / 255, m[2] / 255] : [0.79, 0.62, 0.9];
};

/**
 * Draws sand moves on `canvas`, a transparent layer over the whole window. Colours stay premultiplied all the way, so a
 * grain that flies over the window outside the region keeps its colour. Null when the window has no WebGL.
 */
export function createSandRenderer(canvas: HTMLCanvasElement, inkCss: string): SandRenderer | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type);
    if (!sh) throw new Error("sand: no shader");
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "sand: shader");
    return sh;
  };
  const program = (vs: string, fs: string, attribs: readonly string[]): Program => {
    const prog = gl.createProgram();
    if (!prog) throw new Error("sand: no program");
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    attribs.forEach((name, i) => gl.bindAttribLocation(prog, i, name));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "sand: link");
    const found = new Map<string, WebGLUniformLocation | null>();
    return { prog, u: (name) => (found.has(name) ? found.get(name)! : found.set(name, gl.getUniformLocation(prog, name)).get(name)!) };
  };

  const still = program(QUAD_VS, STILL_FS, ["aPos"]);
  const ground = program(QUAD_VS, GROUND_FS, ["aPos"]);
  const sand = program(SAND_VS, SAND_FS, ["aS", "aE", "aInfo", "aRand", "aOrd"]);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const grains = gl.createBuffer();
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const textures = Object.fromEntries(
    (Object.keys(UNITS) as Unit[]).map((k) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + UNITS[k]);
      gl.bindTexture(gl.TEXTURE_2D, t);
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((p) => gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE));
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((p) => gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST));
      return [k, t];
    }),
  ) as Record<Unit, WebGLTexture | null>;
  const bind = (k: Unit) => {
    gl.activeTexture(gl.TEXTURE0 + UNITS[k]);
    gl.bindTexture(gl.TEXTURE_2D, textures[k]);
  };
  const uploadImage = (k: Unit, source: TexImageSource | null) => {
    bind(k);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
  const uploadCells = (k: Unit, w: number, h: number, data: Uint8Array) => {
    bind(k);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  };
  const ink = parseInk(inkCss);

  const common = (p: Program, region: DeviceRect, scene: SandScene | null) => {
    gl.useProgram(p.prog);
    gl.uniform2f(p.u("uOff"), region.x, region.y);
    gl.uniform2f(p.u("uSize"), region.w, region.h);
    gl.uniform2f(p.u("uCanvas"), canvas.width, canvas.height);
    if (scene) {
      gl.uniform2f(p.u("uGrid"), scene.grid[0], scene.grid[1]);
      gl.uniform1f(p.u("uStep"), scene.step);
    }
    (Object.keys(UNITS) as Unit[]).forEach((k) => gl.uniform1i(p.u(`u${k[0].toUpperCase()}${k.slice(1)}`), UNITS[k]));
  };
  const quadPass = (region: DeviceRect) => {
    [1, 2, 3, 4].forEach((i) => gl.disableVertexAttribArray(i));
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(region.x, canvas.height - region.y - region.h, region.w, region.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const clear = () => {
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  let scene: SandScene | null = null;

  return {
    still: (region, from) => {
      uploadImage("from", from);
      clear();
      common(still, region, null);
      quadPass(region);
    },
    load: (images, cells, next) => {
      uploadImage("from", images.from);
      uploadImage("to", images.to);
      uploadCells("groundA", next.grid[0], next.grid[1], cells.groundA);
      uploadCells("groundB", next.grid[0], next.grid[1], cells.groundB);
      uploadCells("ord", next.grid[0], next.grid[1], cells.ord);
      gl.bindBuffer(gl.ARRAY_BUFFER, grains);
      gl.bufferData(gl.ARRAY_BUFFER, cells.grains, gl.STATIC_DRAW);
      scene = next;
    },
    draw: (p) => {
      if (!scene) return;
      clear();
      common(ground, scene.region, scene);
      gl.uniform1f(ground.u("uP"), p);
      quadPass(scene.region);
      if (!scene.count) return;
      common(sand, scene.region, scene);
      gl.uniform1f(sand.u("uP"), p);
      gl.uniform2f(sand.u("uOrigin"), scene.origin[0], scene.origin[1]);
      gl.uniform1i(sand.u("uVariant"), VARIANT[scene.motion]);
      gl.uniform3f(sand.u("uInk"), ink[0], ink[1], ink[2]);
      gl.bindBuffer(gl.ARRAY_BUFFER, grains);
      [[0, 2, 0], [1, 2, 8], [2, 4, 16], [3, 4, 32], [4, 2, 48]].forEach(([i, n, off]) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, off);
      });
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      (scene.motion === "drift" ? [0] : [0, 1]).forEach((pass) => {
        gl.uniform1i(sand.u("uPass"), pass);
        gl.drawArrays(gl.POINTS, 0, scene!.count);
      });
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
