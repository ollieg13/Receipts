// THE PAPER: a strip of thermal receipt paper. mode "print": rises out of a slot at y = 0, the first line first. mode "unroll": hangs from y = 0 and rolls open downwards.
import * as THREE from "three";
import { canvasTex, drawText, layout } from "./type.js";
const PX = 1024;
export function drawLogo(c, x, y, s, fill, line) { c.save(); c.translate(x - s / 2, y); c.scale(s / 24, s / 24); c.fillStyle = fill; c.fill(new Path2D("M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z")); c.strokeStyle = line; c.lineWidth = 1.6; c.lineCap = "round"; c.stroke(new Path2D("M8.5 8h7M8.5 11.5h7M8.5 15h4.5")); c.restore(); }
function measure(lines) { let y = 70; for (const l of lines) y += l.h || (l.logo ? 250 : l.rule ? 46 : l.gap ? l.gap : l.big ? (l.size || 118) * 1.12 : (l.size || 50) * 1.5); return Math.ceil(y + 90); }
export function drawReceipt(lines, o = {}) {
  const H = measure(lines), cv = new OffscreenCanvas(PX, H), c = cv.getContext("2d"), ink = o.ink || "#1b2420", M = 84; c.fillStyle = o.paper || "#fbfaf5"; c.fillRect(0, 0, PX, H); let y = 70;
  const mono = (s, x, yy, px, al, w = 600) => { c.font = `${w} ${px}px Menlo, "SF Mono", monospace`; c.textAlign = al; c.fillStyle = ink; c.fillText(s, x, yy); };
  for (const l of lines) {
    const h = l.h || (l.logo ? 250 : l.rule ? 46 : l.gap ? l.gap : l.big ? (l.size || 118) * 1.12 : (l.size || 50) * 1.5), al = l.align || (l.r === undefined ? (l.big ? "center" : "left") : "left"), x = al === "center" ? PX / 2 : al === "right" ? PX - M : M;
    if (l.logo) { drawLogo(c, PX / 2, y + 8, 150, l.color || ink, o.paper || "#fbfaf5"); c.fillStyle = ink; drawText(c, "Receipts", PX / 2, y + 226, 74, { align: "c", weight: 900 }); }
    else if (l.rule) { c.strokeStyle = ink; c.globalAlpha = 0.75; c.lineWidth = 4; c.setLineDash(l.rule === "solid" ? [] : [16, 12]); c.beginPath(); c.moveTo(M, y + h / 2); c.lineTo(PX - M, y + h / 2); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; }
    else if (l.l !== undefined || l.r !== undefined) { const px = l.size || (l.big ? 118 : 50), b = y + h - px * 0.32; c.fillStyle = l.color || ink;
      if (l.big) { if (l.l) { let s = px; const w = layout(l.l, { weight: 900 }).w * px; if (w > PX - 2 * M) s = (px * (PX - 2 * M)) / w; drawText(c, l.l, x, b, s, { align: al === "center" ? "c" : al === "right" ? "r" : "l", weight: 900 }); } if (l.r !== undefined) drawText(c, l.r, PX - M, b, px, { align: "r", weight: 900 }); }
      else { if (l.l) mono(l.l, x, b, px, al, l.bold ? 700 : 500); if (l.r !== undefined) { mono(l.r, PX - M, b, px, "right", 700); if (l.dots !== false && l.l) { c.font = `500 ${px}px Menlo, monospace`; const a = M + c.measureText(l.l).width + 18; c.font = `700 ${px}px Menlo, monospace`; const z = PX - M - c.measureText(String(l.r)).width - 18; c.fillStyle = ink; c.globalAlpha = 0.45; for (let q = z - 6; q > a; q -= 20) c.fillRect(q, b - 5, 5, 5); c.globalAlpha = 1; } } } }
    y += h;
  }
  return { cv, H };
}
/* Only the first version of the film (film/scenes-v1) and engine/test.js use the paper. core.js still imports this file. */
export async function makePaper(f, o = {}) {
  const w = o.w ?? 1, g = new THREE.Group(); let tex, ratio;
  if (o.texture) { const p = await f.pic(o.texture, true); tex = p.tex; ratio = p.h / p.w; } else { const r = drawReceipt(o.lines || [{ logo: true }], o); tex = canvasTex(r.cv); f.own(tex); ratio = r.H / PX; }
  const L = o.length ?? w * ratio, NR = 150, NC = 8, mode = o.mode || "print", pos = new Float32Array((NR + 1) * (NC + 1) * 3), uv = new Float32Array((NR + 1) * (NC + 1) * 2), idx = [];
  for (let i = 0; i < NR; i++) for (let j = 0; j < NC; j++) { const a = i * (NC + 1) + j, b = a + NC + 1; mode === "unroll" ? idx.push(a, b, b + 1, a, b + 1, a + 1) : idx.push(a, b + 1, b, a, a + 1, b + 1); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
  const front = new THREE.MeshPhysicalMaterial({ map: tex, color: "#b9b9b9", emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: o.glow ?? 0.34, roughness: 0.85, specularIntensity: 0.35, side: THREE.FrontSide }), back = new THREE.MeshPhysicalMaterial({ color: "#c9c7bf", emissive: "#f6f3ea", emissiveIntensity: 0.26, roughness: 0.7, side: THREE.BackSide });
  for (const m of [front, back]) { const q = new THREE.Mesh(geo, m); q.castShadow = false; q.receiveShadow = true; q.frustumCulled = false; g.add(q); } const cast = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide })); cast.castShadow = true; cast.frustumCulled = false; cast.position.z = -0.022 * w; g.add(cast); // the shadow comes from a copy a little behind, so the sheet does not shade itself
  const s = { k: 1, c: 0.4, d: 0 }; let dirty = true; g.length = L; g.w = w; g.state = s;
  const row = (i, y, z, v, cup) => { for (let j = 0; j <= NC; j++) { const n = i * (NC + 1) + j, u = j / NC, e = (u - 0.5) * 2; pos[n * 3] = (u - 0.5) * w; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z - cup * e * e; uv[n * 2] = u; uv[n * 2 + 1] = v; } };
  function shape() {
    const p = Math.max(0.0001, s.k * L);
    if (mode === "unroll") { const rem = L - p, rho = Math.sqrt((0.055 * w) ** 2 + (rem * 0.006 * w) / Math.PI) * (1 + 1.6 * Math.max(0, s.k - 0.9) * 10 * 0.5), NF = 60, wrap = Math.min(rem + 0.12 * w * s.c, 2 * Math.PI * rho * 1.35) * Math.min(1, rem / (0.3 * w) + 0.35 * s.c);
      const flat = Math.max(0.0001, p - (rem <= 0 ? wrap : 0)); for (let i = 0; i <= NR; i++) { if (i <= NF) { const a = (i / NF) * flat; row(i, -a, Math.sin((a / L) * 3.1) * 0.03 * w * s.c, 1 - a / L, 0.012 * w); } else { const a = ((i - NF) / (NR - NF)) * wrap, th = a / rho, sh = 1 - 0.1 * (a / (wrap + 1e-6)); row(i, -flat - Math.sin(th) * rho * sh, Math.sin((flat / L) * 3.1) * 0.03 * w * s.c + (1 - Math.cos(th)) * rho * sh, Math.max(0, 1 - (flat + a) / L), 0.012 * w); } } }
    else { // rises from the slot, the free end curls back; arc length from the slot
      const ell = 0.55 * w, K = (s.c * 1.9) / w; let th = 0.0, y = 0, z = 0, ds = p / NR, d = s.d; for (let i = 0; i <= NR; i++) { const a = (i / NR) * p; row(i, y, z, 1 - (p - a) / L, 0.02 * w * (1 - d)); th += (K * Math.exp(-(p - a) / ell) * (1 - 0.6 * d) + 0.05 * s.c / w * Math.sin(a / w * 1.3)) * ds; y += Math.cos(th) * ds; z -= Math.sin(th) * ds; } }
    geo.attributes.position.needsUpdate = geo.attributes.uv.needsUpdate = true; geo.computeVertexNormals(); dirty = false;
  }
  const put = (k, v) => { if (s[k] !== v) { s[k] = v; dirty = true; } return g; }, inner = g.children.slice(), holder = new THREE.Group(); inner.forEach((m) => holder.add(m)); g.add(holder);
  g.print = (k) => { g.visible = k > 0.001; return put("k", Math.min(1, k)); }; g.curl = (k) => put("c", k);
  /* torn off: falls forward and lies on the surface with the print up */
  g.drop = (k) => { put("d", Math.min(1, Math.max(0, k))); const e = k * k * (3 - 2 * k); holder.rotation.x = -e * Math.PI / 2 * 0.985; holder.position.set(0, e * 0.03 + Math.sin(Math.min(1, k) * Math.PI) * 0.35 * w, e * 0.4 * w); return g; };
  g.flush = () => { if (dirty) shape(); }; g.ended = () => ({ y: mode === "unroll" ? -s.k * L : s.k * L }); shape(); g.isPaper = true; return g;
}
