// Type: Archivo Black from the disk, slanted 11 degrees (the app's heavy italic). Flat headings, flat labels in the room, solid bevelled glyphs.
import * as THREE from "three";
import * as OT from "/film/node_modules/opentype.js/dist/opentype.mjs";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
/* CAP = height of the capitals in ems, SL = the slant. layout(), trace() and glyphGeo() count on Archivo Black's 1000 units per
   em and its 688 units high capitals: another font needs other numbers there. */
export const CAP = 0.688; const SL = Math.tan((11 * Math.PI) / 180);
let font = null, geos = new Map();
export async function loadFont(url) { font = OT.parse(await (await fetch(url)).arrayBuffer()); return font; }
/* layout in ems: glyph places and the width */
export function layout(str, o = {}) {
  const sx = o.stretch ?? 0.94, tr = o.tracking ?? -0.008, thin = erode(o.weight), gs = font.stringToGlyphs(String(str)), out = []; let x = 0;
  gs.forEach((g, i) => { out.push({ g, x, ch: String(str)[i] }); x += ((g.advanceWidth || 0) / 1000) * sx - thin * 1.5 + tr; if (gs[i + 1]) x += (font.getKerningValue(g, gs[i + 1]) / 1000) * sx; });
  return { out, w: Math.max(0, x - tr) };
}
const erode = (w = 900) => (w >= 850 ? 0 : w >= 750 ? 0.008 : w >= 650 ? 0.016 : w >= 550 ? 0.022 : 0.028);
function trace(ctx, g, x, y, px, sx, it) {
  const k = px / 1000, X = (a, b) => x + (a * sx + (it ? b * SL : 0)) * k, Y = (b) => y - b * k;
  for (const c of g.path.commands) {
    if (c.type === "M") ctx.moveTo(X(c.x, c.y), Y(c.y)); else if (c.type === "L") ctx.lineTo(X(c.x, c.y), Y(c.y));
    else if (c.type === "Q") ctx.quadraticCurveTo(X(c.x1, c.y1), Y(c.y1), X(c.x, c.y), Y(c.y)); else if (c.type === "C") ctx.bezierCurveTo(X(c.x1, c.y1), Y(c.y1), X(c.x2, c.y2), Y(c.y2), X(c.x, c.y), Y(c.y)); else ctx.closePath();
  }
}
/* draws text into a 2D canvas; y = baseline; returns the width in px. weight < 850 makes the strokes thinner */
export function drawText(ctx, str, x, y, px, o = {}) {
  const L = layout(str, o), sx = o.stretch ?? 0.94, it = o.italic !== false, e = erode(o.weight), al = o.align === "r" ? L.w * px : o.align === "c" ? (L.w * px) / 2 : 0;
  const put = (c, dx, dy) => { c.beginPath(); for (const a of L.out) trace(c, a.g, dx + a.x * px, dy, px, sx, it); c.fill("nonzero"); if (e) { c.globalCompositeOperation = "destination-out"; c.lineWidth = e * 2 * px; c.lineJoin = "miter"; c.miterLimit = 3; c.stroke(); c.globalCompositeOperation = "source-over"; } };
  if (!e) { put(ctx, x - al, y); return L.w * px; }
  const w = Math.ceil(L.w * px + px), h = Math.ceil(px * 1.5), s = new OffscreenCanvas(w, h), c = s.getContext("2d"); c.fillStyle = ctx.fillStyle; put(c, px * 0.4, px * 1.1);
  ctx.drawImage(s, x - al - px * 0.4, y - px * 1.1); return L.w * px;
}
/* a canvas texture with sRGB colours */
export function canvasTex(cv, o = {}) { const t = new THREE.CanvasTexture(cv); t.colorSpace = o.raw ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t; }

/* smooth round edges, but flat faces stay flat */
export function solidNormals(geo, angle = 0.62) {
  const g = toCreasedNormals(geo, angle), p = g.attributes.position.array, n = g.attributes.normal.array;
  for (let i = 0; i < p.length; i += 9) { const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2], x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1; if (Math.abs(z / l) > 0.9995) for (let k = 0; k < 9; k += 3) { n[i + k] = n[i + k + 1] = 0; n[i + k + 2] = Math.sign(z); } }
  return g;
}
/* ------------------------------------------------------------ solid glyphs; size = capital height */
// The bevel of an outline with very short pieces gets notches. So every outline is walked again in even steps between its real corners.
function evenLoop(src, step = 0.024) {
  const q = []; for (const p of src) if (!q.length || Math.hypot(p.x - q[q.length - 1].x, p.y - q[q.length - 1].y) > 1e-4) q.push(p); while (q.length > 2 && Math.hypot(q[0].x - q[q.length - 1].x, q[0].y - q[q.length - 1].y) < 1e-4) q.pop();
  const n = q.length; if (n < 4) return q; const at = [0]; for (let i = 0; i < n; i++) { const a = q[i], b = q[(i + 1) % n]; at.push(at[i] + Math.hypot(b.x - a.x, b.y - a.y)); } const L = at[n];
  const pt = (d) => { d = ((d % L) + L) % L; let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at[m] <= d) lo = m; else hi = m; } const a = q[lo], b = q[(lo + 1) % n], k = (d - at[lo]) / (at[lo + 1] - at[lo] || 1); return new THREE.Vector2(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k); };
  const W = 0.018, turn = q.map((p, i) => { const a = pt(at[i] - W), b = pt(at[i] + W), x1 = p.x - a.x, y1 = p.y - a.y, x2 = b.x - p.x, y2 = b.y - p.y; return Math.abs(Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2)); });
  const near = (i, k) => { const d = Math.abs(at[i] - at[k]); return Math.min(d, L - d) < W * 1.6; }, corners = []; for (let i = 0; i < n; i++) { if (turn[i] < 0.5) continue; let best = true; for (let k = 0; k < n; k++) if (k !== i && near(i, k) && (turn[k] > turn[i] || (turn[k] === turn[i] && k < i))) { best = false; break; } if (best) corners.push(at[i]); }
  const out = [], from = corners.length ? corners : [0]; for (let c = 0; c < from.length; c++) { const a = from[c], len = (c + 1 < from.length ? from[c + 1] : from[0] + L) - a, A = pt(a), B = pt(a + len), ch = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9; let bend = ch < 0.3 * len ? 1 : 0; for (let i = 1; i < 16; i++) { const p = pt(a + (len * i) / 16); bend = Math.max(bend, Math.abs((B.x - A.x) * (p.y - A.y) - (B.y - A.y) * (p.x - A.x)) / ch); }
    const m = corners.length && bend < 0.0025 ? 1 : Math.max(corners.length ? 2 : 8, Math.round(len / step)); for (let i = 0; i < m; i++) out.push(pt(a + (len * i) / m)); }
  return out;
}
// true when the triangles of the face cover the outline exactly (points on one line can leave a hole)
const whole = (o, hs) => { const all = [o, ...hs].flat(), want = Math.abs(THREE.ShapeUtils.area(o)) - hs.reduce((q, h) => q + Math.abs(THREE.ShapeUtils.area(h)), 0); let got = 0; for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(o.slice(), hs.map((h) => h.slice()))) got += Math.abs((all[b].x - all[a].x) * (all[c].y - all[a].y) - (all[c].x - all[a].x) * (all[b].y - all[a].y)) / 2; return Math.abs(got - want) < 0.002 * want; };
const evenShape = (s) => { const { shape, holes } = s.extractPoints(16); for (const step of [0.024, 0.029, 0.021, 0.035]) { const o = evenLoop(shape, step), hs = holes.map((h) => evenLoop(h, step)); if (THREE.ShapeUtils.isClockWise(o)) { o.reverse(); } for (const h of hs) if (!THREE.ShapeUtils.isClockWise(h)) h.reverse(); if (!whole(o, hs) || [shape, ...holes].some((q, i) => { const was = Math.abs(THREE.ShapeUtils.area(q)); return Math.abs(Math.abs(THREE.ShapeUtils.area([o, ...hs][i])) - was) > 0.01 * was + 1e-5; })) continue; const r = new THREE.Shape(o); r.holes = hs.map((h) => new THREE.Path(h)); r.even = true; return r; } console.warn("type: outline kept as drawn"); return s; };
function glyphGeo(g, depth, sx, it) {
  const key = `${g.index}|${depth}|${sx}|${it}`; if (geos.has(key)) return geos.get(key);
  const sp = new THREE.ShapePath(), k = 1 / 688, X = (a, b) => (a * sx + (it ? b * SL : 0)) * k;
  for (const c of g.path.commands) {
    if (c.type === "M") sp.moveTo(X(c.x, c.y), c.y * k); else if (c.type === "L") sp.lineTo(X(c.x, c.y), c.y * k);
    else if (c.type === "Q") sp.quadraticCurveTo(X(c.x1, c.y1), c.y1 * k, X(c.x, c.y), c.y * k); else if (c.type === "C") sp.bezierCurveTo(X(c.x1, c.y1), c.y1 * k, X(c.x2, c.y2), c.y2 * k, X(c.x, c.y), c.y * k);
  }
  const shapes = sp.toShapes(false).map(evenShape); let geo = null;
  if (shapes.length) { const b = 0.026; geo = new THREE.ExtrudeGeometry(shapes, { depth: Math.max(0.01, depth - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.8, bevelOffset: -b * 0.8, bevelSegments: 4, curveSegments: 9 }); geo.translate(0, 0, b - depth / 2); geo = solidNormals(geo); geo.userData.shared = true; }
  geos.set(key, geo); return geo;
}
export class Text3D extends THREE.Group {
  constructor(text, o = {}) {
    super(); this.o = o; this.size = o.size ?? 1; this.depth = (o.depth ?? 0.28 * this.size) / this.size;
    // a little darker than its colour, so that the travelling light has room to brighten it
    this.material = o.material || new THREE.MeshPhysicalMaterial({ color: new THREE.Color(o.color ?? "#ffffff").multiplyScalar(o.metal ? 1 : 0.84), roughness: o.roughness ?? 0.26, metalness: o.metal ?? 0, ior: 1.9, clearcoat: o.clearcoat ?? 1, clearcoatRoughness: 0.07, emissive: o.color ?? "#ffffff", emissiveIntensity: o.glow ?? 0.06 });
    this.pool = []; this.setText(text);
  }
  setText(text) {
    text = String(text); if (text === this.text) return this; this.text = text;
    const sx = this.o.stretch ?? 0.94, it = this.o.italic !== false, L = layout(text, { ...this.o, weight: 900, tracking: this.o.tracking ?? 0.012 }), k = this.size / CAP, al = this.o.align === "l" ? 0 : this.o.align === "r" ? L.w * k : (L.w * k) / 2 + (it ? SL * this.size * 0.5 : 0);
    L.out.forEach((a, i) => { let m = this.pool[i]; if (!m) { m = this.pool[i] = new THREE.Mesh(undefined, this.material); m.castShadow = m.receiveShadow = true; this.add(m); } const g = glyphGeo(a.g, this.depth, sx, it); m.visible = !!g; if (g) m.geometry = g; m.scale.setScalar(this.size); m.position.set(a.x * k - al, 0, 0); });
    for (let i = L.out.length; i < this.pool.length; i++) this.pool[i].visible = false;
    this.width = L.w * k; this.letters = this.pool.slice(0, L.out.length); return this;
  }
}
/* ------------------------------------------------------------ flat text in the room: quads from a glyph atlas; size = capital height; the middle of the capitals is at the origin */
const atlases = new Map();
const CHARS = " !\"#%&'()*+,-./0123456789:;=?@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz×’–—·";
/* All CHARS drawn once into one texture, for flat labels. A character that isn't in CHARS is left out of a label silently. */
function atlas(weight, italic, sx) {
  const key = `${erode(weight)}|${italic}|${sx}`; if (atlases.has(key)) return atlases.get(key);
  const W = 2048, px = 190, pad = 22, cv = new OffscreenCanvas(W, W), c = cv.getContext("2d"), m = new Map(); let x = 0, y = 0; const H = Math.ceil(px * 1.16) + pad; c.fillStyle = "#fff";
  for (const ch of CHARS) { const w = Math.ceil(layout(ch, { weight, stretch: sx }).w * px + pad * 2 + px * 0.16); if (x + w > W) { x = 0; y += H; } if (ch !== " ") drawText(c, ch, x + pad + px * 0.05, y + px * 0.88 + 4, px, { weight, italic, stretch: sx }); m.set(ch, { x, y, w }); x += w; }
  const a = { m, px, pad, H, W, t: canvasTex(cv) }; a.t.userData.shared = true; atlases.set(key, a); return a;
}
export class Label extends THREE.Mesh {
  constructor(text, o = {}) {
    const st = o.stretch ?? 0.94, A = atlas(o.weight ?? 800, o.italic !== false, st);
    super(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: A.t, color: o.color ?? "#ffffff", transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, opacity: o.opacity ?? 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.o = { ...o, stretch: st }; this.A = A; this.size = o.size ?? 0.1; this.renderOrder = 2; this.cache = new Map(); this.setText(text);
  }
  set opacity(v) { this.material.opacity = v; this.visible = v > 0.002; }
  setText(text) {
    text = String(text); if (text === this.text) return this; this.text = text; let g = this.cache.get(text);
    if (!g) {
      const A = this.A, L = layout(text, { ...this.o, weight: this.o.weight ?? 800 }), k = this.size / CAP, u = k / A.px, al = this.o.align === "l" ? 0 : this.o.align === "r" ? L.w * k : (L.w * k) / 2 + (this.o.italic !== false ? SL * this.size * 0.5 : 0), P = [], T = [], I = [];
      for (const a of L.out) { const e = A.m.get(a.ch); if (!e || a.ch === " ") continue; const x0 = a.x * k - al - (A.pad + A.px * 0.05) * u, y1 = (A.px * 0.88 + 4) * u - this.size / 2, x1 = x0 + e.w * u, y0 = y1 - A.H * u, n = P.length / 3; P.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0); T.push(e.x / A.W, 1 - (e.y + A.H) / A.W, (e.x + e.w) / A.W, 1 - (e.y + A.H) / A.W, (e.x + e.w) / A.W, 1 - e.y / A.W, e.x / A.W, 1 - e.y / A.W); I.push(n, n + 1, n + 2, n, n + 2, n + 3); }
      g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(T, 2)); g.setAttribute("normal", new THREE.Float32BufferAttribute(P.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3)); g.setIndex(I); g.userData.w = L.w * k; this.cache.set(text, g);
    }
    this.geometry = g; this.width = g.userData.w; return this;
  }
}
/* ------------------------------------------------------------ headings: frame space, 1920 x 1080, drawn after the film look */
export const overlay = { scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(0, 1920, 0, -1080, -10, 10) };
const OVS = `varying vec2 vUv; varying vec2 vP; void main(){ vUv = uv; vP = ( modelMatrix * vec4( position, 1.0 ) ).xy; gl_Position = projectionMatrix * viewMatrix * vec4( vP, 0.0, 1.0 ); }`;
const OFS = `varying vec2 vUv; varying vec2 vP; uniform sampler2D t; uniform vec4 clip; uniform float a; void main(){ vec4 c = texture2D( t, vUv ); float m = smoothstep( clip.x - 14.0, clip.x + 2.0, vP.y ) * ( 1.0 - smoothstep( clip.y - 2.0, clip.y + 14.0, vP.y ) ); gl_FragColor = vec4( c.rgb, 1.0 ) * ( c.a * m * a ); }`;
const ease = (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k) * (1 - k));
/* Large headings. Only the first version of the film (film/scenes-v1) and engine/test.js use them; the film now has Caption. */
export class Heading {
  constructor(o) {
    this.o = o; this.group = new THREE.Group(); this.words = []; this.group.visible = false;
    const size = o.size ?? 104, sub = Math.max(50, o.subSize ?? Math.round(size * 0.48)), side = o.side || "l", maxW = o.width || (side === "c" ? 1500 : 820), color = o.color || "#ffffff", margin = o.margin ?? 120, lines = [];
    const wrap = (str, px, weight) => { let cur = [], w = 0; const sp = layout(" ", { weight }).w * px; const push = () => { if (cur.length) lines.push({ words: cur, px, weight, w }); cur = []; w = 0; };
      for (const part of String(str).split("\n")) { for (const s of part.split(/\s+/).filter(Boolean)) { const ww = layout(s, { weight }).w * px; if (cur.length && w + sp + ww > maxW) push(); if (cur.length) w += sp; cur.push({ s, x: w, w: ww }); w += ww; } push(); } };
    if (o.text) wrap(o.text, size, 900); const nh = lines.length; if (o.sub) wrap(o.sub, sub, o.subWeight ?? 650);
    let y = 0; lines.forEach((l, i) => { const first = i === 0, subl = i >= nh; y += first ? l.px * CAP : subl ? (i === nh && nh ? sub * 1.75 : sub * 1.3) : l.px * 1.02; l.y = y; }); const H = y;
    const pos = o.pos || "bottom", top = o.y !== undefined ? o.y : pos === "top" ? 120 : pos === "middle" ? (1080 - H) / 2 : 1080 - 120 - H; { let a = 1e9, b = -1e9; for (const l of lines) { const x0 = side === "r" ? 1920 - margin - l.w : side === "c" ? 960 - l.w / 2 : margin; a = Math.min(a, x0); b = Math.max(b, x0 + l.w); } this.box = { top, height: H, left: a, width: b - a }; const q = new THREE.Color(color); this.light = 0.2126 * q.r + 0.7152 * q.g + 0.0722 * q.b > 0.4; this.scrim = o.scrim ?? 0.3; }
    let n = 0; for (let i = 0; i < lines.length; i++) { const l = lines[i], x0 = side === "r" ? 1920 - margin - l.w : side === "c" ? 960 - l.w / 2 : margin; l.words.forEach((w) => this.word(w, l, x0, top + l.y, i >= nh ? (o.subColor || color) : color, n++, i >= nh)); }
    this.n = n; overlay.scene.add(this.group);
  }
  word(w, l, x0, y, color, i, sub) {
    const K = 2, px = l.px, pad = Math.ceil(px * 0.3), W = Math.ceil(w.w + pad * 2 + px * 0.1), H = Math.ceil(px * 1.35), cv = new OffscreenCanvas(W * K, H * K), c = cv.getContext("2d"); c.scale(K, K);
    c.fillStyle = color; drawText(c, w.s, pad, px * 1.0, px, { weight: l.weight });
    const t = canvasTex(cv, { raw: true }); t.premultiplyAlpha = false; const base = -y;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({ vertexShader: OVS, fragmentShader: OFS, uniforms: { t: { value: t }, clip: { value: new THREE.Vector4(base - px * 0.3, base + px * 0.95, 0, 0) }, a: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    m.frustumCulled = false; m.userData = { x: x0 + w.x - pad + W / 2, y: base + px * 1.0 - H / 2, px, i, sub }; m.position.set(m.userData.x, m.userData.y, 0); this.words.push(m); this.group.add(m);
  }
  /* kIn and kOut 0..1; the words follow one another */
  show(kIn = 1, kOut = 0) {
    this.group.visible = kIn > 0 && kOut < 1; this.k = this.group.visible ? Math.min(1, kIn * 2) * Math.min(1, (1 - kOut) * 2) : 0; if (!this.group.visible) return this;
    const n = Math.max(1, this.words.length), st = Math.min(0.09, 0.5 / n), d = 1 - st * (n - 1);
    this.words.forEach((m, i) => { const a = ease(Math.min(1, Math.max(0, (kIn - i * st) / d))), b = Math.pow(Math.min(1, Math.max(0, (kOut - i * st * 0.5) / (1 - st * 0.5 * (n - 1)))), 3); m.position.y = m.userData.y - (1 - a) * m.userData.px * 1.25 + b * m.userData.px * 1.25; m.visible = a > 0.001 && b < 0.999; });
    return this;
  }
  dispose() { overlay.scene.remove(this.group); for (const m of this.words) { m.material.uniforms.t.value.dispose(); m.material.dispose(); m.geometry.dispose(); } }
}
