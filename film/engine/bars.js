// THE BARS: thirteen columns on the surface, one per person. Height = points, avatar chip on top, number on the face.
import * as THREE from "three";
import { slab } from "./objects.js";
import { Label } from "./type.js";
export const PEOPLE = ["matthew", "grandma", "ollie", "keilah", "maddy", "dad", "mom", "olivia", "tracy", "mollie", "nick", "zach", "joe"];
const ss = (a, b, v) => { const k = Math.min(1, Math.max(0, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
/* Only the first version of the film (film/scenes-v1) and engine/test.js use the columns. core.js still imports this file. */
export async function makeBars(f, o = {}) {
  const values = o.values || [21, 18, 16, 15, 10, 8, 8, 8, 8, 6, 6, 6, 0], names = o.avatars || PEOPLE.slice(0, values.length), me = o.me ?? 2, W = o.w ?? 0.62, GAP = o.gap ?? 0.2, D = o.d ?? 0.5, PT = o.unit ?? 0.1, H0 = 1, BASE = 0.075;
  const g = new THREE.Group(), n = values.length, cols = []; g.unit = PT;
  const texs = await Promise.all(names.map((a) => f.avatar(a)));
  for (let i = 0; i < n; i++) {
    const col = new THREE.Group(), own = i === me, color = own ? o.mine || "#25c463" : o.color || "#e8ece9";
    const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, color: new THREE.Color(color).multiplyScalar(own ? 1 : 0.94), roughness: own ? 0.36 : 0.28, ior: own ? 1.45 : 1.75, clearcoat: own ? 0.6 : 1, clearcoatRoughness: 0.08, emissive: color, emissiveIntensity: own ? 0.16 : 0.05 });
    const src = slab({ w: W, h: H0, r: 0.055, d: D, bevel: 0.028, seg: 6, prof: 5 }), geo = src.clone(); geo.userData = {}; { const q = geo.attributes.position, col2 = new Float32Array(q.count * 3); for (let k = 0; k < q.count; k++) col2.fill(q.getY(k) < -1e-6 ? 0.42 : q.getY(k) < 1e-6 ? 0.71 : 1, k * 3, k * 3 + 3); geo.setAttribute("color", new THREE.BufferAttribute(col2, 3)); } const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; col.add(m);
    const chip = new THREE.Group(), face = new THREE.MeshPhysicalMaterial({ map: texs[i].tex, color: "#404040", emissive: 0xffffff, emissiveMap: texs[i].tex, emissiveIntensity: 0.78, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.08 }), rim = new THREE.MeshPhysicalMaterial({ color: texs[i].color || "#ffffff", roughness: 0.3, clearcoat: 0.8, emissive: texs[i].color || "#ffffff", emissiveIntensity: 0.18 });
    const coin = new THREE.Mesh(slab({ w: 0.5, h: 0.5, r: 0.249, d: 0.085, bevel: 0.016, seg: 18, prof: 4 }), [face, rim, rim]); coin.castShadow = coin.receiveShadow = true; chip.add(coin); col.add(chip);
    const num = new Label("0", { size: 0.2, weight: 900, color: own ? "#062413" : "#13201a" }), low = new Label("0", { size: 0.13, weight: 900, color: "#ffffff" }); low.rotation.x = -0.22; col.add(num, low);
    cols.push({ group: col, mesh: m, mat, chip, coin, num, low, src: src.attributes.position.array, y: -1, v: 0, glow: 0, base: own ? 0.16 : 0.05 }); g.add(col);
  }
  const X = (i) => (i - (n - 1) / 2) * (W + GAP); g.x = X; g.cols = cols; g.width = n * (W + GAP);
  /* v: points (fractions allowed). opts: x[i] = place in the row (fractions while two change places), z[i], lift[i] = chip lifted off the top, show[i] 0..1 = chip size, numbers 0..1 */
  g.set = (v, p = {}) => {
    cols.forEach((c, i) => {
      const val = Math.max(0, v[i] ?? 0), h = BASE + val * PT; c.v = val; c.h = h; c.group.position.set(X(p.x ? p.x[i] ?? i : i), 0, p.z ? p.z[i] || 0 : 0);
      if (Math.abs(h - c.y) > 1e-5) { const a = c.mesh.geometry.attributes.position, s = c.src, out = a.array, flat = Math.min(1, h / 0.16); for (let k = 0; k < s.length; k += 3) { const y = s[k + 1]; out[k + 1] = Math.abs(y) < 1e-6 ? h / 2 : y > 0 ? h - (H0 / 2 - y) * flat : (y + H0 / 2) * flat; } a.needsUpdate = true; c.y = h; }
      const sh = p.show ? p.show[i] ?? 1 : 1; c.chip.visible = sh > 0.001; c.chip.scale.setScalar(Math.max(0.001, sh)); c.chip.position.set(0, h + 0.25 * sh + (p.lift ? p.lift[i] || 0 : 0), 0);
      const r = String(Math.round(val)), up = ss(2.6, 4.2, val), nk = p.numbers ?? 1; c.num.setText(r); c.low.setText(r); c.num.position.set(0, h - 0.2, D / 2 + 0.004); c.num.opacity = up * nk; c.low.position.set(0, 0.085, D / 2 + 0.16); c.low.opacity = (1 - up) * nk;
    }); return g;
  };
  g.chip = (i) => cols[i].chip; g.top = (i) => new THREE.Vector3(cols[i].group.position.x, cols[i].h, cols[i].group.position.z);
  g.glow = (i, k, color) => { const c = cols[i]; c.mat.emissiveIntensity = c.base + k * 0.9; if (color) c.mat.emissive.set(color); return g; };
  g.paint = (i, color) => { cols[i].mat.color.set(color); cols[i].mat.emissive.set(color); return g; };
  g.set(values); return g;
}
