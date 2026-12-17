// The film engine. FILM.frame(t) draws one frame: the average of several sub-frames, each with its own time, lens place, light place, mirror tilt and pixel offset.
import * as THREE from "three";
import { Studio, mixMood, mood, S } from "./studio.js";
import { Post } from "./post.js";
import { loadFont, Text3D, Label, Heading, overlay, canvasTex, drawText, layout, CAP } from "./type.js";
import { makePhone, makePanel, makeDust, slab, PHONE } from "./objects.js";
import { makeBars, PEOPLE } from "./bars.js";
import { makePaper, drawLogo } from "./paper.js";

const canvas = document.getElementById("film");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
renderer.autoClear = false; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.toneMapping = THREE.NoToneMapping; renderer.setPixelRatio(1);
const world = new THREE.Scene(), studio = new Studio(world), post = new Post(renderer), cam = new THREE.PerspectiveCamera(28, 16 / 9, 0.03, 160), mir = new THREE.PerspectiveCamera(); cam.matrixWorldAutoUpdate = mir.matrixWorldAutoUpdate = false;
const aniso = renderer.capabilities.getMaxAnisotropy();

/* ------------------------------------------------------------ helpers every scene uses */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/* Easing curves: k is cut to 0..1 and the result goes from 0 to 1; outBack goes a little past 1 on the way. spring takes
   seconds, not k: f = swings a second, d = damping. */
export const ease = {
  linear: (k) => clamp(k), inOut: (k) => { k = clamp(k); return k * k * k * (k * (k * 6 - 15) + 10); }, out: (k) => 1 - Math.pow(1 - clamp(k), 3), in: (k) => Math.pow(clamp(k), 3), outExpo: (k) => (k >= 1 ? 1 : k <= 0 ? 0 : (1 - Math.pow(2, -10 * k)) / (1 - 1 / 1024)), inExpo: (k) => (k <= 0 ? 0 : k >= 1 ? 1 : (Math.pow(2, 10 * k) - 1) / 1023),
  outBack: (k, s = 1.1) => { k = clamp(k) - 1; return k * k * ((s + 1) * k + s) + 1; }, spring: (t, { f = 2.2, d = 0.55 } = {}) => { if (t <= 0) return 0; const w = 2 * Math.PI * f, wd = w * Math.sqrt(1 - d * d); return 1 - Math.exp(-d * w * t) * (Math.cos(wd * t) + ((d * w) / wd) * Math.sin(wd * t)); },
};
/* seg: how far t is on the way from a to b, 0..1. mix: between two numbers or two lists of numbers. rand(seed): random numbers
   from a fixed seed; Math.random would differ between the sub-frames of one picture. */
const seg = (t, a, b) => (b === a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a)));
const mix = (a, b, k) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k);
const rand = (seed = 1) => { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/* ------------------------------------------------------------ pictures */
let LIST = null; const list = async () => LIST || (LIST = await (await fetch("/__list")).json());
async function bitmap(url, flip) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return createImageBitmap(await r.blob(), { imageOrientation: flip ? "flipY" : "from-image", premultiplyAlpha: "none", colorSpaceConversion: "none" }); }
function setup(t) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; }
/* The address of a captured picture by its name: film3d/screens before cards, png before jpg. null: there is none. */
async function find(name) { const l = await list(); for (const d of ["film3d/screens", "cards"]) for (const e of ["png", "jpg"]) if (l.ad.includes(`${d}/${name}.${e}`)) return `/ad/${d}/${name}.${e}`; return null; }
const missing = new Set();
/* A grey stand-in that shows the missing picture's name. The render goes on and only a warning is printed, so read the output
   for "no picture" after a new capture. */
function blank(name, w = 390, h = 844) { if (!missing.has(name)) { missing.add(name); console.warn(`film: no picture "${name}", a grey one is shown`); } const cv = new OffscreenCanvas(w * 2, h * 2), c = cv.getContext("2d"); c.scale(2, 2); c.fillStyle = "#f2f4f3"; c.fillRect(0, 0, w, h); c.fillStyle = "#dfe4e1"; for (let y = 60; y < h - 40; y += 92) c.fillRect(20, y, w - 40, 74); c.fillStyle = "#6b7771"; drawText(c, name, 30, 46, 18, {}); return cv; }

/* ------------------------------------------------------------ the f that a scene gets */
/* What a chapter gets as f: one F per chapter, made when the chapter is first needed. pics = loaded pictures by name, trash =
   textures to free, heads = captions and headings (they live in the overlay, outside the group), phones, papers and dusts =
   objects that draw() itself updates in every sub-frame. The functions are described in film/engine/README.md. */
class F {
  constructor(sc) { this.sc = sc; this.group = new THREE.Group(); this.group.visible = false; this.pics = new Map(); this.trash = []; this.heads = []; this.phones = []; this.papers = []; this.dusts = []; this.ease = ease; this.seg = seg; this.mix = mix; this.rand = rand; this.clamp = clamp; this.THREE = THREE; this.PHONE = PHONE; this.PEOPLE = PEOPLE; this.reset(); world.add(this.group); }
  reset() { this._cam = { pos: [0, 1.4, 6], look: [0, 1, 0], fov: 28, aperture: 0, roll: 0 }; this._light = { mood: "open" }; }
  own(x) { this.trash.push(x); return x; }
  add(...o) { for (const x of o) if (x && x.isObject3D) this.group.add(x); return o[0]; }
  cam(o) { Object.assign(this._cam, o); return this; }
  light(o) { Object.assign(this._light, o); return this; }
  mixMood(a, b, k) { return mixMood(a, b, k); }
  mood(m) { return mood(m); }
  /* a picture by name: film3d/screens, then cards. up = true: for faces in the room; false: for phone screens */
  async pic(name, up = false, bg) {
    const key = `${name}|${up}|${bg || ""}`; if (this.pics.has(key)) return this.pics.get(key);
    const p = (async () => { const url = name.startsWith("/") ? name : await find(name); let t, w, h, r = 0; const sc = 3;
      if (!url) { const cv = blank(name); t = canvasTex(cv); if (!up) { t.flipY = false; } w = 390; h = 844; }
      else if (!up) { const b = await bitmap(url, false); t = setup(new THREE.Texture(b)); t.flipY = false; w = b.width / sc; h = b.height / sc; }
      else { const b = await bitmap(url, false); w = b.width / sc; h = b.height / sc; const cv = new OffscreenCanvas(b.width, b.height), c = cv.getContext("2d", { willReadFrequently: true }); c.drawImage(b, 0, 0); const n = Math.min(200, b.width >> 1, b.height >> 1), px = c.getImageData(0, 0, n, n).data; let d = 0; while (d < n && px[(d * n + d) * 4 + 3] < 128) d++; r = d / 0.2929 / sc; const mid = c.getImageData(b.width >> 1, 2, 1, 1).data; c.globalCompositeOperation = "destination-over"; c.fillStyle = bg || (mid[3] > 200 ? `rgb(${mid[0]},${mid[1]},${mid[2]})` : "#fff"); c.fillRect(0, 0, b.width, b.height); t = canvasTex(cv); t.anisotropy = aniso; b.close(); }
      this.own(t); return { tex: t, w, h, r, name, url }; })();
    this.pics.set(key, p); const v = await p; return v;
  }
  /* Loads every screen this phone will ever show, then builds it. setScreen() runs while a picture is drawn and can't load
     anything: a name that is missing from screens gives a warning, and the old screen stays. */
  async phone(o = {}) {
    const names = [o.screen || "home", o.screenB, ...(o.screens || [])].filter(Boolean), ps = []; for (const n of names) ps.push(await this.pic(n)); const byName = new Map(ps.map((p) => [p.name, p]));
    const g = makePhone(this, ps[0], ps[1], (n) => byName.get(n) || (console.warn(`film: "${n}" was not loaded: name it in f.phone({screens: [...]})`), null)); ps.forEach((p) => g.pics.set(p.name, p)); if (o.bright) g.bright = o.bright; this.phones.push(g); return g;
  }
  async card(name, o = {}) { const p = await this.pic(name, true, o.bg), w = o.w ?? 1, h = o.h ?? (w * p.h) / p.w, r = o.round !== undefined ? o.round : Math.max(0.012, ((p.r || 10) / p.w) * w); return makePanel(p, { w, h, r, thick: o.thick ?? 0.035, edge: o.edge || "#f4f5f4", rough: o.rough, bright: o.bright ?? 1, lit: o.lit }); }
  async photo(id, o = {}) {
    const l = await list(); let url = id.startsWith("/") ? id : null; if (!url) { const f = l.photos.find((n) => n.replace(/\.\w+$/, "") === id) ; url = f ? `/photos/${f}` : l.live.find((n) => n.replace(/\.\w+$/, "") === id) ? `/live/${l.live.find((n) => n.replace(/\.\w+$/, "") === id)}` : await find(id); }
    let t, iw = 4, ih = 3; if (url) { const key = `photo|${url}`; let b = this.pics.get(key); if (!b) { b = bitmap(url, true).then((bm) => { const k = Math.min(1, (o.max || 2400) / Math.max(bm.width, bm.height)); return k < 1 ? createImageBitmap(bm, { resizeWidth: Math.round(bm.width * k), resizeHeight: Math.round(bm.height * k), resizeQuality: "high" }) : bm; }); this.pics.set(key, b); } const bm = await b; iw = bm.width; ih = bm.height; t = setup(new THREE.Texture(bm)); t.flipY = false; } else t = canvasTex(blank(id, 400, 300)); this.own(t);
    const w = o.w ?? 1.6, h = o.h ?? (w * ih) / iw, m = makePanel({ tex: t }, { w, h, r: o.round ?? 0.04, thick: o.thick ?? 0.03, edge: o.edge || "#ffffff", bright: o.bright ?? 0.95, lit: o.lit ?? 0.22, rough: 0.28, clear: o.clear ?? 0.5 });
    m.imageSize = [iw, ih]; m.setView = (x = 0.5, y = 0.5, zoom = 1) => { const ar = w / h, ia = iw / ih; let rx = 1, ry = 1; if (ia > ar) rx = ar / ia; else ry = ia / ar; rx /= zoom; ry /= zoom; t.repeat.set(rx, ry); t.offset.set(clamp(x - rx / 2, 0, 1 - rx), clamp(1 - y - ry / 2, 0, 1 - ry)); return m; }; return m.setView(...(o.view || []));
  }
  async text3d(s, o) { return new Text3D(s, o); }
  async heading(o) { const h = new Heading(o); this.heads.push(h); return h; }
  async label(s, o) { return new Label(s, o); }
  async bars(o) { return makeBars(this, o); }
  async paper(o) { const p = await makePaper(this, o); this.papers.push(p); return p; }
  async logo(o) { const { makeLogo } = await import("./logo.js"); return makeLogo(this, o); }
  dust(a = 1, o) { const d = makeDust(this, a, o); this.dusts.push(d); this.group.add(d); return d; }
  slab(o) { return slab(o); }
  solid(o = {}) { const m = new THREE.Mesh(slab({ w: o.w ?? 1, h: o.h ?? 1, r: o.round ?? 0.04, d: o.thick ?? 0.05, bevel: o.bevel ?? 0.012 }), o.material || new THREE.MeshPhysicalMaterial({ color: o.color || "#ffffff", roughness: o.roughness ?? 0.32, metalness: o.metal ?? 0, clearcoat: o.clearcoat ?? 0.6, clearcoatRoughness: 0.12, emissive: o.color || "#ffffff", emissiveIntensity: o.glow ?? 0.05 })); m.castShadow = m.receiveShadow = true; return m; }
  draw(w, h, fn, o = {}) { const cv = new OffscreenCanvas(w, h), c = cv.getContext("2d"); fn(c, w, h); const t = canvasTex(cv, o); this.own(t); return t; }
  drawText(...a) { return drawText(...a); }
  /* the round avatar of one person: avatar-<id>.png if there is one, else cut out of the standings row */
  async avatar(id) {
    const key = `avatar|${id}`; if (this.pics.has(key)) return this.pics.get(key);
    const p = (async () => { const N = 384, cv = new OffscreenCanvas(N, N), c = cv.getContext("2d", { willReadFrequently: true }); c.fillStyle = "#ffffff"; c.fillRect(0, 0, N, N); const own = (await find(`avatar-${id}`)) || (PEOPLE.includes(id) ? await find(`avatar-${PEOPLE.indexOf(id) + 1}`) : null), row = own ? null : await find(`row-before-${id}`); c.imageSmoothingQuality = "high";
      if (own) { const b = await bitmap(own, false); c.imageSmoothingQuality = "high"; c.drawImage(b, -N * 0.02, -N * 0.02, N * 1.04, N * 1.04); } else if (row) { const b = await bitmap(row, false), k = b.width / 390, R = 20.2 * k, cx = 72 * k, cy = (b.height / k > 68 ? 33.2 : b.height / k / 2) * k; c.drawImage(b, cx - R, cy - R, 2 * R, 2 * R, 0, 0, N, N); }
      const d = c.getImageData(0, 0, N, N).data; let best = [120, 200, 150], s = 0; for (let i = 0; i < d.length; i += 64) { const a = Math.max(d[i], d[i + 1], d[i + 2]), z = Math.min(d[i], d[i + 1], d[i + 2]); if (a - z > s) { s = a - z; best = [d[i], d[i + 1], d[i + 2]]; } }
      const t = canvasTex(cv); this.own(t); return { tex: t, w: 64, h: 64, r: 32, color: `rgb(${best})` }; })();
    this.pics.set(key, p); return p;
  }
  async video(name, o = {}) { // film3d/video/<name>/*.jpg
    const l = await list(), fr = l.ad.filter((n) => (n.startsWith(`film3d/video/${name}/`) || n.startsWith(`film3d/screens/${name}/`)) && /\.(jpg|png)$/.test(n)).sort(), fps = o.fps || 30, ts = [];
    for (let i = 0; i < fr.length; i += 8) ts.push(...(await Promise.all(fr.slice(i, i + 8).map(async (n) => { const t = new THREE.Texture(await bitmap(`/ad/${n}`, !!o.up)); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; this.own(t); return t; }))));
    if (!ts.length) { const t = canvasTex(blank(name, 360, 640)); t.flipY = !!o.up; ts.push(this.own(t)); }
    const v = { frames: ts, fps, length: ts.length / fps, w: ts[0].image.width, h: ts[0].image.height, tex: ts[0], users: [], setTime(t) { v.tex = ts[clamp(Math.floor(t * fps), 0, ts.length - 1)]; for (const u of v.users) u(v.tex); return v; } }; return v;
  }
  /* Frees the chapter's graphics memory. Shapes marked userData.shared stay: slabs and letters are kept for other chapters. */
  dispose() {
    world.remove(this.group); this.group.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); for (const m of [].concat(o.material || [])) m.dispose(); });
    for (const t of this.trash) { if (t.image && t.image.close) t.image.close(); t.dispose(); } for (const h of this.heads) h.dispose();
  }
}

/* ------------------------------------------------------------ scenes */
const scenes = [], errors = []; let ready = null;
/* Loads every file in film/scenes/, or only those named in ?scenes=a.js,b.js; "test" = engine/test.js. A file that can't be
   loaded is left out with a message, so one mistake in app.js or extras.js leaves the film without chapters. */
async function loadScenes() {
  const l = await list(), only = new URLSearchParams(location.search).get("scenes");
  if (only === "test") { scenes.push(...(await import("/film/engine/test.js")).default); return; }
  for (const n of l.scenes) { if (only && !only.split(",").includes(n)) continue; try { const m = await import(`/film/scenes/${n}`); for (const s of m.default || []) scenes.push(Object.assign(s, { file: n })); } catch (e) { errors.push(`${n}: ${e.stack || e}`); console.error(`film: scenes/${n} is skipped: ${e.message}`); } }
  scenes.sort((a, b) => a.at - b.at);
}
const sceneAt = (t) => { let r = null; for (const s of scenes) if (s.at <= t + 1e-6 && t < s.end - 1e-6) r = s; return r; };
const built = [];
/* Builds the chapter at second t if it isn't there yet, and returns it. At most FILM.keep chapters stay in memory. If build()
   throws, the chapter is marked as failed and drawn black; the caller is not told. */
async function prepare(t) {
  const s = sceneAt(t); if (!s || s.failed) return s; if (!s.f) { const f = (s.f = new F(s)); try { await s.build(f); f.group.visible = true; s.update(f, t); warm(f); } catch (e) { s.failed = true; errors.push(`scene ${s.id}: ${e.stack || e}`); console.error(`film: scene ${s.id} can't be built: ${e.stack || e}`); } f.group.visible = false; built.push(s);
    while (built.length > FILM.keep) { const o = built.shift(); if (o === s) { built.push(o); break; } o.f.dispose(); o.f = null; } } return s;
}
function warm() { world.updateMatrixWorld(true); }

/* ------------------------------------------------------------ one frame */
const disc = (i, n, rot) => { const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996323 + rot; return [r * Math.cos(a), r * Math.sin(a)]; };
const perm = (n, seed) => { const r = rand(seed), a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const patterns = new Map();
// Pixel offsets and lens positions add up at edges that are slightly out of focus. In an unlucky order they cancel and the edge turns into a staircase,
// so the order of the offsets is searched (fixed seed): the sum must stay evenly spread for every small circle of confusion, in front of and behind the focus.
function spread(px, lens) { let cost = 0; for (const k of [-2.4, -1.8, -1.3, -0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9, 1.3, 1.8, 2.4]) for (const [cx, cy] of [[1, 0], [0, 1], [0.96, 0.28], [0.28, 0.96], [0.96, -0.28], [-0.28, 0.96]]) { const v = px.map((p, i) => cx * (p[0] + k * lens[i][0]) + cy * (p[1] + k * lens[i][1])).sort((a, b) => a - b); let gap = 0; for (let i = 1; i < v.length; i++) gap = Math.max(gap, v[i] - v[i - 1]); const range = v[v.length - 1] - v[0]; cost += (gap / Math.max(range, 0.9)) ** 2 + 3 * Math.max(0, 0.85 - range) ** 2; } return cost; }
/* The n sub-frames of one picture. For each: t = its moment while the shutter is open (0..1), px = its shift in pixels
   (-0.5..0.5), and its places on the lens, the lamp and for the mirror's tilt (in a circle of radius 1). It is worked out once
   per n and is the same for every picture. */
function pattern(n) {
  if (patterns.has(n)) return patterns.get(n); const a = perm(n, 3), b = perm(n, 11), c = perm(n, 23), lens = a.map((k) => (n > 1 ? disc(k, n, 0.6) : [0, 0]));
  let px = Array.from({ length: n }, (_, i) => (n > 1 ? [(i + 0.5) / n - 0.5, (((i * 0.61803399) % 1) + 0.5 / n) % 1 - 0.5] : [0, 0])), seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (n > 2) { let cost = spread(px, lens); for (let tries = 0; tries < Math.min(6000, 90000 / n); tries++) { const i = Math.floor(rnd() * n), k = Math.floor(rnd() * n); if (i === k) continue; const q = px.slice(); if (rnd() < 0.5) [q[i], q[k]] = [q[k], q[i]]; else { q[i] = [px[i][0], px[k][1]]; q[k] = [px[k][0], px[i][1]]; } const d = spread(q, lens); if (d < cost) { cost = d; px = q; } } }
  const o = []; for (let i = 0; i < n; i++) o.push({ t: (i + 0.5) / n, px: px[i], lens: lens[i], lamp: n > 1 ? disc(b[i], n, 2.1) : [0, 0], tilt: n > 1 ? disc(c[i], n, 4.0) : [0, 0] }); patterns.set(n, o); return o;
}
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), shear = new THREE.Matrix4();
/* Sets the camera for one sub-frame: moved to its place on the lens, with the picture sheared so that whatever is at the focus
   distance stays where it is, plus the shift by part of a pixel. -> {f: focus distance, apPx: lens opening in pixels}, which
   Post needs for the blur. */
function setCam(c, j, w, h) {
  cam.fov = c.fov; cam.aspect = w / h; cam.near = c.near ?? 0.03; cam.far = c.far ?? 160; cam.zoom = 1; cam.updateProjectionMatrix();
  cam.position.set(...c.pos); v1.set(...c.look); cam.up.set(0, 1, 0); if (Math.abs(v2.copy(v1).sub(cam.position).normalize().y) > 0.999) cam.up.set(0, 0, -1); cam.updateMatrix(); cam.matrixWorld.copy(cam.matrix); cam.lookAt(v1); if (c.roll) cam.rotateZ(c.roll); cam.updateMatrix(); cam.matrixWorld.copy(cam.matrix);
  const f = c.focus === undefined ? cam.position.distanceTo(v1) : Array.isArray(c.focus) ? Math.max(0.05, v2.set(...c.focus).sub(cam.position).dot(cam.getWorldDirection(v3))) : c.focus, ap = c.aperture || 0;
  const dx = j.lens[0] * ap, dy = j.lens[1] * ap, e = cam.projectionMatrix.elements; cam.position.add(v2.set(1, 0, 0).applyQuaternion(cam.quaternion).multiplyScalar(dx)).add(v3.set(0, 1, 0).applyQuaternion(cam.quaternion).multiplyScalar(dy));
  e[8] += (-e[0] * dx) / f - (2 * j.px[0]) / w; e[9] += (-e[5] * dy) / f - (2 * j.px[1]) / h; cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); cam.updateMatrix(); cam.matrixWorld.copy(cam.matrix); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  return { f, apPx: ap * e[5] * h * 0.5 };
}
function setMirror(tx, tz) { // the world mirrored at y = 0 and sheared with the height, which is a floor that is not quite smooth
  shear.set(1, tx, 0, 0, 0, -1, 0, 0, 0, tz, 1, 0, 0, 0, 0, 1); mir.near = cam.near; mir.far = cam.far; mir.matrixWorldInverse.multiplyMatrices(cam.matrixWorldInverse, shear); mir.matrixWorld.copy(mir.matrixWorldInverse).invert(); mir.projectionMatrix.copy(cam.projectionMatrix); const e = mir.projectionMatrix.elements; e[0] *= -1; e[4] *= -1; e[8] *= -1; e[12] *= -1; mir.projectionMatrixInverse.copy(mir.projectionMatrix).invert();
}
const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
/* Draws the picture at second t into the canvas. For each of the sub sub-frames: the chapter's update(), lights, shadows, the
   mirrored room for the floor, then the room itself, added up in Post. The captions come last and are not blurred. false: no
   chapter at t, or it couldn't be built; the canvas is then black. prepare(t) has to come first. */
function draw(t, { w, h, sub = 10, fps = 60, shutter = 0.5 }) {
  if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false); post.size(w, h);
  const s = sceneAt(t); for (const x of scenes) if (x.f) { x.f.group.visible = x === s; for (const q of x.f.heads) if (x !== s) q.group.visible = false; }
  if (!s || s.failed || !s.f) { renderer.setRenderTarget(null); renderer.setClearColor(0, 1); renderer.clear(); return false; }
  const f = s.f, P = pattern(sub); post.begin(); let L, C, ex = 1;
  for (let i = 0; i < sub; i++) {
    const j = P[i], ts = clamp(t + (j.t * shutter) / fps, s.at, s.end - 1e-4); f.reset(); f.t = ts; S.uJit.value = (i * 0.75487766) % 1; s.update(f, ts); for (const d of f.dusts) d.tick(ts); for (const p of f.papers) p.flush();
    const c = f._cam; L = f._light; ex = studio.apply(L, c, j.lamp, j.tilt); C = setCam(c, j, w, h); const gl = []; world.updateMatrixWorld();
    for (const p of f.phones) if (gl.length < 8 && shown(p)) { const b = p.bright * (1 - 0) * (L.screens ?? 1); p.getWorldPosition(v1); p.getWorldDirection(v2); gl.push({ p: v1.clone().addScaledVector(v2, 0.25), r: 1.1, c: [0.34 * b, 0.36 * b, 0.35 * b] }); }
    for (const g of L.glows || []) if (gl.length < 8) gl.push({ p: new THREE.Vector3(...g.pos), r: g.r || 1, c: new THREE.Color(g.color || "#fff").multiplyScalar(g.k ?? 1).toArray() });
    studio.setGlows(gl); for (const d of f.dusts) d.material.uniforms.hpx.value = h * cam.projectionMatrix.elements[5] * 0.5;
    renderer.shadowMap.needsUpdate = true; const fl = L.floor ?? 1, rough = L.rough ?? 0.045; studio.cycU.tRefl.value = null; studio.cycU.uRes.value.set(w, h);
    renderer.setClearColor(0, 0); if (fl > 0.01 && cam.position.y > 0) { setMirror(j.tilt[0] * rough, j.tilt[1] * rough); studio.cyc.visible = false; for (const d of f.dusts) d.visible = false; renderer.setRenderTarget(post.refl); renderer.clear(); renderer.render(world, mir); studio.cyc.visible = true; for (const d of f.dusts) d.visible = true; }
    studio.cycU.tRefl.value = post.refl.texture; renderer.setRenderTarget(post.main); renderer.clear(); renderer.render(world, cam); post.add(1 / sub, { near: cam.near, far: cam.far, focus: C.f, apPx: C.apPx });
  }
  post.finish({ heads: f.heads, sub, apPx: C.apPx, exposure: ex, bloom: L.bloom ?? 0.055, vignette: L.vignette ?? 0.48, seed: Math.round(t * 60) % 997, fade: L.fade || 0, fadeColor: L.fadeColor || "#000000", sat: L.sat ?? 1.06 });
  renderer.setRenderTarget(null); renderer.render(overlay.scene, overlay.cam); return true;
}
const loadedFont = loadFont("/ad/film3d/fonts/Archivo-Black.ttf");
/* What render.mjs and index.html use; out.js adds still, sheet, encode and progress. keep = chapters held in memory. */
export const FILM = { keep: 3, scenes, errors, THREE, renderer, draw, prepare, sceneAt, opts: { w: 1920, h: 1080, sub: 10, fps: 60 },
  async frame(t, o = {}) { await ready; await prepare(t); return draw(t, { ...FILM.opts, ...o }); },
  async blob(t, o) { await FILM.frame(t, o); return canvas.convertToBlob ? canvas.convertToBlob() : new Promise((r) => canvas.toBlob(r, o.type || "image/jpeg", 0.93)); },
  cues() { const out = []; for (const s of scenes) for (const c of s.cues || []) out.push({ ...c, scene: s.id }); return out.sort((a, b) => a.at - b.at); },
};
window.FILM = FILM; ready = (async () => { await loadedFont; await loadScenes(); })(); FILM.ready = ready;
