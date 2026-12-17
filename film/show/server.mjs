#!/usr/bin/env node
// The film as a show: npm run show
//   One page on this Mac (http://127.0.0.1:5080): a QR code and a Play button; Play starts the film; Restart, in the corner, goes back
//   to the QR code. Phones that scanned the code show the app's screen (demo/.ad/receipts-film-phone.mp4) in step with the film.
// Two servers: the stage listens on 127.0.0.1 only. The phones' server listens on the Wi-Fi and answers nothing but the address in the
// QR code (a new random one at every start). The phones must be on the same Wi-Fi as this Mac. Nothing goes over the internet.
//   --port N (stage; the phones get N + 1)   --no-open (don't open the browser)
import http from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { randomBytes } from "node:crypto"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
import { qrSvg } from "../../scripts/demo/intake.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url)), AD = path.join(HERE, "../../demo/.ad"), A = process.argv.slice(2), val = (n, d) => { const i = A.indexOf(`--${n}`); return i >= 0 ? A[i + 1] : d; };
const PORT = +val("port", process.env.PORT || 5080), PHONES = PORT + 1, KEY = randomBytes(5).toString("hex"), BASE = `/${KEY}/`;
const FILM = path.join(AD, "receipts-film.mp4"), PHONE = path.join(AD, "receipts-film-phone.mp4"), AWAKE = path.join(HERE, "../../scripts/demo/awake.mp4"), ICON = path.join(HERE, "../../assets/icon-512.png");
for (const f of [FILM, PHONE]) if (!fs.existsSync(f)) { console.error(`${path.relative(process.cwd(), f)} is missing. Make it with: ${f === FILM ? "npm run film" : "node film/render.mjs --phone"}`); process.exit(1); }

/* the Mac's address on the Wi-Fi; looked up every time, because it changes with the network */
const address = () => { const n = os.networkInterfaces(), all = Object.entries(n).flatMap(([k, l]) => (l || []).filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => [k, a.address])).filter(([k]) => /^(en|bridge)\d/.test(k)); all.sort(([a], [b]) => (b.startsWith("bridge") - a.startsWith("bridge")) || a.localeCompare(b)); return all.length ? all[0][1] : null; };
const link = () => { const a = address(); return a && `http://${a}:${PHONES}${BASE}`; };

/* what the film is doing: mode lobby | playing | paused | over, t = its second, at = this Mac's clock when it was there */
let state = { mode: "lobby", t: 0, at: Date.now(), run: 1 }; const phones = new Set(), stages = new Set();
const send = (r, o) => r.write(`data: ${JSON.stringify({ ...o, now: Date.now() })}\n\n`), tellPhones = () => { for (const r of phones) send(r, state); }, tellStages = () => { for (const r of stages) send(r, { phones: phones.size, link: link() }); };
/* Opens a stream of events and keeps it in set until the other side closes it. changed() is called at both moments. */
const stream = (q, r, set, changed) => { r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" }); r.write("retry: 1000\n\n"); q.socket.setNoDelay(true); set.add(r); q.on("close", () => { set.delete(r); changed(); }); changed(); };
// also without a change: the stage page learns of a new Wi-Fi address this way, and a phone of anything it missed
setInterval(() => { tellPhones(); tellStages(); }, 2000);

const out = (r, code, body = "", type = "text/plain; charset=utf-8", h = {}) => { r.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...h }); r.end(body); };
const page = (r, f) => out(r, 200, fs.readFileSync(path.join(HERE, f)), "text/html; charset=utf-8");
function file(q, r, f, type) { // with byte ranges: Safari plays no video without them
  const size = fs.statSync(f).size, m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range || ""); let a = 0, b = size - 1, code = 200;
  if (m && (m[1] || m[2])) { if (m[1]) { a = +m[1]; if (m[2]) b = Math.min(b, +m[2]); } else a = Math.max(0, size - +m[2]); if (a > b) return out(r, 416, "", "text/plain", { "content-range": `bytes */${size}` }); code = 206; }
  r.writeHead(code, { "content-type": type, "content-length": b - a + 1, "accept-ranges": "bytes", "cache-control": "no-store", ...(code === 206 ? { "content-range": `bytes ${a}-${b}/${size}` } : {}) }); if (q.method === "HEAD") return r.end();
  const s = fs.createReadStream(f, { start: a, end: b }); s.pipe(r); s.on("error", () => r.destroy()); r.on("close", () => s.destroy());
}
/* The stage page's server. It checks the Host header, so that a page of another site whose name leads to this Mac gets nothing.
   POST /state {mode, t} comes from stage.html at every change and once a second while the film plays; it goes to all phones. */
const stage = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(q.headers.host || "")) return out(r, 403, "only on this Mac");
  if (p === "/") return page(r, "stage.html"); if (p === "/film.mp4") return file(q, r, FILM, "video/mp4"); if (p === "/icon.png") return file(q, r, ICON, "image/png"); if (p === "/events") return stream(q, r, stages, tellStages);
  if (p === "/qr.svg") { const l = link(); return l ? out(r, 200, qrSvg(l, { quiet: 0 }), "image/svg+xml") : out(r, 404, "no Wi-Fi address"); }
  if (p === "/state" && q.method === "POST") { if (!/^application\/json/.test(q.headers["content-type"] || "")) return out(r, 415); let b = ""; q.on("data", (d) => { if ((b += d).length > 500) q.destroy(); }); q.on("end", () => { try { const j = JSON.parse(b), mode = ["lobby", "playing", "paused", "over"].find((m) => m === j.mode); if (!mode || !(j.t >= 0 && j.t < 1e4)) throw 0; state = { mode, t: j.t, at: Date.now(), run: state.run + (mode === "lobby" && state.mode !== "lobby" ? 1 : 0) }; tellPhones(); out(r, 204); } catch { out(r, 400); } }); return; }
  out(r, 404, "no");
});
/* The phones' server: reading only, and only below /<KEY>/. events = the film's state as a stream; now = this Mac's clock in ms,
   by which phone.html works out how far its own clock is off; awake.mp4 = the clip that keeps the screen on. */
const audience = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; if (!p.startsWith(BASE) || !["GET", "HEAD"].includes(q.method)) return out(r, 404, "no"); const n = p.slice(BASE.length);
  if (n === "") return page(r, "phone.html"); if (n === "film.mp4") return file(q, r, PHONE, "video/mp4"); if (n === "awake.mp4") return file(q, r, AWAKE, "video/mp4"); if (n === "icon.png") return file(q, r, ICON, "image/png");
  if (n === "events") return stream(q, r, phones, () => { tellStages(); if (phones.has(r)) send(r, state); }); if (n === "now") return out(r, 200, String(Date.now())); out(r, 404, "no");
});
const busy = (e) => { console.error(e.code === "EADDRINUSE" ? `Port ${e.port} is in use: the show may already run at http://127.0.0.1:${PORT}. Otherwise start it with --port 5090.` : e.message); process.exit(1); };
stage.on("error", busy); audience.on("error", busy);
audience.listen(PHONES, "0.0.0.0", () => stage.listen(PORT, "127.0.0.1", () => {
  console.log(`The show: http://127.0.0.1:${PORT}\nPhones:   ${link() || "no Wi-Fi address yet; join a Wi-Fi network"}\nControl-C ends it.`);
  if (process.platform === "darwin") { spawn("caffeinate", ["-di", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {}); if (!A.includes("--no-open")) spawn("open", [`http://127.0.0.1:${PORT}`], { stdio: "ignore" }).on("error", () => {}); }
}));
