// What render.mjs asks of the page: stills, contact sheets, H.264 segments.
import { FILM } from "./core.js";
import { Muxer, ArrayBufferTarget } from "/film/node_modules/mp4-muxer/build/mp4-muxer.mjs";
const canvas = FILM.renderer.domElement;
const post = async (name, body) => { const r = await fetch(`/__out/${encodeURIComponent(name)}`, { method: "POST", body }); if (!r.ok) throw new Error(`${name}: ${await r.text()}`); };
const blobOf = (cv, type, q) => (cv.convertToBlob ? cv.convertToBlob({ type, quality: q }) : new Promise((r) => cv.toBlob(r, type, q)));
export async function still(t, name, o) { await FILM.frame(t, o); await post(name, await blobOf(canvas, /png$/.test(name) ? "image/png" : "image/jpeg", 0.92)); }
/* One picture with many small ones, each marked with its second and chapter. They are drawn in order of time, so that no chapter
   is built twice, and placed in the order that was asked for. */
export async function sheet(ts, name, o) {
  const cols = Math.min(o.cols || 4, ts.length), cw = o.cw || 480, ch = Math.round((cw * 9) / 16), rows = Math.ceil(ts.length / cols), cv = new OffscreenCanvas(cols * (cw + 4), rows * (ch + 4)), c = cv.getContext("2d"); c.fillStyle = "#000"; c.fillRect(0, 0, cv.width, cv.height);
  const order = ts.map((t, i) => [t, i]).sort((a, b) => a[0] - b[0]);
  for (const [t, i] of order) { await FILM.frame(t, { w: o.w || 960, h: o.h || 540, sub: o.sub }); const x = (i % cols) * (cw + 4), y = Math.floor(i / cols) * (ch + 4); c.imageSmoothingQuality = "high"; c.drawImage(canvas, x, y, cw, ch); const s = (FILM.sceneAt(t) || {}).id || "-", l = `${t} ${s}`; c.font = "600 13px Helvetica"; c.fillStyle = "rgba(0,0,0,.6)"; c.fillRect(x, y, c.measureText(l).width + 10, 18); c.fillStyle = "#fff"; c.fillText(l, x + 5, y + 13); }
  await post(name, await blobOf(cv, "image/jpeg", 0.9));
}
let job = null; export const progress = () => job;
/* Draws every picture from `from` up to `to` and encodes them as H.264 in the browser, without sound. The video is built in
   memory and handed over in one piece. Waits while the encoder is busy, and lets other work in every 8 pictures so that
   progress() gets an answer. -> {frames, fps, mb} */
export async function encode({ from, to, w, h, fps, sub, bitrate, name }) {
  const k0 = Math.round(from * fps), n = Math.round(to * fps) - k0, mux = new Muxer({ target: new ArrayBufferTarget(), video: { codec: "avc", width: w, height: h, frameRate: fps }, fastStart: "in-memory" }); let err = null;
  const enc = new VideoEncoder({ output: (c, m) => mux.addVideoChunk(c, m), error: (e) => { err = e; } });
  const cfg = { codec: w > 1280 ? "avc1.64002a" : "avc1.640020", width: w, height: h, bitrate, framerate: fps, bitrateMode: "variable", latencyMode: "quality", hardwareAcceleration: "prefer-hardware", avc: { format: "avc" } }; enc.configure(cfg);
  const a = performance.now(); job = { done: 0, n };
  for (let i = 0; i < n; i++) {
    if (err) throw err; const t = Math.min(to - 1e-4, Math.max(from, (k0 + i) / fps)); await FILM.prepare(t); FILM.draw(t, { w, h, sub, fps });
    const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) }); enc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
    while (enc.encodeQueueSize > 3) await new Promise((r) => enc.addEventListener("dequeue", r, { once: true }));
    if (i % 8 === 0) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); job.done = i + 1; job.fps = ((i + 1) * 1000) / (performance.now() - a);
  }
  await enc.flush(); if (err) throw err; enc.close(); mux.finalize(); await post(name, new Blob([mux.target.buffer])); const r = { frames: n, fps: +((n * 1000) / (performance.now() - a)).toFixed(1), mb: +(mux.target.buffer.byteLength / 1e6).toFixed(1) }; job = null; return r;
}
Object.assign(FILM, { still, sheet, encode, progress });
