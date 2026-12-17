// 0 to 55 s: the goals, the logo, three photos, describing the group, the suggested tasks, the invite, the group, the first post.
import * as THREE from "three";
const PI = Math.PI, V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), seg = (t, a, b) => clamp((t - a) / (b - a)), mix = (a, b, k) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k);
const io = (k) => { k = clamp(k); return k * k * k * (k * (k * 6 - 15) + 10); }, out = (k) => 1 - Math.pow(1 - clamp(k), 3), out5 = (k) => 1 - Math.pow(1 - clamp(k), 5), inn = (k) => Math.pow(clamp(k), 3);
const S = (t, a, b) => io(seg(t, a, b));
/* a path through keyed values: [[t, v], ...], each leg eased */
const keys = (t, K, e = io) => { if (t <= K[0][0]) return K[0][1]; for (let i = 1; i < K.length; i++) if (t <= K[i][0]) return mix(K[i - 1][1], K[i][1], e(seg(t, K[i - 1][0], K[i][0]))); return K[K.length - 1][1]; };
/* a smooth path (Catmull-Rom) through keyed points: the camera never stops on the way */
const path = (t, K) => { const n = K.length; if (t <= K[0][0]) return K[0][1].slice(); if (t >= K[n - 1][0]) return K[n - 1][1].slice(); let i = 0; while (t > K[i + 1][0]) i++; const [t0, p0] = K[i], [t1, p1] = K[i + 1], h = t1 - t0, k = (t - t0) / h, slope = (j) => (j <= 0 || j >= n - 1 ? p0.map(() => 0) : K[j + 1][1].map((v, q) => (v - K[j - 1][1][q]) / (K[j + 1][0] - K[j - 1][0]))), m0 = slope(i), m1 = slope(i + 1), k2 = k * k, k3 = k2 * k; return p0.map((v, q) => (2 * k3 - 3 * k2 + 1) * v + (k3 - 2 * k2 + k) * h * m0[q] + (-2 * k3 + 3 * k2) * p1[q] + (k3 - k2) * h * m1[q]); };
/* falls and stands still exactly at `at` */
const fall = (t, at, dur, h) => { const k = seg(t, at - dur, at); return h * (1 - k * k) - (t > at ? 0.035 * Math.exp(-(t - at) * 14) * Math.sin((t - at) * 46) : 0); };
const hit = (t, at, d = 5) => (t < at ? 0 : Math.exp(-(t - at) * d));
const matte = (m, k = 0) => { m.face.clearcoat = k; m.face.roughness = 1; m.face.specularIntensity = k; return m; };
const onGlass = (phone, x, y, z = 0) => { phone.updateMatrixWorld(true); const p = phone.at(x, y); p.z += z; return phone.localToWorld(p); };

/* ------------------------------------------------------------ a spotlight: the lamp and the light in the air under it */
function spot(f, { at, to, angle = 0.3, color = "#f4fff8", air = 1, haze = "#8dffc4" }) {
  const g = new THREE.Group(), l = new THREE.SpotLight(color, 0, 0, angle, 0.55, 0); l.position.set(...at); l.target.position.set(...to); g.add(l, l.target); g.lamp = l;
  const a = V(...at), b = V(...to), L = a.distanceTo(b) * 1.08, geo = new THREE.CylinderGeometry(0.04, Math.tan(angle) * L, L, 64, 1, true); geo.translate(0, -L / 2, 0);
  const m = new THREE.ShaderMaterial({ uniforms: { k: { value: 0 }, c: { value: new THREE.Color(haze) }, L: { value: L } }, vertexShader: `varying vec3 vN, vP; varying float y; void main(){ vec4 w = modelViewMatrix * vec4( position, 1.0 ); vP = w.xyz; vN = normalMatrix * normal; y = - position.y; gl_Position = projectionMatrix * w; }`,
    fragmentShader: `varying vec3 vN, vP; varying float y; uniform float k, L; uniform vec3 c; void main(){ float q = abs( dot( normalize( vN ), normalize( vP ) ) ); float a = pow( q, 2.2 ) * k * ( 1.0 - smoothstep( 0.25, 1.0, y / L ) ) * smoothstep( 0.0, 0.05, y / L ) * ( 0.35 + 0.65 * exp( - y * 0.22 ) ); gl_FragColor = vec4( c * a, 0.0 ); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  const cone = new THREE.Mesh(geo, m); cone.position.copy(a); cone.quaternion.setFromUnitVectors(V(0, -1, 0), b.clone().sub(a).normalize()); cone.renderOrder = 4; g.add(cone);
  g.set = (k) => { l.intensity = 5.5 * k; m.uniforms.k.value = 0.085 * air * k; cone.visible = k > 0.002; }; g.set(0); return g;
}

/* the set: plain blocks in the colour of the room, so that there is always something near and something far */
function blocks(f, color, list, rough = 0.5) { const m = new THREE.MeshPhysicalMaterial({ color, roughness: 1, clearcoat: 0, specularIntensity: 0.15, emissive: color, emissiveIntensity: 0.12 }), g = new THREE.Group(); for (const [x, z, w, h, d, ry = 0, y = 0] of list) { const b = f.solid({ w, h, thick: d, round: 0.05, bevel: 0.035, material: m }); b.position.set(x, y + h / 2, z); b.rotation.y = ry; g.add(b); } f.add(g); g.material = m; return g; }

/* ------------------------------------------------------------ 0 to 8: four goals */
const GOALS = ["Exercise", "Read", "Call home", "Sleep earlier"], ON = [0.5, 1.5, 2.5, 3.5], OFF = [4.5, 5.25, 6.0, 6.75];
const STEP = { h: 1.12, d: 1.7 }, LEFT = -3.35, stepY = (i) => (3 - i) * STEP.h + 0.27, stepZ = (i) => -(3 - i) * STEP.d;
function steps(f, color) { const m = new THREE.MeshPhysicalMaterial({ color, roughness: 1, clearcoat: 0, specularIntensity: 0.2 }), g = new THREE.Group(); for (let i = 0; i < 4; i++) { const b = f.solid({ w: 30, h: stepY(i), thick: STEP.d, round: 0.03, bevel: 0.03, material: m }); b.position.set(0, stepY(i) / 2, stepZ(i) - STEP.d / 2 + (i < 3 ? 0.3 : 0.02)); g.add(b); } f.add(g); return g; }
const goalShots = {
  1: (t, w) => { const k = out(seg(t, -0.3, 1.7)), c = w[0].cx; return { pos: [mix(c - 2.8, c - 1.7, k), stepY(0) + mix(0.36, 0.2, k), stepZ(0) + mix(6.6, 5.6, k)], look: [c - 0.16, stepY(0) + 0.52, stepZ(0)], fov: 34, focus: [c, stepY(0) + 0.4, stepZ(0) + 0.1], aperture: 0.03, roll: 0.025 }; },
  2: (t, w) => { const k = out(seg(t, 1.35, 2.8)), c = w[1].cx; return { pos: [mix(c + 2.5, c + 1.5, k), stepY(1) + 0.78, stepZ(1) + mix(4.5, 3.95, k)], look: [c - 0.25, stepY(1) + 0.78, stepZ(1)], fov: 36, focus: [c + 0.3, stepY(1) + 0.4, stepZ(1) + 0.15], aperture: 0.04, roll: -0.035 }; },
  3: (t, w) => { const k = out(seg(t, 2.35, 3.8)), c = w[2].cx; return { pos: [mix(c - 2.1, c - 1.2, k), stepY(2) + mix(1.6, 1.25, k), stepZ(2) + mix(7.0, 6.0, k)], look: [c - 0.16, stepY(2) + 0.88, stepZ(2)], fov: 34, focus: [c, stepY(2) + 0.4, stepZ(2) + 0.1], aperture: 0.035, roll: 0.012 }; },
  4: (t, w) => { const k = seg(t, 3.5, 7.4), e = k * 0.3 + 0.7 * Math.pow(k, 1.8), c = w[3].cx, D = w[3].width / 0.953; return { pos: mix([c + 0.3, 2.5, 11.4], [c + 0.1, 0.95, D / 0.9], e), look: mix([c - 0.15, 2.3, -1.8], [c, 0.75, 0], e), fov: 30, focus: [c, mix(1.9, 0.7, e), mix(-1.6, 0.1, e)], aperture: 0.03, roll: 0 }; },
};
// the camera takes the weight of what lands: a short damped shake
const jolt = (c, t, ats, a) => { let k = 0; for (const x of ats) if (t > x) k += a * Math.exp(-(t - x) * 8) * Math.sin((t - x) * 44); const m = (p, q) => [p.x ?? p[0], (p.y ?? p[1]) + k * q, p.z ?? p[2]]; return { ...c, pos: m(c.pos, 1), look: m(c.look, -0.4), roll: (c.roll || 0) + k * 0.12 }; };
const LEVEL = [2.1, 1.45, 1.55, 1.8];
const title = (n, at, end) => ({
  id: "title-" + n, at, end,
  async build(f) {
    this.words = []; this.spots = []; steps(f, "#0c5033");
    for (let i = 0; i < 4; i++) {
      const w = await f.text3d(GOALS[i], { size: 0.84, depth: 0.32, color: "#f3f8f4", glow: 0, align: "l", roughness: 0.28 }); w.position.set(LEFT, stepY(i), stepZ(i)); f.add(w); this.words.push(w);
      if (n === 2 && i === 0) w.position.x = LEFT - 2.05; // whole in the picture, to the left behind "Read"
      const cx = w.position.x + w.width / 2, l = spot(f, { at: [cx + 1.3, stepY(i) + 7.2, stepZ(i) + 3.2], to: [cx, stepY(i) + 0.2, stepZ(i)], angle: Math.atan((w.width / 2 + 1.15) / 7.8) }); f.add(l); this.spots.push(l); w.cx = cx;
    }
    this.dust = f.dust(1.6, { box: [11, 7, 4.5], at: [0, 3, -2.4], color: "#c9ffe0" });
  },
  update(f, t) {
    const W = this.words; let lit = 0;
    for (let i = 0; i < 4; i++) {
      W[i].position.y = stepY(i) + fall(t, ON[i], 0.34, 2.6); W[i].visible = t > ON[i] - 0.34 && (ON[i] < end || n === 4);
      const k = t < ON[i] ? 0 : LEVEL[i] + 1.1 * hit(t, ON[i], 6), o = t < OFF[i] ? 1 : Math.exp(-(t - OFF[i]) * 15) * (Math.sin((t - OFF[i]) * 60) > -0.3 ? 1 : 0.35); this.spots[i].set(k * o * (n < 4 && i < n - 1 ? 0.3 : 1)); /* the word that lands is the bright one */ lit += (t < ON[i] ? 0 : o) / 4;
    }
    f.cam(jolt(goalShots[n](t, W), t, ON, 0.05)); const dark = S(t, 6.95, 7.36);
    f.light({ mood: "open", master: (0.3 + 0.42 * lit) * (1 - dark), key: 0.05 + 0.05 * lit * (1 - dark), keyPos: [-3, 7, 5], rim: 1.2, poolK: 1 + 2 * lit, sweep: 0.12 + 0.1 * t, exposure: 1.05, bloom: 0.085, fade: dark, vignette: 0.45 }); this.dust.setAmount(0.8 + lit);
  },
  cues: [0, 1, 2, 3].filter((i) => ON[i] >= at && ON[i] < end || (n === 1 && i === 0)).flatMap((i) => [{ at: ON[i], sfx: "land", gain: 0.7, pan: [-0.2, 0.2, -0.1, 0][i] }, { at: ON[i], sfx: "impact", gain: 0.28, pan: 0 }]).concat(n === 4 ? [...OFF.map((at, i) => ({ at, sfx: "tick", gain: 0.75 - i * 0.05, pan: [-0.25, -0.1, 0.1, 0][i] }))] : []),
});

/* ------------------------------------------------------------ 8 to 12: the logo, in the same room, now lit */
const logo = {
  id: "logo", at: 8, end: 12,
  async build(f) {
    steps(f, "#0a4d2c"); this.spots = [[-4.6, -2.2, 0.34], [0.3, -3.6, 0.42], [5.0, -2.2, 0.34]].map(([x, z, a]) => { const q = spot(f, { at: [x * 1.5, 9.4, z + 4.4], to: [x * 0.9, 1.2, z - 0.4], angle: a, air: 1.5 }); f.add(q); return q; }); this.logo = await f.logo({ size: 1.7, depth: 0.24 }); this.D = this.logo.width / (0.8866 * 0.8); this.logo.position.set(0, 0.9, 2.6); this.logo.material.emissiveIntensity = 0.21; this.logo.word.material.roughness = 0.2; f.add(this.logo);
    this.scan = new THREE.SpotLight("#f4fff8", 0, 0, 0.15, 0.8, 0); f.add(this.scan, this.scan.target); // a narrow light that passes over the letters
    this.paper = await f.paper({ w: 1.16, mode: "unroll", glow: 0.5, lines: [{ gap: 60 }, ...[["Workout", "15"], ["Read", "10"], ["Walk", "8"]].map(([l, r]) => ({ l, r, size: 150, h: 360, bold: true })), { rule: "solid", h: 120 }, { l: "Points", r: "33", size: 170, h: 380, bold: true }, { gap: 120 }] });
    this.paper.position.set(this.logo.icon.position.x, 0.03, 2.82); this.paper.rotation.x = -PI / 2; f.add(this.paper); // rolls out over the floor towards us
    this.line = await f.heading({ text: "A weekly points game for families and friends", size: 66, side: "c", y: 888, width: 1680 });
    this.dust = f.dust(1.4, { box: [10, 5, 7], at: [0, 2.5, 2], color: "#d9ffe9" });
  },
  update(f, t) {
    const u = t - 8, e = out5(u / 1.2), z = 2.6;
    this.paper.print(0.06 + 0.94 * S(t, 8.1, 10.9)); this.paper.curl(0.5 + 0.2 * Math.sin(u * 1.3)); this.logo.rotation.y = mix(-0.42, -0.03, e) + 0.03 * u;
    this.spots.forEach((q, i) => q.set((0.62 + 1.2 * hit(t, 8, 4)) * (0.9 + 0.1 * Math.sin(t * 0.9 + i * 2))));
    const sx = mix(-2.9, 4.8, seg(t, 9.8, 11.3)); this.scan.position.set(sx - 1.2, 3.2, z + 4.5); this.scan.target.position.set(sx, 1.4, z); this.scan.intensity = 8 * Math.sin(PI * seg(t, 9.8, 11.3));
    const d = (mix(this.D * 0.46, this.D * 1.03, e) - 0.16 * u) * (1 - 0.16 * inn(seg(t, 11.5, 12.02)));
    f.cam(jolt({ pos: [mix(-1.7, -0.55, e) + 0.16 * u, mix(0.5, 2.9, e), z + d], look: [mix(-0.6, -0.2, e), mix(0.95, 0.5, e), z], fov: 28, focus: [0, 0.9, z + 0.1], aperture: 0.03, roll: mix(-0.05, 0, e) }, t, [8], 0.09));
    f.light({ mood: "open", gloss: mix(0.4, 0.03, e), bg: ["#02150c", "#0d5f35"], key: 0.9 + 1.5 * hit(t, 8, 4), keyPos: [-3 + u * 0.5, 6, 6], sweep: mix(0.04, 0.96, S(t, 8.1, 11.0)), sweepGain: 2.6, rim: 1.5, exposure: 1 + 0.85 * hit(t, 8, 5.5), bloom: 0.06 + 0.2 * hit(t, 8, 4), vignette: 0.36 });
    this.line.show(seg(t, 8.9, 9.8), seg(t, 11.7, 12));
  },
  cues: [{ at: 8, sfx: "impact", gain: 1, pan: 0 }, { at: 8.15, sfx: "print", gain: 0.5, pan: -0.45 }, { at: 8.9, sfx: "glide", gain: 0.3, pan: 0.1 }, { at: 11.9, sfx: "whoosh", gain: 0.4, pan: 0 }],
};

/* ------------------------------------------------------------ 12 to 18: three photos with their points: a number on a block, the block says "points" */
async function points(f, n, o = {}) {
  const s = o.size ?? 1.25, W = o.w ?? 2.5, H = 0.6, g = new THREE.Group(), a = await f.text3d(String(n), { size: s, depth: s * 0.3, color: "#ffffff" }), b = await f.text3d("points", { size: 0.3, depth: 0.08, color: "#ffffff" }); g.add(a, b); g.num = a; g.y0 = 0;
  if (o.flat) { a.material.clearcoat = 0; a.material.roughness = 0.7; b.material.clearcoat = 0; b.material.roughness = 0.8; } if (!o.flat) { const k = f.solid({ w: W, h: H, thick: 1.0, round: 0.05, bevel: 0.035, color: o.color || "#0d7d47", roughness: 0.4 }); k.position.y = H / 2; g.add(k); a.position.y = g.y0 = H; b.position.set(0, 0.16, 0.53); } else { b.position.set(b.width / 2 - a.width / 2, -0.52, 0); b.scale.setScalar(1.15); } return g;
}
const photo1 = {
  id: "photo-workout", at: 12, end: 14,
  async build(f) {
    this.p = await f.photo("S27", { w: 3.7, h: 4.1, round: 0.07, thick: 0.1, view: [0.5, 0.36, 1.02], lit: 0.1, clear: 0.25 }); f.add(this.p); matte(this.p);
    this.n = await points(f, 15, { size: 1.2, w: 2.25 }); f.add(this.n); this.h = await f.heading({ text: "Workout", size: 124, side: "l", margin: 1090, y: 150, width: 800 });
  },
  update(f, t) {
    const u = t - 12, e = S(t, 12.08, 12.5); this.p.position.set(mix(0.5, -1.74, e), mix(1.55, 2.1, e), mix(4.25 + 0.4 * u, 0, e)); this.p.rotation.set(0, 0.2 * e + 0.3 * Math.sin(PI * e) - 0.03 * u, 0); this.p.setView(0.3, mix(0.5, 0.46, e), mix(1.75, 1.6, e) + 0.04 * u); // the left part only: two people stand in the mirror at the back
   
    this.n.position.set(1.6, 0, 0.5); this.n.rotation.y = -0.22 + 0.04 * u; this.n.num.position.y = this.n.y0 + fall(t, 12.5, 0.3, 2.4); this.n.num.visible = t > 12.2;
    f.cam(jolt({ pos: [mix(0.8, 0.2, u / 2), 1.5, mix(7.9, 7.1, u / 2)], look: [0.3, 1.6, 0], fov: 28, focus: [0, 1.6, mix(4.25, 0.3, e)], aperture: mix(0.012, 0.04, e) }, t, [12.5], 0.06));
    f.light({ mood: "open", bg: ["#031d11", "#0f6f3e"], key: 1.15, keyPos: [4, 6, 7], sweep: 0.15 + 0.35 * u, exposure: 1 + 0.4 * hit(t, 12, 7) }); this.h.show(seg(t, 12.46, 12.9), 0);
  },
  cues: [{ at: 12, sfx: "shutter", gain: 0.7, pan: -0.3 }, { at: 12.5, sfx: "land", gain: 0.65, pan: 0.35 }],
};
const photo2 = {
  id: "photo-read", at: 14, end: 16,
  async build(f) {
    this.p = await f.photo("S06", { w: 4.5, h: 5.0, round: 0.08, thick: 0.1, view: [0.5, 0.42, 1.0], lit: 0.05, clear: 0 }); matte(this.p); f.add(this.p);
    this.n = await points(f, 10, { size: 1.4, flat: true }); this.n.rotation.x = -PI / 2; f.add(this.n); this.h = await f.heading({ text: "Read 30 minutes", size: 104, side: "l", y: 130, width: 640 });
  },
  update(f, t) { // seen from above: the photo lies on the surface
    const u = t - 14, e = S(t, 14.08, 14.5); this.p.rotation.set(-PI / 2, 0, -0.12 * e - 0.25 * Math.sin(PI * e) + 0.035 * u); this.p.position.set(mix(0.15, 1.95, e), mix(4.7 + 0.4 * u, 0.06, e), mix(1.15, 0.1, e)); this.p.setView(0.5, 0.42, 1.02 + 0.04 * u);
    this.n.position.set(-3.04 + this.n.num.width / 2, 0.24 + fall(t, 14.5, 0.3, 2.2), 1.1); this.n.visible = t > 14.2;
    f.cam({ pos: [mix(0.3, -0.1, u / 2), mix(9.0, 8.2, u / 2), 2.2], look: [0, 0, 0.1], fov: 28, focus: mix(4.4, mix(9.2, 8.4, u / 2), e), aperture: mix(0.01, 0.03, e), roll: mix(-0.05, 0.02, io(u / 2)) });
    f.light({ mood: "open", bg: ["#031d11", "#117343"], key: 1.1, keyPos: [-5, 5, -2.5], sweep: 0.8 - 0.3 * u, exposure: 1 + 0.4 * hit(t, 14, 7), poolR: 4.6, pool: [-1.5, 0, 0] }); this.h.show(seg(t, 14.46, 14.95), 0);
  },
  cues: [{ at: 14, sfx: "shutter", gain: 0.7, pan: 0.3 }, { at: 14.5, sfx: "land", gain: 0.65, pan: -0.35 }],
};
const photo3 = {
  id: "photo-walk", at: 16, end: 18,
  async build(f) {
    this.p = await f.photo("S08", { w: 12.4, h: 7.0, round: 0.02, thick: 0.1, view: [0.5, 0.33, 1.0], max: 3600, lit: 0.04, clear: 0 }); this.p.position.set(0.2, 3.1, -3.4); matte(this.p); f.add(this.p);
    const sh = f.draw(8, 256, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(2,14,22,0.88)"); g.addColorStop(0.4, "rgba(2,14,22,0.74)"); g.addColorStop(1, "rgba(2,14,22,0)"); c.fillStyle = g; c.fillRect(0, 0, w, h); }), sp = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 4.2), new THREE.MeshBasicMaterial({ map: sh, transparent: true, depthWrite: false, toneMapped: false })); sp.position.set(0.2, 4.5, -3.33); f.add(sp); // a darker sky behind the heading
    this.n = await points(f, 8, { size: 1.5, w: 2.2 }); f.add(this.n); this.h = await f.heading({ text: "Walk 30 minutes", size: 104, side: "l", y: 130, width: 640 });
  },
  update(f, t) {
    const u = t - 16, go = inn(seg(t, 17.3, 18.02)); this.n.position.set(1.42, 0, 0.4); this.n.rotation.y = -0.24 + 0.05 * u; this.n.num.position.y = this.n.y0 + fall(t, 16.5, 0.3, 2.6); this.n.num.visible = t > 16.2; this.p.setView(0.5, 0.34, 1.0 + 0.03 * u);
    f.cam(jolt({ pos: [mix(-1.0, 0.15, io(u / 2) * 0.4 + u * 0.3), 1.5 + 0.2 * go, mix(7.1, 6.5, u / 2) - 2.4 * go], look: [0.1 + 1.15 * go, 1.62 + 0.1 * go, -1], fov: 30, focus: [1.5, 1, 0.7], aperture: 0.022 }, t, [16.5], 0.06));
    f.light({ mood: "open", bg: ["#1d4d70", "#5d9a3c"], key: 1.1, keyPos: [-4, 7, 5], sweep: 0.2 + 0.3 * u, exposure: 1 + 0.4 * hit(t, 16, 7) }); this.h.show(seg(t, 16.1, 16.7), seg(t, 17.5, 17.9));
  },
  cues: [{ at: 16, sfx: "shutter", gain: 0.7, pan: 0 }, { at: 16.5, sfx: "land", gain: 0.65, pan: 0.2 }, { at: 17.6, sfx: "whoosh", gain: 0.5, pan: 0 }],
};

/* ------------------------------------------------------------ 18 to 22.5: the sentence */
const TEAL = ["#021c25", "#17707c"], SET = "#005f70";
const CHARS = 31, TYPE0 = 18.5, RATE = 12, typed = (t) => clamp(Math.floor((t - TYPE0) * RATE), 0, CHARS);
const two = (n) => String(n).padStart(2, "0");
const describe = {
  id: "describe", at: 18, end: 22.5,
  async build(f) {
    this.phone = await f.phone({ screen: "describe-empty", screens: ["suggested"] }); f.add(this.phone); this.over = [];
    const geo = new THREE.PlaneGeometry((332 / 390) * f.PHONE.sw, (97 / 844) * f.PHONE.sh);
    for (let i = 0; i <= CHARS; i++) { const p = await f.pic(`describe-field-${two(i)}`, true); const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: p.tex, toneMapped: false })); m.position.copy(this.phone.at(29 + 166, 175 + 48.5)); m.position.z += 0.0012; this.phone.add(m); this.over.push(m); }
    const pg = this.phone.pics.get("describe-empty").tex, full = await f.pic(`describe-field-${two(CHARS)}`, true), cv = new OffscreenCanvas(pg.image.width, pg.image.height), cx = cv.getContext("2d"); cx.drawImage(pg.image, 0, 0); cx.drawImage(full.tex.image, 87, 525, 996, 291); pg.image = cv; pg.needsUpdate = true; // the page that slides away keeps the sentence
    blocks(f, SET, [[2.6, -2.6, 1.6, 2.6, 0.9, -0.35], [4.4, -3.6, 1.4, 1.5, 0.9, 0.2], [-2.4, -2.4, 1.5, 3.2, 0.8, 0.4]], 0.6);
    this.h = await f.heading({ text: "Describe your group", sub: "It suggests tasks and what each one is worth.", side: "l", margin: 1112, size: 104, width: 720, pos: "middle" });
    this.dust = f.dust(0.8, { box: [4, 3, 3], at: [0, 1, 0] });
  },
  update(f, t) {
    const P = this.phone, n = typed(t); P.position.set(0, 0.82, 0); P.rotation.set(-0.26, 0.26 - 0.1 * S(t, 18, 22), 0.02);
    const nav = S(t, 22.14, 22.42); P.setScreen("describe-empty", { next: "suggested", mix: nav, slide: "left" }); this.over.forEach((m, i) => { m.visible = i === n && nav <= 0; });
    const k = 0.4 + (t - 22) / 0.75; P.tap(94.6, 463, t < 21.7 ? 0 : clamp(k, 0.001, 1)); P.position.z = -0.02 * Math.exp(-Math.pow((t - 22) / 0.07, 2));
    // first close on the caret, then back until the sentence fits, then down to the button
    const b = S(t, 18.35, 19.35), down = S(t, 21.1, 21.85), w = onGlass(P, mix(150, 195, b), mix(mix(215, 262, b), 408, down)), d = keys(t, [[18, 0.82], [18.35, 0.8], [19.35, 1.74], [21.1, 1.66], [21.9, 1.72], [22.5, 1.58]]);
    const dir = V(mix(-0.35, 0.06, S(t, 18, 21.6)), mix(0.02, 0.36, S(t, 18, 21.4)), 1).normalize(), pos = w.clone().addScaledVector(dir, d), off = mix(0.02, 0.215, b) * d;
    f.cam({ pos: [pos.x + off, pos.y, pos.z], look: [w.x + off, w.y, w.z], fov: 28, focus: [w.x, w.y, w.z], aperture: 0.012, roll: mix(-0.09, 0.0, b) });
    f.light({ mood: "day1", key: 1, keyPos: [-4, 6, 5], sweep: 0.15 + 0.16 * (t - 18), exposure: 1 + 0.25 * hit(t, 18, 6) + 0.2 * hit(t, 22, 9), bg: TEAL, vignette: 0.36 });
    this.h.show(seg(t, 19.1, 19.8), seg(t, 22.05, 22.45));
  },
  cues: [{ at: 18, sfx: "land", gain: 0.5, pan: 0 }, ...Array.from({ length: CHARS }, (_, i) => ({ at: +(TYPE0 + (i + 1) / RATE).toFixed(4), sfx: "type", gain: 0.42 + 0.14 * ((i * 7) % 5) / 4, pan: -0.35 + i * 0.012 })), { at: 22, sfx: "tap", gain: 0.9, pan: -0.2 }, { at: 22.16, sfx: "whoosh", gain: 0.45, pan: 0.1 }],
};

/* ------------------------------------------------------------ 22.5 to 26: the list rolls past the lens */
const ROWS = [[446.1, 23], [1053.6, 24], [1584.6, 25]], rowLift = (t, a) => out(seg(t, a - 0.05, a + 0.16)) * (1 - S(t, a + 0.3, a + 0.52)); // a row lifts off the glass on each beat: where it is in the list, when
const list = {
  id: "list", at: 22.5, end: 26,
  async build(f) {
    this.phone = await f.phone({ screen: "tall-suggested" }); f.add(this.phone); this.dust = f.dust(0.8, { box: [4, 3, 3], at: [0, 1, 0] }); this.rows = []; const img = this.phone.pics.get("tall-suggested").tex.image, w = (324 / 390) * f.PHONE.sw, h = (w * 106) / 324;
    const sh = f.draw(256, 128, (c, W, H) => { c.clearRect(0, 0, W, H); c.filter = "blur(9px)"; c.fillStyle = "rgba(6,26,34,1)"; c.fillRect(26, 26, W - 52, H - 52); }), slot = f.draw(648, 212, (c, W, H) => { c.clearRect(0, 0, W, H); c.fillStyle = "#d3d9e2"; c.beginPath(); c.roundRect(1, 1, W - 2, H - 2, 26); c.fill(); }); // the empty place that a row leaves
    for (const [y] of ROWS) {
      const tex = f.draw(972, 318, (c, W, H) => c.drawImage(img, 99, Math.round(y * 3), 972, 318, 0, 0, W, H)), m = await f.card("task-1", { w, h, thick: 0.014, round: 0.024, lit: 0.05 }); matte(m, 0.1); m.face.map = m.face.emissiveMap = tex; m.face.needsUpdate = true;
      const q = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.2, h * 1.42), new THREE.MeshBasicMaterial({ map: sh, transparent: true, depthWrite: false, toneMapped: false })); q.renderOrder = 2; const e = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: slot, transparent: true, depthWrite: false, toneMapped: false })); e.renderOrder = 1; e.material.color.setScalar(0.8); this.phone.add(e, q, m); this.rows.push({ m, q, e });
    }
  },
  update(f, t) { // the phone lies on its back; the lens is low over the glass; the list stops on each beat and one row comes off the glass
    const P = this.phone, u = t - 22.5; P.position.set(0, 0.06, 0); P.rotation.set(-PI / 2 + 0.06, 0, 0); P.bright = 0.8; P.reflect = 0.55;
    const scroll = keys(t, [[22.5, 8], [22.97, 79], [23.42, 92], [23.97, 687], [24.42, 700], [24.97, 1218], [25.42, 1231], [26, 1470]]); P.setScreen("tall-suggested", { scroll });
    this.rows.forEach(({ m, q, e }, i) => { const [y, a] = ROWS[i], k = rowLift(t, a), c = P.at(195, y + 53 - scroll); m.visible = q.visible = e.visible = k > 0.002; e.position.set(c.x, c.y, c.z + 0.0012); m.position.set(c.x, c.y + 0.012 * k, c.z + 0.0095 + 0.09 * k); m.rotation.set(0.13 * k, 0.05 * k * (i % 2 ? -1 : 1), 0); m.scale.setScalar(1 + 0.05 * k); m.bright = 1.02; q.position.set(c.x + 0.012 * k, c.y - 0.03 * k, c.z + 0.0018); q.material.opacity = 0.5 * k; });
    const k = io(u / 3.5) * 0.4 + (u / 3.5) * 0.6, w = onGlass(P, mix(176, 205, k), mix(392, 425, k)), a = mix(-0.55, 0.46, k), el = mix(0.74, 1.0, k), d = mix(1.04, 0.94, k);
    f.cam({ pos: [w.x + Math.sin(a) * Math.cos(el) * d, w.y + Math.sin(el) * d, w.z + Math.cos(a) * Math.cos(el) * d], look: [w.x, w.y + 0.015, w.z], fov: 32, focus: d * 0.99, aperture: 0.004, roll: mix(0.13, -0.1, k) });
    f.light({ mood: "day1", key: 0.75, keyPos: [-4, 6, -3], sweep: 0.9 - 0.2 * u, exposure: 0.95, bg: TEAL, bloom: 0.03 });
  },
  cues: [{ at: 22.5, sfx: "paper", gain: 0.5, pan: 0 }, ...ROWS.flatMap(([, at], i) => [{ at, sfx: "lift", gain: 0.5, pan: i % 2 ? 0.25 : -0.25 }, { at, sfx: "tick", gain: 0.35, pan: i % 2 ? 0.25 : -0.25 }]), { at: 23.5, sfx: "glide", gain: 0.35, pan: -0.1 }, { at: 24.5, sfx: "glide", gain: 0.35, pan: 0.1 }, { at: 25.8, sfx: "whoosh", gain: 0.45, pan: 0 }],
};

/* ------------------------------------------------------------ 26 to 34: six tasks lift out, one is changed */
const LIFT = [26, 26.25, 26.5, 26.75, 27, 27.25], SEAT = [[-1.55, 2.36, 0.5], [1.62, 2.42, 0.5], [-1.72, 1.5, 0.65], [1.72, 1.5, 0.65], [-1.62, 0.58, 0.5], [1.62, 0.58, 0.5]];
const FRONT = [[2, 28, 0], [3, 28.5, 1], [4, 29, 0]]; // card, beat, place: upper left or lower right; the fourth, at 29.5, is the one that is changed
const CELLS = { points: [103, 57.1, 54, 40], cat: [9, 57.1, 86, 40], freq: [165, 57.1, 150, 40] };
const VSU = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;
const tasks = {
  id: "tasks", at: 26, end: 34,
  async build(f) {
    this.phone = await f.phone({ screen: "tall-suggested" }); f.add(this.phone); this.cards = [];
    for (let i = 1; i <= 6; i++) { const c = await f.card(`task-${i}`, { w: 1.5, thick: 0.05, lit: 0.06 }); matte(c, 0.08); f.add(c); this.cards.push(c); }
    const A = await f.pic("task-1", true), B = await f.pic("task-1-changed", true), k = 1.5 / 324, [x, y, w, h] = CELLS.points, in3 = 3, rect = [(x + in3) / 324, 1 - (y + h - in3) / 107, (w - 2 * in3) / 324, (h - 2 * in3) / 107];
    const place = (m, r) => { m.position.set((r[0] + r[2] / 2 - 162) * k, (53.5 - r[1] - r[3] / 2) * k, 0.0262); this.cards[0].add(m); return m; };
    this.cell = place(new THREE.Mesh(new THREE.PlaneGeometry((w - 2 * in3) * k, (h - 2 * in3) * k), new THREE.ShaderMaterial({ uniforms: { a: { value: A.tex }, b: { value: B.tex }, r: { value: new THREE.Vector4(...rect) }, k: { value: 0 } }, vertexShader: VSU, fragmentShader: `varying vec2 vUv; uniform sampler2D a, b; uniform vec4 r; uniform float k; void main(){ float v = vUv.y - k; vec3 c = v >= 0.0 ? texture2D( a, r.xy + r.zw * vec2( vUv.x, v ) ).rgb : texture2D( b, r.xy + r.zw * vec2( vUv.x, v + 1.0 ) ).rgb; gl_FragColor = vec4( c * 0.9, 1.0 ); }` })), CELLS.points); this.cell.visible = false;
    this.ring = {}; for (const n in CELLS) { const r = CELLS[n], m = new THREE.Mesh(new THREE.PlaneGeometry((r[2] + 16) * k, (r[3] + 16) * k), new THREE.ShaderMaterial({ uniforms: { k: { value: 0 }, b: { value: new THREE.Vector2(r[2], r[3]) } }, vertexShader: VSU, fragmentShader: `varying vec2 vUv; uniform float k; uniform vec2 b; void main(){ vec2 p = ( vUv - 0.5 ) * ( b + 16.0 ), q = abs( p ) - b * 0.5 - 1.0 + 9.0; float d = abs( length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - 9.0 ) - 1.6, w = fwidth( d ); gl_FragColor = vec4( 0.004, 0.17, 0.045, ( 1.0 - smoothstep( - w, w, d ) ) * k ); }`, transparent: true, depthWrite: false })); place(m, r); m.position.z = 0.0275; m.renderOrder = 3; this.ring[n] = m; }
    this.h = await f.heading({ text: "Change any task", sub: "Points, category and how often it counts.", side: "l", pos: "top", size: 104, width: 1300, y: 130 });
    this.dust = f.dust(1, { box: [7, 4, 5], at: [0, 1.5, 0] });
  },
  update(f, t) {
    const P = this.phone, back = S(t, 29.45, 30.35), leave = inn(seg(t, 33.5, 34.08)); P.scale.setScalar(1.86); P.position.set(2.9 * back, 1.5 - 0.15 * back, -0.35 - 2.6 * back); P.rotation.set(-0.05, -0.16 + 0.07 * (t - 26) - 0.25 * back, 0); P.setScreen("tall-suggested", { scroll: 128 }); P.reflect = 0.45;
    const c1 = [mix(-0.9, 0.5, S(t, 25.4, 30)), 1.5, keys(t, [[26, 5.0], [27.3, 6.15], [29.5, 5.75]])], midX = (c1[0] * 2.5) / c1[2];
    this.cards.forEach((c, i) => {
      const a = onGlass(P, 195, 144 + [0, 1, 2, 3, 4, 5][i] * 114, 0.015), k = out5(seg(t, LIFT[i], LIFT[i] + 1.2)), s = SEAT[i], side = Math.sign(s[0]), fl = Math.sin(t * 1.1 + i * 1.7) * 0.025, kb = back * (i === 0 ? 0 : 1);
      const seat = V(s[0] + side * 0.9 * kb, mix(s[1] + fl, 0.35 + (s[1] - 0.58) * 0.5, kb), s[2] - 3.0 * kb), base = (1.86 * 0.5815) / 1.5;
      c.position.lerpVectors(a, seat, k); c.position.z += Math.sin(PI * k) * 0.7; c.scale.setScalar(mix(base, 1, k)); c.rotation.set(mix(P.rotation.x, (s[1] - 1.5) * 0.1, k), mix(P.rotation.y, -side * 0.34, k) + 0.6 * Math.sin(PI * k) * side, 0); c.visible = t >= LIFT[i] - 0.02;
      const F = FRONT.find((q) => q[0] === i); if (F) { const [, at, low] = F, fk = out(seg(t, at - 0.34, at)) * (1 - S(t, at + (i === 4 ? 0.5 : 0.7), at + (i === 4 ? 0.95 : 1.05))), w = t - at; c.position.lerp(V(midX + (low ? 0.62 - 0.05 * w : -0.62 + 0.05 * w), low ? 1.08 : 1.93, 2.5 + 0.12 * w), fk); c.position.y += 0.12 * Math.sin(PI * fk); c.scale.setScalar(mix(c.scale.x, 1.2, fk)); c.rotation.x = mix(c.rotation.x, low ? -0.03 : 0.03, fk); c.rotation.y = mix(c.rotation.y, (low ? -0.1 : 0.1) + (low ? 0.08 : -0.08) * w, fk); }
      if (i === 0) { const f1 = S(t, 29.45, 30.2); c.position.lerp(V(-0.16, 1.1, 1.75), f1); c.position.y += 0.25 * Math.sin(PI * f1); c.rotation.x = mix(c.rotation.x, -0.05, f1); c.rotation.y = mix(c.rotation.y, 0.22 - 0.1 * (t - 30), f1); c.scale.setScalar(mix(mix(base, 1, k), 1.72, f1)); c.position.x += 5 * leave; c.position.z += 1.2 * leave; c.rotation.y += 0.9 * leave; }
    });
    this.cell.visible = t > 29; const r = seg(t, 30.86, 31.08); this.cell.material.uniforms.k.value = r < 1 ? r * r * (3 - 2 * r) : 1;
    const R = (n, a, b) => { this.ring[n].material.uniforms.k.value = S(t, a - 0.1, a + 0.04) * (1 - S(t, b - 0.1, b + 0.04)); const z = 1 + 0.12 * hit(t, a, 9); this.ring[n].scale.set(z, z, 1); this.ring[n].visible = t > a - 0.15 && t < b + 0.1; }; R("points", 30.5, 32); R("cat", 32, 32.75); R("freq", 32.75, 33.9);
    const k2 = seg(t, 29.4, 34), c2 = [mix(-0.6, 0.25, k2), 1.46, mix(6.3, 5.6, k2)];
    f.cam({ pos: mix(c1, c2, S(t, 29.3, 30.4)), look: mix([0, 1.5, 0], [0.0, 1.52, 1], S(t, 29.3, 30.4)), fov: 32, focus: mix(mix(keys(t, [[26, 5.1], [27.3, 5.6], [29.5, 5.25]]), c1[2] - 2.52, S(t, 27.7, 28)), c2[2] - 1.8, S(t, 29.35, 29.9)), aperture: mix(0.018, 0.035, back), roll: 0.02 * Math.sin((t - 26) * 0.8) });
    f.light({ mood: "day1", key: 1, keyPos: [-4, 7, 6], sweep: mix(0.05, 0.95, seg(t, 26, 31)), exposure: 1 + 0.2 * hit(t, 26, 6), bg: TEAL, vignette: 0.36 });
    this.h.show(seg(t, 29.95, 30.6), seg(t, 33.3, 33.75));
  },
  cues: [...LIFT.map((at, i) => ({ at, sfx: "lift", gain: 0.5, pan: [-0.5, 0, 0.5][i % 3] })), ...FRONT.flatMap(([, at, low]) => [{ at: at - 0.3, sfx: "glide", gain: 0.3, pan: low ? 0.3 : -0.3 }, { at, sfx: "land", gain: 0.4, pan: low ? 0.3 : -0.3 }]), { at: 29.5, sfx: "glide", gain: 0.55, pan: -0.2 }, { at: 30, sfx: "land", gain: 0.45, pan: 0 }, { at: 30.5, sfx: "tap", gain: 0.6, pan: 0 }, { at: 31, sfx: "number", gain: 0.7, pan: 0 }, { at: 32, sfx: "tick", gain: 0.6, pan: -0.2 }, { at: 32.75, sfx: "tick", gain: 0.6, pan: 0.2 }, { at: 33.7, sfx: "whoosh", gain: 0.6, pan: 0.5 }],
};

/* ------------------------------------------------------------ 34 to 43: the link goes from one phone to the other */
const invite = {
  id: "invite", at: 34, end: 43,
  async build(f) {
    this.a = await f.phone({ screen: "day1-alone", screens: ["invite"] }); this.b = await f.phone({ screen: "join", screens: ["join-name-1", "join-name-2", "join-name", "joined"] }); f.add(this.a, this.b);
    this.row = []; for (let i = 0; i < 3; i++) { const p = await f.phone({ screen: "join" }); p.position.set(1.95 + 1.25 * i, 0.88, [-1.0, -1.35, -1.0][i]); f.add(p); this.row.push(p); } // others who get the link: each screen lights as it passes
    this.link = await f.card("invite-link", { w: 1.6, thick: 0.06 }); matte(this.link, 0.12); f.add(this.link); blocks(f, SET, [[-2.2, -2.6, 1.5, 2.6, 0.9, 0.35], [1.5, -3.0, 1.2, 1.5, 0.9, 0.2], [3.5, -3.4, 1.5, 2.7, 0.9, -0.2], [8.6, -2.8, 1.6, 2.8, 0.9, -0.3], [10.2, -2.2, 1.2, 1.3, 0.8, 0.2]], 0.6);
    this.h = await f.heading({ text: "Invite with a link", side: "l", pos: "middle", size: 124, width: 900 }); this.h2 = await f.heading({ text: "They pick a name and they’re in.", side: "l", margin: 1010, pos: "middle", size: 104, width: 720 });
    this.dust = f.dust(1, { box: [12, 4, 6], at: [3, 1.5, 0] });
  },
  update(f, t) {
    const A = this.a, B = this.b, X = 6.2; A.position.set(0, 0.88, 0); A.rotation.set(-0.1, -0.3 + 0.05 * (t - 34), 0); A.setScreen("day1-alone", { next: "invite", mix: out(seg(t, 34.15, 34.75)), slide: "fade" }); A.tap(91, 760, t < 35.7 ? 0 : clamp(0.4 + (t - 36) / 0.75, 0.001, 1));
    B.position.set(X, 0.88, 0); B.rotation.set(-0.1, mix(-0.5, 0.2, S(t, 38, 40)) - 0.05 * (t - 40), 0);
    const wake = t < 39 ? 0 : clamp(out((t - 39) / 0.35) + 0.25 * hit(t, 39, 8), 0, 1.25); B.bright = mix(0.012, 1, wake);
    this.row.forEach((p, i) => { const a = 37 + 0.5 * i; p.rotation.set(-0.08, [0.22, 0, -0.22][i] + 0.04 * (t - 37), 0); p.bright = t < a ? 0.012 : mix(0.012, 1, clamp(out((t - a) / 0.3), 0, 1)) + 0.25 * hit(t, a, 7); p.visible = t > 36 && t < 39.6; });
    const J = t >= 40.3 ? "join-name" : t >= 40.1 ? "join-name-2" : t >= 39.9 ? "join-name-1" : "join"; if (t > 41.12) B.setScreen("join-name", { next: "joined", mix: S(t, 41.12, 41.5), slide: "left" }); else B.setScreen(J, { next: "joined", mix: 0 }); B.tap(195, 651, t < 40.7 ? 0 : clamp(0.4 + (t - 41) / 0.75, 0.001, 1));
    // the link: out of the glass, over the surface, into the other glass
    const p0 = onGlass(A, 195, 700, 0.03).toArray(), p1 = onGlass(B, 195, 420, 0.04).toArray(), k = seg(t, 36.05, 39.0), L = this.link, q = path(t, [[36.05, p0], [36.75, [0.55, 0.8, 0.9]], [37.7, [3.1, 0.62, 1.1]], [38.5, [5.2, 0.8, 0.8]], [39.0, p1]]);
    L.visible = t > 36.05 && t < 39.02; L.position.set(...q); const inA = out(seg(t, 36.05, 36.7)), inB = inn(seg(t, 38.45, 39.0)); L.scale.setScalar(mix(0.44, 1, inA) * mix(1, 0.42, inB)); L.rotation.set(mix(-0.1, -0.16, inA), mix(A.rotation.y, 0.12, inA) + 0.35 * Math.sin(k * PI) - 0.2 * inB, 0);
    const pos = path(t, [[34, [-0.86, 1.08, 2.8]], [36.0, [-0.62, 0.84, 2.36]], [37.2, [1.5, 0.55, 3.2]], [38.3, [4.6, 0.6, 3.2]], [39.5, [7.1, 1.0, 3.15]], [41.3, [6.95, 0.98, 2.9]]]), look = path(t, [[34, [-0.5, 0.88, 0]], [36.0, [-0.39, 0.71, 0]], [37.2, [1.7, 0.8, 0.4]], [38.3, [4.9, 0.88, 0.3]], [39.5, [6.86, 0.87, 0]], [41.3, [6.78, 0.84, 0]]]);
    const fl = S(t, 36.35, 37.0) * (1 - S(t, 38.35, 39.1)); pos[0] = mix(pos[0], q[0] + 0.12, fl); look[0] = mix(look[0], q[0] + 0.04, fl); pos[2] += 0.55 * fl;
    const end = S(t, 41.3, 43), r1 = onGlass(B, 44, 409).toArray(); for (let i = 0; i < 3; i++) { look[i] = mix(look[i], r1[i], end); pos[i] = mix(pos[i], r1[i] + [0.012, 0.01, 0.36][i], end); }
    const fo = mix(mix(0, 1, S(t, 36.1, 36.8)), 0, S(t, 38.6, 39.1)), phoneP = t < 37.5 ? [0, 0.85, 0.05] : mix([X, 0.85, 0.05], r1, end);
    f.cam({ pos, look, fov: 28, focus: mix(phoneP, q, fo), aperture: 0.02, roll: -0.03 * Math.sin(k * PI) });
    f.light({ mood: "day1", key: 1, keyPos: [-4, 7, 6], sweep: 0.1 + 0.1 * (t - 34), exposure: 1 + 0.18 * hit(t, 41, 6), bg: TEAL, vignette: 0.36, glows: [{ pos: [q[0], q[1], q[2]], r: 0.9, k: L.visible ? 0.8 : 0, color: "#ffffff" }] });
    this.h.show(seg(t, 34.2, 34.85), seg(t, 35.72, 36.08)); this.h2.show(seg(t, 39.5, 40.2), seg(t, 41.5, 41.95));
  },
  cues: [{ at: 34, sfx: "land", gain: 0.5, pan: 0.3 }, { at: 34.15, sfx: "glide", gain: 0.4, pan: 0.2 }, { at: 36, sfx: "tap", gain: 0.85, pan: 0.2 }, { at: 36.1, sfx: "lift", gain: 0.6, pan: 0.1 }, { at: 36.8, sfx: "whoosh", gain: 0.5, pan: 0 }, ...[37, 37.5, 38].map((at, i) => ({ at, sfx: "chime", gain: 0.32, pan: -0.2 + 0.2 * i })), { at: 39, sfx: "chime", gain: 0.6, pan: 0.2 }, ...[39.9, 40.1, 40.3].map((at) => ({ at, sfx: "type", gain: 0.5, pan: 0.2 })), { at: 41, sfx: "tap", gain: 0.9, pan: 0.2 }, { at: 41.12, sfx: "whoosh", gain: 0.4, pan: 0.2 }, { at: 42.4, sfx: "swell", gain: 0.4, pan: 0 }],
};

/* ------------------------------------------------------------ 43 to 47: one person per beat */
const LAND = [43, 43.5, 44, 44.5, 44.5, 45, 45, 45.5, 45.5, 46, 46, 46.5, 46.5], ZERO = Array(13).fill(0);
const people = {
  id: "people", at: 43, end: 47,
  async build(f) { this.bars = await f.bars({ values: ZERO }); f.add(this.bars); blocks(f, SET, [[-5.4, -2.6, 1.6, 1.7, 0.9, 0.2], [-2.6, -3.4, 1.5, 2.9, 0.9, -0.15], [0.2, -2.8, 1.8, 1.2, 0.9, 0.25], [2.6, -3.4, 1.4, 2.6, 0.9, 0.1], [4.6, -2.7, 1.6, 1.5, 0.9, -0.2], [6.9, -3.4, 1.8, 3.2, 0.9, 0.2], [9, -2.6, 1.6, 1.8, 0.9, -0.2]]); this.dust = f.dust(1, { box: [12, 4, 6], at: [0, 1.5, 0] }); },
  update(f, t) {
    const B = this.bars, lift = LAND.map((a) => fall(t, a, 0.46, 1.35)), show = LAND.map((a) => (t > a - 0.46 ? 1 : 0)); B.set(ZERO, { lift, show, numbers: 0 });
    LAND.forEach((a, i) => { B.chip(i).rotation.y = (1 - out(seg(t, a - 0.46, a + 0.1))) * 3.6 + (t > a ? 0.16 * Math.exp(-(t - a) * 3.2) * Math.sin((t - a) * 13) : 0); B.glow(i, 0.9 * hit(t, a, 5)); });
    const x = keys(t, [[43, B.x(0)], [43.5, B.x(1) - 0.15], [44, B.x(2) - 0.1], [44.5, B.x(3.5)], [45, B.x(5.5)], [45.5, B.x(7.5)], [46, B.x(9.5)], [46.5, B.x(10.9)], [47, B.x(11.4)]], (k) => k * 0.35 + io(k) * 0.65), d = mix(1.55, 2.3, S(t, 43.2, 46));
    f.cam(jolt({ pos: [x + mix(0.45, 1.15, S(t, 43, 46)), mix(0.42, 0.95, S(t, 43.4, 46.6)), d], look: [x - 0.12, mix(0.34, 0.33, S(t, 43, 46)), 0], fov: 30, focus: [x, 0.3, 0.05], aperture: 0.03, roll: mix(0.03, -0.015, seg(t, 43, 47)) }, t, LAND, 0.008));
    f.light({ mood: "day1", key: 1, keyPos: [-5, 6, 4], sweep: 0.1 + 0.2 * (t - 43), exposure: 1, bg: TEAL, vignette: 0.38 });
  },
  cues: [0, 1, 2, 3, 5, 7, 9, 11].map((i, n) => ({ at: LAND[i], sfx: "pop", gain: 0.75, pan: -0.5 + n * 0.14 })),
};

/* ------------------------------------------------------------ 47 to 51: thirteen */
const thirteen = {
  id: "thirteen", at: 47, end: 51,
  async build(f) { this.bars = await f.bars({ values: ZERO }); f.add(this.bars); this.n = await f.text3d("13", { size: 3.65, depth: 0.95, color: "#ffffff", glow: 0.42 }); this.n.position.set(2.35, 0, -3.1); f.add(this.n); this.h = await f.heading({ text: "People\non one\nscoreboard", side: "l", size: 104, width: 720, y: 130 }); this.dust = f.dust(1.4, { box: [14, 6, 8], at: [0, 2.5, 0] }); },
  update(f, t) {
    const B = this.bars, u = t - 47; B.set(ZERO, { numbers: 0 }); for (let i = 0; i < 13; i++) { const a = 47.5 + i * 0.07; B.chip(i).position.y += 0.22 * Math.sin(PI * seg(t, a, a + 0.42)); }
    this.n.rotation.y = mix(-0.28, -0.1, out5(u / 1.2)) + 0.02 * u; const e = out5(u / 1.0), r = 0.45 * S(t, 47.2, 51) + 0.55 * seg(t, 47.3, 51.2); // a clear rise and orbit, all through the shot
    const pos = [mix(-3.4, 3.2, r), mix(0.5, 5.2, r), mix(8.4, 11.6, e * 0.75 + 0.25 * r)], yaw = Math.atan2(2.35 - pos[0], pos[2] + 3.1) - 0.152; // the 13 keeps its place in the right half while everything turns under it
    f.cam(jolt({ pos, look: [pos[0] + Math.tan(yaw) * (pos[2] + 1), mix(1.95, 1.45, r), -1], fov: 28, focus: [0.5, 1, -1.2], aperture: 0.03 }, t, [47], 0.12));
    f.light({ mood: "day1", key: 1.05 + 1.1 * hit(t, 47, 4), keyPos: [-5, 7, 5], sweep: mix(0.05, 0.95, S(t, 47.1, 50.2)), exposure: 1 + 0.6 * hit(t, 47, 5), bloom: 0.055 + 0.12 * hit(t, 47, 4), bg: TEAL, vignette: 0.36 }); this.h.show(seg(t, 47.5, 48.3), seg(t, 50.6, 51));
  },
  cues: [{ at: 47, sfx: "impact", gain: 0.95, pan: 0 }, { at: 47.5, sfx: "glide", gain: 0.35, pan: 0 }],
};

/* ------------------------------------------------------------ 51 to 55: the first post */
const first = {
  id: "first-post", at: 51, end: 55,
  async build(f) {
    this.phone = await f.phone({ screen: "day1-people-13", screens: ["day1-first-post"] }); f.add(this.phone); this.bars = await f.bars({ values: ZERO }); f.add(this.bars); this.card = await f.card("day1-post", { w: 1.3, thick: 0.05 }); matte(this.card); f.add(this.card);
    blocks(f, SET, [[-2.6, -3.4, 1.8, 3.0, 0.9, 0.35], [6.5, -5.4, 2.2, 3.4, 1, -0.2]], 0.6); this.dust = f.dust(1, { box: [8, 4, 6], at: [0, 1.5, 0] });
  },
  update(f, t) { // the post arrives on the phone, lifts out of it, and its column gets the points; then into the photo
    const P = this.phone, B = this.bars, v = ZERO.slice(), C = this.card; v[1] = 8 * out5(seg(t, 52.5, 53.4)); B.set(v); B.cols.forEach((c, i) => { c.low.opacity *= i === 1 ? S(t, 52.48, 52.56) : 0; }); B.glow(1, 1.1 * hit(t, 52.5, 2)); B.position.set(6.12, 0, -0.55);
    P.position.set(0, 0.88, 0); P.rotation.set(-0.06, mix(0.36, 0.2, S(t, 51, 54)), 0); P.setScreen("day1-people-13", { next: "day1-first-post", mix: out(seg(t, 51, 51.1)), slide: "fade" });
    const a = onGlass(P, 195, 620, 0.02), k = S(t, 51.45, 52.4), seat = V(0.06, 1.0, 0.95); C.visible = t > 51.45; C.position.lerpVectors(a, seat, k); C.scale.setScalar(mix(0.7 / 1.3, 1, k)); C.rotation.set(mix(-0.06, -0.03, k), mix(P.rotation.y, 0.2 - 0.2 * S(t, 52.4, 54.2), k), 0);
    C.updateMatrixWorld(true); const ph = C.localToWorld(V(0.02, 0.1, 0.03)), go = seg(t, 53.5, 55), g = inn(go) * 0.8 + io(go) * 0.2;
    f.cam({ pos: mix([mix(1.0, 0.66, seg(t, 51, 53.6)), 1.05, mix(3.4, 5.1, S(t, 51.3, 52.6))], [ph.x, ph.y, ph.z + 0.16], g), look: mix([mix(0.4, 1.02, S(t, 51.2, 52.4)), mix(0.88, 0.98, S(t, 51.3, 52.4)), 0.1], [ph.x, ph.y, ph.z], S(t, 53.5, 54.7)), fov: mix(30, 40, g), focus: mix(mix([0, 0.9, 0.05], [ph.x, ph.y, ph.z], S(t, 51.5, 52.2)), [B.x(1) + 6.12, 0.7, -0.25], S(t, 52.4, 52.75) * (1 - S(t, 53.5, 53.95))), aperture: mix(0.02, 0.002, g), roll: 0.06 * g });
    f.light({ mood: "day1", bg: TEAL, key: 1, keyPos: [-4, 7, 6], sweep: 0.2 + 0.15 * (t - 51), exposure: 1 + 0.3 * hit(t, 51, 6), vignette: 0.36 });
  },
  cues: [{ at: 51, sfx: "chime", gain: 0.7, pan: -0.1 }, { at: 51.45, sfx: "lift", gain: 0.55, pan: 0 }, { at: 52.5, sfx: "rise", gain: 0.6, pan: 0.4 }, { at: 54.1, sfx: "whoosh", gain: 0.8, pan: 0 }],
};

export default [title(1, 0, 1.5), title(2, 1.5, 2.5), title(3, 2.5, 3.5), title(4, 3.5, 8), logo, photo1, photo2, photo3, describe, list, tasks, invite, people, thirteen, first];
