// The logo as a solid object: the receipt icon in green, its lines raised, and the word.
import * as THREE from "three";
import { Text3D, solidNormals } from "./type.js";
/* size = height of the icon; the group's origin is the middle, o.word = false leaves the word out */
export function makeLogo(f, o = {}) {
  const S = o.size ?? 1, k = S / 19, g = new THREE.Group(), d = (o.depth ?? 0.22) * S, sh = new THREE.Shape(), P = [[5, 2.5], [19, 2.5], [19, 21.5], [16.6, 19.8], [14.2, 21.5], [12, 19.8], [9.8, 21.5], [7.4, 19.8], [5, 21.5]].map(([x, y]) => [(x - 12) * k, (12 - y) * k]);
  P.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y))); sh.closePath(); const b = 0.03 * S;
  const green = o.material || new THREE.MeshPhysicalMaterial({ color: o.color || "#25c463", roughness: 0.24, ior: 1.8, clearcoat: 1, clearcoatRoughness: 0.06, emissive: o.color || "#25c463", emissiveIntensity: 0.14 }), ink = new THREE.MeshPhysicalMaterial({ color: o.ink || "#05180e", roughness: 0.3, clearcoat: 0.6 });
  let geo = new THREE.ExtrudeGeometry(sh, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 5 }); geo.translate(0, 0, b - d / 2); geo = solidNormals(geo, 0.5); const icon = new THREE.Group(), m = new THREE.Mesh(geo, green); m.castShadow = m.receiveShadow = true; icon.add(m);
  for (const [x, y, l] of [[8.5, 8, 7], [8.5, 11.5, 7], [8.5, 15, 4.5]]) { const c = new THREE.Mesh(new THREE.CapsuleGeometry(0.8 * k, l * k, 6, 16), ink); c.rotation.z = Math.PI / 2; c.scale.z = 0.7; c.position.set((x + l / 2 - 12) * k, (12 - y) * k, d / 2); c.castShadow = true; icon.add(c); }
  g.add(icon); g.icon = icon; g.material = green;
  if (o.word !== false) { const t = new Text3D(o.text || "Receipts", { size: S * 0.6, depth: d * 0.85, color: o.wordColor || "#ffffff", align: "l" }), gap = S * 0.16, W = 14 * k + gap + t.width; icon.position.x = -W / 2 + 7 * k; t.position.set(-W / 2 + 14 * k + gap, -S * 0.3, 0); g.add(t); g.word = t; g.width = W; } else g.width = 14 * k;
  return g;
}
