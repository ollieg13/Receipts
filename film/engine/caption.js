// Small flat captions in the system's typeface: they fade in and rise by a few pixels, nothing else. Positions in frame pixels (1920 x 1080).
import * as THREE from "three";
import { overlay } from "./type.js";
const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4( position, 1.0 ); }`, FS = `varying vec2 vUv; uniform sampler2D t; uniform float a; void main(){ vec4 c = texture2D( t, vUv ); gl_FragColor = vec4( c.rgb, 1.0 ) * ( c.a * a ); }`;
const FONT = `-apple-system, "SF Pro Display", system-ui`, inOut = (k) => k * k * (3 - 2 * k);
/* Has the fields that Post.finish() reads from a heading (k, light, scrim, box). light = false: the picture behind it is not
   darkened. */
export class Caption {
  /* lines: [{ text, size, weight, color, gap }], x = left edge (or middle with align "c"), y = middle of the block */
  constructor(f, { lines, x = 150, y = 540, align = "l", draw, w, h }) {
    this.group = new THREE.Group(); this.group.visible = false; this.k = 0; this.light = false; this.scrim = 0; this.box = { left: x, top: y, width: 1, height: 1 }; this.planes = []; f.heads.push(this); overlay.scene.add(this.group);
    const K = 2, probe = new OffscreenCanvas(8, 8).getContext("2d"), set = (c, l) => { c.font = `${l.weight || 600} ${l.size}px ${FONT}`; c.letterSpacing = `${(l.track ?? (l.size > 44 ? -0.022 : -0.011)) * l.size}px`; };
    const rows = []; for (const l of lines || []) for (const s of l.text.split("\n")) rows.push({ ...l, text: s, first: s === l.text.split("\n")[0] });
    let H = 0; rows.forEach((l, i) => { H += (i && l.first ? l.gap ?? 22 : 0) + l.size * (l.lead ?? 1.16); }); let top = y - H / 2;
    rows.forEach((l, i) => { set(probe, l); const tw = probe.measureText(l.text).width, pad = 20, W = Math.ceil(tw + pad * 2), hh = Math.ceil(l.size * 1.5); if (i && l.first) top += l.gap ?? 22;
      const cv = new OffscreenCanvas(W * K, hh * K), c = cv.getContext("2d"); c.scale(K, K); set(c, l); c.fillStyle = l.color || "#15181a"; c.textBaseline = "alphabetic"; c.fillText(l.text, pad, l.size * 1.1);
      this.plane(cv, (align === "c" ? x - tw / 2 : align === "r" ? x - tw : x) - pad, top - l.size * 0.1, W, hh, l.delay ?? (i ? 0.12 : 0)); top += l.size * (l.lead ?? 1.16); });
    if (draw) { const cv = new OffscreenCanvas(w * K, h * K), c = cv.getContext("2d"); c.scale(K, K); draw(c, w, h); this.plane(cv, x, y, w, h, 0); }
  }
  plane(cv, x, y, W, H, delay) {
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; t.premultiplyAlpha = false; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, uniforms: { t: { value: t }, a: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    m.frustumCulled = false; m.userData = { x: x + W / 2, y: -(y + H / 2), delay }; m.position.set(m.userData.x, m.userData.y, 0); this.planes.push(m); this.group.add(m);
  }
  /* seconds since it came, seconds until it goes */
  show(since, left) { const on = since > 0 && left > 0; this.group.visible = on; this.k = 0; if (!on) return this; const out = inOut(Math.min(1, left / 0.45)); for (const m of this.planes) { const k = Math.min(1, Math.max(0, (since - m.userData.delay) / 0.75)), e = 1 - Math.pow(1 - k, 3); m.position.y = m.userData.y - (1 - e) * 16; m.material.uniforms.a.value = e * out; } return this; }
  dispose() { overlay.scene.remove(this.group); for (const m of this.planes) { m.material.uniforms.t.value.dispose(); m.material.dispose(); m.geometry.dispose(); } }
}
