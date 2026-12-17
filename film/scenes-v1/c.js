// SCENES-C: 147 to 240 s. Void, vote, reset, summary, seasons, montage, planned, end card.
// Every picture is a pure function of t. Units: 1 = 10 cm. Own generated files: demo/.ad/film3d/c/ (bed.jpg, bedfull.jpg, remote.json, season-*.png, group-*.png).
import * as THREE from "three";
import { drawText } from "/film/engine/type.js";

/* ------------------------------------------------------------------ numbers */
const PI = Math.PI, cl = (k) => (k < 0 ? 0 : k > 1 ? 1 : k);
const mix = (a, b, k) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k);
const seg = (t, a, b) => cl((t - a) / (b - a));
const io = (k) => { k = cl(k); return k * k * k * (k * (6 * k - 15) + 10); };
const ios = (k) => { k = cl(k); return k * k * (3 - 2 * k); };
const out = (k) => 1 - (1 - cl(k)) ** 3, out5 = (k) => 1 - (1 - cl(k)) ** 5;
const inC = (k) => cl(k) ** 3, in2 = (k) => cl(k) ** 2, lin = cl;
const back = (k) => { k = cl(k); const c = 1.1; return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2; };
const ring = (t, at, f = 4, d = 7) => (t < at ? 0 : Math.exp(-d * (t - at)) * Math.sin(2 * PI * f * (t - at)));
const hit = (t, at, d = 5) => (t < at ? 0 : Math.exp(-d * (t - at)));
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
/* key(t, [[time, value, ease of the way into this key], ...]) */
function key(t, ks) {
  if (t <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) if (t <= ks[i][0]) return mix(ks[i - 1][1], ks[i][1], (ks[i][2] || io)(seg(t, ks[i - 1][0], ks[i][0])));
  return ks[ks.length - 1][1];
}
const drift = (t, a = 0.02, p = 0) => [a * Math.sin(t * 0.83 + p), a * 0.6 * Math.sin(t * 0.61 + 1 + p), a * 0.4 * Math.cos(t * 0.5 + p)];
const add = (a, b) => a.map((v, i) => v + b[i]);

const AFTER = [21, 18, 31, 15, 10, 8, 8, 8, 8, 6, 6, 6, 0], VOIDED = [6, 18, 31, 15, 10, 8, 8, 8, 8, 6, 6, 6, 0]; // points after the post, after the void

/* ------------------------------------------------------------------ objects */
const GREEN = "#3ddc6a", DEEP = "#0a7332", INK = "#10131a", RED = "#ff4b5c";
const FONT = "Archivo, 'Archivo Variable', Helvetica, Arial, sans-serif";
const image = (url) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("no picture " + url)); i.src = url; });
const CARD = (n) => `/ad/cards/${n}.png`, OWN = (n) => `/ad/film3d/c/${n}`, SCREEN = (n) => `/ad/film3d/screens/${n}.png`;
function canvas(w, h, draw) { const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); draw(c.getContext("2d"), c.width, c.height); return c; }
function texture(c, srgb = true) { const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; }
/* a picture on an opaque ground (captures have transparent corners) */
async function pic(url, ground = "#fff") { const i = await image(url); return canvas(i.width, i.height, (c, w, h) => { c.fillStyle = ground; c.fillRect(0, 0, w, h); c.drawImage(i, 0, 0); }); }
function roundShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2; r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, PI / 2, PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, PI, PI * 1.5); return s;
}
function flatUV(g, w, h) { const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5); return g; }
/* a thick rounded card, centred, facing +z. o: r, thick, glow, side, rough. .dim(k) darkens the face; .wipe(tex2, k) changes the picture from top to bottom */
function slab(face, w, o = {}) {
  const h = o.h ?? (w * face.height) / face.width, g = new THREE.Group(), th = o.thick ?? 0.05, r = o.r ?? 0.06, b = Math.min(th * 0.3, 0.014), glow = o.glow ?? 0.8;
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(roundShape(w - 2 * b, h - 2 * b, Math.max(0.002, r - b)), { depth: th - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 10 }),
    new THREE.MeshPhysicalMaterial({ color: o.side ?? 0xe6eaf0, roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.25 }));
  body.position.z = -th + b; body.castShadow = body.receiveShadow = true;
  const tex = face.isTexture ? face : texture(face);
  const m = new THREE.MeshPhysicalMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow, color: new THREE.Color(0.22, 0.22, 0.22), roughness: o.rough ?? 0.38, clearcoat: o.coat ?? 0.35, clearcoatRoughness: 0.2 });
  const f = new THREE.Mesh(flatUV(new THREE.ShapeGeometry(roundShape(w - b, h - b, r - b / 2), 10), w, h), m); f.position.z = 0.0015; f.receiveShadow = true;
  g.add(body, f); g.body = body; g.face = f; g.size = [w, h]; g.w = w; g.h = h;
  g.dim = (k) => { m.emissiveIntensity = glow * k; m.color.setScalar(0.22 * (0.3 + 0.7 * k)); body.material.color.set(o.side ?? 0xe6eaf0).multiplyScalar(0.35 + 0.65 * k); return g; };
  if (o.second) {
    const t2 = texture(o.second), u = { uTex2: { value: t2 }, uCut: { value: 0 }, uLine: { value: new THREE.Color(o.line ?? 0xffffff) } };
    m.customProgramCacheKey = () => "c-wipe";
    m.onBeforeCompile = (s) => {
      THREE.Material.prototype.onBeforeCompile.call(m, s); Object.assign(s.uniforms, u);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uTex2; uniform float uCut; uniform vec3 uLine;")
        .replace("#include <map_fragment>", "float cutK = smoothstep(-0.004, 0.004, vMapUv.y - 1.0 + uCut); diffuseColor *= mix(texture2D(map, vMapUv), texture2D(uTex2, vMapUv), cutK);")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= mix(texture2D(emissiveMap, vEmissiveMapUv), texture2D(uTex2, vMapUv), cutK).rgb; { float d = vMapUv.y - 1.0 + uCut; float on = step(0.001, uCut) * step(uCut, 0.999); totalEmissiveRadiance += uLine * on * (exp(-abs(d) * 160.0) * 1.6 + exp(-max(d, 0.0) * 14.0) * step(0.0, d) * 0.25); }");
    };
    g.wipe = (k) => { u.uCut.value = k; return g; };
  }
  return g;
}
const place = (o, p, r = [0, 0, 0], s = 1) => { o.position.set(...p); o.rotation.set(...r); if (Array.isArray(s)) o.scale.set(...s); else o.scale.setScalar(Math.max(1e-4, s)); return o; };
const show = (o, v) => { o.visible = !!v; return o; };
function box(w, h, d, color, o = {}) {
  const b = Math.min(w, h, d) * (o.bevel ?? 0.16), m = new THREE.Mesh(new THREE.ExtrudeGeometry(roundShape(w - 2 * b, h - 2 * b, o.r ?? b), { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 4, curveSegments: 8 }),
    new THREE.MeshPhysicalMaterial({ color, roughness: o.rough ?? 0.35, metalness: o.metal ?? 0, clearcoat: o.coat ?? 0.3 }));
  m.geometry.translate(0, 0, -d / 2 + b); m.castShadow = m.receiveShadow = true; return m;
}

/* line drawings: polylines of [x, y] become thin tubes that are drawn from one end to the other (.draw(k)) */
const arc = (x, y, r, a, b, n = 18) => Array.from({ length: n + 1 }, (_, i) => [x + r * Math.cos(mix(a, b, i / n)), y + r * Math.sin(mix(a, b, i / n))]);
const rr = (x, y, w, h, r) => [...[[x + r, y], [x + w - r, y]], ...arc(x + w - r, y + r, r, -PI / 2, 0, 8), ...arc(x + w - r, y + h - r, r, 0, PI / 2, 8), ...arc(x + r, y + h - r, r, PI / 2, PI, 8), ...arc(x + r, y + r, r, PI, PI * 1.5, 8), [x + r, y]];
function lines(list, o = {}) {
  const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: 0x0a1a10, emissive: new THREE.Color(o.color ?? "#d9ffe6"), emissiveIntensity: o.glow ?? 0.95, roughness: 0.5 });
  const parts = list.map((l) => {
    const pts = (l.p || l).map((p) => new THREE.Vector3(p[0], p[1], p[2] || 0)), path = new THREE.CurvePath();
    for (let i = 1; i < pts.length; i++) if (pts[i].distanceTo(pts[i - 1]) > 1e-5) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
    const len = path.getLength(), n = Math.max(6, Math.min(420, Math.round(len / (o.step ?? 0.02)))), m = new THREE.Mesh(new THREE.TubeGeometry(path, n, l.r ?? o.r ?? 0.011, 6, false), mat);
    m.castShadow = true; g.add(m); return { m, len, at: l.at, n: m.geometry.index.count };
  });
  const total = parts.reduce((a, p) => a + p.len, 0); let s = 0; parts.forEach((p) => { p.a = s / total; s += p.len; p.b = s / total; });
  g.draw = (k, all = 0.55) => { parts.forEach((p) => { const a = p.a * (1 - all), b = p.b * (1 - all) + all, v = io(seg(k, a, b)); p.m.geometry.setDrawRange(0, Math.floor((v * p.n) / 36) * 36); p.m.visible = v > 0.002; }); return g; };
  g.mat = mat; return g;
}

/* a strip of thermal paper that comes out of a slot upwards: its head (top of the picture) first.
   .set({len, lean, curl, sway, slack}): len = length that is out; curl = how far the head bends back (radians); the strip is centred on x, the slot is at y = 0, z = 0 */
function strip(face, w, o = {}) {
  const tex = texture(face), L = (w * face.height) / face.width, N = o.rows ?? 150, C = o.teeth === false ? 8 : 34, K = C + 1, tooth = o.teeth === false ? 0 : w * 0.02, cup = o.cup ?? 0.02, g = new THREE.Group();
  const geo = new THREE.BufferGeometry(), pos = new Float32Array((N + 1) * K * 3), nor = new Float32Array((N + 1) * K * 3), uv = new Float32Array((N + 1) * K * 2), idx = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < C; j++) { const a = i * K + j; idx.push(a, a + 1, a + K, a + 1, a + K + 1, a + K); }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
  const glow = o.glow ?? 0.5, front = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow, color: new THREE.Color(0.62, 0.62, 0.62), roughness: 0.62, side: THREE.FrontSide });
  const rear = new THREE.MeshStandardMaterial({ color: 0xe9e7e0, emissive: 0xe9e7e0, emissiveIntensity: glow * 0.35, roughness: 0.8, side: THREE.BackSide });
  const a = new THREE.Mesh(geo, front), b = new THREE.Mesh(geo, rear); a.castShadow = a.receiveShadow = b.receiveShadow = true; front.shadowSide = THREE.DoubleSide; a.frustumCulled = b.frustumCulled = false; g.add(a, b);
  g.L = L; g.w = w; g.front = front; g.rear = rear;
  g.set = ({ len = L, lean = 0, curl = 0.9, hook = 0.35, sway = 0, belly = 0.06, twist = 0 } = {}) => {
    len = Math.max(0.0005, Math.min(L, len)); let y = 0, z = 0; const ds = len / N, ys = [], zs = [], as = [];
    for (let i = 0; i <= N; i++) {
      const u = i * ds, s = len - u, a1 = lean + belly * Math.sin((u / L) * PI * 1.1) + curl * Math.exp(-s / hook) + sway * (u / L) ** 2; // angle from the vertical, + = backwards
      ys.push(y); zs.push(z); as.push(a1); y += Math.cos(a1) * ds; z -= Math.sin(a1) * ds;
    }
    const last = Math.max(0, N - tooth / ds), li = Math.min(N - 1, Math.floor(last)), lf = last - li;
    for (let i = 0; i <= N; i++) {
      const tw = twist * ((i * ds) / L), c = Math.cos(tw), q = Math.sin(tw);
      for (let j = 0; j <= C; j++) { // every second column ends a little lower: the torn edge
        const cut = tooth && j % 2 === 1 && i > last, Y = cut ? mix(ys[li], ys[li + 1], lf) : ys[i], Z = cut ? mix(zs[li], zs[li + 1], lf) : zs[i], s = cut ? tooth : len - i * ds, e = (j / C) * 2 - 1, x = (e * w) / 2, zc = Z - cup * w * e * e, nx = 4 * cup * e, ny = Math.sin(as[i]), nz = Math.cos(as[i]), n = (i * K + j) * 3, l = Math.hypot(nx, 1);
        pos[n] = x * c; pos[n + 1] = Y; pos[n + 2] = zc - x * q; nor[n] = (nx * c + q * nz) / l; nor[n + 1] = ny / l; nor[n + 2] = (nz * c - nx * q) / l; uv[(i * K + j) * 2] = j / C; uv[(i * K + j) * 2 + 1] = 1 - s / L;
      }
    }
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = geo.attributes.uv.needsUpdate = true; g.top = [0, ys[N], zs[N]]; return g;
  };
  return g;
}
/* the picture of a printed strip. rows: {logo} {t, size, weight, italic, align, w} {l, r, big} {rule} {gap} {tick} {code}; W px wide */
const LOGO = (c, x, y, s, color, ink) => { // the app's receipt icon (viewBox 24), s = its height, x y = top left
  c.save(); c.translate(x, y); c.scale(s / 19, s / 19); c.translate(-5, -2.5); c.fillStyle = color;
  c.fill(new Path2D("M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"));
  c.strokeStyle = ink; c.lineWidth = 1.6; c.lineCap = "round"; c.stroke(new Path2D("M8.5 8h7M8.5 11.5h7M8.5 15h4.5")); c.restore();
};
function printed(rows, o = {}) {
  const W = o.W ?? 900, pad = o.pad ?? 70, H0 = rows.reduce((a, r) => a + (r.h ?? (r.gap ?? (r.rule ? 46 : r.logo ? 190 : r.code ? 170 : (r.size ?? 46) * 1.5))), 0) + (o.top ?? 70) + (o.bottom ?? 80);
  return canvas(W, H0, (c, w, h) => {
    c.fillStyle = "#fbfaf5"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${hash(i) > 0.5 ? "120,110,90" : "255,255,255"},${0.018 + 0.03 * hash(i + 0.3)})`; c.fillRect(hash(i + 0.1) * w, hash(i + 0.2) * h, 2 + hash(i + 0.4) * 60, 1.5); }
    let y = o.top ?? 70; c.textBaseline = "middle"; c.lineCap = "butt";
    for (const r of rows) {
      const rh = r.h ?? (r.gap ?? (r.rule ? 46 : r.logo ? 190 : r.code ? 170 : (r.size ?? 46) * 1.5)), m = y + rh / 2;
      if (r.rule) { c.strokeStyle = "#1b1e24"; c.lineWidth = r.rule === "solid" ? 5 : 4; if (r.rule !== "solid") c.setLineDash([14, 12]); c.beginPath(); c.moveTo(pad, m); c.lineTo(w - pad, m); c.stroke(); c.setLineDash([]); }
      else if (r.logo) { const s = r.logoSize ?? 92; const tw = drawText(c, "Receipts", -9999, 0, s, { weight: 900 }), iw = s * 0.82, x = (w - tw - iw - 12) / 2; LOGO(c, x - 8, m - s * 0.52, s * 1.02, "#14171d", "#fbfaf5"); c.fillStyle = "#14171d"; drawText(c, "Receipts", x + iw + 12, m + s * 0.35, s, { weight: 900 }); }
      else if (r.code) { let x = pad; c.fillStyle = "#14171d"; let i = 0; while (x < w - pad) { const bw = 3 + Math.floor(hash(i * 1.7) * 4) * 3; if (i % 2 === 0) c.fillRect(x, y + 14, Math.min(bw, w - pad - x), rh - 28); x += bw; i++; } }
      else if (r.t || r.l) {
        const s = r.size ?? 46, b = m + s * 0.344, T = (str, x, al, px, weight, italic) => drawText(c, str, x, b, px, { weight, italic: !!italic, align: al, stretch: r.stretch ?? 0.9 }); c.fillStyle = r.color ?? "#14171d";
        if (r.t) T(r.t, (r.align ?? "center") === "center" ? w / 2 : pad, (r.align ?? "center") === "center" ? "c" : "l", s, r.weight ?? 600, r.italic);
        else { T(r.l, pad, "l", s, r.weight ?? 600, r.italic); if (r.r !== undefined) T(r.r, w - pad, "r", r.rSize ?? s, r.rWeight ?? r.weight ?? 800, r.rItalic); }
        if (r.tick) { const q = s * 0.46, x = w - pad - q * 1.5; c.strokeStyle = "#14171d"; c.lineWidth = s * 0.13; c.lineJoin = "round"; c.lineCap = "round"; c.beginPath(); c.moveTo(x, m + q * 0.05); c.lineTo(x + q * 0.5, m + q * 0.5); c.lineTo(x + q * 1.4, m - q * 0.55); c.stroke(); c.lineCap = "butt"; }
      }
      y += rh;
    }
    // the uneven black of a print head: fine light lines along the paper
    for (let i = 0; i < 46; i++) { c.fillStyle = `rgba(251,250,245,${0.05 + 0.12 * hash(i + 7)})`; c.fillRect(hash(i + 0.6) * w, 0, 1 + hash(i) * 2, h); }
    // torn edge at the top
    c.globalCompositeOperation = "source-over";
  });
}

/* ------------------------------------------------------------------ the scenes */
const scenes = [];
const film = (o) => scenes.push(o);
/* the distance of the sharp plane through the point p */
const dist = (pos, look, p) => { const d = look.map((v, i) => v - pos[i]), n = Math.hypot(...d) || 1; return Math.max(0.05, p.reduce((a, v, i) => a + ((v - pos[i]) * d[i]) / n, 0)); };
/* camera: keys for pos and look plus a slow drift */
function cam(f, t, o) {
  const pos = add(key(t, o.pos), drift(t, o.drift ?? 0.015)), look = key(t, o.look);
  f.cam({ pos, look, fov: o.fov ? key(t, [].concat(o.fov[0].length ? o.fov : [[0, o.fov]])) : 28, focus: dist(pos, look, o.focus ? key(t, o.focus) : look), aperture: o.ap ? key(t, o.ap) : 0.02, roll: o.roll ? key(t, o.roll) : 0 });
  return { pos, look };
}

/* ---------------- 147 the post, on the phone; the camera goes into its photo */
const TENSION = { mood: "tension", bg: ["#140205", "#861420"], floorColor: "#4c0a12" };
const FAKE = "/ad/film3d/c/fake-low.png";
const on = (ph, x, y, z = 0) => { const v = ph.at(x, y); v.z += z; ph.updateMatrixWorld(true); return ph.localToWorld(v).toArray(); };
film({ id: "c-post", at: 147, end: 150,
  async build(f) { this.ph = await f.phone({ screen: FAKE }); f.add(this.ph); },
  update(f, t) {
    place(this.ph, [0, 1.0, 0], [-0.1 + 0.1 * io(seg(t, 148.2, 150)), 0.2 * (1 - io(seg(t, 148, 149.9))), 0]);
    const cap = on(this.ph, 190, 575), pic = on(this.ph, 195, 292);
    cam(f, t, { pos: [[147, [-0.4, 0.56, 0.8]], [148.5, [-0.26, 0.56, 0.86], ios], [150, [pic[0], pic[1] + 0.005, 0.72], inC]], look: [[147, add(cap, [-0.04, -0.03, 0])], [148.5, add(cap, [0.02, 0.02, 0]), ios], [150, pic, io]], roll: [[147, 0.07], [148.5, 0.03], [150, 0]], ap: [[147, 0.02], [150, 0.006]], drift: 0.004 });
    f.light({ ...TENSION, key: 1, keyPos: [-3, 5, 5], sweep: seg(t, 146.4, 150.6) });
  },
  cues: [{ at: 147, sfx: "impact", gain: 0.35 }, { at: 148.6, sfx: "glide", gain: 0.5 }],
});

/* ---------------- 150 the photo full frame, 156 the push on the remote, which is a solid thing on the bed */
film({ id: "c-photo", at: 150, end: 158,
  async build(f) {
    const W = 4.8, H = 6.4, bed = texture(await image(OWN("bed.jpg"))), full = texture(await image(OWN("bedfull.jpg"))), shape = await (await fetch(OWN("remote.json"))).json();
    const face = (m, e) => new THREE.MeshStandardMaterial({ map: m, emissive: 0xffffff, emissiveMap: m, emissiveIntensity: e, color: new THREE.Color(0.85, 0.85, 0.85), roughness: 0.9 });
    this.bed = new THREE.Mesh(new THREE.PlaneGeometry(W, H), face(bed, 0.62)); this.bed.receiveShadow = true;
    const s = new THREE.Shape(shape.map(([x, y]) => new THREE.Vector2((x - 0.5) * W, (0.5 - y) * H)));
    const D = 0.17, b = 0.035, g = new THREE.ExtrudeGeometry(s, { depth: D - b, bevelEnabled: true, bevelSize: 0.03, bevelOffset: -0.03, bevelThickness: b, bevelSegments: 5, curveSegments: 1 });
    const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / W + 0.5, p.getY(i) / H + 0.5);
    const rf = new THREE.MeshPhysicalMaterial({ map: full, emissive: 0xffffff, emissiveMap: full, emissiveIntensity: 1.25, color: 0xffffff, roughness: 0.36, clearcoat: 0.35, clearcoatRoughness: 0.3 });
    this.remote = new THREE.Mesh(g, [rf, new THREE.MeshPhysicalMaterial({ color: 0x1d1714, roughness: 0.34, clearcoat: 0.5 })]); this.remote.castShadow = this.remote.receiveShadow = true;
    this.g = new THREE.Group(); this.g.add(this.bed, this.remote); this.g.position.y = 3.6; f.add(this.g);
    const shadeTex = texture(canvas(512, 288, (c, w, h) => { const q = c.createRadialGradient(0, 0, 0, 0, 0, w * 0.98); q.addColorStop(0, "rgba(20,5,4,.93)"); q.addColorStop(0.42, "rgba(20,5,4,.82)"); q.addColorStop(0.75, "rgba(20,5,4,.3)"); q.addColorStop(1, "rgba(20,5,4,0)"); c.fillStyle = q; c.fillRect(0, 0, w, h); }));
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.6), new THREE.MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false })); this.shade.position.set(0, 3.1, 0.6); f.add(this.shade);
    this.head = await f.heading({ text: "“Ran 26 miles before breakfast”", sub: "15 points claimed", side: "l", size: 108, width: 960, pos: "top" });
  },
  update(f, t) {
    const B = [0.42, 1.78, 0.17], M2 = [0.35, 2.28, 0.17], C = 153, a = 156, b = 156.55, low = t >= C; // two places on the remote; from C on the second angle, low over the sheet
    const c = low
      ? cam(f, t, {
        pos: [[C, [-1.15, 1.0, 0.62]], [a, [-0.85, 1.4, 0.74], ios], [b, [-0.5, 1.35, 1.15], out5], [158.1, [-0.28, 1.62, 1.12], lin]],
        look: [[C, [0.5, 1.75, 0.08]], [a, [0.42, 2.0, 0.08], ios], [b, [0.3, 2.0, 0.05], out5], [158.1, [0.33, 2.16, 0.05], lin]],
        roll: [[C, -1.3], [a, -1.15], [b, -0.62, out5], [158.1, -0.55, lin]], ap: [[C, 0.02], [a, 0.02], [b, 0.028], [158, 0.028]], focus: [[C, B], [a, B, ios], [157, B], [158, M2]], drift: 0.006 })
      : cam(f, t, { pos: [[150, [-0.5, 2.8, 4.75]], [C, [0.45, 2.4, 3.95], ios]], look: [[150, [-0.06, 2.76, 0]], [C, [0.1, 2.56, 0], ios]], roll: [[150, 0.03], [C, -0.025]], ap: [[150, 0.012]], focus: [[150, [0, 3.0, 0]], [C, M2]], drift: 0.008 });
    const kp = low ? key(t, [[C, [6, 5.6, 1.5]], [a, [-4.5, 6.6, 2.1], ios], [158, [5.5, 5.5, 2.6]]]) : key(t, [[150, [-6.5, 6.5, 2.2]], [C, [-1.2, 7.5, 3.4], ios]]);
    f.light({ ...TENSION, key: key(t, [[150, 0.85], [C, 0.8], [C + 0.001, 1.15], [a, 1.2], [b, 1.25], [158, 1.35]]), keyPos: kp, sweep: low ? key(t, [[C, 0.02], [a, 0.98, ios], [158, 0.3]]) : key(t, [[150, 0.1], [C, 0.5]]), sweepGain: low ? 1.5 : 1, soft: 0.1, exposure: 1.12, rim: low ? 1.4 : key(t, [[150, 0.2], [C, 0.6]]), floor: 0 });
    show(this.shade, !low); this.shade.material.opacity = 1 - 0.6 * ios(seg(t, 152.6, 153)); const P3 = new THREE.Vector3(...c.pos), V3 = new THREE.Vector3(...c.look).sub(P3).normalize(); this.shade.position.copy(P3).addScaledVector(V3, 1.6); this.shade.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(P3, new THREE.Vector3(...c.look), new THREE.Vector3(0, 1, 0))); this.shade.scale.setScalar((1.6 * 0.887 / 4.6) * 1.2);
    this.head.show(seg(t, 150.15, 151.0), seg(t, 152.55, 152.98));
  },
  cues: [{ at: 150, sfx: "shutter", gain: 0.5 }, { at: 153, sfx: "glide", gain: 0.45 }, { at: 156, sfx: "whoosh", gain: 0.9 }, { at: 156.5, sfx: "impact", gain: 0.55 }],
});

/* ---------------- 158 macro of the Void button, tapped at 161 */
film({ id: "c-void", at: 158, end: 161.5,
  async build(f) { this.ph = await f.phone({ screen: FAKE }); f.add(this.ph); },
  update(f, t) {
    const press = hit(t, 161, 9); place(this.ph, [0, 1.0, -0.012 * press], [-0.28, -0.12, 0]);
    const pts = on(this.ph, 352, 462), btn = on(this.ph, 44, 688);
    cam(f, t, { pos: [[158, add(pts, [0.22, -0.06, 0.62])], [160, add(btn, [0.13, -0.13, 0.5])], [161, add(btn, [0.1, -0.1, 0.36]), lin], [161.08, add(btn, [0.1, -0.1, 0.34]), out], [161.5, add(btn, [0.35, 0.02, 0.95]), inC]],
      look: [[158, add(pts, [-0.05, 0, 0])], [160, add(btn, [0.035, 0.01, 0])], [161.1, add(btn, [0.02, 0.004, 0]), lin], [161.5, add(btn, [0.22, 0.16, 0]), inC]], focus: [[158, pts], [160, btn], [161.5, btn]], roll: [[158, -0.07], [160, 0.06], [161.1, 0.05], [161.5, 0]], ap: [[158, 0.02], [161.5, 0.016]], drift: 0.0015 });
    this.ph.tap(41, 688, t < 160.86 ? 0 : seg(t, 160.86, 161.5)); this.ph.setScreen(FAKE, {}); // the word stays Void until the cut
    f.light({ ...TENSION, key: key(t, [[158, 0.95], [160, 0.7], [161, 0.5], [161.02, 1.3, lin], [161.5, 1]]), keyPos: [-3, 5, 4], sweep: seg(t, 157.6, 161.4), rim: key(t, [[158, 1], [161, 0.6], [161.02, 1.6, lin]]), screens: key(t, [[158, 1], [161, 0.8]]) });
    this.ph.bright = key(t, [[158, 1], [160, 0.86], [160.98, 0.74], [161.02, 1.02, lin]]);
  },
  cues: [{ at: 158, sfx: "glide", gain: 0.45 }, { at: 161, sfx: "void", gain: 1 }, { at: 161, sfx: "tap", gain: 0.9 }],
});

/* ---------------- 161.5 the colour leaves the post */
film({ id: "c-drain", at: 161.5, end: 162.5,
  async build(f) { this.post = slab(await pic(CARD("post-fake")), 2.6, { r: 0.16, thick: 0.14, second: await pic(CARD("post-voided")), line: 0xff3a4c }); f.add(this.post); },
  update(f, t) {
    const k = seg(t, 161.5, 162.12); this.post.wipe(mix(0.1, 0.86, ios(k)));
    place(this.post, [0, 2.55, 0], [-0.04, -0.46 + 0.16 * seg(t, 161.5, 162.5), 0.03]);
    cam(f, t, { pos: [[161.5, [0.7, 1.25, 3.7]], [162.5, [0.55, 1.5, 2.9], lin]], look: [[161.5, [0.12, 2.0, 0]], [162.5, [0.16, 1.85, 0], lin]], ap: [[161, 0.04]], focus: [[161, [0.4, 1.9, 0]]] });
    f.light({ ...TENSION, key: mix(1.25, 0.7, k), keyPos: [-4, 6, 5], sweep: 0.15 + 0.6 * k });
  },
  cues: [{ at: 161.5, sfx: "swell", gain: 0.5 }],
});

/* ---------------- 162.5 minus fifteen: the column drops */
const BX = (i) => (i - 6) * 0.82, TOP = (v) => 0.075 + v * 0.1;
film({ id: "c-drop", at: 162.5, end: 167,
  async build(f) {
    this.bars = await f.bars({ values: AFTER }); f.add(this.bars); this.num = await f.text3d("−15", { size: 0.56, depth: 0.2, material: new THREE.MeshPhysicalMaterial({ color: "#e3102a", roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.3, emissive: "#ff1230", emissiveIntensity: 0.42 }) }); f.add(this.num); f.dust(0.7, { at: [-3, 2, 1] });
    this.head = await f.heading({ text: "Posts can be voided", sub: "By the person who runs\nthe group.", side: "r", size: 104, width: 690, pos: "top" });
  },
  update(f, t) {
    const A = 162.5, H = 162.95, fall = in2(seg(t, A, H)), v = AFTER.slice(); v[0] = Math.max(0, mix(21, 6, fall) + 0.7 * ring(t, H, 3.2, 7)); this.bars.set(v);
    const c = cam(f, t, { pos: [[A, [-7.1, 2.9, 3.5]], [H, [-7.0, 1.25, 3.7], in2], [163.3, [-7.05, 1.3, 3.8], ios], [164.9, [-7.9, 2.35, 6.9], ios], [167, [-8.1, 2.6, 7.4], out]], look: [[A, [-5.15, 2.6, 0]], [H, [-5.05, 1.22, 0], in2], [163.3, [-5.03, 1.24, 0], ios], [164.9, [-2.85, 1.9, 0], ios], [167, [-2.65, 1.95, 0], out]], roll: [[A, -0.05], [H, 0.02 * (1 - 0)], [164, 0]], ap: [[A, 0.05], [167, 0.07]], focus: [[A, [BX(0), 1, 0.2]]], drift: 0.02 });
    const y = TOP(v[0]) + 0.7, sway = hit(t, H, 5) * 0.035 * Math.sin((t - H) * 46); place(this.num, [BX(0) - 0.82, y, 0.3], [0, -0.42 + sway, sway], mix(0.9, 0.78, ios(seg(t, 163.3, 164.9))) + 0.08 * hit(t, A, 9));
    this.bars.glow(0, 0.75 * hit(t, H, 1.6), "#ff3347");
    f.light({ ...TENSION, key: 1.1 + 0.4 * hit(t, H, 6), keyPos: [-4, 7, 7], sweep: seg(t, 162, 167.5) });
    this.head.show(seg(t, 164.6, 165.3), seg(t, 166.55, 166.95));
  },
  cues: [{ at: 162.5, sfx: "drop", gain: 0.9, pan: -0.3 }, { at: 162.95, sfx: "impact", gain: 0.9, pan: -0.3 }],
});

/* ---------------- 167 vote: last place in a red light */
/* four options as solid slats, a number beside each */
const OPTS = ["ballot-option-1", "ballot-option-2", "ballot-option-3", "ballot-option-4"];
async function tally(f, first = OPTS[0]) {
  const o = { g: new THREE.Group(), slats: [], six: [], seven: null };
  for (let i = 0; i < 4; i++) { const s = slab(await pic(first === "TICKED" && !i ? SCREEN("option-1-ticked") : CARD(OPTS[i])), 3.2, { r: 0.13, thick: 0.13, coat: 0.15, rough: 0.5 }); o.slats.push(s); o.g.add(s); const n = await f.text3d("6", { size: 0.5, depth: 0.15, color: "#ffffff", glow: 0.3 }); o.six.push(n); o.g.add(n); }
  o.seven = await f.text3d("7", { size: 0.62, depth: 0.2, color: GREEN, glow: 0.35 }); o.g.add(o.seven); f.add(o.g); o.back = await f.bars({ values: VOIDED }); o.back.position.set(0.6, 0, -5.2); f.add(o.back); return o;
}
const ROWY = (i) => 2.36 - i * 0.65, SX = -0.42, NX = 1.72;
film({ id: "c-last", at: 167, end: 171.5,
  async build(f) { this.bars = await f.bars({ values: VOIDED }); f.add(this.bars); this.zero = await f.text3d("0", { size: 0.62, depth: 0.2, color: "#ffffff", glow: 0.35 }); f.add(this.zero); this.head = await f.heading({ text: "Last place does a penalty", sub: "The group suggests ideas and votes.", side: "r", size: 108, width: 960, pos: "top" }); },
  update(f, t) {
    this.bars.set(VOIDED); const z = BX(12); show(this.bars.cols[12].low, false); place(this.zero, [z + 0.66, 0, 0.12], [0, 0.12, 0]);
    cam(f, t, { pos: [[167, [z + 1.5, 1.35, 4.6]], [171.5, [z + 1.0, 0.52, 3.2], ios]], look: [[167, [z + 0.6, 0.95, 0]], [171.5, [z + 0.78, 0.5, 0], ios]], ap: [[167, 0.05], [171.5, 0.05]], focus: [[167, [z, 0.3, 0.1]]], drift: 0.012 });
    const on = ios(seg(t, 167.2, 168.6)); f.light({ ...TENSION, key: mix(1, 0.5, on), keyPos: [4, 6, 3], sweep: seg(t, 166, 172), glows: [{ pos: [z, 1.2, 0.9], r: 1.5, color: "#ff3a4a", k: 2.2 * on }] });
    this.bars.glow(12, 0.6 * on, "#ff3347"); this.head.show(seg(t, 167.3, 168.2), seg(t, 170.9, 171.4));
  },
  cues: [{ at: 167, sfx: "glide", gain: 0.4 }],
});

film({ id: "c-options", at: 171.5, end: 177,
  async build(f) { this.o = await tally(f); },
  update(f, t) {
    const o = this.o, LAND = [171.75, 172.25, 172.75, 173.25];
    o.slats.forEach((s, i) => { const k = seg(t, LAND[i] - 0.5, LAND[i]), e = in2(k), w = ring(t, LAND[i], 3.4, 7) * 0.035; place(s, [mix(i % 2 ? 1.6 : -2.4, SX, e), ROWY(i) + w, mix(2.6, 0, e)], [mix(-0.3, 0, e) + w, mix(i % 2 ? -0.7 : 0.7, 0, e), 0]); show(s, k > 0); });
    const N = [175, 175.5, 176, 176.5];
    o.six.forEach((n, i) => { const k = seg(t, N[i] - 0.26, N[i]), e = in2(k); place(n, [NX, ROWY(i) - 0.23, mix(2.6, 0.0, e)], [0, mix(-1.3, 0, e) + 0.5 * ring(t, N[i], 2.4, 6) * 0.4, 0], 1 + 0.2 * hit(t, N[i], 9)); show(n, k > 0); });
    show(o.seven, false);
    cam(f, t, { pos: [[171.5, [-2.7, 1.0, 5.0]], [174.8, [-0.9, 1.45, 5.7]], [177, [1.5, 1.55, 5.65]]], look: [[171.5, [-0.2, 1.5, 0]], [174.8, [0.05, 1.4, 0]], [177, [0.1, 1.4, 0]]], ap: [[171, 0.07]], focus: [[171.5, [0, 1.4, 0]]] });
    const b = N.reduce((a, n) => a + hit(t, n, 7), 0); f.light({ ...TENSION, key: 1 + 0.3 * b, keyPos: [-5, 6, 6], sweep: seg(t, 171, 178) });
  },
  cues: [171.75, 172.25, 172.75, 173.25].map((at, i) => ({ at, sfx: "land", gain: 0.6, pan: i % 2 ? 0.25 : -0.25 })).concat([175, 175.5, 176, 176.5].map((at) => ({ at, sfx: "number", gain: 0.85, pan: 0.3 }))),
});

film({ id: "c-ballot", at: 177, end: 180.25,
  async build(f) { this.ph = await f.phone({ screen: "ballot-options", screenB: "ballot-ticked" }); f.add(this.ph); },
  update(f, t) {
    const A = 177.75, B = 179.5; place(this.ph, [0, 1.0, -0.012 * (hit(t, A, 10) + hit(t, B, 10))], [-0.2, 0.1, 0]);
    this.ph.setScreen(t >= A + 0.04 ? "ballot-ticked" : "ballot-options", {}); const pick = on(this.ph, 54, 257), sub = on(this.ph, 299, 515), mid = on(this.ph, 170, 285);
    if (t < 178.6) this.ph.tap(54, 257, seg(t, A - 0.14, A + 0.5)); else this.ph.tap(299, 515, t < B - 0.14 ? 0 : seg(t, B - 0.14, B + 0.55));
    cam(f, t, { pos: [[177, add(mid, [-0.34, 0.02, 0.86])], [177.9, add(mid, [-0.2, -0.02, 0.74])], [179.0, add(sub, [0.16, -0.16, 0.5])], [179.5, add(sub, [0.13, -0.13, 0.43]), lin], [180.3, add(sub, [0.16, -0.12, 0.62]), ios]], look: [[177, add(mid, [0, -0.02, 0])], [177.9, mid], [179.0, sub], [180.3, add(sub, [-0.02, 0.01, 0])]], focus: [[177, pick], [177.9, pick], [179.0, sub]], roll: [[177, 0.06], [179.0, -0.05], [180.3, -0.02]], ap: [[177, 0.013], [181, 0.013]], drift: 0.002 });
    const dip = key(t, [[177, 1], [178.2, 0.9], [179.46, 0.66], [179.52, 1.05, lin], [180.2, 0.4]]); this.ph.bright = dip;
    f.light({ ...TENSION, key: dip, keyPos: [3, 5, 4], sweep: 1 - seg(t, 176.5, 181) });
  },
  cues: [{ at: 177.75, sfx: "tap", gain: 0.7 }, { at: 179.5, sfx: "ballot", gain: 1 }],
});

film({ id: "c-result", at: 180.25, end: 184,
  async build(f) { this.o = await tally(f, "TICKED"); },
  update(f, t) {
    const o = this.o, A = 181, h = out5(seg(t, A, A + 0.5)), q = hit(t, A, 5), dy = -0.42 * h, down = (i) => -0.5 * h - 0.12 * i * h, zb = (i) => mix(0, -1.1 - 0.5 * i, h);
    o.slats.forEach((s, i) => { if (i === 0) { place(s, [SX, ROWY(0) + dy, mix(0, 0.9, h)], [0, 0.05 * Math.sin((t - A) * 1.1) * h, 0]); s.dim(mix(0.34, 1.02, h)); } else { place(s, [SX, ROWY(i) + down(i), zb(i)], [0, 0, 0]); s.dim(mix(0.34, 0.22, h)); } });
    o.six.forEach((n, i) => { if (i === 0) { place(n, [NX, ROWY(0) - 0.23 - 1.1 * h, -0.8 * h], [1.8 * h, 0, 0], 1 - 0.6 * h); show(n, t < A + 0.16); } else { place(n, [NX, ROWY(i) - 0.23 + down(i), zb(i)]); show(n, true); } });
    place(o.seven, [NX + 0.04, ROWY(0) - 0.29 + dy, mix(0.1, 1.0, h)], [mix(-1.6, 0, h), 0.25 * Math.sin((t - A) * 1.1) * h, 0], 1 + 0.16 * q); show(o.seven, t >= A);
    cam(f, t, { pos: [[180.25, [1.3, 0.75, 5.35]], [181, [1.15, 0.8, 5.1], lin], [181.5, [0.6, 1.35, 6.2], out5], [184, [-0.7, 1.85, 6.25], ios]], look: [[180.25, [0.1, 1.42, 0]], [181, [0.1, 1.45, 0], lin], [181.5, [0.06, 1.6, 0.4], out5], [184, [0.02, 1.68, 0.7], ios]], ap: [[180, 0.07]], focus: [[180, [0.4, 2.2, 0]], [181, [0.4, 2.2, 0]], [181.2, [0.4, 2.1, 0.95]]] });
    const k = key(t, [[180.25, 0.4], [180.98, 0.24], [181.02, 1.6, lin], [181.9, 1.1]]);
    f.light({ ...TENSION, key: k, master: key(t, [[180.25, 0.7], [180.98, 0.5], [181.02, 1.15, lin], [182, 1]]), keyPos: [-3, 6, 6], sweep: seg(t, 180.6, 183.4), rim: k, glows: [{ pos: [NX, 0.6, 1.2], r: 1.6, color: "#3ddc6a", k: 1.6 * h }] });
  },
  cues: [{ at: 181, sfx: "impact", gain: 1 }, { at: 181, sfx: "chime", gain: 0.6 }],
});

/* ---------------- 184 the penalty slip prints */
const bar = (w) => { const g = new THREE.Group(), a = box(w, 0.16, 0.22, 0x1a1c20, { metal: 0.85, rough: 0.28 }), b = box(w, 0.16, 0.3, 0x1a1c20, { metal: 0.85, rough: 0.28 }); a.position.set(0, 0.08, 0.14); b.position.set(0, 0.08, -0.19); const e = box(w * 0.94, 0.012, 0.03, 0xc9ced6, { metal: 1, rough: 0.2 }); e.position.set(0, 0.165, 0.045); g.add(a, b, e); return g; };
film({ id: "c-slip", at: 184, end: 186,
  async build(f) {
    this.p = strip(printed([{ t: "Penalty", size: 66, weight: 600, align: "left" }, { rule: "dash" }, { gap: 16 }, { t: "Rake the", size: 190, weight: 900, italic: true, align: "left", h: 196 }, { t: "leaves", size: 190, weight: 900, italic: true, align: "left", h: 196 }, { gap: 30 }, { rule: "dash" }, { code: 1, h: 150 }], { W: 1000, pad: 80, top: 90, bottom: 260 }), 1.7, { glow: 0.46 });
    this.b = bar(2.3); f.add(this.p); f.add(this.b);
  },
  update(f, t) {
    const n = 9, u = seg(t, 183.95, 185.35), k = (Math.floor(u * n) + ios(seg((u * n) % 1, 0, 0.55))) / n, len = mix(0.05, 1.62, cl(k));
    this.p.set({ len, curl: 0.55, hook: 0.5, belly: 0.1, lean: 0.02, sway: 0.03 * Math.sin(t * 7) * (1 - u) }); place(this.p, [0, 0.12, 0]);
    cam(f, t, { pos: [[184, [-0.95, 0.5, 2.3]], [186, [-0.35, 1.25, 3.0], ios]], look: [[184, [0, 0.45, 0]], [186, [0.0, 0.88, 0], ios]], roll: [[184, 0.05], [186, 0.0]], ap: [[184, 0.025], [186, 0.02]] });
    f.light({ ...TENSION, key: 1.15, keyPos: [-4, 5, 3.5], sweep: seg(t, 183.5, 186.5) });
  },
  cues: [{ at: 184, sfx: "print", gain: 0.9 }, { at: 185.4, sfx: "paper", gain: 0.6 }],
});

/* ---------------- 186 the proof, on a phone; the same video fills the room behind it */
const FIN = { mood: "finale", bg: ["#020f09", "#0c6b3b"], floorColor: "#06391f" };
/* a video as a surface in the room */
function screenOf(v, w, h, o = {}) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: v.tex, color: new THREE.Color().setScalar(o.k ?? 1), toneMapped: false })); v.users.push((t) => { m.material.map = t; }); return m; }
film({ id: "c-proof", at: 186, end: 190,
  async build(f) {
    this.v = await f.video("proof", { fps: 15, up: true }); this.ph = await f.phone({ screen: "proof-phone" }); f.add(this.ph);
    this.sv = screenOf(this.v, 0.7, 0.7); this.sv.position.copy(this.ph.at(195, 366.5)).add(new THREE.Vector3(0, 0, 0.002)); this.ph.add(this.sv);
    this.big = screenOf(this.v, 13, 13, { k: 0.3 }); this.big.position.set(0.9, 6.6, -5.6); f.add(this.big);
    this.head = await f.heading({ text: "Proved on video", side: "l", size: 132, width: 760, pos: "middle" });
  },
  update(f, t) {
    this.v.setTime(0.2 + (t - 186) * 0.9); place(this.ph, [0.6, 6, 0], [-0.03, mix(-0.5, -0.2, ios(seg(t, 186, 190))), 0.02]);
    cam(f, t, { pos: [[186, [0.75, 5.82, 2.2]], [186.6, [0.5, 5.95, 2.45], out5], [190, [0.12, 6.04, 2.3], lin]], look: [[186, [0.5, 6.02, 0]], [186.6, [0.2, 6.03, 0], out5], [190, [0.2, 6.07, 0], lin]], ap: [[186, 0.035]], focus: [[186, [0.6, 6, 0.04]]], drift: 0.006 });
    f.light({ mood: "later", bg: ["#140b05", "#5a3414"], floorColor: "#2a180a", key: 0.95, keyPos: [-4, 6, 5], sweep: seg(t, 185, 190.6), floor: 0 });
    this.head.show(seg(t, 186.2, 187.0), seg(t, 189.4, 189.9));
  },
  cues: [{ at: 186, sfx: "whoosh", gain: 0.6, pan: 0.2 }],
});

/* ---------------- 190 every score goes to zero, the light opens; window light moves over the floor */
/* the bars of a window, between the light and the place p, outside the picture */
function windowBars(parts) { const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide }); for (const [x, y, w, h] of parts) { const q = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); q.position.set(x, y, 0); q.castShadow = true; g.add(q); } return g; }
film({ id: "c-reset", at: 190, end: 198,
  async build(f) {
    this.bars = await f.bars({ values: VOIDED }); f.add(this.bars); this.num = await f.text3d("31", { size: 1.62, depth: 0.55, material: new THREE.MeshPhysicalMaterial({ color: "#1db455", roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.2, emissive: "#14a048", emissiveIntensity: 0.18 }) }); f.add(this.num);
    this.win = windowBars([[-7.6, 0, 8, 22], [8.6, 0, 8, 22], [-1.3, 0, 0.35, 22], [2.4, 0, 0.35, 22], [0, 2.4, 22, 0.35], [0, -3.2, 22, 0.35]]); f.add(this.win);
    this.head = await f.heading({ text: "Scores reset every Monday", side: "l", size: 124, width: 900, color: "#0e2117", pos: "top" });
  },
  update(f, t) {
    const k = t < 190.15 ? 0 : in2(seg(t, 190.15, 192)) * 0.55 + 0.45 * ios(seg(t, 190.15, 192)), left = Math.ceil(31 * (1 - k) - 1e-6); this.bars.set(VOIDED.map((v) => v * (1 - k)), { numbers: 1 - seg(t, 191.3, 191.8) }); this.num.setText(String(left));
    const q = hit(t, 192, 6); place(this.num, [mix(0.3, 1.35, io(seg(t, 191.2, 193.4))), 0, 1.7], [0, mix(-0.12, -0.28, seg(t, 192, 198)), 0], [1 + 0.05 * q, 1 - 0.07 * q, 1]);
    // from 193.5 low along the thirteen equal pads: one coin after the other comes into focus, two per beat; the solid 0 is out of the picture from 194.3
    const G = 193.5, N = 194.5, row = key(t, [[N, 0], [197.5, 12, (k) => k]]), near = Math.floor(row) + io(seg(row % 1, 0.1, 0.9)), coin = [BX(Math.min(12, near)), 0.36, 0.05]; show(this.num, t < 194.3);
    this.bars.cols.forEach((c) => { c.low.material.color.set("#0e2117"); if (t > 193) { c.low.rotation.y = -0.75; c.low.scale.setScalar(1.35); c.low.position.set(-0.08, 0.1, 0.38); } else { c.low.rotation.y = 0; c.low.scale.setScalar(1); } c.low.opacity = t < 193 ? c.low.material.opacity : 0.9 * ios(seg(t, 193.5, 194.2)); });
    cam(f, t, { pos: [[190, [-1.5, 1.0, 6.4]], [192, [0.0, 1.05, 7.0], ios], [G, [-0.5, 1.2, 7.2], ios], [N, [-6.7, 0.78, 2.5], io], [198, [-0.9, 0.7, 2.2], (k) => mix(k, ios(k), 0.5)]], look: [[190, [0.1, 1.15, 0]], [192, [0.2, 1.15, 0], ios], [G, [0.1, 1.16, 0], ios], [N, [-4.1, 0.5, 0], io], [198, [2.4, 0.46, 0], (k) => mix(k, ios(k), 0.5)]], ap: [[190, 0.09], [G, 0.05], [N, 0.035]], focus: [[190, [0.2, 0.8, 1.9]], [G, [0.2, 0.8, 1.9]], [N, coin], [198, coin]] });
    const day = seg(t, 191, 198), kp = key(t, [[190, [-7, 5, 5]], [198, [3.5, 5.5, 6], ios]]), d = Math.hypot(...kp), o = ios(seg(t, 190.9, 192.2));
    place(this.win, [(kp[0] / d) * 12, (kp[1] / d) * 12, (kp[2] / d) * 12]); this.win.lookAt(0, 0, 0); show(this.win, t > 191);
    f.light({ mood: f.mixMood("rank", "resolve", o), key: mix(0.9, 1.5, o) + 0.5 * hit(t, 192, 4), keyPos: kp, sweep: seg(t, 190, 198), soft: 0.05, poolR: 11, extent: 8, vignette: mix(0.3, 0.16, o), exposure: 1 + 0.14 * hit(t, 192, 3), gloss: mix(0.95, 0.5, o) });
    this.head.show(seg(t, 192.3, 193.2), seg(t, 197.3, 197.9));
  },
  cues: [{ at: 190.15, sfx: "count", gain: 0.7, dur: 1.85 }, { at: 192, sfx: "impact", gain: 0.8 }, { at: 192.05, sfx: "swell", gain: 0.4 }, { at: 193.6, sfx: "glide", gain: 0.4, pan: -0.2 }],
});

/* ---------------- 198 weekly summary: this week prints, the earlier weeks stand behind it (their totals are the app's) */
const week = (rows, total) => printed([{ logo: 1, h: 170, logoSize: 92 }, { rule: "dash" }, ...rows.map(([l, r]) => ({ l, r, size: 66, weight: 600, rWeight: 800, h: 108 })), { rule: "dash" }, { l: "Total", r: total, size: 92, weight: 900, rWeight: 900, rItalic: true, rSize: 124, h: 176 }, { rule: "dash" }, { code: 1 }], { W: 900, bottom: 330 });
film({ id: "c-summary", at: 198, end: 204,
  async build(f) {
    const names = ["Fitness", "Mind", "Wellness", "Posts", "With proof"]; this.p = strip(week(names.map((n, i) => [n, ["15 pts", "10 pts", "6 pts", "3", "3"][i]]), "31"), 1.5, { glow: 0.5 }); this.b = bar(2.1); f.add(this.p); f.add(this.b);
    this.old = []; for (const n of ["84", "74", "63", "32", "36"]) { const q = strip(week(names.map((x) => [x, ""]), n), 1.5, { glow: 0.36, rows: 70 }), b = bar(2.1); f.add(q); f.add(b); this.old.push([q, b]); }
    this.head = await f.heading({ text: "Weekly summary", sub: "Every week, kept.", side: "r", size: 108, width: 600, pos: "middle" });
  },
  update(f, t) {
    const n = 13, u = seg(t, 197.98, 200.6), k = (Math.floor(u * n) + ios(seg((u * n) % 1, 0, 0.6))) / n, L = this.p.L - 0.46;
    this.p.set({ len: mix(0.06, L, k), curl: 0.55, hook: 0.5, belly: 0.05, sway: 0.02 * Math.sin(t * 1.1) }); place(this.p, [0, 0.14, 0]);
    this.old.forEach(([q, b], i) => { const x = -1.28 * (i + 1), z = -1.75 * (i + 1); q.set({ len: L * (0.97 + 0.05 * hash(i)), curl: 0.6 + 0.3 * hash(i + 3), hook: 0.5, belly: 0.06, sway: 0.03 * Math.sin(t * 0.9 + i) }); place(q, [x, 0.14, z], [0, 0.1, 0]); place(b, [x, 0, z], [0, 0.1, 0]); });
    cam(f, t, { pos: [[198, [-0.75, 0.62, 2.0]], [200.5, [0.5, 1.6, 4.0], ios], [204, [1.75, 1.95, 4.75], ios]], look: [[198, [0.0, 0.5, 0]], [200.5, [0.55, 1.24, 0], ios], [204, [0.42, 1.2, -0.4], ios]], roll: [[198, 0.04], [200.5, 0]], ap: [[198, 0.03], [200.5, 0.06]], focus: [[198, [0, 0.5, 0]], [200.5, [0, 1.2, 0]]] });
    f.light({ ...FIN, key: 1.1, keyPos: [-4, 6, 5], sweep: seg(t, 197, 205) });
    this.head.show(seg(t, 200.0, 200.8), seg(t, 203.4, 203.9));
  },
  cues: [{ at: 198, sfx: "print", gain: 0.9, dur: 2.6 }, { at: 200.6, sfx: "paper", gain: 0.5 }, { at: 201.2, sfx: "glide", gain: 0.4 }],
});

/* ---------------- 204 the season: three records, one per second */
/* one record: what it is, small above; who has it, large below; the value stands on the card as solid type */
const record = (what, who) => canvas(1380, 432, (c, w, h) => { c.fillStyle = "#fff"; c.fillRect(0, 0, w, h); c.fillStyle = "#4a5568"; drawText(c, what, 84, 168, 92, { weight: 600, italic: false }); c.fillStyle = INK; drawText(c, who, 84, 336, 136, { weight: 800, italic: false }); });
film({ id: "c-seasons", at: 204, end: 208,
  async build(f) {
    this.rows = []; for (let i = 1; i <= 3; i++) { const g = new THREE.Group(), s = slab(record(...[["Most points", "Mom"], ["Best week", "Mom"], ["Longest streak", "Grandma"]][i - 1]), 2.2, { r: 0.1, thick: 0.14, coat: 0.15, rough: 0.5 }), n = await f.text3d(["237 pts", "121 pts", "15 d"][i - 1], { size: 0.2, depth: 0.05, align: "r", material: new THREE.MeshPhysicalMaterial({ color: "#0a7a35", roughness: 0.45, clearcoat: 0.2, emissive: "#0a7a35", emissiveIntensity: 0.25 }) }); n.position.set(0.97, -0.215, 0.045); g.add(s, n); g.n = n; f.add(g); this.rows.push(g); }
    this.head = await f.heading({ text: "Seasons", sub: "Most points,\nbest week,\nlongest streak.", side: "l", size: 118, width: 620, pos: "middle" }); f.dust(0.8, { at: [0, 1.5, 1] });
  },
  update(f, t) {
    this.rows.forEach((g, i) => { const at = [204, 205, 206][i], k = out5(seg(t, at - 0.28, at + 0.3)), fl = out5(seg(t, at, at + 0.55)); place(g, [1.12 - 0.06 * i + 2.8 * (1 - k), 2.23 - 0.79 * i, 0.06 * i - 0.1], [0, -0.14 + 1.1 * (1 - k), 0.03 * (1 - k)]); g.n.rotation.x = -1.5 * (1 - fl); g.n.position.z = 0.045 + 0.6 * (1 - fl); show(g, t >= at - 0.28); });
    cam(f, t, { pos: [[204, [1.0, 0.9, 4.7]], [208, [-0.55, 1.6, 5.0], ios]], look: [[204, [0.35, 1.5, 0]], [208, [0.05, 1.4, 0], ios]], ap: [[204, 0.05]], focus: [[204, [1, 2.2, -0.1]], [206, [1, 1.4, 0.1]]] });
    f.light({ ...FIN, key: 1.05, keyPos: [4, 6, 5], sweep: 1 - seg(t, 203, 208.6) }); this.head.show(seg(t, 204.2, 204.9), seg(t, 207.5, 207.95));
  },
  cues: [204, 205, 206].map((at) => ({ at, sfx: "land", gain: 0.65, pan: 0.3 })),
});

/* ---------------- 208 montage: seven bars of 1.7143 s, each with its own idea; the camera arrives fast and then drifts */
const BAR = 12 / 7, M = (i) => 208 + i * BAR;
const label = (f, text, side = "l", o = {}) => f.heading({ text, side, size: 124, width: 640, ...o });
/* camera of bar i: from a to b in half a second, then on to c */
const whip = (f, t, i, a, b, c, o = {}) => cam(f, t, { pos: [[M(i), a[0]], [M(i) + 0.5, b[0], out5], [M(i + 1), c[0], lin]], look: [[M(i), a[1]], [M(i) + 0.5, b[1], out5], [M(i + 1), c[1], lin]], ap: [[0, o.ap ?? 0.05]], focus: o.focus ? [[0, o.focus]] : undefined, roll: [[M(i), o.roll ?? 0], [M(i) + 0.5, 0, out5]], drift: 0.004 });
const bars7 = [
  { id: "c-m1", // the form lies like a desk, the camera skims over it
    async build(f) { this.s = slab(await pic(CARD("custom-task")), 2.36, { r: 0.14, thick: 0.12, coat: 0.12, rough: 0.5 }); f.add(this.s); this.head = await label(f, "Your own tasks", "r", { pos: "middle", width: 560 }); },
    update(f, t) { place(this.s, [-0.5, 1.6, 0], [-0.1, 0.4, 0.0]); whip(f, t, 0, [[-2.6, 2.5, 1.6], [-1.6, 2.3, 0]], [[-0.1, 1.9, 4.7], [0.22, 1.6, 0]], [[0.3, 1.7, 4.85], [0.22, 1.58, 0]], { focus: [-0.8, 1.6, 0.1], roll: 0.2 }); } },
  { id: "c-m2", // two videos play as tall panes
    async build(f) { this.v = await f.video("proof", { fps: 15, up: true }); this.w = await f.video("proof-2", { fps: 15, up: true }); this.g = [];
      for (const [v, w, k] of [[this.v, 1.68, 0.95], [this.w, 1.68, 0.95]]) { const g = new THREE.Group(), b = box(w + 0.05, w + 0.05, 0.12, 0xf3f5f4, { bevel: 0.2 }), q = screenOf(v, w, w, { k }); b.position.z = -0.07; q.position.z = 0.002; g.add(b, q); f.add(g); this.g.push(g); } this.head = await label(f, "Video posts", "l", { pos: "top", width: 1200 }); },
    update(f, t) { const u = t - M(1); this.v.setTime(0.4 + u); this.w.setTime(0.4 + u); place(this.g[0], [0.97, 1.2, 0], [0, -0.14, 0]); place(this.g[1], [-0.93, 1.2, 0], [0, 0.14, 0]); whip(f, t, 1, [[3.2, 1.2, 4.4], [1.9, 1.5, 0]], [[0.3, 1.3, 4.95], [0.02, 1.44, 0]], [[-0.1, 1.35, 4.8], [0.02, 1.44, 0]], { focus: [0, 1.2, 0], ap: 0.03 }); } },
  { id: "c-m3", // the switch is tapped, the light goes out
    async build(f) { this.ph = await f.phone({ screens: ["settings", "settings-dark", "home-after-dark"], screen: "settings" }); f.add(this.ph); this.head = await label(f, "Dark mode", "r", { pos: "middle", width: 560 }); },
    update(f, t) { const A = M(2) + 0.5; this.ph.setScreen(t < A + 0.03 ? "settings" : "settings-dark", {}); this.ph.tap(313, 422, seg(t, A - 0.16, A + 0.5)); place(this.ph, [-0.45, 1.0, -0.012 * hit(t, A, 10)], [-0.06, 0.3, 0]); const p = on(this.ph, 250, 422);
      cam(f, t, { pos: [[M(2), add(p, [0.5, -0.1, 0.9])], [A, add(p, [0.42, -0.06, 0.94]), ios], [M(3), [0.28, 1.02, 2.35], ios]], look: [[M(2), add(p, [0.1, 0, 0])], [A, add(p, [0.12, 0, 0]), ios], [M(3), [0.06, 1.0, 0], ios]], ap: [[0, 0.018]], focus: [[0, p]], drift: 0.002 }); const d = seg(t, A, A + 0.06); return { mood: f.mixMood("day1", "rank", d), key: mix(1.15, 0.12, d), master: mix(1, 0.5, d), rim: mix(1, 3.4, d), poolK: mix(1, 1.6, d), exposure: 1, sweep: 0.3 + 0.5 * seg(t, A, M(3)), bg: d < 0.5 ? undefined : ["#01030c", "#12307e"], floorColor: d < 0.5 ? undefined : "#0a1c4c" }; },
    cues: [{ at: M(2) + 0.5, sfx: "tap", gain: 0.6 }, { at: M(2) + 0.52, sfx: "drop", gain: 0.5 }] },
  { id: "c-m4", // the picture leaves the phone
    async build(f) { const img = await image(CARD("share-image")); /* its upper part: the first three rows */ this.ph = await f.phone({ screen: "share-image-sheet" }); f.add(this.ph); this.s = slab(canvas(1020, 702, (c, w, h) => { c.fillStyle = "#070a0f"; c.fillRect(0, 0, w, h); c.drawImage(img, 0, 0, 1020, 674, 0, 0, 1020, 674); }), 1.8, { r: 0.08, thick: 0.05, side: 0x15181d, coat: 0.2 }); f.add(this.s); this.head = await label(f, "Standings as an image", "l", { pos: "middle", size: 108, width: 560 }); },
    update(f, t) { place(this.ph, [0.62, 1.5, -0.9], [0, 0.3, 0]); this.ph.scale.setScalar(1.5); const k = out5(seg(t, M(3) + 0.1, M(3) + 0.75)), a = on(this.ph, 195, 508, 0.02); place(this.s, mix(a, [0.98, 1.34, 0.6], k), [0, mix(0.3, -0.2, k), 0.04 * k], mix(0.5, 1, k)); whip(f, t, 3, [[-0.1, 1.3, 2.4], [0.3, 1.4, 0]], [[0.2, 1.2, 4.9], [0.12, 1.42, 0]], [[0.5, 1.3, 4.75], [0.14, 1.42, 0]], { focus: [1.1, 1.4, 0.75] }); } },
  { id: "c-m5", // three groups, one behind the other
    async build(f) { this.s = []; for (let i = 1; i <= 3; i++) { const s = slab(await pic(OWN(`group-${i}.png`)), 2.5, { r: 0.16, thick: 0.16, coat: 0.12, rough: 0.5 }); f.add(s); this.s.push(s); } this.head = await label(f, "Several groups", "r", { pos: "middle", width: 560 }); },
    update(f, t) { this.s.forEach((s, i) => { const at = M(4) + 0.43 * i, k = i === 0 ? 1 : out5(seg(t, at - 0.22, at + 0.26)); place(s, [-1.12 + 0.3 * i, 2.28 - 0.86 * i + (i ? 1.6 * (1 - k) : 0), -1.1 + 0.62 * i + 2.0 * (1 - k)], [0.5 * (1 - k), 0.3, 0]); show(s, i === 0 || t >= at - 0.22); }); whip(f, t, 4, [[-3.4, 1.9, 3.8], [-1.6, 2.0, 0]], [[0.3, 1.6, 5.0], [0.1, 1.42, 0]], [[0.6, 1.5, 4.85], [0.1, 1.4, 0]], { ap: 0.05, focus: [-0.8, 1.3, -0.3] }); },
    cues: [{ at: M(4) + 0.43, sfx: "land", gain: 0.4 }, { at: M(4) + 0.86, sfx: "land", gain: 0.4 }] },
  { id: "c-m6", // comments arrive over the photo they are about
    async build(f) { this.bg = await f.photo("workout", { w: 12, h: 8, round: 0.01, bright: 0.4, lit: 0.05, view: [0.5, 0.5, 1.05] }); f.add(this.bg); this.s = []; for (const n of ["comment-1", "comment-2"]) { const s = slab(await pic(CARD(n)), 3.1, { r: 0.2, thick: 0.14, coat: 0.12, rough: 0.5 }); f.add(s); this.s.push(s); } this.head = await label(f, "Comments", "l", { pos: "bottom" }); },
    update(f, t) { place(this.bg, [0.2, 6.6, -3.2]); this.s.forEach((s, i) => { const at = M(5) + 0.43 * i, k = out5(seg(t, at - 0.2, at + 0.26)); place(s, [mix(i ? 2.8 : -2.8, i ? 0.5 : -0.1, k), 7.2 - 0.78 * i, 0.25 * i + 1.2 * (1 - k)], [0, mix(i ? -0.9 : 0.9, i ? -0.1 : 0.08, k), 0]); show(s, t >= at - 0.2); }); whip(f, t, 5, [[1.2, 6.1, 5.4], [0.4, 6.6, 0]], [[0.25, 6.4, 4.95], [0.15, 6.48, 0]], [[-0.1, 6.45, 4.8], [0.15, 6.48, 0]], { ap: 0.07, focus: [0.2, 6.8, 0.1] }); return { floor: 0 }; },
    cues: [{ at: M(5), sfx: "pop", gain: 0.5, pan: -0.3 }, { at: M(5) + 0.43, sfx: "pop", gain: 0.5, pan: 0.3 }] },
  { id: "c-m7", // four leaders land one after the other
    async build(f) { this.s = []; for (let i = 1; i <= 4; i++) { const s = slab(await pic(CARD(`category-leader-${i}`)), 1.3, { r: 0.1, thick: 0.26, coat: 0.12, rough: 0.5 }); f.add(s); this.s.push(s); } this.head = await label(f, "Category leaders", "l", { pos: "top", width: 1200 }); },
    update(f, t) { this.s.forEach((s, i) => { // each stands up from the floor, so nothing passes the heading
        const at = M(6) + 0.2143 * i, k = in2(seg(t, at - 0.28, at)), a = (i - 1.5) * 0.12, up = PI / 2 * (1 - k) - 0.1 * ring(t, at, 3.2, 8), h = s.h * 0.97; place(s, [(i - 1.5) * 1.37, 0.004 + (h / 2) * Math.cos(up) + 0.04 * Math.sin(up), 0.1 - (h / 2) * Math.sin(up)], [-up, -a, 0], 0.97); show(s, k > 0); });
      whip(f, t, 6, [[-2.6, 0.5, 4.6], [-1.6, 0.8, 0]], [[-0.2, 1.0, 6.9], [0, 0.8, 0]], [[0.2, 1.05, 6.7], [0, 0.78, 0]], { ap: 0.05, focus: [0, 0.6, 0.1] }); },
    cues: [0, 1, 2, 3].map((i) => ({ at: M(6) + 0.2143 * i, sfx: "land", gain: 0.45, pan: -0.4 + 0.27 * i })) },
];
bars7.forEach((b, i) => film({ id: b.id, at: M(i), end: M(i + 1), build: b.build,
  update(f, t) {
    const o = b.update.call(this, f, t) || {}, base = [FIN, { mood: "later", bg: ["#2a0f05", "#a85f22"], floorColor: "#5e3010" }, { mood: "day1" }, FIN, { mood: "day1", bg: ["#031a20", "#1f7379"], floorColor: "#0f454a" }, { mood: "rank", bg: ["#050b26", "#1d3f96"], floorColor: "#0e2460" }, FIN][i];
    f.light({ ...base, key: 1.08, keyPos: [i % 2 ? 4 : -4, 6, 5], sweep: i % 2 ? 1 - seg(t, M(i) - 0.4, M(i + 1) + 0.3) : seg(t, M(i) - 0.4, M(i + 1) + 0.3), ...o }); this.head.show(seg(t, M(i) + 0.02, M(i) + 0.5), seg(t, M(i + 1) - 0.16, M(i + 1) + 0.1));
  },
  cues: [{ at: M(i), sfx: "whoosh", gain: 0.6, pan: i % 2 ? 0.3 : -0.3 }, ...(b.cues || [])] }));

/* ---------------- 220 planned: line drawings on a drawing board; nothing here exists yet */
const PLAN = ["iPhone app", "QR code invites", "Sign in with Apple", "Home screen widgets", "Group votes to void a post"], STEP = 6.2, P = (i) => 220 + 1.8 * i;
function drawings() {
  const qr = []; const N = 13, q = 0.118, X0 = -N * q / 2, Y0 = -N * q / 2, finder = (cx, cy) => { qr.push(rr(X0 + cx * q, Y0 + cy * q, 3.4 * q, 3.4 * q, 0.06), rr(X0 + (cx + 1.1) * q, Y0 + (cy + 1.1) * q, 1.2 * q, 1.2 * q, 0.02)); }; finder(0, 0); finder(0, 9.6); finder(9.6, 9.6);
  for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) { if ((x < 4 && y < 4) || (x < 4 && y > 8) || (x > 8 && y > 8)) continue; if (hash(x * 13 + y * 7.7) > 0.52) qr.push({ p: rr(X0 + (x + 0.16) * q, Y0 + (y + 0.16) * q, 0.68 * q, 0.68 * q, 0.016), r: 0.008 }); }
  const dots = Array.from({ length: 13 }, (_, i) => arc(-1.5 + i * 0.25, -0.86, 0.085, PI / 2, PI * 2.5, 20));
  return [
    [rr(-0.45, -0.92, 0.9, 1.84, 0.15), rr(-0.41, -0.88, 0.82, 1.76, 0.12), rr(-0.12, 0.73, 0.24, 0.07, 0.034), rr(-0.19, -0.04, 0.38, 0.38, 0.09), [[-0.08, 0.23], [0.08, 0.23]], [[-0.08, 0.15], [0.08, 0.15]], [[-0.08, 0.07], [0.03, 0.07]], [[-0.13, -0.81], [0.13, -0.81]],
      { p: [[0.72, -0.92], [0.72, 0.92]], r: 0.006 }, { p: [[0.66, -0.92], [0.78, -0.92]], r: 0.006 }, { p: [[0.66, 0.92], [0.78, 0.92]], r: 0.006 }],
    qr,
    [rr(-0.56, -0.86, 1.12, 0.98, 0.13), [[-0.34, 0.12], [-0.34, 0.46], ...arc(0, 0.46, 0.34, PI, 0, 22), [0.34, 0.12]], arc(0, -0.3, 0.11, PI / 2, PI * 2.5, 22), [[0, -0.41], [0, -0.6]]],
    [rr(-1.0, 0.06, 0.92, 0.84, 0.17), rr(0.08, 0.06, 0.92, 0.84, 0.17), rr(-1.0, -0.92, 2.0, 0.84, 0.17), [[-0.8, 0.62], [-0.66, 0.74], [-0.66, 0.26]], [[-0.46, 0.5], [-0.24, 0.5]], [[-0.46, 0.34], [-0.3, 0.34]], arc(0.54, 0.48, 0.27, PI / 2, -PI * 1.1, 26), [[0.54, 0.64], [0.54, 0.48], [0.65, 0.41]], ...[0.2, 0.34, 0.5, 0.28, 0.44, 0.58].map((h, i) => [[-0.75 + i * 0.3, -0.78], [-0.75 + i * 0.3, -0.78 + h]])],
    [rr(-0.62, -0.6, 1.24, 1.5, 0.1), [[-0.62, 0.66], [0.62, 0.66]], [[-0.62, -0.26], [0.62, -0.26]], arc(-0.48, 0.78, 0.06, 0, PI * 2, 18), [[-0.36, 0.78], [0.0, 0.78]], [[-0.5, -0.42], [0.2, -0.42]], { p: [[-0.5, -0.16], [0.5, 0.56]], r: 0.024 }, ...dots],
  ];
}
film({ id: "c-next", at: 220, end: 229,
  async build(f) {
    this.it = []; const D = drawings(), W = 1410, H = 750;
    const sheet = canvas(W, H, (c, w, h) => { const q = c.createLinearGradient(0, 0, w, h); q.addColorStop(0, "#0c4f2d"); q.addColorStop(1, "#073a20"); c.fillStyle = q; c.fillRect(0, 0, w, h); for (let x = 0; x <= w; x += 25) { c.fillStyle = `rgba(190,255,215,${x % 125 === 0 ? 0.2 : 0.07})`; c.fillRect(x - 1, 0, 2, h); } for (let y = 0; y <= h; y += 25) { c.fillStyle = `rgba(190,255,215,${y % 125 === 0 ? 0.2 : 0.07})`; c.fillRect(0, y - 1, w, 2); } }), tex = texture(sheet);
    for (let i = 0; i < 5; i++) { const g = new THREE.Group(), b = slab(sheet, 4.7, { r: 0.05, thick: 0.09, side: 0x0f6b3c, glow: 0.6, coat: 0, rough: 0.95 }), l = lines(D[i], { r: 0.014, color: "#d8ffe7", glow: 1.25 }), n = await f.text3d(PLAN[i], { size: [0.27, 0.27, 0.25, 0.23, 0.185][i], depth: 0.1, color: "#ffffff", glow: 0.4 }); b.position.set(0, 1.62, -0.25); l.position.set(0.45, 1.47, -0.2); l.scale.setScalar(0.9); n.position.set(0, 0.02, 0.42); g.add(b, l, n); g.position.x = STEP * i; g.l = l; g.n = n; f.add(g); this.it.push(g); }
    this.head = await f.heading({ text: "Planned next", side: "l", size: 88, pos: "top", y: 100 });
  },
  update(f, t) {
    const i = Math.min(4, Math.floor((t - 220) / 1.8)), u = t - P(i), go = i === 0 ? 1 : out5(seg(u, 0, 0.5)), x = STEP * (i - 1 + go) + (i === 0 ? mix(-1.4, 0, out5(seg(u, 0, 0.7))) : 0) + 0.14 * (u - 0.9);
    this.it.forEach((g, j) => { const a = P(j); g.l.draw(seg(t, a - 0.1, a + 0.95)); g.rotation.y = 0.14 - 0.2 * seg(t, a - 0.1, a + 1.8); show(g, Math.abs(j - i) <= 1); const k = out5(seg(t, a + 0.02, a + 0.5)); g.n.rotation.x = -1.2 * (1 - k); show(g.n, t >= a); });
    cam(f, t, { pos: [[0, [x - 0.3, 1.15 + 0.05 * u, 6.35 - 0.14 * u]]], look: [[0, [x + 0.02, 1.25, 0]]], ap: [[0, 0.03]], focus: [[0, [x, 1.2, 0]]], drift: 0.006 });
    f.light({ ...FIN, key: 0.9, keyPos: [-3, 6, 6], sweep: (u / 1.8) * 0.7 + 0.15 }); this.head.show(seg(t, 220, 220.6), seg(t, 228.6, 229));
  },
  cues: [0, 1, 2, 3, 4].map((i) => ({ at: P(i), sfx: "whoosh", gain: 0.5, pan: 0.2 })).concat([0, 1, 2, 3, 4].map((i) => ({ at: P(i) + 0.3, sfx: "tick", gain: 0.5 }))),
});

/* ---------------- 229 everything gathers: a whirl of all the cards becomes one deck, the deck turns on its edge and is a line of light */
const ALL = ["leaderboard-row-1", "post-walk", "badge-1", "compare", "challenge-1", "post-read", "weekly-bars", "suggested-task-1", "comment-2", "ballot-option-1", "activity-grid", "badge-2", "weekly-summary", "category-leader-4", "post-video", "challenge-2", "leaderboard-row-2", "suggested-task-6", "post-yoga", "season-awards-list", "badge-3"];
/* four of them stay in the sharp plane until the collapse: [card, width, place, tilt]; the last one is the face of the deck */
const HERO = [["post-workout", 1.02, [-1.72, 0.05], 0.05], ["rank-card-first", 1.75, [1.2, 0.66], -0.04], ["comment-1", 1.7, [1.2, -0.68], 0.05], ["category-leader-1", 1.2, [-0.42, 0.0], -0.03]];
const DW = 1.9, DH = DW * 345 / 444;
film({ id: "c-gather", at: 229, end: 231.5,
  async build(f) {
    this.g = new THREE.Group(); f.add(this.g); this.c = []; const put = async (n, width) => { const p = await pic(CARD(n)), ar = p.width / p.height, w = width || (ar > 1.6 ? 1.9 : ar < 0.7 ? 1.0 : 1.25), s = slab(p, w, { r: 0.07, thick: 0.06, coat: 0.15, rough: 0.5 }); this.g.add(s); this.c.push(s); return s; };
    for (const n of ALL) await put(n); for (const h of HERO) (await put(h[0], h[1])).hero = h;
    this.line = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff })); f.add(this.line); f.dust(1.2, { at: [0, 1.5, 1] });
  },
  update(f, t) {
    const turn = io(seg(t, 230.72, 231.14)), N = this.c.length, u = t - 229; this.g.position.set(0, 1.5, 0); this.g.rotation.set(-PI / 2 * turn, 0, 0); this.g.scale.set(1, mix(1, 0.5, turn), mix(1, 0.05, turn));
    this.c.forEach((s, i) => {
      const zd = (i - N + 1) * 0.03; let k, p, q;
      if (s.hero) { const j = i - ALL.length, b = u * 0.16; k = inC(seg(t, 229.75 + 0.08 * j, 230.42 + 0.08 * j)); const [x, y] = s.hero[2], sw = 1.3 * k; p = [x * Math.cos(b + sw) - y * Math.sin(b + sw), x * Math.sin(b + sw) * 0.8 + y * Math.cos(b + sw), 0.3 + 0.02 * j]; q = [0.05 * Math.sin(u + j), -0.14 * Math.sign(x) + 0.12 * u, s.hero[3]]; }
      else { const d = 0.45 * hash(i + 0.5); k = inC(seg(t, 229.1 + d * 0.4, 230.2 + d * 0.8)); const a = (i / ALL.length) * PI * 2 * 2 + hash(i) * 0.6 + u * 0.8 + 2.4 * k, r = 2.0 + 1.9 * hash(i + 3); p = [Math.cos(a) * r * 1.3, Math.sin(a) * r * 0.8, -3.4 + 2.5 * hash(i + 17)]; q = [(hash(i + 21) - 0.5), (hash(i + 31) - 0.5) * 1.2 + u * 0.3, (hash(i + 41) - 0.5) * 0.8]; }
      const kk = k ** 3; place(s, [p[0] * (1 - k), p[1] * (1 - k), mix(p[2], zd, k)], q.map((v) => v * (1 - k))); s.scale.x = mix(1, DW / s.w, kk); s.scale.y = mix(1, DH / s.h, kk); show(s, turn < 0.985);
    });
    cam(f, t, { pos: [[229, [0.5, 1.35, 5.6]], [230.7, [0.15, 1.7, 5.3], ios], [231.14, [0, 1.5, 4.9], ios], [231.5, [0, 1.5, 4.8], lin]], look: [[229, [0, 1.5, 0]]], roll: [[229, -0.05], [230.8, 0.02], [231.14, 0]], ap: [[229, 0.06], [231, 0.03]], focus: [[229, [0, 1.5, 0.3]], [230.6, [0, 1.5, 0.02]]], drift: 0 });
    const on = seg(t, 231.07, 231.15), gone = seg(t, 231.16, 231.48); show(this.line, on > 0); place(this.line, [0, 1.5, 0.3], [0, 0, 0], [1.96 * (1 - 0.15 * gone), mix(0.04, 0.011, out(on)), 0.01]); this.line.material.color.setScalar(mix(0.6, 2.2, on) * mix(1, 0.75, gone));
    f.light({ ...FIN, key: key(t, [[229, 1.15], [230.7, 1.2], [231.15, 0.1]]), master: key(t, [[229, 1], [230.75, 1.05], [231.16, 0.16], [231.5, 0.12]]), keyPos: [-4, 6, 6], sweep: seg(t, 229, 231.2), bloom: mix(0.055, 0.22, on), glows: [{ pos: [0, 0.8, 0.4], r: 1.6, color: "#dfffe9", k: 0.5 * on }] });
  },
  cues: [{ at: 229, sfx: "swell", gain: 0.9, dur: 2.2 }, { at: 230.95, sfx: "whoosh", gain: 0.5 }],
});

/* ---------------- 231.5 the end card: a white wall in window light */
const SHOWN = ["Suggested tasks", "Invite link", "Photo and video proof", "Reactions and comments", "Stories", "Standings", "Compare two people", "Activity and badges", "Weekly challenges", "Voided posts", "Penalty vote", "Weekly summary", "Seasons"];
film({ id: "c-end", at: 231.5, end: 240,
  async build(f) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 20), new THREE.MeshStandardMaterial({ color: 0xfaf9f5, roughness: 0.95 })); wall.position.set(0, 1.5, -0.42); wall.receiveShadow = true; f.add(wall); this.wall = wall;
    // the window: bars between the light and the wall, outside the picture
    this.win = new THREE.Group(); const dark = new THREE.MeshBasicMaterial({ color: 0x000000 }); for (const [x, y, w, h] of [[-5.7, 0, 6, 14], [5.75, 0, 6, 14], [0, 3.7, 14, 4], [0.2, 0, 0.16, 9], [0, 0.62, 9, 0.14]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), dark); m.position.set(x, y, 0); m.castShadow = true; m.material.side = THREE.DoubleSide; this.win.add(m); } f.add(this.win);
    this.p = strip(printed([{ logo: 1, h: 128, logoSize: 92 }, { rule: "dash", h: 30 }, { gap: 6 }, ...SHOWN.map((l) => ({ l, size: 68, weight: 640, h: 82, tick: 1, stretch: 0.85 })), { gap: 6 }, { rule: "dash", h: 30 }, { code: 1, h: 112 }], { W: 960, pad: 54, top: 44, bottom: 34 }), 1.6, { glow: 0.3, rows: 220 });
    f.add(this.p);
    this.logo = await f.logo({ size: 0.9, depth: 0.2, word: false, ink: "#f7fff9", material: new THREE.MeshPhysicalMaterial({ color: "#0b9340", roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.35, emissive: "#0b9340", emissiveIntensity: 0.1 }) }); f.add(this.logo);
    const matt = () => new THREE.MeshPhysicalMaterial({ color: "#020604", roughness: 0.8, clearcoat: 0, specularIntensity: 0.35 });
    this.name = await f.text3d("Receipts", { size: 0.385, depth: 0.14, align: "l", material: matt() }); f.add(this.name);
    this.line = await f.text3d("Weekly goals with photo proof", { size: 0.116, depth: 0.03, align: "l", material: matt() }); f.add(this.line);
  },
  update(f, t) {
    const u = seg(t, 231.5, 234.9), n = 16, k = (Math.floor(u * n) + ios(seg((u * n) % 1, 0, 0.6))) / n, L = this.p.L, e = seg(t, 231.5, 240), off = io(seg(t, 234.9, 235.6)); // printed from below the frame, then it comes free: its lower end moves into the picture
    this.p.set({ len: mix(0.42, L, k), curl: -0.55, hook: 0.34, belly: -0.035, lean: 0.0, sway: 0.015 * Math.sin(t * 0.9) }); place(this.p, [1.35, mix(-0.02, 0.27, off), 0.02]);
    const q = out5(seg(t, 231.5, 232.1));
    place(this.logo, [-1.8, 1.94, mix(0.5, -0.12, q)], [0, mix(-0.5, 0, q), 0]); place(this.name, [-2.2, 1.0, mix(0.4, -0.2, q)]); place(this.line, [-2.25, 0.66, -0.34]);
    cam(f, t, { pos: [[231.5, [0.35, 1.42, 5.25]], [240, [-0.45, 1.62, 5.5], ios]], look: [[231.5, [0.04, 1.5, -0.1]], [240, [-0.02, 1.5, -0.1], ios]], ap: [[231, 0.03]], drift: 0.006 });
    const kp = key(t, [[231.5, [-4.4, 4.0, 5.2]], [240, [-3.2, 5.0, 5.2], lin]]), d = Math.hypot(...kp); place(this.win, [kp[0] / d * 6 - 0.1, 1.5 + kp[1] / d * 6, kp[2] / d * 6]); this.win.lookAt(0, 1.5, 0);
    f.light({ mood: "resolve", key: 1.75, fill: 0.8, keyPos: kp, sweep: 0.2 + 0.6 * e, soft: 0.13, extent: 4, floor: 0, vignette: 0.16, bloom: 0.03 });
  },
  cues: [{ at: 231.5, sfx: "impact", gain: 1 }, { at: 231.6, sfx: "print", gain: 0.6, pan: 0.3, dur: 3.2 }, { at: 234.9, sfx: "paper", gain: 0.4, pan: 0.3 }],
});
export default scenes.sort((a, b) => a.at - b.at);
