// Solid things: slabs with rounded edges, the phone, cards, photos, video panes, dust.
import * as THREE from "three";
import { STUDIO_GLSL, S } from "./studio.js";
const geoCache = new Map();
/* a rounded slab, front towards +z, middle at the origin. groups: 0 front, 1 edge, 2 back */
export function slab({ w, h, r = 0.05, d = 0.05, bevel = 0.012, seg = 10, prof = 5 }) {
  const key = [w, h, r, d, bevel, seg, prof].map((v) => v.toFixed(5)).join(); if (geoCache.has(key)) return geoCache.get(key);
  r = Math.max(bevel * 1.05, Math.min(r, w / 2, h / 2)); const P = [], N = [], T = [], I = [], ring = [], cs = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]], n = 4 * (seg + 1);
  const pts = (inset, z, ns, nz) => { const b = P.length / 3; for (const [sx, sy, q] of cs) for (let i = 0; i <= seg; i++) { const a = (q + i / seg) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), R = Math.max(1e-4, r - inset), x = sx * (w / 2 - r) + c * R, y = sy * (h / 2 - r) + s * R; P.push(x, y, z); N.push(c * ns, s * ns, nz); T.push(x / w + 0.5, y / h + 0.5); } return b; };
  for (let j = 0; j <= prof; j++) { const p = (j / prof) * Math.PI / 2; ring.push(pts(bevel * (1 - Math.sin(p)), d / 2 - bevel * (1 - Math.cos(p)), Math.sin(p), Math.cos(p))); }
  for (let j = prof; j >= 0; j--) { const p = (j / prof) * Math.PI / 2; ring.push(pts(bevel * (1 - Math.sin(p)), -d / 2 + bevel * (1 - Math.cos(p)), Math.sin(p), -Math.cos(p))); }
  const g = new THREE.BufferGeometry(), cap = (z, nz) => { const c = P.length / 3; P.push(0, 0, z); N.push(0, 0, nz); T.push(0.5, 0.5); const b = pts(bevel, z, 0, nz), s = I.length; for (let i = 0; i < n; i++) nz > 0 ? I.push(c, b + i, b + ((i + 1) % n)) : I.push(c, b + ((i + 1) % n), b + i); return [s, I.length - s]; };
  const f = cap(d / 2, 1); const s0 = I.length; for (let j = 0; j + 1 < ring.length; j++) for (let i = 0; i < n; i++) { const a = ring[j] + i, b = ring[j + 1] + i, c = ring[j + 1] + ((i + 1) % n), e = ring[j] + ((i + 1) % n); I.push(a, b, c, a, c, e); }
  const side = [s0, I.length - s0], bk = cap(-d / 2, -1);
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(T, 2)); g.setIndex(I);
  g.addGroup(f[0], f[1], 0); g.addGroup(side[0], side[1], 1); g.addGroup(bk[0], bk[1], 2); g.userData.shared = true; geoCache.set(key, g); return g;
}
/* the display of a phone: two pictures, scroll, slide, a tap ring, the reflection of the studio on the glass */
const SCREEN_VS = `varying vec2 vUv; varying vec3 vN, vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; vN = normalize( mat3( modelMatrix ) * normal ); gl_Position = projectionMatrix * viewMatrix * w; }`;
const SCREEN_FS = /* glsl */`${STUDIO_GLSL}
varying vec2 vUv; varying vec3 vN, vW; uniform sampler2D tA, tB; uniform vec2 body, scr; uniform vec4 sA, sB; uniform float mixK, bright, refl, radius, gray; uniform int slide; uniform vec3 tap; uniform vec3 tint; uniform sampler2D tV; uniform vec4 vR; uniform float vRound, vAr; uniform sampler2D tFa, tFb; uniform vec4 fx; uniform float soft; uniform sampler2D tK; uniform vec2 kb, kl; uniform vec4 kh, zr;
float rb( vec2 p, vec2 b, float r ){ vec2 q = abs( p ) - b + r; return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - r; }
vec3 pic( sampler2D t, vec4 s, vec2 p ){ vec2 uv = vec2( p.x / 390.0, ( p.y + s.x ) / max( s.y, 1.0 ) ); return texture2D( t, vec2( uv.x, clamp( uv.y, 0.0005, 0.9995 ) ) ).rgb; }
/* bars that stay in place while the page scrolls: fx = top and dock of A, top and dock of B */
vec3 picA( vec2 p ){ return p.y < fx.x || p.y > fx.y ? texture2D( tFa, vec2( p.x / 390.0, clamp( p.y / 844.0, 0.0005, 0.9995 ) ) ).rgb : pic( tA, sA, p ); }
vec3 picB( vec2 p ){ return p.y < fx.z || p.y > fx.w ? texture2D( tFb, vec2( p.x / 390.0, clamp( p.y / 844.0, 0.0005, 0.9995 ) ) ).rgb : pic( tB, sB, p ); }
void main(){
  vec2 q = ( vUv - 0.5 ) * body; float px = length( fwidth( q ) ) * 0.7 + 1e-6; float sd = rb( q, scr * 0.5, radius ); float on = 1.0 - smoothstep( -px, px, sd );
  vec2 p = vec2( q.x / scr.x + 0.5, 0.5 - q.y / scr.y ) * vec2( 390.0, 844.0 ); vec3 c; vec2 p0 = p; if ( kl.y > 0.0 && p.y > kl.x - kl.y ) p.y = min( p.y + kl.y, 843.0 ); /* the part of the screen that the keyboard pushes up */
  if ( mixK <= 0.0 ) c = picA( p );
  else if ( mixK >= 1.0 ) c = picB( p );
  else if ( slide == 0 ) c = mix( picA( p ), picB( p ), mixK );
  else if ( slide == 1 ) { float y = 844.0 * ( 1.0 - mixK ); c = p.y > y ? picB( vec2( p.x, p.y - y ) ) : picA( p ) * ( 1.0 - 0.45 * mixK ); if ( p.y < y ) c *= 1.0 - 0.25 * smoothstep( 40.0, 0.0, y - p.y ); }
  else if ( slide == 5 ) { /* an app opening from its icon: zr = the icon's middle, size and corner */
    float k = mixK; vec2 m = mix( zr.xy, vec2( 195.0, 422.0 ), k ), hs = 0.5 * mix( vec2( zr.z ), vec2( 390.0, 844.0 ), k ); float e = rb( p - m, hs, mix( zr.w, 46.0, k ) ), z = hs.x / 195.0;
    vec3 app = picB( clamp( ( p - m ) / z + vec2( 195.0, 422.0 ), vec2( 0.5 ), vec2( 389.5, 843.5 ) ) ), ico = picA( clamp( zr.xy + ( p - m ) * zr.z / ( 2.0 * max( hs.x, hs.y ) ), zr.xy - zr.z * 0.42, zr.xy + zr.z * 0.42 ) ), back = picA( p ) * ( 1.0 - 0.25 * k );
    c = mix( mix( ico, app, smoothstep( 0.0, 0.24, k ) ), back, smoothstep( -0.7, 0.7, e ) * ( 1.0 - smoothstep( 0.985, 1.0, k ) ) ); }
  else if ( slide == 3 ) { /* a sheet: B already shows the dimmed page behind it, sB.z is the sheet's upper edge */ float y = ( 844.0 - sB.z ) * ( 1.0 - mixK ), e = rb( p - vec2( 195.0, sB.z + y + 600.0 ), vec2( 195.0, 600.0 ), 22.0 ); vec3 under = p.y < sB.z ? mix( picA( p ), picB( p ), mixK ) : picA( p ) * ( 1.0 - 0.62 * mixK ); c = mix( picB( vec2( p.x, p.y - y ) ), under, smoothstep( -0.6, 0.6, e ) ); }
  else { float x = 390.0 * ( 1.0 - mixK ); c = p.x > x ? picB( vec2( p.x - x, p.y ) ) : picA( vec2( p.x + 117.0 * mixK, p.y ) ) * ( 1.0 - 0.3 * mixK ); if ( p.x < x ) c *= 1.0 - 0.3 * smoothstep( 30.0, 0.0, x - p.x ); }
  if ( vR.z > 0.0 ) { vec2 vq = p - vR.xy - vR.zw * 0.5; float vd = rb( vq, vR.zw * 0.5, vRound ); vec2 vu = vq / vR.zw; float bx = vR.z / vR.w; if ( vAr > bx ) vu.x *= bx / vAr; else vu.y *= vAr / bx; c = mix( c, texture2D( tV, vu + 0.5 ).rgb, 1.0 - smoothstep( -0.6, 0.6, vd ) ); }
  if ( gray > 0.0 ) c = mix( c, vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), gray );
  p = p0;
  if ( kb.y > 0.0 && p.y > kb.x ) { vec2 q2 = vec2( p.x, p.y - kb.x ); c = texture2D( tK, vec2( q2.x / 390.0, 1.0 - clamp( q2.y / 291.0, 0.002, 0.998 ) ) ).rgb; if ( kh.z > 0.0 ) { float e = rb( q2 - kh.xy - kh.zw * 0.5, kh.zw * 0.5, 5.0 ); c = mix( c, c * vec3( 0.74, 0.76, 0.79 ), smoothstep( 0.6, -0.6, e ) ); } }
  if ( tap.z > 0.0 && soft > 0.5 ) { float k = tap.z, d = distance( p, tap.xy ), o = smoothstep( 0.0, 0.3, k ) * ( 1.0 - smoothstep( 0.5, 1.0, k ) ); c = mix( c, vec3( 0.10, 0.11, 0.12 ), 0.2 * o * smoothstep( 23.0, 20.0, d ) ); }
  else if ( tap.z > 0.0 ) { float k = tap.z, d = distance( p, tap.xy ), dot_ = smoothstep( 25.0, 22.0, d ) * smoothstep( 0.0, 0.25, k ) * ( 1.0 - smoothstep( 0.55, 1.0, k ) ); float R = mix( 14.0, 78.0, smoothstep( 0.4, 1.0, k ) ); float ring = smoothstep( 4.5, 2.5, abs( d - R ) ) * smoothstep( 0.4, 0.5, k ) * ( 1.0 - smoothstep( 0.6, 1.0, k ) ); c = mix( c, vec3( 0.16, 0.19, 0.22 ), 0.42 * dot_ ); c = mix( c, vec3( 0.04, 0.5, 0.2 ), 0.85 * ring ); }
  vec3 V = normalize( vW - cameraPosition ), N = normalize( vN ); float nv = clamp( dot( - V, N ), 0.0, 1.0 ); float fr = 0.04 + 0.96 * pow( 1.0 - nv, 5.0 );
  vec3 R = reflect( V, N ); vec3 g = max( studioAt( vW, R, 0.03 ) - 0.22, 0.0 ) * fr * refl * 0.36;
  float glow = exp( max( sd, 0.0 ) * - 90.0 ) * 0.012; vec3 bez = vec3( 0.0035, 0.004, 0.0045 ) + glow * bright;
  gl_FragColor = vec4( mix( bez, c * tint * bright, on ) + g, 1.0 ); }`;
const SLIDE = { fade: 0, up: 1, left: 2, sheet: 3, zoom: 5 };
/* The phone (w, h, d) and its display (sw, sh) in units of 10 cm. The display has the shape of the app's 390 x 844 screen.
   scenes/app.js (U) and Kit.on() use the width 0.7 as a number: change them together. */
export const PHONE = { w: 0.748, h: 1.56, d: 0.083, sw: 0.7, sh: 0.7 * 844 / 390 };
/* Builds a phone: body, glass with the display's shader, keys, cameras. A and B = its first two screens (B may be missing),
   get(name) = a screen that was loaded. What the returned object can do is in film/engine/README.md. */
export function makePhone(f, A, B, get) {
  const g = new THREE.Group(), { w, h, d, sw, sh } = PHONE, r = 0.125;
  const metal = new THREE.MeshPhysicalMaterial({ color: "#77757a", metalness: 1, roughness: 0.22 }), dark = new THREE.MeshPhysicalMaterial({ color: "#4a4947", metalness: 1, roughness: 0.3 }), back = new THREE.MeshPhysicalMaterial({ color: "#24272a", metalness: 0.2, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25 }), black = new THREE.MeshPhysicalMaterial({ color: "#050606", roughness: 0.12, clearcoat: 1 }), lip = new THREE.MeshPhysicalMaterial({ color: "#060707", roughness: 0.42 });
  const body = new THREE.Mesh(slab({ w, h, r, d, bevel: 0.026, seg: 18, prof: 7 }), [black, metal, back]); body.castShadow = body.receiveShadow = true; g.add(body);
  const u = { tFa: { value: null }, tFb: { value: null }, fx: { value: new THREE.Vector4(-1, 9999, -1, 9999) }, soft: { value: f.softTap ? 1 : 0 }, tK: { value: null }, kb: { value: new THREE.Vector2(844, 0) }, kl: { value: new THREE.Vector2(844, 0) }, kh: { value: new THREE.Vector4() }, zr: { value: new THREE.Vector4(195, 380, 68, 15.5) }, tA: { value: A.tex }, tB: { value: B ? B.tex : A.tex }, body: { value: new THREE.Vector2(w - 0.034, h - 0.034) }, scr: { value: new THREE.Vector2(sw, sh) }, sA: { value: new THREE.Vector4(0, A.h, 0, 0) }, sB: { value: new THREE.Vector4(0, B ? B.h : A.h, 0, 0) }, mixK: { value: 0 }, bright: { value: 1 }, refl: { value: 1 }, gray: { value: 0 }, radius: { value: 0.1 }, slide: { value: 0 }, tap: { value: new THREE.Vector3() }, tint: { value: new THREE.Color(1, 1, 1) }, tV: { value: null }, vR: { value: new THREE.Vector4() }, vRound: { value: 0 }, vAr: { value: 1 } };
  const glass = new THREE.Mesh(slab({ w: w - 0.034, h: h - 0.034, r: r - 0.017, d: 0.012, bevel: 0.006, seg: 18, prof: 4 }), [new THREE.ShaderMaterial({ uniforms: u, vertexShader: SCREEN_VS, fragmentShader: SCREEN_FS }), lip, lip]); glass.position.z = d / 2 - 0.0025; g.add(glass);
  const key = (x, y, len) => { const b = new THREE.Mesh(slab({ w: 0.034, h: len, r: 0.016, d: 0.026, bevel: 0.008, seg: 6, prof: 3 }), metal); b.rotation.y = Math.PI / 2; b.position.set(x, y, 0); b.castShadow = true; g.add(b); };
  key(w / 2 - 0.002, 0.24, 0.2); key(-w / 2 + 0.002, 0.47, 0.065); key(-w / 2 + 0.002, 0.32, 0.125); key(-w / 2 + 0.002, 0.165, 0.125);
  const island = new THREE.Mesh(slab({ w: 0.36, h: 0.36, r: 0.09, d: 0.03, bevel: 0.012, seg: 10, prof: 4 }), [back, dark, back]); island.position.set(-0.15, h / 2 - 0.23, -d / 2 - 0.01); g.add(island);
  for (const [x, y] of [[-0.075, 0.075], [-0.075, -0.075], [0.075, 0]]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.03, 40), [dark, black, black]); l.rotation.x = Math.PI / 2; l.position.set(-0.15 + x, h / 2 - 0.23 + y, -d / 2 - 0.028); g.add(l); }
  g.isPhone = true; g.uniforms = u; g.glass = glass; g.material = metal; let cur = A;
  Object.defineProperty(g, "bright", { get: () => u.bright.value, set: (v) => { u.bright.value = v; } });
  Object.defineProperty(g, "gray", { get: () => u.gray.value, set: (v) => { u.gray.value = v; } });
  Object.defineProperty(g, "reflect", { get: () => u.refl.value, set: (v) => { u.refl.value = v; } });
  const pics = new Map([[A.name, A]]); if (B) pics.set(B.name, B); g.pics = pics; let nextName = B ? B.name : A.name;
  const want = (n) => { const p = pics.get(n) || get(n); if (p) { pics.set(n, p); return p; } return cur; };
  /* the keyboard: k = how far it is up, rect = the pressed key */
  g.keys = (tex, k, rect, from = 844, lift = 0) => { u.kl.value.set(from, lift * k); u.tK.value = tex; u.kb.value.set(844 - 291 * k, k > 0.001 ? 1 : 0); if (rect) u.kh.value.set(...rect); else u.kh.value.set(0, 0, 0, 0); return g; };
  /* Shows a screen scrolled by o.scroll px, or the change to o.next: o.mix = 0..1, o.slide = how (SLIDE). o.fix = the screen whose
     header (above o.top) and tab bar (below o.dock) stay in place while the page scrolls; nextFix, nextTop, nextDock = the same for
     the next screen. o.sheet = the upper edge of a sheet, in px. */
  g.setScreen = (name, o = {}) => { cur = want(name || cur.name); const n = want(o.next || nextName); u.tA.value = cur.tex; u.sA.value.set(o.scroll || 0, cur.h, 0, 0); u.tB.value = n.tex; u.sB.value.set(o.nextScroll || 0, n.h, 0, 0); u.mixK.value = o.mix || 0; u.slide.value = SLIDE[o.slide || "fade"] ?? 0; u.sB.value.z = o.sheet || 0; const fa = o.fix && want(o.fix), fb = o.nextFix && want(o.nextFix); u.tFa.value = fa ? fa.tex : null; u.tFb.value = fb ? fb.tex : null; u.fx.value.set(fa ? o.top ?? 100 : -1, fa ? o.dock ?? 753 : 9999, fb ? o.nextTop ?? 100 : -1, fb ? o.nextDock ?? 753 : 9999); return g; };
  g.tap = (x, y, k) => { u.tap.value.set(x, y, k >= 1 ? 0 : k || 0); return g; };
  g.setVideo = (v, o = {}) => { const { x = 0, y = 0, w: vw = 390, h: vh = 844, r: vr = 0 } = o; u.tV.value = v ? v.tex : null; u.vR.value.set(x, y, v ? vw : 0, vh); u.vRound.value = vr; u.vAr.value = v ? v.w / v.h : 1; return g; };
  /* a place on the 390 x 844 screen in the phone's own space */
  g.at = (x, y) => new THREE.Vector3((x / 390 - 0.5) * sw, (0.5 - y / 844) * sh, d / 2 + 0.004);
  return g;
}
/* a thick card with a picture on its face */
export function makePanel(p, { w, h, r, thick = 0.035, edge = "#ffffff", rough = 0.3, bright = 1, lit = 0.2, bevel, clear = 0.5 }) {
  const tex = p.tex, face = new THREE.MeshPhysicalMaterial({ map: tex, color: new THREE.Color(lit, lit, lit), emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.82 * bright, roughness: rough, clearcoat: clear, clearcoatRoughness: 0.1 }), side = new THREE.MeshPhysicalMaterial({ color: edge, roughness: 0.6, specularIntensity: 0.4, emissive: edge, emissiveIntensity: 0.12 });
  const m = new THREE.Mesh(slab({ w, h, r, d: thick, bevel: bevel ?? Math.min(thick * 0.3, 0.012), seg: 10, prof: 4 }), [face, side, side]); m.castShadow = m.receiveShadow = true; m.size = [w, h]; m.face = face; m.edge = side;
  Object.defineProperty(m, "bright", { get: () => face.emissiveIntensity / 0.82, set: (v) => { face.emissiveIntensity = 0.82 * v; } });
  return m;
}
const DOT_VS = `attribute float s; uniform float k, hpx; varying float vA; void main(){ vec4 m = modelViewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * m; gl_PointSize = clamp( s * hpx / - m.z, 1.0, 60.0 ); vA = k * smoothstep( 0.15, 0.6, -m.z ) * min( 1.0, s * hpx / - m.z ); }`;
export function makeDust(f, amount = 1, o = {}) {
  const n = Math.round(260 * amount), R = f.rand(o.seed || 7), B = o.box || [6, 4, 6], at = o.at || [0, 2, 0], P = new Float32Array(n * 3), Z = new Float32Array(n), base = [];
  for (let i = 0; i < n; i++) { base.push([R(), R(), R(), R() * 6.28, R()]); Z[i] = 0.006 + 0.016 * R() * R(); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("s", new THREE.BufferAttribute(Z, 1));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { k: { value: 0.3 }, hpx: { value: 1500 }, c: { value: new THREE.Color(o.color || "#ffffff") } }, vertexShader: DOT_VS, fragmentShader: `uniform vec3 c; varying float vA; void main(){ float d = length( gl_PointCoord - 0.5 ) * 2.0; gl_FragColor = vec4( c, 1.0 ) * ( vA * ( 1.0 - smoothstep( 0.2, 1.0, d ) ) ); }`, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); m.frustumCulled = false; m.renderOrder = 3; m.isDust = true;
  m.tick = (t) => { for (let i = 0; i < n; i++) { const b = base[i], w = (v) => v - Math.floor(v); P[i * 3] = at[0] + (w(b[0] + t * 0.006 * (b[4] - 0.3)) - 0.5) * B[0] + Math.sin(t * 0.3 + b[3]) * 0.04; P[i * 3 + 1] = at[1] + (w(b[1] + t * 0.004 * (0.4 + b[4])) - 0.5) * B[1]; P[i * 3 + 2] = at[2] + (b[2] - 0.5) * B[2] + Math.cos(t * 0.23 + b[3] * 2) * 0.05; } g.attributes.position.needsUpdate = true; };
  m.setAmount = (k) => { m.material.uniforms.k.value = 0.3 * k; }; m.tick(0); return m;
}
