// 55 to 147 s: photo flight, home, post, reactions, stories, standings, compare, profile, challenges.
// Every position is a pure function of t. Helpers first, then the nine scenes in the order of the film.
import * as THREE from "three";
import { drawText } from "/film/engine/type.js";

/* ------------------------------------------------------------------ helpers */
const PI = Math.PI, V = (a) => new THREE.Vector3(...a);
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x), seg = (t, a, b) => sat((t - a) / (b - a)), mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k), inOut = (k) => k * k * k * (k * (6 * k - 15) + 10), out3 = (k) => 1 - (1 - k) ** 3, out5 = (k) => 1 - (1 - k) ** 5;
const in5 = (k) => k ** 5, in3 = (k) => k ** 3, in2 = (k) => k * k, outExpo = (k) => (k >= 1 ? 1 : 1 - 2 ** (-10 * k));
const S = (t, a, b) => inOut(seg(t, a, b)), O = (t, a, b) => out5(seg(t, a, b));
/* a landing: falls fast, arrives exactly at b with a small settle after it */
const settle = (t, at, f = 5, d = 7) => (t < at ? 0 : Math.exp(-d * (t - at)) * Math.sin(2 * PI * f * (t - at)));
const H = 1 / 120; // cuts inside a scene lie half a frame early: the open shutter never spans a cut
const hit = (t, at, d = 4) => (t < at ? 0 : Math.exp(-d * (t - at)));
const rnd = (n) => { let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
const mixv = (a, b, k) => a.map((x, i) => mix(x, b[i], k));

/* smooth path through keys [{t, <field>: number | [..]}]: cubic Hermite with time based tangents, at rest at both ends unless drift is given */
function path(t, keys, field) {
  const ks = keys.filter((k) => k[field] !== undefined); if (!ks.length) return undefined;
  const arr = Array.isArray(ks[0][field]), val = (k) => (arr ? k[field] : [k[field]]), n = ks.length;
  let r;
  if (n === 1 || t <= ks[0].t) r = val(ks[0]).slice();
  else if (t >= ks[n - 1].t) r = val(ks[n - 1]).slice();
  else {
    let i = 0; while (i < n - 2 && t > ks[i + 1].t) i++;
    const a = ks[i], b = ks[i + 1], h = b.t - a.t, u = (t - a.t) / h, A = val(a), B = val(b);
    const tan = (j, c) => (j <= 0 || j >= n - 1 || ks[j].stop ? 0 : (val(ks[j + 1])[c] - val(ks[j - 1])[c]) / (ks[j + 1].t - ks[j - 1].t));
    const u2 = u * u, u3 = u2 * u;
    r = A.map((p, c) => (2 * u3 - 3 * u2 + 1) * p + (u3 - 2 * u2 + u) * h * tan(i, c) + (-2 * u3 + 3 * u2) * B[c] + (u3 - u2) * h * tan(i + 1, c));
  }
  return arr ? r : r[0];
}
/* a hit on the floor: the chips jump off their columns, one after the other away from column c */
const hop = (t, at, c, h = 0.2) => NOW.map((_, i) => { const u = (t - at - 0.035 * Math.abs(i - c)) / 0.36, a = h * Math.exp(-0.16 * Math.abs(i - c)); return u <= 0 ? 0 : u < 1 ? a * 4 * u * (1 - u) : u < 1.5 ? a * 0.22 * 4 * ((u - 1) / 0.5) * (1 - (u - 1) / 0.5) : 0; });
const plus2 = (a, b) => a.map((x, i) => x + b[i]);
/* camera from keys; a slow constant drift is added so that nothing ever stands still */
function camera(f, t, keys, o = {}) {
  const pos = path(t, keys, "pos"), look = path(t, keys, "look"), fov = path(t, keys, "fov") ?? 28, focus = o.focus ?? path(t, keys, "focus") ?? look;
  const d = o.drift ?? 0.02, p = [pos[0] + d * Math.sin(t * 0.9), pos[1] + d * 0.6 * Math.sin(t * 0.7 + 1), pos[2] + d * 0.5 * Math.cos(t * 0.6)];
  for (const [at, a] of o.shake || []) { const k = a * hit(t, at, 9); p[1] += k * Math.sin(62 * (t - at)); look[1] += 0.5 * k * Math.sin(55 * (t - at) + 1); p[0] += 0.5 * k * Math.sin(47 * (t - at)); }
  const dir = V(look).sub(V(p)).normalize(), dist = Array.isArray(focus) ? Math.max(0.1, V(focus).sub(V(p)).dot(dir)) : focus; // the distance along the axis of the lens
  f.cam({ pos: p, look, fov, focus: dist, aperture: (path(t, keys, "ap") ?? 0.02) * 0.32, roll: path(t, keys, "roll") ?? 0 });
  return { pos: p, look };
}

const WARM = { mood: "later", bg: ["#150b09", "#8a5020"], floorColor: "#3a2110", rim: 1.2, poolK: 2.1, vignette: 0.5 }, BLUE = { mood: "rank", bg: ["#040816", "#1a3680"], floorColor: "#0b1a44", rim: 1.2, poolK: 2.1, vignette: 0.5 };

const PLUM = { ...WARM, bg: ["#0f0611", "#5d2a63"], floorColor: "#2a1030" }, INDIGO = { ...BLUE, bg: ["#060717", "#2c2d86"], floorColor: "#101246" }, NIGHT = { ...BLUE, bg: ["#02040d", "#122a6b"], floorColor: "#070f2c", poolK: 2.6 }, AZURE = { ...BLUE, bg: ["#03101f", "#17539a"], floorColor: "#082345" };

const roundRect = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
const FONT = "Archivo, 'Archivo Variable', Helvetica, Arial, sans-serif";
function canvas(w, h, draw) { const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); const g = c.getContext("2d"); draw(g, c.width, c.height); return c; }
function texture(c) { const t = c.isTexture ? c : new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; }
const loadImage = (url) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("no picture " + url)); i.src = url; });
const CARDS = "/ad/cards/", SCREENS = "/ad/film3d/screens/";
const card = (n) => loadImage(CARDS + n + ".png");

function roundShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2; r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, PI / 2, PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, PI, PI * 1.5); return s;
}
function flatUV(geo, w, h) { const p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5); uv.needsUpdate = true; return geo; }
/* the face of a card or screen: mostly its own light, so that it stays crisp and white in every room */
function faceMaterial(tex, glow = 0.86) {
  return new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: glow, color: new THREE.Color(0.16, 0.16, 0.16), roughness: 0.42, metalness: 0 });
}
/* a thick rounded card; face = canvas, image or texture */
function slab(face, w, h, o = {}) {
  const g = new THREE.Group(), th = o.thick ?? 0.04, r = o.r ?? 0.05, b = Math.min(th * 0.3, 0.015);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(roundShape(w - 2 * b, h - 2 * b, Math.max(0.001, r - b)), { depth: th - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 10 }),
    o.material || new THREE.MeshPhysicalMaterial({ color: o.side ?? 0xe9edf2, roughness: 0.35, metalness: o.metal ?? 0, clearcoat: 0.4 }));
  body.position.z = -th + b; body.castShadow = body.receiveShadow = true; g.add(body);
  if (face) {
    const tex = face.isTexture ? face : face.tagName === "CANVAS" ? texture(face) : texture(canvas(face.width, face.height, (c, W, H) => { c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.drawImage(face, 0, 0); }));
    const m = new THREE.Mesh(flatUV(new THREE.ShapeGeometry(roundShape(w - b, h - b, r - b / 2), 10), w, h), faceMaterial(tex, o.glow)); m.position.z = 0.0015; m.receiveShadow = !!o.shade; g.add(m); g.face = m;
  }
  g.body = body; g.size = [w, h]; return g;
}

/* ------------------------------------------------------------------ the people: the app's own avatars (avatarSVG in the app) */
const AV = ["#4bc8ff", "#33e6a0", "#ff5d6c", "#ffd36b", "#a78bd8", "#ff9f57", "#5b9bff", "#3ee0c8", "#ff6ec7", "#7cff6e", "#ffae42", "#6e8bff"];
const WHO = { Ollie: [214, 6], Mollie: [57, 8], Mom: [133, 4], Dad: [121, 5], Grandma: [301, 3], Tracy: [19, 7], Joe: [107, 11], Matthew: [142, 2], Nick: [166, 1], Keilah: [248, 9], Maddy: [100, 10], Zach: [114, 0], Olivia: [510, 4] };
function avatarSVG(seed, ci) {
  let a = seed >>> 0; const r = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const c = AV[ci], motif = Math.floor(r() * 6), spin = Math.floor(r() * 8) * 45; let g = "";
  if (motif === 0) { const n = 3 + Math.floor(r() * 3), w = 58 / (n * 1.7), gap = w * 0.7, x0 = 50 - (n * w + (n - 1) * gap) / 2; for (let i = 0; i < n; i++) { const h = 12 + Math.floor(r() * 42); g += `<rect x="${x0 + i * (w + gap)}" y="${72 - h}" width="${w}" height="${h}" rx="${w / 2}" fill="${c}"/>`; } }
  else if (motif === 1) for (let i = 0; i < 3; i++) { const q = 10 + i * 9, d = r() < 0.5 ? "" : ` stroke-dasharray="${(q * 1.5).toFixed(0)} ${(q * 0.8).toFixed(0)}"`; g += `<circle cx="50" cy="50" r="${q}" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round"${d}/>`; }
  else if (motif === 2) for (let i = 0; i < 3; i++) { const y = 33 + i * 13; g += `<polyline points="30,${y + 11} 50,${y} 70,${y + 11}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`; }
  else if (motif === 3) { const q = r() * 6.28; g += `<circle cx="50" cy="50" r="27" fill="none" stroke="${c}" stroke-width="3"/><circle cx="50" cy="50" r="6" fill="${c}"/><circle cx="${50 + Math.cos(q) * 27}" cy="${50 + Math.sin(q) * 27}" r="7" fill="${c}"/>`; }
  else if (motif === 4) { for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) g += r() < 0.5 ? `<circle cx="${29 + x * 14}" cy="${29 + y * 14}" r="4.4" fill="${c}"/>` : `<circle cx="${29 + x * 14}" cy="${29 + y * 14}" r="2.8" fill="none" stroke="${c}" stroke-width="1.6"/>`; }
  else g += `<path d="M50 23 L75 66 L25 66 Z" fill="none" stroke="${c}" stroke-width="4.5" stroke-linejoin="round"/><path d="M50 40 L63 63 L37 63 Z" fill="${c}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="320" height="320"><circle cx="50" cy="50" r="48" fill="#fff"/><circle cx="50" cy="50" r="48" fill="${c}" fill-opacity="0.16"/><circle cx="50" cy="50" r="48" fill="none" stroke="${c}" stroke-opacity="0.6" stroke-width="2"/><g transform="rotate(${spin} 50 50)">${g}</g></svg>`;
}
const faces = {}; let facesReady;
const loadFaces = () => (facesReady ||= Promise.all(Object.entries(WHO).map(async ([n, [s, c]]) => { faces[n] = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(avatarSVG(s, c))); })));

/* points of the five past weeks and of this one (the demo's own data; the order is the order of the thirteen columns) */
const ORDER = ["Matthew", "Grandma", "Ollie", "Keilah", "Maddy", "Dad", "Mom", "Olivia", "Tracy", "Mollie", "Nick", "Zach", "Joe"];
const NOW = [21, 18, 16, 15, 10, 8, 8, 8, 8, 6, 6, 6, 0];
const WEEKS = [
  { Mom: 122, Tracy: 109, Grandma: 99, Keilah: 90, Matthew: 85, Maddy: 67, Olivia: 63, Mollie: 53, Joe: 48, Ollie: 36, Nick: 27, Dad: 14, Zach: 12 },
  { Mollie: 74, Grandma: 69, Mom: 67, Keilah: 66, Zach: 63, Olivia: 60, Matthew: 56, Tracy: 55, Dad: 49, Maddy: 35, Ollie: 32, Nick: 15, Joe: 14 },
  { Grandma: 72, Olivia: 66, Ollie: 63, Maddy: 60, Mollie: 56, Matthew: 53, Tracy: 52, Joe: 30, Nick: 30, Mom: 20, Zach: 18, Dad: 16, Keilah: 8 },
  { Mom: 121, Olivia: 112, Ollie: 74, Keilah: 66, Matthew: 63, Tracy: 63, Grandma: 62, Joe: 61, Mollie: 55, Maddy: 38, Zach: 23, Nick: 21, Dad: 18 },
  { Maddy: 110, Mom: 108, Olivia: 84, Ollie: 84, Keilah: 79, Mollie: 79, Tracy: 79, Zach: 77, Grandma: 70, Joe: 49, Matthew: 30, Dad: 20, Nick: 6 }];
const BOARDS = [
  [["Ollie", 31, 3], ["Matthew", 21, 2], ["Grandma", 18, 2], ["Keilah", 15, 1], ["Maddy", 10, 1], ["Dad", 8, 1], ["Mom", 8, 1], ["Olivia", 8, 1], ["Tracy", 8, 1], ["Mollie", 6, 1], ["Nick", 6, 1], ["Zach", 6, 1], ["Joe", 0, 0]],
  [["Maddy", 110, 7], ["Mom", 108, 9], ["Olivia", 84, 6], ["Ollie", 84, 8], ["Keilah", 79, 6], ["Mollie", 79, 7], ["Tracy", 79, 8], ["Zach", 77, 8], ["Grandma", 70, 7], ["Joe", 49, 4], ["Matthew", 30, 2], ["Dad", 20, 3], ["Nick", 6, 1]],
  [["Mom", 446, 37], ["Olivia", 393, 32], ["Grandma", 390, 38], ["Tracy", 366, 34], ["Keilah", 324, 25], ["Mollie", 323, 30], ["Ollie", 320, 28], ["Maddy", 320, 22], ["Matthew", 308, 22], ["Joe", 202, 15], ["Zach", 199, 20], ["Dad", 125, 15], ["Nick", 105, 10]]];

/* ------------------------------------------------------------------ 55 to 59.5: five weeks of photos, flown through */
const FLIGHT = ["photos/S08.jpg", "photos/S05.jpg", "photos/S06.jpg", "photos/S18.jpg", "photos/S09.jpg", "photos/S27.jpg", "photos/S17.jpg", "photos/S15.jpg", "photos/S10.jpg", "photos/S07.jpg", "photos/S13.jpg", "photos/S01.jpg"];
/* distance flown: slow on the beat (a week is read), fast between, at rest at 59.5. A table, so it is a pure function of t */
const FLY = (() => { const n = 900, a = [0]; for (let i = 1; i <= n; i++) { const x = (i / n) * 4.5; const pulse = 1 - 0.62 * Math.cos(2 * PI * (x - 0.28)); a.push(a[i - 1] + pulse * (1 - smooth(seg(x, 3.75, 4.5)))); } return a.map((x) => x / a[n]); })();
const flown = (t) => { const x = seg(t, 55, 59.5) * 900, i = Math.min(899, Math.floor(x)); return mix(FLY[i], FLY[i + 1], x - i); };
const FLY_LEN = 40, LAND = 3.42, FAR = -20; // the camera ends LAND in front of the phone; the room is 26 deep each way, so the phone stands at z = FAR
const flyZ = (t) => LAND + FLY_LEN * (1 - flown(t));
const flyY = (z) => 0.8 + 4.2 * smooth(seg(z, 4, 24));
async function photoTexture(url, w, h, zoom = 1) { const im = await loadImage(url); return texture(canvas(w, h, (c, W, H) => { const k = Math.max(W / im.width, H / im.height) * zoom; c.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k); })); }

const flight = {
  id: "flight", at: 55, end: 59.5,
  async build(f) {
    this.root = new THREE.Group(); this.root.position.z = FAR; f.add(this.root); const add = (o) => this.root.add(o);
    this.phone = await f.phone({ screen: "home" }); add(this.phone); this.phone.position.y = 0.79;
    const tex = []; for (const u of FLIGHT) tex.push(await photoTexture("/" + u, 768, 1024));
    this.photos = [];
    for (let i = 0; i < 46; i++) {
      const z = LAND + FLY_LEN - 3.5 - i * 0.86; if (z < 6) break;
      const near = seg(z, 18, 6), side = i % 2 ? 1 : -1, w = 1.55 + rnd(i) * 0.55, wide = [0, 1, 2, 3, 4].some((k) => { const d = z - (flyZ(55 + k + 0.3) - 4.6); return d > -0.6 && d < 5; }), r = wide ? 2.75 + rnd(i + 90) * 0.7 : 1.9 + rnd(i + 90) * 1.3;
      let a = mix(-0.8, 1.0, rnd(i * 7 + 3)); if (wide) a = (i >> 1) % 2 && z > 12 ? -0.12 - 0.3 * rnd(i) : 0.6 + 0.45 * rnd(i); // nothing between the lens and the name of the week
      const ang = side > 0 ? a : PI - a, up = mix(1, 0.75, near);
      const m = slab(tex[i % tex.length], w, w * 1.333, { thick: 0.05, r: 0.09, side: 0xf4f1ec, glow: 0.8 });
      m.position.set(Math.cos(ang) * r * 1.25, flyY(z) + Math.sin(ang) * r * up, z);
      m.rotation.set((rnd(i + 5) - 0.5) * 0.25, -side * (0.28 + rnd(i + 31) * 0.4), (rnd(i + 17) - 0.5) * 0.22);
      m.userData = { i, ry: m.rotation.y, rz: m.rotation.z, y: m.position.y }; add(m); this.photos.push(m);
    }
    this.weeks = [];
    for (let k = 0; k < 5; k++) {
      const g = new THREE.Group(), a = await f.text3d("Week " + (k + 1), { size: 0.8, depth: 0.16, color: "#ffffff", glow: 0.3 }); g.add(a);
      const z = flyZ(55 + k + 0.3) - (k === 4 ? 4.6 : 4.9); g.position.set(0, flyY(z) + (k === 4 ? 0.82 : -0.84), z); add(g); this.weeks.push(g);
    }
    this.bars = await f.bars({ values: NOW }); this.bars.position.z = -7; add(this.bars);
    f.dust?.(0.7);
  },
  update(f, t) {
    const z = flyZ(t), y = flyY(z), ahead = Math.max(0, z - 9), k = seg(t, 58.2, 59.5);
    for (const m of this.photos) { const u = m.userData; m.rotation.y = u.ry + 0.06 * Math.sin(t * 1.7 + u.i); m.rotation.z = u.rz + 0.04 * Math.sin(t * 1.3 + u.i * 2); m.visible = m.position.z < z + 0.5; }
    this.weeks.forEach((g, i) => { g.visible = t > 55 + i - 0.9 && g.position.z < z - 0.2; g.rotation.x = -0.05; });
    // the columns behind the phone take the points of each week in turn and end on this week's
    const w = Math.min(5, Math.max(0, t - 55.0)), a = Math.min(4, Math.floor(w)), kk = out5(seg(w - a, 0, 0.55)), val = (n) => ORDER.map((p) => WEEKS[n][p] * 0.19);
    const from = a ? val(a - 1) : ORDER.map(() => 0); let v = from.map((x, i) => mix(x, val(a)[i], kk)); const last = O(t, 58.9, 59.5); v = v.map((x, i) => mix(x, NOW[i], last)); this.bars.set(v);
    const lookZ = mix(z - 8, 0, smooth(seg(z, 12, 4))), lookY = mix(flyY(Math.max(0, z - 8)), 0.8, smooth(seg(z, 12, 4)));
    f.cam({ pos: [0.5 * Math.sin((z - LAND) * 0.16) * smooth(seg(z, 4, 12)), y, z + FAR], look: [0, lookY, lookZ + FAR], fov: mix(46, 28, smooth(seg(z, 20, LAND))), focus: mix(6, z, smooth(seg(z, 16, 6))), aperture: 0.014, roll: 0.05 * Math.sin((z - LAND) * 0.11) * smooth(seg(z, 4, 14)) });
    f.light({ ...WARM, key: 1, sweep: seg(t, 55, 59.5), exposure: 1 });
  },
  cues: [
    ...[0, 1, 2, 3, 4].map((k) => ({ at: 55 + k, sfx: "impact", gain: k === 0 ? 0.6 : 0.42, pan: 0 })),
    ...[0.62, 1.62, 2.62, 3.5].map((k, i) => ({ at: 55 + k, sfx: "whoosh", gain: 0.55, pan: i % 2 ? 0.5 : -0.5 })),
    ...Array.from({ length: 13 }, (_, i) => ({ at: 55.25 + i * 0.25, sfx: "shutter", gain: 0.16 + 0.1 * rnd(i), pan: (i % 2 ? 1 : -1) * 0.6 })),
    { at: 59.5, sfx: "land", gain: 0.8, pan: 0 }],
};

/* ------------------------------------------------------------------ faces drawn at film size (the app's layout, words and colours; the 3x captures are too soft for a macro) */
const INK = "#0b1220", INK2 = "#465066", INK3 = "#5b667c", LINE = "#e3e7ee", GREEN = "#0a7332", SOFT = "#eaeef4";
/* a pen in CSS px on a canvas of k px per CSS px. num = the app's slanted, slightly narrow number style */
function pen(c, k) {
  const txt = (s, x, y, o = {}) => {
    c.save(); c.scale(k, k); c.font = `${o.italic ? "italic " : ""}${o.weight || 500} ${o.size || 14}px ${FONT}`; if ("fontStretch" in c) c.fontStretch = o.stretch || "normal"; if ("letterSpacing" in c) c.letterSpacing = (o.track || 0) * (o.size || 14) + "px";
    c.fillStyle = o.color || INK; c.textBaseline = "alphabetic"; const w = c.measureText(s).width; c.fillText(s, o.right ? x - w : o.center ? x - w / 2 : x, y); c.restore(); return w;
  };
  return { txt, num: (s, x, y, size, o = {}) => { c.save(); c.fillStyle = o.color || INK; const w = drawText(c, s, x * k, y * k, size * k, { weight: 800, stretch: 0.8, align: o.right ? "r" : o.center ? "c" : "l" }); c.restore(); return w / k; }, row: (parts, x, y, size, o = {}) => parts.reduce((p, [s, q]) => p + txt(s, p, y, { size, ...o, ...q }), x),
    rect: (x, y, w, h, r, color) => { c.save(); c.scale(k, k); c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); c.restore(); }, img: (im, x, y, w, h) => c.drawImage(im, x * k, y * k, w * k, h * k) };
}
const face = (w, h, k, draw, bg = "#fff") => canvas(w * k, h * k, (c) => { c.fillStyle = bg; c.fillRect(0, 0, w * k, h * k); draw(pen(c, k), c, k); });
const rankFace = (rank, pts, line, foot) => face(358, 161, 8, (p) => {
  p.txt("Week 51", 17.3, 29.3, { size: 12.8, color: INK3 }); const w = p.txt("left", 341, 29.3, { size: 12.8, color: INK3, right: true }); p.txt("6d 14h ", 341 - w - 1, 29.3, { size: 12.8, color: INK3, weight: 600, right: true });
  p.num("#" + rank, 18, 85, 47); const x = 90 + p.num(String(pts), 90, 85, 47); p.txt("pts", x + 8, 85, { size: 17, color: INK2, weight: 500 });
  p.row(line, 17.3, 117, 16.5); p.txt(foot, 17.3, 139.3, { size: 12.8, color: INK3 });
});

/* ------------------------------------------------------------------ 59.5 to 70: home */
const home = {
  id: "home", at: 59.5, end: 70,
  async build(f) {
    this.phone = await f.phone({ screen: "home" }); this.phone.position.y = 0.79; f.add(this.phone);
    this.bars = await f.bars({ values: NOW }); f.add(this.bars);
    this.card = slab(rankFace(3, 16, [["5", { weight: 600 }], [" pts behind Matthew", {}]], "2 posts this week · 12-day streak"), 2.6, 2.6 * 161 / 358, { thick: 0.07, r: 0.15 }); f.add(this.card);
    this.three = new THREE.Group(); this.three.add(await f.text3d("#3", { size: 2.35, depth: 0.6, color: "#ffffff", glow: 0.12 })); f.add(this.three);
    this.head = await f.heading({ text: "Where you stand", sub: "Rank, points, time left and streak", side: "l", width: 660 });
  },
  update(f, t) {
    const A = t < 62.5 - H, B = !A && t < 67 - H, C = t >= 67 - H;
    this.phone.visible = !C; this.card.visible = t > 61.6 && !C; this.three.visible = C; this.bars.visible = true;
    this.head.show(S(t, 59.8, 60.6), S(t, 61.35, 61.7)); this.bars.set(NOW);
    if (A || B) this.bars.position.set(6.7 * O(t, 59.5, 60.5), 0, -7); else this.bars.set(NOW, { lift: hop(t, 67, OUR, 0.2) });
    if (A) {
      const k = O(t, 61.7, 62.5); this.card.visible = t > 61.7; this.card.position.set(0, mix(1.16, 1.0, k), mix(0.06, 1.1, k)); this.card.scale.setScalar(mix(0.255, 0.4, k)); this.card.rotation.set(0, 0.2 * k, 0);
      camera(f, t, [{ t: 59.5, pos: [0, 0.8, LAND], look: [0, 0.8, 0], ap: 0.03 }, { t: 61.2, pos: [-1.1, 0.9, 2.75], look: [-0.42, 0.82, 0], ap: 0.06 }, { t: 62.5, pos: [-0.35, 1.12, 2.35], look: [0.02, 1.0, 0.3], ap: 0.05 }], { drift: 0, focus: t > 61.7 ? [0, this.card.position.y, this.card.position.z + 0.02] : undefined });
      f.light({ ...WARM, key: 1, sweep: seg(t, 59, 63) });
    }
    if (B) {
      this.card.position.set(0, 1.2, 1.2); this.card.scale.setScalar(1); this.card.rotation.set(-0.12, 0, 0);
      // rank, points behind, time left, streak: the focus follows what the presenter says
      const at = (x, y) => [x, 1.2 + y, 1.2 + y * 0.12];
      camera(f, t, [
        { t: 62.5, pos: [1.35, 1.5, 2.45], look: at(0.8, 0.3), focus: at(1.0, 0.36), fov: 30, ap: 0.08, roll: 0.04 },
        { t: 63.2, pos: [-0.9, 1.05, 2.95], look: at(-0.62, 0.1), focus: at(-0.8, 0.1), fov: 30, ap: 0.07, roll: 0.03 },
        { t: 65.0, pos: [-1.25, 0.75, 2.75], look: at(-0.5, -0.16), focus: at(-0.7, -0.22), fov: 30, ap: 0.07, roll: 0 },
        { t: 67, pos: [0.15, 0.62, 2.7], look: at(-0.42, -0.26), focus: at(-0.3, -0.4), fov: 30, ap: 0.07, roll: -0.04 }]);
      f.light({ ...WARM, key: 1, sweep: seg(t, 62.5, 67), exposure: 1 });
    }
    if (C) {
      this.bars.position.set(0, 0, 0); const k = hit(t, 67, 5);
      const l = in2(seg(t, 66.8, 67)); this.three.position.set(1.3, 1.74, -1.7); this.three.rotation.y = 0.1; this.bars.glow?.(2, 0.4 + 0.5 * k);
      camera(f, t, [{ t: 67, pos: [-4.6, 1.0, 7.2], look: [-1.45, 1.72, 0], focus: [-3.2, 1.2, 0], fov: 31, ap: 0.04 }, { t: 70, pos: [-0.9, 1.5, 8.1], look: [-0.75, 1.8, 0], focus: [-3.2, 1.2, 0], fov: 31, ap: 0.03 }], { shake: [[67, 0.05]] });
      f.light({ ...BLUE, key: 1 + k * 0.6, sweep: seg(t, 67, 70), exposure: 1 });
    }
  },
  cues: [{ at: 61.7, sfx: "lift", gain: 0.5, pan: 0.2 }, { at: 62.5, sfx: "glide", gain: 0.45, pan: -0.3 }, { at: 64.5, sfx: "glide", gain: 0.35, pan: 0 }, { at: 66.6, sfx: "whoosh", gain: 0.4, pan: 0 }, { at: 67, sfx: "number", gain: 0.9, pan: -0.2 }, { at: 67, sfx: "impact", gain: 0.7, pan: 0 }],
};

/* ------------------------------------------------------------------ 70 to 86: the post (the centre of the film) */
const OUR = 2; // our column
const grow = (t) => { const ks = [[80.5, 16], [81.0, 18.6], [81.5, 23.4], [82.0, 31]]; if (t <= 80.5) return 16; if (t >= 82) return 31 + 0.42 * settle(t, 82, 2.2, 6); let i = 0; while (t > ks[i + 1][0]) i++; return mix(ks[i][1], ks[i + 1][1], out3(seg(t, ks[i][0], ks[i + 1][0]))); };
/* a place on the phone's 390x844 screen, in the room */
const SCR = { w: 0.7 };
const onScreen = (phone, x, y, z = 0) => { phone.updateMatrixWorld(true); const p = phone.at(x, y); p.z += z; return phone.localToWorld(p); };
const arr = (v) => [v.x, v.y, v.z];

const post = {
  id: "post", at: 70, end: 86,
  async build(f) {
    this.phone = await f.phone({ screen: "composer-tasks", screens: ["composer-workout", "composer-photo", "composer-ready"] }); f.add(this.phone);
    this.row = slab(await loadImage(SCREENS + "composer-tasks.png").then((im) => canvas(342 * 3, 58 * 3, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 2000, 400); c.drawImage(im, 24 * 3, 631 * 3, 342 * 3, 57 * 3, 0, 0, 342 * 3, 57 * 3); })), 0.62, 0.62 * 58 / 342, { thick: 0.02, r: 0.02 }); f.add(this.row);
    this.pic = slab(await photoTexture("/live/workout.jpg", 1400, 1400), 1, 1, { thick: 0.02, r: 0.05, glow: 0.7, side: 0xffffff }); f.add(this.pic);
    this.plus = new THREE.Group(); this.plus.add(await f.text3d("+15", { size: 0.8, depth: 0.2, color: "#3ddc6b", glow: 0.4 })); f.add(this.plus);
    this.bars = await f.bars({ values: NOW }); f.add(this.bars);
    this.first = new THREE.Group(); this.first.add(await f.text3d("#1", { size: 2.5, depth: 0.65, color: "#ffffff", glow: 0.12 })); f.add(this.first);
    this.more = []; for (const [i, n] of [3, 1, 4, 2].entries()) { const w = 1.5, m = slab(await card("composer-task-" + n), w, w * 63 / 358, { thick: 0.045, r: 0.06 }); f.add(m); this.more.push(m); }
    this.head = await f.heading({ text: "Photo or video proof", sub: "The points count as soon as you post", side: "l", width: 740 });
  },
  update(f, t) {
    const A = t < 73 - H, B = !A && t < 76 - H, C = !A && !B && t < 80 - H, D = t >= 80 - H, p = this.phone;
    this.head.show(S(t, 70.2, 71), S(t, 71.85, 72.2)); p.visible = !D; this.bars.visible = D; this.first.visible = false;
    this.row.visible = A && t > 72; this.pic.visible = B && t < 74.02; this.plus.visible = t > 79.52 && t < 82 && !(t >= 80 && t > 80.52);
    this.more.forEach((m, i) => { m.visible = A; m.position.set([-1.05, -1.75, -0.55, -1.5][i], [1.98, 1.62, 1.3, 1.0][i] + 0.07 * (t - 71.5), [-0.9, -1.7, -2.3, -3.0][i]); m.rotation.set(0, 0.22, 0.02 * Math.sin(t + i)); });
    if (A) {
      p.position.set(0, 0.86, 0); p.rotation.set(-0.16, -0.42, 0.02); p.setScreen("composer-tasks", { next: "composer-workout", mix: 0 }); p.tap(195, 660, seg(t, 72, 72.7));
      const k = O(t, 72.02, 72.6), q = onScreen(p, 195, 660, mix(0.004, 0.11, k)); this.row.position.copy(q); this.row.rotation.copy(p.rotation); this.row.scale.setScalar(mix(0.98, 1.1, k));
      const w = arr(onScreen(p, 195, 640)), m = arr(onScreen(p, 195, 430));
      camera(f, t, [{ t: 70, pos: [0.35, 1.5, 2.75], look: [m[0] - 0.36, m[1] + 0.12, 0], focus: m, ap: 0.04 }, { t: 71.6, pos: [0.2, 0.75, 2.0], look: [w[0] - 0.34, w[1] + 0.2, 0], focus: w, ap: 0.05 }, { t: 73, pos: [0.05, 0.6, 1.45], look: [w[0] - 0.2, w[1] + 0.06, 0], focus: w, ap: 0.06 }]);
      f.light({ ...WARM, key: 1, sweep: seg(t, 70, 73) });
    } else if (B || C) {
      p.position.set(0, 0.06, 0); p.rotation.set(-PI / 2, 0, 0);
      p.setScreen(t < 74 ? "composer-workout" : t < 75 ? "composer-photo" : "composer-ready", {}); p.tap(195, 772, seg(t, 79.5, 80.1));
      if (B) {
        const k = in2(seg(t, 73.0, 74)), c = onScreen(p, 195, 318, 0.004), s = SCR.w * 338 / 390;
        this.pic.position.set(mix(0.12, c.x, k), mix(1.95, c.y + 0.012, k), mix(0.3, c.z, k)); this.pic.rotation.set(-PI / 2 + 0.5 * (1 - k), 0.35 * (1 - k), -0.55 * (1 - k)); this.pic.scale.setScalar(s * mix(1.25, 1, k));
        camera(f, t, [{ t: 73, pos: [0.2, 2.7, 0.75], look: [0.02, 0, -0.1], fov: 27, ap: 0.05, focus: [0, 0.06, -0.2], roll: 0.3 }, { t: 74.1, pos: [0.1, 1.95, 0.62], look: [0, 0, -0.16], fov: 27, ap: 0.05, focus: [0, 0.06, -0.15], roll: 0.14 }, { t: 76, pos: [-0.45, 1.15, 0.95], look: [0, 0, -0.12], fov: 27, ap: 0.05, focus: [0, 0.06, -0.1], roll: -0.06 }]);
        f.light({ ...WARM, key: 1 + 0.8 * hit(t, 74, 6), sweep: seg(t, 73, 76), pool: [0, 0, 0], poolR: 1.15, poolK: 2.6, bg: ["#150b09", "#a5652c"], floorColor: "#6a3d1a" });
      } else {
        const b = arr(onScreen(p, 195, 772)), held = S(t, 77.8, 79.2);
        const r = seg(t, 79.55, 80); this.plus.position.set(b[0], b[1] - 0.08 + 0.17 * out3(seg(t, 79.52, 79.72)) + 0.85 * in5(seg(t, 79.6, 80)), b[2] - 0.05 + 0.5 * in5(seg(t, 79.6, 80))); this.plus.scale.setScalar(mix(0.06, 0.2, out3(seg(t, 79.52, 79.75)))); this.plus.rotation.set(-0.35, 0.2 * (1 - r), 0);
        camera(f, t, [{ t: 76, pos: [-0.75, 0.5, 1.4], look: [b[0] - 0.02, b[1], b[2] - 0.2], focus: [0, b[1], b[2] - 0.1], fov: 28, ap: 0.035 }, { t: 78, pos: [0.16, 0.72, 1.36], look: [b[0], b[1], b[2] - 0.07], focus: b, fov: 26, ap: 0.035 }, { t: 79.5, pos: [0.05, 0.68, 1.16], look: [b[0], b[1] + 0.01, b[2] - 0.045], focus: b, fov: 26, ap: 0.03 }, { t: 80, pos: [0.04, 0.62, 1.4], look: [b[0], b[1] + 0.12, b[2] - 0.12], focus: b, fov: 26, ap: 0.035 }], { drift: 0.004 });
        f.light({ ...WARM, key: 1 - 0.45 * held + 1.1 * hit(t, 79.5, 5), sweep: seg(t, 76, 80) });
      }
    } else {
      const v = grow(t), vs = NOW.slice(); vs[OUR] = v; this.bars.set(vs, { lift: plus2(hop(t, 80.5, OUR, 0.12), hop(t, 82, 5, 0.42)) });
      const top = this.bars.top(OUR), bx = top.x, bz = top.z, ty = top.y;
      this.bars.glow?.(OUR, 0.35 + 0.9 * hit(t, 80.5, 3) + 0.6 * seg(t, 81.5, 82) * (1 - 0.6 * seg(t, 82, 84)));
      const q = seg(t, 80, 80.5), qi = in3(q); this.plus.position.set(bx, mix(ty + 0.8, ty - 0.34, qi) + 0.06 * Math.sin(PI * Math.min(1, q * 1.6)), bz + 0.17); this.plus.scale.setScalar(mix(0.56, 0.27, smooth(q))); this.plus.rotation.set(0.25 * (1 - q), 0.55 * (1 - q) ** 2, 0);
      const l = in2(seg(t, 81.72, 82)); this.first.visible = t > 81.72; const bump = settle(t, 82, 2.6, 8); this.first.position.set(1.25, 1.8 + 4.4 * (1 - l) - 0.16 * bump, -1.7 + 1.5 * (1 - l)); this.first.rotation.set(-0.35 * (1 - l) + 0.05 * bump, 0.1, 0); this.first.scale.setScalar(1 + 0.22 * (1 - l));
      camera(f, t, [{ t: 80, pos: [bx - 0.3, 2.2, 3.0], look: [bx + 0.06, 2.36, 0], focus: [bx, ty, 0.2], ap: 0.05, fov: 30 }, { t: 80.6, pos: [bx - 0.75, 1.75, 2.9], look: [bx + 0.05, 1.8, 0], focus: [bx, 1.7, 0.2], ap: 0.05, fov: 30 }, { t: 81.4, pos: [bx - 1.15, 2.0, 3.7], look: [bx + 0.1, 2.2, 0], focus: [bx, 2.2, 0.2], ap: 0.045, fov: 30 }, { t: 82.1, pos: [bx - 1.2, 1.15, 7.3], look: [bx + 2.05, 2.12, 0], focus: [bx, 2, 0.2], ap: 0.03, fov: 32 }, { t: 84, pos: [bx + 1.1, 0.95, 7.7], look: [bx + 2.5, 2.02, 0], focus: [bx, 2, 0.2], ap: 0.025, fov: 32 }, { t: 86, pos: [bx + 3.9, 1.7, 8.3], look: [bx + 2.85, 1.95, 0], focus: [bx, 2, 0.2], ap: 0.025, fov: 32 }], { shake: [[80.5, 0.025], [82, 0.15]] });
      const fl = hit(t, 82, 4.5); f.light({ ...BLUE, key: 1 + 0.9 * fl, sweep: seg(t, 80, 86), poolK: 2.1 + 3 * fl, bloom: 0.055 + 0.07 * fl, glows: t < 82 ? [] : [{ pos: [1.2, 0.05, 0.9], r: 1.2 + 5 * out3(seg(t, 82, 82.7)), color: "#bcd0ff", k: 1.5 * fl }] });
    }
  },
  cues: [{ at: 70, sfx: "whoosh", gain: 0.45, pan: 0.2 }, { at: 72, sfx: "tap", gain: 0.8, pan: 0.2 }, { at: 72.05, sfx: "lift", gain: 0.4, pan: 0.2 }, { at: 73.1, sfx: "whoosh", gain: 0.5, pan: 0 }, { at: 74, sfx: "shutter", gain: 0.7, pan: 0 }, { at: 74, sfx: "land", gain: 0.55, pan: 0 }, { at: 76, sfx: "glide", gain: 0.35, pan: -0.2 },
    { at: 79.5, sfx: "tap", gain: 1, pan: 0 }, { at: 79.56, sfx: "rise", gain: 0.6, pan: 0 }, { at: 80.5, sfx: "impact", gain: 0.8, pan: -0.1 }, { at: 80.5, sfx: "rise", gain: 0.6, pan: -0.1 }, { at: 81, sfx: "tick", gain: 0.7, pan: -0.15 }, { at: 81.5, sfx: "tick", gain: 0.8, pan: -0.15 }, { at: 82, sfx: "impact", gain: 1, pan: 0 }, { at: 82, sfx: "number", gain: 0.9, pan: 0 }],
};

/* ------------------------------------------------------------------ 86 to 97: reactions on every phone */
/* a thing that arrives exactly at `at`, coming from `from`, with a small settle */
const arrive = (t, at, dur = 0.42) => { const k = seg(t, at - dur, at); return t < at ? k * k * (2.2 - 1.2 * k) : 1 + 0.05 * Math.exp(-7 * (t - at)) * Math.sin(16 * (t - at)); };
/* the eight reactions and comments of the app's activity list, oldest first, as large cards: [time, phone, side, height, name, emoji or comment] */
const NEWS = [[87, 0, -1, 0.5, "Grandma", "❤️"], [88, 0, 1, 0.34, "Mom", "🔥"], [89, 0, -1, -0.26, "Matthew", "Nice. I still have time this week."], [90.5, 1, 1, 0.36, "Dad", "💪"], [91.5, 1, -1, -0.1, "Joe", "🔥"], [93, 2, 1, 0.42, "Keilah", "👏"], [93.5, 2, -1, 0.08, "Mollie", "❤️"], [94.5, 2, 1, -0.26, "Grandma", "Good work."]];
const newsFace = (n, what) => (what.length > 4 ? face(300, 104, 5, (p) => { p.img(faces[n], 12, 10, 48, 48); const w = p.txt(n, 70, 43, { size: 25, weight: 700 }); p.txt("commented", 70 + w + 7, 43, { size: 17, weight: 550, color: INK2 }); p.txt(what, 14, 88, { size: what.length > 20 ? 17.6 : 23, weight: 600 }); })
  : face(270, 104, 5, (p) => { p.img(faces[n], 12, 10, 48, 48); p.txt(n, 70, 44, { size: 28, weight: 700 }); p.txt("reacted to your post", 14, 88, { size: 19.5, weight: 600, color: INK2 }); p.txt(what, 233, 66, { size: 56, center: true }); }));
const reacts = {
  id: "reacts", at: 86, end: 97,
  async build(f) {
    await loadFaces(); this.phones = []; this.spot = [[0, 0.8, 0.6, 0.1], [3.9, 0.8, -1.2, -0.12], [7.7, 0.8, -2.6, -0.1]];
    for (const [i, [x, y, z, ry]] of this.spot.entries()) { const p = await f.phone({ screen: "post-live-0", screens: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => "post-live-" + n) }); p.position.set(x, y, z); p.rotation.y = ry; f.add(p); this.phones.push(p); }
    this.bars = await f.bars({ values: NOW.map((v, i) => (i === OUR ? 31 : v)) }); this.bars.position.set(6.5, 0, -9); f.add(this.bars);
    this.cards = NEWS.map(([at, ph, side, y, n, what]) => { const long = what.length > 4, w = long ? 1.56 : 1.44, m = slab(newsFace(n, what), w, w * 104 / (long ? 300 : 270), { thick: 0.05, r: 0.08, glow: 0.9 }); m.userData = { at, side, until: [90.6, 93.1, 95.5][ph], rise: y > 0 ? 0.22 : -0.45, to: [this.spot[ph][0] + side * (0.44 + w / 2), 0.86 + y, this.spot[ph][2] + 0.12] }; f.add(m); return m; });
    this.head = await f.heading({ text: "Live on every phone", sub: "Everyone can react and comment", side: "l", width: 760 }); f.dust?.(0.5, { box: [14, 3, 8], at: [4, 1.4, 0] });
  },
  update(f, t) {
    this.head.show(S(t, 86.1, 86.9), S(t, 88.15, 88.55));
    const level = NEWS.filter(([at]) => t >= at - H).length;
    this.phones.forEach((p, i) => { const at = 86 + i * 0.5; p.bright = 0.4 + 0.6 * O(t, at, at + 0.3) + 0.3 * hit(t, at, 4) + NEWS.reduce((s, [a]) => s + 0.16 * hit(t, a, 5), 0); p.position.y = this.spot[i][1] + 0.012 * Math.sin(t * 1.1 + i * 2); p.setScreen("post-live-" + level, {}); });
    // each card comes out of the blurred foreground, beside the lens, and stops next to the phone; then it floats
    for (const m of this.cards) {
      const { at, side, rise, to, until } = m.userData, k = arrive(t, at, 0.5), q = 1 - k, u = Math.max(0, t - at), gone = in2(seg(t, 95.1, 95.5)); m.visible = t > at - 0.5 && t < until;
      m.position.set(to[0] + side * (0.55 * q + 2 * gone), to[1] + rise * q + 0.014 * Math.sin(u * 1.5) * sat(u), to[2] + 2.9 * q + 0.04 * Math.sin(u * 0.9)); m.rotation.set(0.5 * q, -side * 0.14 - side * 0.8 * q, side * 0.22 * q);
    }
    const [a, b, c] = this.spot;
    camera(f, t, [
      { t: 86, pos: [-1.0, 0.75, a[2] + 3.7], look: [a[0] - 0.62, 0.86, a[2]], focus: [a[0], 0.82, a[2]], fov: 30, ap: 0.06 },
      { t: 87, pos: [-0.7, 0.9, a[2] + 4.4], look: [a[0] - 0.5, 0.86, a[2]], focus: [a[0], 0.85, a[2]], fov: 30, ap: 0.06 },
      { t: 88, pos: [-0.4, 1.0, a[2] + 4.65], look: [a[0] - 0.24, 0.85, a[2]], focus: [a[0], 0.85, a[2]], fov: 30, ap: 0.06 },
      { t: 89.7, pos: [0.2, 0.95, a[2] + 4.55], look: [a[0] - 0.03, 0.84, a[2]], focus: [a[0], 0.85, a[2]], fov: 30, ap: 0.06, stop: 1 },
      { t: 90.5, pos: [b[0] - 0.45, 0.8, b[2] + 4.5], look: [b[0], 0.86, b[2]], focus: [b[0], 0.85, b[2]], fov: 30, ap: 0.07, stop: 1 },
      { t: 92.1, pos: [b[0] + 0.3, 0.95, b[2] + 4.4], look: [b[0], 0.86, b[2]], focus: [b[0], 0.85, b[2]], fov: 30, ap: 0.07, stop: 1 },
      { t: 93, pos: [c[0] - 0.5, 1.05, c[2] + 4.6], look: [c[0], 0.86, c[2]], focus: [c[0], 0.85, c[2]], fov: 30, ap: 0.07, stop: 1 },
      { t: 95.1, pos: [c[0] + 0.15, 0.9, c[2] + 4.5], look: [c[0], 0.85, c[2]], focus: [c[0], 0.85, c[2]], fov: 30, ap: 0.07, stop: 1 },
      { t: 97, pos: [c[0] + 0.1, 0.5, c[2] + 1.18], look: [c[0] + 0.01, 0.46, c[2]], focus: [c[0], 0.46, c[2] + 0.04], fov: 30, ap: 0.04 }]);
    f.light({ ...WARM, key: 1.05, sweep: seg(t, 86, 97) });
  },
  cues: [...[86, 86.5].map((at, i) => ({ at, sfx: "chime", gain: 0.5 - i * 0.1, pan: i * 0.3 })), ...NEWS.flatMap(([at, , side, , , what]) => [{ at, sfx: "pop", gain: 0.65, pan: side * 0.4 }, ...(what.length > 4 ? [{ at, sfx: "land", gain: 0.5, pan: side * 0.4 }] : [])]), { at: 89.8, sfx: "glide", gain: 0.45, pan: 0.4 }, { at: 92.2, sfx: "glide", gain: 0.45, pan: 0.4 }, { at: 95.1, sfx: "whoosh", gain: 0.4, pan: 0 }],
};

/* ------------------------------------------------------------------ 97 to 105: stories */
const stories = {
  id: "stories", at: 97, end: 105,
  async build(f) {
    const list = [["S05", "story-1-text", 1.15], ["S06", "story-2-text", 1.05], ["S07", "story-3-text", 1.9], ["S13", null, 1.1], ["S02", null, 1.8]];
    this.panes = [];
    for (const [id, txt, lift] of list) {
      const im = await loadImage("/photos/" + id + ".jpg"), tx = txt && await loadImage(SCREENS + txt + ".png").catch(() => null);
      const c = canvas(1080, 1920, (g, W, H) => {
        const k = Math.max(W / im.width, H / im.height); g.filter = `brightness(${lift}) saturate(1.1)`; g.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k); g.filter = "none";
        let d = g.createLinearGradient(0, 0, 0, 420); d.addColorStop(0, "rgba(0,0,0,.72)"); d.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = d; g.fillRect(0, 0, W, 420);
        d = g.createLinearGradient(0, H - 420, 0, H); d.addColorStop(0, "rgba(0,0,0,0)"); d.addColorStop(0.6, "rgba(0,0,0,.62)"); d.addColorStop(1, "rgba(0,0,0,.85)"); g.fillStyle = d; g.fillRect(0, H - 420, W, 420);
        if (tx) { const s = W / 390, q = 3; g.drawImage(tx, 0, 47 * q, 390 * q, 62 * q, 0, 18 * s, W, 62 * s); g.filter = "grayscale(1) brightness(2.6)"; g.drawImage(tx, 0, 762 * q, 390 * q, 60 * q, 0, H - 62 * s, W, 60 * s); g.filter = "none"; }
      });
      const m = slab(c, 1.74, 3.093, { thick: 0.07, r: 0.13, side: 0x20242c, glow: 0.8 }); f.add(m); this.panes.push(m);
    }
    this.far = []; for (let i = 0; i < 7; i++) { const src = this.panes[(i * 2 + 1) % 5], m = src.clone(); m.scale.setScalar(1.15); f.add(m); this.far.push(m); }
    this.head = await f.heading({ text: "Stories", sub: "What each person posted in the last day", side: "l", width: 740 });
  },
  update(f, t) {
    this.head.show(S(t, 97.3, 98.2), S(t, 99.8, 100.2));
    const t1 = seg(t, 100.25, 101), t2 = seg(t, 102.25, 103), spin = 2.2 * (1 - out5(seg(t, 96.7, 98))), turn = inOut(t1) + inOut(t2) + 0.016 * (t - 101) - spin, R = 5.4, flip = Math.sin(PI * t1) + Math.sin(PI * t2) + Math.min(1, spin);
    this.panes.forEach((m, i) => { const a = (i - turn) * 0.43, near = Math.max(0, 1 - Math.abs(i - turn)); m.visible = Math.abs(a) < 1.2 && !(i === 0 && t > 103.2); m.position.set(Math.sin(a) * R, 1.64, (1 - Math.cos(a)) * R - 0.75 + 0.75 * smooth(near)); m.rotation.set(0, -a + 0.55 * flip * Math.cos(a), 0.02 * flip); });
    this.far.forEach((m, i) => { m.position.set(-9.2 + i * 2.9 - 0.16 * (t - 97) - turn * 0.7, 3.55 + 0.35 * Math.sin(i * 2.1), -6.2 - (i % 3) * 0.9); m.rotation.y = 0.12; });
    camera(f, t, [{ t: 97, pos: [-1.9, 1.0, 4.9], look: [-0.75, 1.6, 0], focus: [0, 1.6, 0], fov: 34, ap: 0.07 }, { t: 100.2, pos: [-0.9, 1.35, 5.5], look: [-0.72, 1.6, 0], focus: [0, 1.6, 0], fov: 33, ap: 0.07 }, { t: 101.2, pos: [-0.2, 1.5, 5.5], look: [0.1, 1.6, 0], focus: [0, 1.6, 0], fov: 33, ap: 0.07 }, { t: 105, pos: [0.9, 1.75, 4.9], look: [0.12, 1.64, 0], focus: [0, 1.6, 0], fov: 33, ap: 0.07 }]);
    f.light({ ...PLUM, key: 1, sweep: seg(t, 97, 105) });
  },
  cues: [{ at: 97, sfx: "whoosh", gain: 0.5, pan: 0.3 }, { at: 100.25, sfx: "glide", gain: 0.5, pan: 0.2 }, { at: 101, sfx: "land", gain: 0.6, pan: 0 }, { at: 102.25, sfx: "glide", gain: 0.5, pan: 0.2 }, { at: 103, sfx: "land", gain: 0.5, pan: 0 }],
};

/* ------------------------------------------------------------------ 105 to 117: standings. A wall of thirteen slats that turn and change places */
const PITCH = 0.68, SW = 3.7, SH = 0.63, TOP = 9.4;
/* the row of one person, as captured from the app (period: week, last, all) */
async function slatFace(n, period, place, pts, posts) {
  const im = await loadImage(SCREENS + `row-${period}-${n.toLowerCase()}.png`).catch(() => null), me = n === "Ollie", bg = me ? "#dcf3e4" : "#ffffff";
  if (im) return canvas(1170, 200, (c, W, H) => { c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.drawImage(im, 0, Math.round((im.height - 200) / 2), 1170, 200, 0, 0, W, H); if (me) { c.globalCompositeOperation = "multiply"; c.fillStyle = "#e2fbea"; c.fillRect(0, 0, W, H); } });
  return face(390, 66.6, 3, (p) => { const medal = { 1: "#e4b53d", 2: "#b4bcc9", 3: "#c98a56" }[place]; if (medal) p.rect(16, 21, 24, 24, 12, medal); p.num(String(place), 28, 38, 14, { center: true }); p.img(faces[n], 52, 13, 40, 40); p.txt(n, 104, 30, { size: 16, weight: 600 }); p.txt(posts + (posts === 1 ? " post" : " posts"), 104, 49, { size: 13, color: INK3 }); p.num(String(pts), 374, 42, 23, { right: true }); }, bg);
}
const CAT = [["Fitness", "Ollie", 15], ["Wellness", "Olivia", 8], ["Mind", "Ollie", 10], ["Home", "Grandma", 10]];
const board = {
  id: "board", at: 105, end: 117,
  async build(f) {
    await loadFaces(); this.wall = new THREE.Group(); f.add(this.wall); this.slats = [];
    const places = BOARDS.map((b) => { let last, pl; return b.map(([, v], i) => { if (v !== last) { pl = i + 1; last = v; } return pl; }); });
    const names = BOARDS[0].map((r) => r[0]);
    for (const [i, n] of names.entries()) {
      const g = new THREE.Group(), rank = BOARDS.map((b) => b.findIndex((r) => r[0] === n)), tx = (await Promise.all(BOARDS.map((b, k) => slatFace(n, ["week", "last", "all"][k], places[k][rank[k]], b[rank[k]][1], b[rank[k]][2])))).map(texture);
      const th = 0.14, me = n === "Ollie", s = slab(tx[0], SW, SH, { thick: th, r: 0.09, side: me ? 0x1fae55 : 0xdfe5ee }); s.position.z = th / 2; g.add(s);
      const back = new THREE.Mesh(s.face.geometry, faceMaterial(tx[1])); back.rotation.x = PI; back.position.z = -th / 2 - 0.0015; g.add(back);
      g.userData = { rank, tx, i, front: s.face }; this.wall.add(g); this.slats.push(g);
    }
    this.period = []; for (const lines of [["This", "week"], ["Week of", "Dec 7"], ["All", "time"]]) { const g = new THREE.Group(); for (const [j, w] of lines.entries()) { const m = await f.text3d(w, { size: 0.46, depth: 0.16, color: "#ffffff", glow: 0.12, align: "l" }); m.position.set(0, j ? -0.61 : 0.07, -0.08); g.add(m); } f.add(g); this.period.push(g); }
    this.cats = CAT.map(([c, n, v]) => { const m = slab(face(200, 112, 7, (p) => { p.txt(c, 15, 29, { size: 17, weight: 600, color: INK2 }); p.img(faces[n], 14, 49, 44, 44); p.txt(n, 68, 82, { size: 21, weight: 700 }); p.txt("pts", 186, 60, { size: 13.5, weight: 600, color: INK2, right: true }); p.num(String(v), 187, 45, 42, { right: true }); }), 2.36, 2.36 * 112 / 200, { thick: 0.1, r: 0.16 }); f.add(m); return m; });
    this.head = await f.heading({ text: "Standings", sub: "This week, past weeks and all time", side: "l", width: 520 });
  },
  update(f, t) {
    const W = t < 113 - H; this.wall.visible = W; this.head.show(S(t, 105.9, 106.7), S(t, 112.3, 112.8));
    // the sign turns about its own middle in 0.4 s; the words change at the moment it stands on edge, exactly on 109 and 111
    const now = t < 109 - H ? 0 : t < 111 - H ? 1 : 2, turn = [109, 111].reduce((s, at) => (Math.abs(t - at) < 0.2 ? (t < at - H ? -smooth(seg(t, at - 0.2, at)) : 1 - smooth(seg(t, at, at + 0.2))) : s), 0), first = 1 - out3(seg(t, 106.3, 106.7));
    this.period.forEach((g, k) => { g.visible = W && k === now && first < 1; g.position.set(-5.5, TOP - 1.2, 0.1); g.rotation.set((turn + first) * PI / 2, 0.12, 0); });
    for (const m of this.cats) m.visible = !W;
    if (W) {
      for (const g of this.slats) {
        const { rank, i, tx, front } = g.userData, lag = (r) => r * 0.028;
        const k1 = inOut(seg(t, 108.95 + lag(rank[0]), 109.75 + lag(rank[0]))), k2 = inOut(seg(t, 110.95 + lag(rank[1]), 111.75 + lag(rank[1])));
        const row = mix(mix(rank[0], rank[1], k1), rank[2], k2), mv1 = rank[1] - rank[0], mv2 = rank[2] - rank[1];
        const out = Math.sin(PI * k1) * (mv1 < 0 ? 0.55 : mv1 > 0 ? -0.3 : 0.12) + Math.sin(PI * k2) * (mv2 < 0 ? 0.55 : mv2 > 0 ? -0.3 : 0.12);
        const come = out5(seg(t, 104.6 + i * 0.1, 105.3 + i * 0.1));
        g.position.set((1 - come) * 3.5, TOP - row * PITCH, out); g.rotation.x = -PI * (k1 + k2) + 0.0; const want = t < 110 ? tx[0] : tx[2]; if (front.material.map !== want) { front.material.map = front.material.emissiveMap = want; }
      }
      camera(f, t, [{ t: 105, pos: [-1.0, TOP - 1.5, 5.2], look: [-0.5, TOP - 1.0, 0], focus: [-0.4, TOP - 0.9, 0], fov: 33, ap: 0.04 }, { t: 106.4, pos: [-3.4, TOP - 2.3, 7.6], look: [-2.1, TOP - 1.74, 0], focus: [-0.4, TOP - 1.6, 0], fov: 33, ap: 0.03 }, { t: 108.6, pos: [-4.2, TOP - 2.3, 7.9], look: [-2.1, TOP - 1.78, 0], focus: [-0.4, TOP - 1.7, 0], fov: 33, ap: 0.03 }, { t: 110.6, pos: [-2.4, TOP - 2.2, 8.1], look: [-2.15, TOP - 1.85, 0], focus: [0, TOP - 1.8, 0], fov: 34, ap: 0.02 }, { t: 111.5, pos: [-1.5, TOP - 2.5, 8.7], look: [-2.2, TOP - 2.06, 0], focus: [0, TOP - 2.0, 0], fov: 34, ap: 0.02 }, { t: 113, pos: [-0.3, TOP - 2.9, 8.6], look: [-2.15, TOP - 2.1, 0], focus: [0, TOP - 2.0, 0], fov: 34, ap: 0.02 }]);
      f.light({ ...BLUE, key: 1, sweep: seg(t, 105, 113) });
    } else {
      this.cats.forEach((m, i) => { const at = 113 + i * 0.5, k = arrive(t, at, 0.4), q = 1 - k, s = i % 2 ? 1 : -1; m.visible = t > at - 0.4; m.position.set(s * (1.26 + 0.9 * q), (i < 2 ? 2.2 : 0.76) + 0.5 * q + 0.012 * Math.sin(t * 1.4 + i * 1.7), 2.6 * q); m.rotation.set(-0.5 * q, -s * 0.05 + s * 0.6 * q, -s * 0.14 * q); });
      camera(f, t, [{ t: 113, pos: [-1.7, 1.75, 5.7], look: [-0.06, 1.52, 0], focus: [0, 1.5, 0], fov: 32, ap: 0.03 }, { t: 114.6, pos: [-0.5, 1.4, 5.75], look: [0, 1.46, 0], focus: [0, 1.5, 0], fov: 32, ap: 0.03 }, { t: 117, pos: [1.8, 1.25, 5.75], look: [0.05, 1.5, 0], focus: [0, 1.5, 0], fov: 32, ap: 0.03 }]);
      f.light({ ...BLUE, key: 1, sweep: seg(t, 113, 117) });
    }
  },
  cues: [...[0, 1, 2, 3, 4].map((i) => ({ at: 105.1 + i * 0.1, sfx: "tick", gain: 0.3, pan: 0.3 })), { at: 105, sfx: "whoosh", gain: 0.5, pan: 0.4 }, { at: 106.3, sfx: "lift", gain: 0.35, pan: -0.4 }, { at: 109, sfx: "lift", gain: 0.4, pan: -0.4 }, { at: 111, sfx: "lift", gain: 0.4, pan: -0.4 }, ...[109, 111].flatMap((a) => [{ at: a, sfx: "whoosh", gain: 0.6, pan: 0.1 }, ...Array.from({ length: 7 }, (_, i) => ({ at: a + 0.62 + i * 0.06, sfx: "tick", gain: 0.35, pan: 0.2 })), { at: a + 1, sfx: "land", gain: 0.6, pan: 0.1 }]), ...[0, 1, 2, 3].map((i) => ({ at: 113 + i * 0.5, sfx: "land", gain: 0.65, pan: -0.6 + i * 0.4 }))],
};

/* ------------------------------------------------------------------ 117 to 127: compare two people */
const FACTS = [["Weeks won", 4, 2], ["All-time pts", 320, 308], ["Day streak", 12, 2]];
const compare = {
  id: "compare", at: 117, end: 127,
  async build(f) {
    await loadFaces();
    // two halves of one room: a wall and a floor each, meeting on one line that moves
    const wallTex = (a, b, c, at) => texture(canvas(512, 512, (g, W, H) => { g.fillStyle = c; g.fillRect(0, 0, W, H); const cx = W * at, d = g.createRadialGradient(cx, H * 0.6, 10, cx, H * 0.6, W * 0.72); d.addColorStop(0, a); d.addColorStop(0.45, b); d.addColorStop(1, c); g.fillStyle = d; g.fillRect(0, 0, W, H); }));
    const look = [["#1f9a50", "#0c5228", "#021408"], ["#4767d8", "#1c3284", "#050b22"]]; this.side = [];
    look.forEach((c, i) => { const s = i ? 1 : -1, g = new THREE.Group(), wall = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), new THREE.MeshBasicMaterial({ map: wallTex(...c, i ? 0.2 : 0.8) })); wall.position.set(s * 5.5, 2.9, -3.2);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(11, 14), new THREE.MeshBasicMaterial({ color: c[1], transparent: true, opacity: 0.62, depthWrite: false })); floor.rotation.x = -PI / 2; floor.position.set(s * 5.5, 0.004, 3.8); g.add(wall, floor); f.add(g); this.side.push(g); });
    const white = { size: 1.02, depth: 0.34, color: "#ffffff", glow: 0.14 }; this.num = [await f.text3d("0", white), await f.text3d("0", white)]; this.num.forEach((n) => f.add(n));
    this.av = ["Ollie", "Matthew"].map((n) => { const g = new THREE.Group(), m = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.1, 72), new THREE.MeshPhysicalMaterial({ color: AV[WHO[n][1]], roughness: 0.3, clearcoat: 0.5 })); m.rotation.x = PI / 2; m.castShadow = true; const d = new THREE.Mesh(new THREE.CircleGeometry(0.342, 72), faceMaterial(texture(canvas(400, 400, (c) => { c.fillStyle = "#fff"; c.fillRect(0, 0, 400, 400); c.drawImage(faces[n], 0, 0, 400, 400); })))); d.position.z = 0.052; g.add(m, d); f.add(g); return g; });
    this.beam = [0, 1].map((i) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 0.3), new THREE.MeshPhysicalMaterial({ color: i ? 0xdfe6ff : 0x3ddc6b, roughness: 0.28, clearcoat: 0.6, emissive: i ? 0x8fa5f5 : 0x1c9c48, emissiveIntensity: 0.4 })); m.castShadow = m.receiveShadow = true; f.add(m); return m; });
    this.facts = FACTS.map(([label, a, b]) => { const m = new THREE.Group(); m.add(slab(face(620, 50, 4, (p) => { p.num(String(a), 24, 39.5, 40, { color: GREEN }); p.txt(label, 310, 33.5, { size: 24, weight: 600, color: INK2, center: true }); p.num(String(b), 596, 39.5, 40, { right: true, color: "#2c4fb8" }); }), 6.2, 0.5, { thick: 0.12, r: 0.09 }));
      m.beams = [0, 1].map((i) => { const q = new THREE.Mesh(new THREE.BoxGeometry(1, 0.085, 0.2), this.beam[i].material); q.castShadow = true; m.add(q); return q; }); m.share = a / (a + b); f.add(m); return m; });
    this.head = await f.heading({ text: "Compare two people", sub: "Points, weeks won and streaks", side: "c" });
  },
  update(f, t) {
    this.head.show(S(t, 117, 117.8), S(t, 120.1, 120.6));
    const count = S(t, 117.1, 119), push = inOut(seg(t, 119.2, 119.9)), split = (31 / 52 - 0.5) * 6.4 * push + 0.06 * settle(t, 119.9, 3, 6), apart = 7 * (1 - out5(seg(t, 116.7, 117.4)));
    this.side[0].position.x = split - apart; this.side[1].position.x = split + apart;
    [0, 1].forEach((i) => { const s = i ? 1 : -1, n = this.num[i], win = i ? 0 : hit(t, 119.9, 3) * 0.06; n.setText(Math.round((i ? 21 : 31) * count)); n.position.set(s * 1.5 + split * 0.4, 2.76, -0.1 - apart * 0.25); n.rotation.y = -s * 0.14 + s * 0.35 * (apart / 7); n.scale.setScalar(1 + win);
      this.av[i].position.set(s * 3.16 + split * 0.4 + s * apart * 0.4, 3.27, 0.05); this.av[i].scale.setScalar(0.95); this.av[i].rotation.y = -s * 0.3 + s * 5 * (apart / 7); });
    const x0 = -3.1, x1 = 3.1, a = this.beam[0], b = this.beam[1], bk = out5(seg(t, 117.2, 118.1)); a.scale.x = Math.max(0.01, (split - x0) * bk); b.scale.x = Math.max(0.01, (x1 - split) * bk); a.visible = b.visible = t > 117.22; a.position.set(split - a.scale.x / 2, 2.42, 0.1); b.position.set(split + b.scale.x / 2, 2.42, 0.1);
    this.facts.forEach((m, i) => { const at = 121 + i, q = arrive(t, at, 0.45); m.visible = t > at - 0.45; m.position.set((1 - q) * (i % 2 ? 2.5 : -2.5), 1.83 - i * 0.65, 0.2 + 1.8 * (1 - q)); m.rotation.set(-0.06 - 0.7 * (1 - q), (1 - q) * (i % 2 ? -0.7 : 0.7), 0); m.scale.setScalar(0.96); const c = mix(-3.1, 3.1, mix(0.5, m.share, inOut(seg(t, at + 0.05, at + 0.5)))) + 0.05 * settle(t, at + 0.5, 3, 7); m.beams[0].scale.x = c + 3.1; m.beams[0].position.set((c - 3.1) / 2, -0.305, 0.02); m.beams[1].scale.x = 3.1 - c; m.beams[1].position.set((c + 3.1) / 2, -0.305, 0.02); });
    camera(f, t, [{ t: 117, pos: [-1.6, 1.6, 7.8], look: [0, 2.35, 0], fov: 32, ap: 0.03 }, { t: 119.2, pos: [-0.5, 2.0, 7.9], look: [0.08, 2.4, 0], fov: 32, ap: 0.02 }, { t: 121, pos: [0.5, 2.0, 8.0], look: [0.18, 2.14, 0], fov: 32, ap: 0.02 }, { t: 123.4, pos: [1.3, 1.9, 7.9], look: [0.2, 2.08, 0], fov: 32, ap: 0.02 }, { t: 127, pos: [-1.6, 1.6, 7.9], look: [0.12, 2.12, 0], fov: 32, ap: 0.02 }]);
    f.light({ ...BLUE, key: 1.1, sweep: seg(t, 117, 127), vignette: 0.4 });
  },
  cues: [{ at: 117, sfx: "whoosh", gain: 0.6, pan: 0 }, { at: 117.2, sfx: "count", gain: 0.5, pan: 0 }, { at: 119, sfx: "number", gain: 0.7, pan: 0 }, { at: 119.2, sfx: "glide", gain: 0.6, pan: 0.2 }, { at: 119.9, sfx: "land", gain: 0.7, pan: 0.1 }, ...[121, 122, 123].flatMap((at, i) => [{ at, sfx: "land", gain: 0.65, pan: i % 2 ? 0.3 : -0.3 }, { at: at + 0.5, sfx: "tick", gain: 0.5, pan: 0.1 }])],
};

/* ------------------------------------------------------------------ 127 to 139: the profile. Tiles for 26 weeks, six weekly columns, six badges */
const GRID = [".....................11.12", ".......................113", "....................11.11.", "....................1.2.1.", "......................111.", "......................111.", ".....................1111."];
const BARS6 = [["W46", 36], ["W47", 32], ["W48", 63], ["W49", 74], ["W50", 84], ["Now", 31]];
const BADGES = [["First post", "1", 0], ["7-day streak", "7", 1], ["20 photos", "20", 1], ["Top three", "3", 1], ["All challenges", "v", 1], ["Task builder", "5", 0]];
const profile = {
  id: "profile", at: 127, end: 139,
  async build(f) {
    const N = 26 * 7, geo = new THREE.ExtrudeGeometry(roundShape(0.33, 0.33, 0.07), { depth: 0.07, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 5 }); geo.rotateX(-PI / 2); geo.computeVertexNormals();
    this.off = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 0.5, emissive: 0xa8b4f0, emissiveIntensity: 0.32 }), N); this.off.castShadow = this.off.receiveShadow = true; this.off.frustumCulled = false; f.add(this.off);
    this.lit = []; this.cells = []; for (let c = 0; c < 26; c++) for (let r = 0; r < 7; r++) { const v = GRID[r][c]; this.cells.push([c, r, v === "." ? 0 : +v]); }
    this.on = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 0.6, emissive: 0x12b24a, emissiveIntensity: 0.5 }), 24); this.on.castShadow = true; this.on.frustumCulled = false; this.on.setColorAt(0, new THREE.Color("#3ddc6b")); f.add(this.on);
    this.cols = []; for (const [i, [l, v]] of BARS6.entries()) { const g = new THREE.Group(), m = new THREE.Mesh(flatBottom(0.62, 1, 0.62), new THREE.MeshPhysicalMaterial({ color: i === 4 ? 0x2fd566 : i === 5 ? 0xb9c7f2 : 0xe8edf6, roughness: 0.3, clearcoat: 0.6, emissive: i === 4 ? 0x0f7a38 : 0x1a2340, emissiveIntensity: 0.5 })); m.castShadow = m.receiveShadow = true; g.add(m); const n = new THREE.Group(); n.add(await f.text3d(String(v), { size: 0.42, depth: 0.1, color: "#ffffff" })); g.add(n); const b = await f.label(l, { size: 0.15, weight: 700, color: i === 4 ? "#06351a" : "#1a2440" }); b.position.set(0, 0.13, 0.318); g.add(b); g.userData = { m, n, v }; f.add(g); this.cols.push(g); }
    this.coins = []; for (const [label, mark, silver] of BADGES) { const g = await coin(f, mark, silver); const b = await f.label(label, { size: 0.17, weight: 600, color: "#ffffff" }); const h = new THREE.Group(); h.add(g); h.add(b); b.position.set(0, -0.78, 0.1); h.coin = g; f.add(h); this.coins.push(h); }
    this.head = await f.heading({ text: "Your record", sub: "Active days, best week and badges", side: "l", pos: "top", width: 1000 }); this.mat = new THREE.Matrix4(); this.col = new THREE.Color(); this.white = new THREE.Color("#dfe5fb"); this.crest = new THREE.Color("#3ddc6b");
  },
  update(f, t) {
    const A = t < 130 - H, B = !A && t < 133 - H, C = t >= 133 - H; this.off.visible = this.on.visible = A; this.cols.forEach((g) => (g.visible = B)); this.coins.forEach((g) => (g.visible = C));
    this.head.show(S(t, 127.2, 128), S(t, 129.5, 129.9));
    if (A) {
      const P = 0.4, sweepX = mix(1, 28, seg(t, 127.0, 129.35)); let n = 0, o = 0;
      for (const [c, r, v] of this.cells) { const x = (c - 12.5) * P, z = (r - 3) * P, wave = Math.exp(-((c - sweepX) ** 2) * 0.22), k = v ? out3(seg(sweepX, c - 0.6, c + 1.6)) : 0; this.mat.makeTranslation(x, 0.3 * wave + (v ? 0.2 * k * (0.6 + v * 0.3) : 0), z);
        if (k > 0.35) { this.on.setMatrixAt(n, this.mat); this.on.setColorAt(n, this.col.set(["#55d683", "#1fbf57", "#078a38"][v - 1]).lerp(this.crest, 1 - k)); n++; } else { this.off.setMatrixAt(o, this.mat); this.off.setColorAt(o, this.col.set("#f2f4ff").lerp(this.crest, Math.min(1, wave * 1.15))); o++; } }
      this.off.count = o; this.on.count = n; this.off.instanceMatrix.needsUpdate = this.on.instanceMatrix.needsUpdate = true; this.off.instanceColor.needsUpdate = this.on.instanceColor.needsUpdate = true;
      camera(f, t, [{ t: 127, pos: [4.2, 1.75, 3.4], look: [-0.2, 0.45, -0.3], focus: [0.6, 0.1, 0], fov: 36, ap: 0.02 }, { t: 128.8, pos: [7.3, 1.9, 2.9], look: [2.9, 0.5, -0.1], focus: [3.6, 0.1, 0], fov: 36, ap: 0.02 }, { t: 130.2, pos: [7.8, 1.95, 2.5], look: [3.3, 0.66, -0.1], focus: [4.0, 0.1, 0], fov: 36, ap: 0.02 }]);
      f.light({ ...INDIGO, bg: ["#15174f", "#4146bd"], floorColor: "#1d206c", key: 1.35, fill: 1.5, vignette: 0.3, sweep: seg(t, 127, 130.2) });
    }
    if (B) {
      this.cols.forEach((g, i) => { const { m, n, v } = g.userData, at = 130.06 + i * 0.36, k = arrive(t, at, 0.36), h = Math.max(0.24, v * 0.026 * k); m.scale.y = h; n.position.set(0, h + 0.04, 0); n.scale.setScalar(Math.max(0.001, out5(seg(t, at - 0.3, at + 0.1)))); g.position.set((i - 2.5) * 0.86, 0, 0); });
      camera(f, t, [{ t: 130, pos: [-3.2, 0.5, 2.9], look: [-1.35, 0.95, 0], fov: 34, ap: 0.05, focus: [-1.9, 1, 0] }, { t: 131.6, pos: [0.2, 0.8, 5.0], look: [0.2, 1.3, 0], fov: 34, ap: 0.04, focus: [0.9, 1.2, 0] }, { t: 133, pos: [2.3, 1.2, 5.1], look: [0.35, 1.32, 0], fov: 34, ap: 0.04, focus: [1.1, 1.2, 0] }]);
      f.light({ ...INDIGO, key: 1, sweep: seg(t, 130, 133) });
    }
    if (C) {
      this.coins.forEach((h, i) => { const at = 133 + i * 0.125, k = out5(seg(t, at - 0.45, at + 0.4)), c = i % 3, r = Math.floor(i / 3); h.position.set((c - 1) * 2.05, 2.75 - r * 1.75 - 1.2 * (1 - k), 0); h.scale.setScalar(Math.max(0.001, k)); h.coin.rotation.y = mix(-PI * 2.2, 0, k) + 0.5 * Math.sin((t - 133) * 1.1 - i * 0.5) * k; });
      camera(f, t, [{ t: 133, pos: [-2.3, 1.2, 6.8], look: [0, 1.75, 0], fov: 32, ap: 0.02 }, { t: 134.7, pos: [-1.1, 1.5, 6.95], look: [0, 1.73, 0], fov: 32, ap: 0.02 }, { t: 139, pos: [1.7, 1.85, 6.75], look: [0.03, 1.73, 0], fov: 32, ap: 0.02 }]);
      f.light({ ...NIGHT, key: 1.5, fill: 1.8, rim: 2, sweep: 0.5 + 0.5 * Math.sin((t - 133) * 0.9 - 1.2), sweepGain: 1.6 });
    }
  },
  cues: [{ at: 127, sfx: "whoosh", gain: 0.4, pan: -0.5 }, { at: 127.3, sfx: "glide", gain: 0.4, pan: -0.4 }, ...Array.from({ length: 10 }, (_, i) => ({ at: 128.6 + i * 0.055, sfx: "tick", gain: 0.28, pan: 0.3 })), ...BARS6.map((_, i) => ({ at: 130.06 + i * 0.36, sfx: "rise", gain: 0.4, pan: -0.5 + i * 0.2 })), { at: 131.5, sfx: "number", gain: 0.6, pan: 0.2 }, { at: 133, sfx: "impact", gain: 0.5, pan: 0 }, ...BADGES.map((_, i) => ({ at: 133 + i * 0.125, sfx: "chime", gain: 0.4, pan: -0.5 + (i % 3) * 0.5 }))],
};
function flatBottom(w, h, d) { const g = new THREE.ExtrudeGeometry(roundShape(w - 0.04, d - 0.04, 0.06), { depth: h - 0.02, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.01, bevelSegments: 2, curveSegments: 6 }); g.rotateX(-PI / 2); return g; }
async function coin(f, mark, silver) {
  // every coin carries part of its own light, the mark more than the bed, so that the number reads at every angle
  const g = new THREE.Group(), mat = new THREE.MeshPhysicalMaterial({ color: silver ? 0xc9d2de : 0xd08a4e, metalness: 0.9, roughness: 0.3, emissive: silver ? 0x8c9ab0 : 0xb0642c, emissiveIntensity: 0.62 }), dark = new THREE.MeshPhysicalMaterial({ color: silver ? 0x46536c : 0x7a3c14, metalness: 0.3, roughness: 0.55, emissive: silver ? 0x46546f : 0x7a3c14, emissiveIntensity: 0.6 }),
    top = new THREE.MeshPhysicalMaterial({ color: silver ? 0xe8eef8 : 0xf3b27c, metalness: 0.6, roughness: 0.3, emissive: silver ? 0xd5deec : 0xf0a468, emissiveIntensity: 0.62 });
  const pr = [[0, -0.045], [0.5, -0.045], [0.6, -0.06], [0.63, -0.03], [0.63, 0.03], [0.6, 0.06], [0.55, 0.06], [0.53, 0.035], [0, 0.035]].map((a) => new THREE.Vector2(a[0], a[1])), b = new THREE.Mesh(new THREE.LatheGeometry(pr, 96), mat); b.rotation.x = PI / 2; b.castShadow = true; g.add(b);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.012, 10, 96), mat); ring.position.z = 0.037; g.add(ring);
  const bed = new THREE.Mesh(new THREE.CircleGeometry(0.45, 64), dark); bed.position.z = 0.036; g.add(bed);
  if (mark === "v") { const s = new THREE.Shape(); [[-0.24, 0.0], [-0.15, 0.09], [-0.05, -0.02], [0.16, 0.2], [0.25, 0.11], [-0.05, -0.2]].forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.035, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3 }), top); m.position.z = 0.036; m.castShadow = true; g.add(m); }
  else { const m = await f.text3d(mark, { size: mark.length > 1 ? 0.39 : 0.5, depth: 0.06, color: "#ffffff" }); m.traverse((o) => { if (o.isMesh) o.material = top; }); const b3 = new THREE.Box3().setFromObject(m), c = b3.getCenter(new THREE.Vector3()); m.position.set(-c.x, -c.y, 0.05 - c.z + 0.01); g.add(m); }
  return g;
}

/* ------------------------------------------------------------------ 139 to 147: the weekly challenges */
const GOALS = [["Post on 5 different days", 1, 5], ["Post something by Tuesday", 1, 1], ["Post 3 tasks in Fitness", 1, 3]];
const goals = {
  id: "goals", at: 139, end: 147,
  async build(f) {
    this.rows = GOALS.map(([label, a, b]) => {
      const g = new THREE.Group(), w = 3.9, h = 0.92, s = slab(face(390, 92, 6, (p) => { p.rect(18, 15, 34, 34, 17, SOFT); for (const [r, q] of [[11, INK2], [8.6, SOFT], [6.4, INK2], [4, SOFT], [2, INK2]]) p.rect(35 - r, 32 - r, r * 2, r * 2, r, q); p.txt(label, 66, 38.5, { size: 19, weight: 600 }); p.num(a + "/" + b, 372, 39.5, 23, { right: true, color: INK2 }); p.rect(18, 64, 354, 12, 6, "#d9dfe9"); }), w, h, { thick: 0.12, r: 0.16 }); g.add(s);
      const bar = new THREE.Group(), gm = new THREE.MeshPhysicalMaterial({ color: 0x1fc55a, roughness: 0.25, clearcoat: 0.8, emissive: 0x0f9a42, emissiveIntensity: 0.7 }), body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1, 24), gm); body.rotation.z = PI / 2; const c0 = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), gm), c1 = c0.clone(); body.castShadow = c1.castShadow = true; bar.add(body, c0, c1); g.add(bar);
      g.bar = (k) => { const x0 = -1.77 + 0.075, L = 3.54 - 0.15, l = Math.max(0.001, L * k); body.scale.y = l; body.position.set(x0 + l / 2, -0.24, 0.02); c0.position.set(x0, -0.24, 0.02); c1.position.set(x0 + l, -0.24, 0.02); }; g.userData = { k: a / b }; f.add(g); return g;
    });
    this.three = await f.text3d("3", { size: 1.85, depth: 0.55, color: "#ffffff", glow: 0.12 }); f.add(this.three);
    this.head = await f.heading({ text: "Weekly challenges", sub: "Three new ones every Monday, the same for everyone", side: "l", width: 700 });
  },
  update(f, t) {
    this.head.show(S(t, 139.2, 140.1), S(t, 142.9, 143.4));
    this.rows.forEach((g, i) => { const at = 139 + i * 0.5, k = arrive(t, at, 0.4); g.visible = t > at - 0.4; g.scale.setScalar(0.92); const q = 1 - k; g.position.set(1.42 + 1.9 * q, 2.72 - i * 1.06 - 0.2 * q, 2.4 * q + (i === 1 ? 0.22 : -0.08) * inOut(seg(t, 143.3, 144))); g.rotation.set(0.35 * q, -0.1 - 0.9 * q, 0.012 * Math.sin(t * 0.8 + i) - 0.15 * q); g.bar(g.userData.k * out5(seg(t, 141 + i * 0.5, 142.1 + i * 0.5))); });
    const big = inOut(seg(t, 143.2, 144)); this.three.scale.setScalar(mix(0.86, 1.28, big)); this.three.position.set(mix(-2.3, -2.3, big), mix(2.0, 0.46, big) + 3 * (1 - arrive(t, 139, 0.3)), -1.1); this.three.rotation.y = 0.3 + 0.12 * Math.sin((t - 139) * 0.5);
    camera(f, t, [{ t: 139, pos: [1.2, 1.2, 6.9], look: [0.3, 1.68, 0], focus: [1.2, 1.6, 0], fov: 32, ap: 0.03 }, { t: 141, pos: [0.1, 1.4, 7.05], look: [0.2, 1.64, 0], focus: [1.2, 1.6, 0], fov: 32, ap: 0.03 }, { t: 143, pos: [-0.7, 1.45, 6.95], look: [0.16, 1.64, 0], focus: [1.2, 1.6, 0], fov: 32, ap: 0.03 }, { t: 147, pos: [1.5, 1.8, 6.75], look: [0.24, 1.62, 0], focus: [1.2, 1.6, 0.1], fov: 32, ap: 0.03 }]);
    f.light({ ...AZURE, key: 1, sweep: seg(t, 139, 147) });
  },
  cues: [...[0, 1, 2].map((i) => ({ at: 139 + i * 0.5, sfx: "land", gain: 0.75, pan: 0.2 })), ...[0, 1, 2].map((i) => ({ at: 141 + i * 0.5, sfx: "rise", gain: 0.45, pan: 0.2 })), { at: 142.5, sfx: "chime", gain: 0.5, pan: 0.2 }, { at: 143.3, sfx: "glide", gain: 0.45, pan: 0.2 }, { at: 144, sfx: "land", gain: 0.4, pan: 0.1 }],
};

export default [flight, home, post, reacts, stories, board, compare, profile, goals];
