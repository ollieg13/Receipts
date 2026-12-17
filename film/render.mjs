#!/usr/bin/env node
// Renders the film. See film/engine/README.md.
import http from "node:http"; import { spawn, execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import net from "node:net"; import { fileURLToPath } from "node:url";
/* FILM = this folder. AD = demo/.ad, generated and never committed. OUT = demo/.ad/film3d: captures, font, sounds and cues.
   SEG = where --final writes one video per chapter (--seg: another folder). GUL = the demo's data and private photos. */
const FILM = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(FILM), AD = path.join(ROOT, "demo/.ad"), OUT = path.join(AD, "film3d"), SEG = process.argv.includes("--seg") ? path.resolve(process.argv[process.argv.indexOf("--seg") + 1]) : path.join(OUT, "seg"), GUL = path.join(ROOT, "demo/gullick");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", A = process.argv.slice(2);
const has = (n) => A.includes(`--${n}`), val = (n, d) => { const i = A.indexOf(`--${n}`); return i >= 0 && A[i + 1] !== undefined && !A[i + 1].startsWith("--") ? A[i + 1] : d; }, num = (n, d) => (val(n) === undefined ? d : +val(n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), say = (...x) => console.log(...x);
fs.mkdirSync(SEG, { recursive: true });
const outs = new Map(); // name -> absolute path the page may write
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".mp4": "video/mp4", ".mov": "video/quicktime", ".wasm": "application/wasm" };
/* walk: every file below a folder, as paths relative to it. ls: the names directly in it, without hidden ones. Both give []
   when the folder isn't there. */
const walk = (d, rel = "", o = []) => { let l = []; try { l = fs.readdirSync(path.join(d, rel), { withFileTypes: true }); } catch { return o; } for (const e of l) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(d, r, o); else o.push(r); } return o; };
const ls = (d) => { try { return fs.readdirSync(d).filter((n) => !n.startsWith(".")); } catch { return []; } };
/* The page's own web server, on this Mac only (a free port, or --port). GET /__list: which captures, photos and scene files
   there are. GET /film/, /ad/, /photos/, /live/: the files themselves. POST /__out/<name>: the page hands over a result; it is
   only written to a path that allow() has registered. */
function serve() {
  const mounts = [["/film/", FILM], ["/ad/", AD], ["/photos/", path.join(GUL, "photos")], ["/live/", path.join(GUL, "live")]];
  const s = http.createServer((q, r) => {
    const p = decodeURIComponent(new URL(q.url, "http://x").pathname), end = (c, b, t = "text/plain") => { r.writeHead(c, { "content-type": t, "cache-control": "no-store" }); r.end(b); };
    if (p === "/__list") return end(200, JSON.stringify({ ad: [...walk(path.join(AD, "cards")).map((n) => `cards/${n}`), ...walk(path.join(OUT, "screens")).map((n) => `film3d/screens/${n}`), ...walk(path.join(OUT, "video")).map((n) => `film3d/video/${n}`)], photos: ls(path.join(GUL, "photos")), live: ls(path.join(GUL, "live")), scenes: ls(path.join(FILM, "scenes")).filter((n) => /^[a-z0-9-]+\.js$/.test(n)).sort() }), MIME[".json"]);
    if (p.startsWith("/__out/") && q.method === "POST") { const f = outs.get(p.slice(7)); if (!f) return end(403, "not asked for"); fs.mkdirSync(path.dirname(f), { recursive: true }); const w = fs.createWriteStream(f); q.pipe(w); w.on("finish", () => end(200, "ok")); w.on("error", (e) => end(500, e.message)); return; }
    const f0 = p === "/" ? path.join(FILM, "index.html") : (() => { for (const [m, d] of mounts) if (p.startsWith(m)) { const f = path.join(d, p.slice(m.length)); if (f.startsWith(d + path.sep)) return f; } return null; })();
    if (!f0) return end(404, "no"); fs.stat(f0, (e, st) => { if (e || !st.isFile()) return end(404, "no"); r.writeHead(200, { "content-type": MIME[path.extname(f0).toLowerCase()] || "application/octet-stream", "content-length": st.size, "cache-control": "no-store" }); fs.createReadStream(f0).pipe(r); });
  });
  return new Promise((r) => s.listen(num("port", 0), "127.0.0.1", () => r(s)));
}
/* The part of the Chrome DevTools protocol that is needed here: send(method, params) -> its result, on(event, function). */
class CDP {
  static async connect(u) { const ws = new WebSocket(u); await new Promise((a, b) => { ws.onopen = a; ws.onerror = () => b(new Error("no DevTools connection")); }); return new CDP(ws); }
  constructor(ws) { this.ws = ws; this.n = 0; this.p = new Map(); this.h = new Map(); ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id) { const p = this.p.get(j.id); if (p) { this.p.delete(j.id); j.error ? p[1](new Error(j.error.message)) : p[0](j.result); } } else for (const f of this.h.get(j.method) || []) f(j.params); }; ws.onclose = () => { for (const p of this.p.values()) p[1](new Error("Chrome closed")); this.p.clear(); }; }
  send(method, params = {}) { return new Promise((a, b) => { const id = ++this.n; this.p.set(id, [a, b]); this.ws.send(JSON.stringify({ id, method, params })); }); }
  on(m, f) { this.h.set(m, [...(this.h.get(m) || []), f]); }
}
let chrome, cdp, tmp, server, origin;
/* Starts the server and a headless Chrome with a temporary profile, and opens the page. Errors and warnings of the page are
   printed, each text once. stop() ends and deletes all of it, also after Ctrl-C. */
async function start() {
  server = await serve(); origin = `http://127.0.0.1:${server.address().port}`; // profiles that a run of this script left behind (its process is gone) are removed; only folders with our own pid file
  for (const n of ls(os.tmpdir())) if (n.startsWith("receipts-film-")) { const d = path.join(os.tmpdir(), n); try { const pid = +fs.readFileSync(path.join(d, "render.pid"), "utf8"); let up = true; try { process.kill(pid, 0); } catch (e) { up = e.code !== "ESRCH"; } if (pid > 0 && !up) fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "receipts-film-")); fs.writeFileSync(path.join(tmp, "render.pid"), String(process.pid));
  const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  chrome = spawn(CHROME, [`--user-data-dir=${tmp}`, `--remote-debugging-port=${port}`, "--headless=new", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio", "--no-first-run", "--no-default-browser-check", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disk-cache-size=1", "--media-cache-size=1", "--force-color-profile=srgb", "--hide-scrollbars", "--window-size=1920,1080", "--disable-frame-rate-limit", "--disable-gpu-vsync", "about:blank"], { stdio: "ignore" });
  let target; for (let i = 0; i < 100 && !target; i++) { await sleep(150); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} } if (!target) throw new Error("Chrome didn't start");
  cdp = await CDP.connect(target.webSocketDebuggerUrl); const seen = new Set(), log = (m) => { if (!seen.has(m)) { seen.add(m); say(`  page: ${m}`); } };
  cdp.on("Runtime.consoleAPICalled", (p) => { if (["error", "warning"].includes(p.type)) log(p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 1500)); }); cdp.on("Runtime.exceptionThrown", (p) => log(`exception ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  await cdp.send("Runtime.enable"); await cdp.send("Page.enable"); await open();
}
/* Loads the page and waits until its chapters are there. --final does this again before every chapter. Loading empties
   FILM.errors, so the errors of earlier chapters are only in the messages that were printed. */
async function open() { const scenes = val("scenes"); await cdp.send("Page.navigate", { url: `${origin}/?${scenes ? `scenes=${scenes}` : ""}${has("phone") ? "&flat=1" : ""}` }); for (let i = 0; i < 200; i++) { await sleep(100); try { if (await ev("!!(window.FILM && FILM.encode)")) return ev("FILM.ready.then(() => FILM.scenes.map((s) => ({ id: s.id, at: s.at, end: s.end, file: s.file })))"); } catch {} } throw new Error("the page didn't load"); }
async function ev(expression) { const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
async function stop() { try { await cdp?.send("Browser.close"); } catch {} for (let i = 0; i < 30 && chrome && chrome.exitCode === null; i++) await sleep(50); if (chrome && chrome.exitCode === null) chrome.kill("SIGKILL"); server?.close(); if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} }
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, async () => { await stop(); process.exit(130); });
/* allow: registers a file that the page may write, and returns the name for POST /__out/<name>. abs: a path as typed in the
   terminal. */
const allow = (f) => { const n = String(outs.size) + path.basename(f); outs.set(n, f); return n; }, abs = (p) => path.resolve(process.cwd(), p);
async function watch(p) { let done = false; const q = p.finally(() => { done = true; }); (async () => { let last = 0; while (!done) { await sleep(1000); if (done) break; try { const j = await ev("FILM.progress()"); if (j && Date.now() - last > 10000) { last = Date.now(); say(`    ${j.done}/${j.n} frames, ${(j.fps || 0).toFixed(1)} a second`); } } catch {} } })(); return q; }
/* Does what the options ask for, in this order: --assemble (and then nothing else), --list, --cues, --still (--sheet puts the
   stills on one picture), --preview, --phone, --final. --final tries a chapter twice; if both fail, the exit code is 1. A
   chapter whose build() throws doesn't count as failed: it comes out black, and only a printed message says so. */
async function main() {
  if (!fs.existsSync(path.join(OUT, "fonts/Archivo-Black.ttf"))) throw new Error("demo/.ad/film3d/fonts/Archivo-Black.ttf is missing");
  const t0 = Date.now(); await start(); const list = await ev("FILM.scenes.map((s) => ({ id: s.id, at: s.at, end: s.end, file: s.file }))");
  if (has("assemble")) return assemble(list);
  if (has("list")) for (const s of list) say(`${s.at} - ${s.end}  ${s.id}  (${s.file})`);
  if (has("cues")) { const c = await ev("FILM.cues()"); fs.writeFileSync(path.join(OUT, "cues.json"), JSON.stringify(c, null, 1)); say(`${c.length} cues -> demo/.ad/film3d/cues.json`); }
  if (has("still")) {
    const ts = val("still", "0").split(",").flatMap((x) => { const m = /^([\d.]+)-([\d.]+)\/([\d.]+)$/.exec(x); if (!m) return [+x]; const o = []; for (let t = +m[1]; t <= +m[2] + 1e-6; t += +m[3]) o.push(+t.toFixed(3)); return o; }), sub = num("q", num("sub", 6));
    if (has("sheet")) { const f = abs(val("sheet", path.join(OUT, "sheet.jpg"))); await ev(`FILM.sheet(${JSON.stringify(ts)}, ${JSON.stringify(allow(f))}, { sub: ${sub}, cols: ${num("cols", 4)}, cw: ${num("cw", 480)}, w: ${num("w", 960)}, h: ${num("h", 540)} })`); say(f); }
    else for (const t of ts) { const f = abs(val("out", path.join(OUT, `still-${t}.jpg`))); const g = ts.length > 1 && val("out") ? f.replace(/(\.\w+)$/, `-${t}$1`) : f; await ev(`FILM.still(${t}, ${JSON.stringify(allow(g))}, { sub: ${sub}, w: ${num("w", 1920)}, h: ${num("h", 1080)} })`); say(g); }
  }
  if (has("preview")) {
    const a = num("from", 0), b = num("to", 240), f = abs(val("out", path.join(OUT, `preview-${a}-${b}.mp4`))); const r = await watch(ev(`FILM.encode(${JSON.stringify({ from: a, to: b, w: 960, h: 540, fps: 30, sub: num("sub", 4), bitrate: 3e6, name: allow(f) })})`)); say(f, JSON.stringify(r));
  }
  if (has("phone") && !has("still")) { // the app's screen alone, upright, for the phones that follow the film (film/show)
    const end = Math.max(...list.map((s) => s.end)), f = abs(val("out", path.join(AD, "receipts-film-phone.mp4"))); const r = await watch(ev(`FILM.encode(${JSON.stringify({ from: num("from", 0), to: num("to", end), w: 540, h: 1104, fps: 30, sub: num("sub", 2), bitrate: num("rate", 1.2) * 1e6, name: allow(f + ".part") })})`)); fs.renameSync(f + ".part", f); say(f, JSON.stringify(r));
  }
  if (has("final")) {
    const a = num("from", 0), b = num("to", 240), fps = 60, only = val("only") && val("only").split(","); let first = true, bad = 0; const need = ((Math.min(b, 240) - Math.max(a, 0)) * num("rate", 12)) / 8, st = fs.statfsSync(OUT), free = (st.bavail * st.bsize) / 1e6; say(`  ${free.toFixed(0)} MB free on the disk, up to ${need.toFixed(0)} MB of segments to write`); if (free < 2 * need + 80 && !has("force")) throw new Error("not enough free disk space for the segments and the joined film (--force tries anyway, --rate 8 makes smaller files)");
    spawn("caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});
    for (const s of list) { if (s.end <= a + 1e-6 || s.at >= b - 1e-6 || (only && !only.includes(s.id))) continue; if (!first) await open(); first = false;
      const f = path.join(SEG, segName(s)); say(`  ${s.id} ${s.at} - ${s.end}`);
      for (let k = 0; k < 2; k++) try { const r = await watch(ev(`FILM.encode(${JSON.stringify({ from: s.at, to: s.end, w: 1920, h: 1080, fps, sub: num("sub", 10), bitrate: num("rate", 12) * 1e6, name: allow(f + ".part") })})`)); for (const o of ls(SEG)) if (o.startsWith(path.basename(f).slice(0, 7)) && !o.endsWith(".part")) fs.rmSync(path.join(SEG, o)); fs.renameSync(f + ".part", f); say(`    ${JSON.stringify(r)}`); break; } catch (e) { say(`    failed: ${e.message}`); if (k) bad++; await open(); } }
    const err = await ev("FILM.errors"); for (const e of err) say(`  ${e}`); if (bad) process.exitCode = 1;
  }
  for (const e of await ev("FILM.errors")) say(`  problem: ${e.split("\n").slice(0, 4).join("\n    ")}`);
  say(`${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
/* The chapter's start in ms, then its id: the files sort in film order. --final deletes older files with the same start. */
const segName = (s) => `${String(Math.round(s.at * 1000)).padStart(6, "0")}-${s.id}.mp4`;
/* Joins the chapters' videos and the sound with mux.swift, which is compiled again when its source is newer. Without mix.wav the
   film has no sound. Says when a scene file is newer than its video; changes in extras.js and engine/ are not noticed. */
function assemble(list) {
  const bin = path.join(OUT, "mux"), src = path.join(FILM, "mux.swift"), out = abs(val("out", path.join(AD, "receipts-film.mp4"))), wav = abs(val("audio", path.join(OUT, "audio/mix.wav")));
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) execFileSync("swiftc", ["-O", "-o", bin, src], { stdio: "inherit" });
  // exactly the scenes of today: old segments of scenes that were renamed or moved are left out
  const segs = [], lack = []; for (const c of list) { const f = path.join(SEG, segName(c)); if (!fs.existsSync(f)) { lack.push(`${c.id} (${c.at} - ${c.end})`); continue; } if (fs.statSync(f).mtimeMs < fs.statSync(path.join(FILM, "scenes", c.file)).mtimeMs) say(`  note: scenes/${c.file} changed after ${path.basename(f)} was rendered`); segs.push(`${c.at}=${f}`); }
  if (lack.length) { say(`  not rendered yet: ${lack.join(", ")}`); if (!has("partial")) throw new Error("nothing was joined (--partial joins what is there)"); } if (!segs.length) throw new Error("no segments: run --final first");
  execFileSync(bin, [out, fs.existsSync(wav) ? wav : "-", ...segs], { stdio: "inherit" });
}
main().then(stop, async (e) => { console.error(String(e.message || e)); process.exitCode = 1; await stop(); }).finally(() => process.exit());
