#!/usr/bin/env node
// npm run demo:record: records the stage (the 3D world, the live phones, the music; scripts/demo/stage-ad.js and what it directs) to
// a video file.
//
//   npm run demo:record                 the OLDER film, 4:00; replaces the one npm run film made -> demo/.ad/receipts-film.mp4 (H.264 + AAC, 1920x1080): the stage page
//                                       with ?film=1, directed by scripts/demo/film-copy.json. Picture, music and effects; no voice,
//                                       no lobby, no questions. About two minutes to start, then it plays in real time
//   npm run demo:record -- --lines      the same with the presenter's lines at the bottom, to practise with -> receipts-film-lines.mp4
//   npm run demo:record -- --room       the interactive ad instead (what npm run demo plays), with its voice -> demo/.ad/receipts-ad.mp4.
//                                       Nobody takes part in it: no QR code, the questions pass by in 3.5 s each. About 2:50 with the lobby
//   npm run demo:record -- --play 12    the interactive ad with 12 SIMULATED audience phones (scripts/demo/sim-room.mjs) that answer the
//                                       questions and tap like people, to demo/.ad/receipts-ad-simulated-12.mp4. Its players, taps,
//                                       percentages and winners are made up: it is for checking the film, never proof that anybody
//                                       played. 1 to 30; default 0
//   npm run demo:record -- --fast       a quick check of the interactive ad (about a minute), video only -> demo/.ad/receipts-ad-fast.mp4
//   options: --out <path>     where to write it (the extension follows the format: .webm if Chrome can't record mp4)
//            --ports <1-9>    the port set of its own demo (default 6; never 0, the demo you present from)
//            --headful        show the Chrome window (to watch it, or do a stuck step by hand and press P). The video is
//                             then the window's size, which on a laptop screen is not 1920x1080
//            --sound          play it on the speakers too (by default Chrome is muted; the recording has the sound anyway)
//            --mbps <n>       video bitrate (default 12)
//
// It runs a demo of its own and never touches the one on port set 0:
//   1. a headless Chrome of its own (a temporary profile, deleted afterwards), sized so the page is exactly 1920x1080 once
//      Chrome's own bars have appeared (it shows one a few seconds after its first page: that happens while the demo starts)
//   2. node scripts/demo/run.mjs --ports 6 --no-open --no-phone: emulators, a fresh seed, the phones, the stage and the family
//      bot (no phone gateway, so the lobby has no QR code; with --play: --phone-ip 127.0.0.1, a gateway only this Mac can
//      reach, so nobody else can join and the QR code in the video leads nowhere). Its output goes to
//      demo/.logs/set-6/record-demo.log
//   3. waits for the lobby, every phone and StageAd.ready (the ad's audio: npm run demo:ad), says if WebGL runs on the GPU (the 3D
//      world needs it: --use-angle=metal); hides ↺ Restart, the control bar, the lobby's small print for the presenter and the cursor,
//      and turns the set's lights off (StageWorld.grade: its darker look; a file is watched on a bright screen, the projector
//      gets the lights on)
//   4. captures the tab (getDisplayMedia on this tab, accepted by --auto-accept-this-tab-capture), adds the audio track of
//      StageAd.stream() and records with MediaRecorder: mp4 (avc1 + mp4a) if Chrome can, else webm (vp9 + opus)
//   5. the film: Play, and the recording starts with its first frame. The interactive ad: a moment into the recording it clicks Play
//      (2 s of lobby; with --play 7 s, while the phones come in and pick their goals). The recording pauses while the demo resets (data that isn't fresh), while the show is paused and while a
//      step is stuck (headless: the show carries on with the next step at once; --headful: after 90 s, or when you do the
//      step by hand and press P)
//   6. stops 3 s after the show is done (the film: half a second). The video is copied out of the page as it records (base64 over the DevTools
//      protocol) into <out>.part, which becomes <out> at the end. Ctrl-C stops everything and keeps <out>.part
// It stops only what it started (its run.mjs, which stops its own emulators, and its Chrome). Exit code 0: the video is written.
import { spawn } from "node:child_process";
import { closeSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ROOT, portSet, portSetIndex, setPaths } from "./ports.mjs";
import { SIM_MAX, simRoom } from "./sim-room.mjs";

const HELP = `Usage: npm run demo:record [-- --lines] [-- --room | --play <n> | --fast] [-- --out <path>] [-- --ports <1-9>] [-- --headful] [-- --sound] [-- --mbps <n>]
Records the product film (4:00, music, no voice) to demo/.ad/receipts-film.mp4, plus a minute or two to start. --lines: with the
presenter's lines at the bottom. --room: the interactive ad with its voiceover (receipts-ad.mp4); --play <n>: the same with n
simulated audience phones (1-${SIM_MAX}), whose numbers are not real people's; --fast: a quick video-only check of it.
It starts a demo of its own on port set 6 and a headless Chrome; Ctrl-C stops both.`;

/* ------------------------------------------------------------------ options */
const opt = { fast: false, out: null, set: 6, headful: false, sound: false, mbps: 12, play: 0, room: false, film: false, lines: false };
try {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v = null;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    const value = () => { if (v !== null) return v; const n = argv[++i]; if (n === undefined || n.startsWith("--")) throw new Error(`${a} needs a value`); return n; };
    if (a === "--fast") opt.fast = true;
    else if (a === "--out") opt.out = value();
    else if (a === "--ports") opt.set = portSetIndex(value());
    else if (a === "--room") opt.room = true;
    else if (a === "--film") opt.film = true;
    else if (a === "--lines") opt.lines = true;
    else if (a === "--headful") opt.headful = true;
    else if (a === "--sound") opt.sound = true;
    else if (a === "--mbps") { opt.mbps = Number(value()); if (!(opt.mbps >= 0.5 && opt.mbps <= 50)) throw new Error("--mbps needs a number from 0.5 to 50"); }
    else if (a === "--play") { opt.play = Number(value()); if (!(Number.isInteger(opt.play) && opt.play >= 0 && opt.play <= SIM_MAX)) throw new Error(`--play needs a number of simulated phones, 0 to ${SIM_MAX}`); }
    else if (a === "-h" || a === "--help") { console.log(HELP); process.exit(0); }
    else throw new Error(`Unknown option ${a}`);
  }
  if (opt.play && opt.fast) throw new Error("--play needs the whole film: a fast run asks the room nothing");
  if ((opt.film || opt.lines) && (opt.room || opt.play || opt.fast)) throw new Error("--film and --lines are the product film; --room, --play and --fast the interactive ad");
  opt.film = !(opt.room || opt.play || opt.fast);
  if (opt.set === 0) throw new Error("--ports 0 is the demo you present from: this records on a set of its own (1-9, default 6)");
} catch (e) { console.error(`${e.message}\n\n${HELP}`); process.exit(2); }

const K = opt.set, P = portSet(K), LOGS = setPaths(K).logs, HOST = "127.0.0.1";
const STAGE = `http://${HOST}:${P.stage}/`;
const LIGHTS_OFF = "window.StageWorld && StageWorld.grade ? StageWorld.grade(\"off\") : null";
const W = 1920, H = 1080, TAIL_MS = opt.film ? 500 : 3000, LEAD_MS = opt.play ? 7000 : 2000;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT_BASE = path.resolve(opt.out || path.join(ROOT, "demo", ".ad", opt.film ? (opt.lines ? "receipts-film-lines.mp4" : "receipts-film.mp4") : opt.fast ? "receipts-ad-fast.mp4" : opt.play ? `receipts-ad-simulated-${opt.play}.mp4` : "receipts-ad.mp4"));

/* ------------------------------------------------------------------ printing */
const TTY = !!process.stdout.isTTY;
const paint = (c) => (s) => (TTY ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const bold = paint("1"), dim = paint("2"), red = paint("31"), green = paint("32"), yellow = paint("33"), cyan = paint("36");
process.stdout.on("error", () => {});
const say = (m = "") => { try { console.log(m); } catch {} };
const ok = (m) => say(green("  ✓ ") + m);
const warn = (m) => say(yellow("  ! ") + m);
const info = (m) => say("    " + m);
let stepNo = 0;
const step = (t) => say("\n" + bold(`[${++stepNo}] ${t}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = (ms) => { const s = Math.max(0, Math.round((Number(ms) || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
const rel = (p) => { const r = path.relative(process.cwd(), p); return r && !r.startsWith("..") ? r : p; };
const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, "");
class Fail extends Error {}
const fail = (m) => { throw new Fail(m); };
async function until(fn, ms, every = 250) {
  const end = Date.now() + ms;
  for (;;) { if (stopping) throw new Fail("stopping"); const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
}
const canBind = (port) => new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(port, HOST, () => s.close(() => res(true))); });
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, HOST, () => { const p = s.address().port; s.close(() => res(p)); }); });
async function getJson(url, ms = 3000) { try { const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; } }

/* ------------------------------------------------------------------ what this script started, and stopping it */
const run = { demo: null, demoExit: null, demoSignalled: false, chrome: null, chromeExit: null, tmp: null, cdp: null, fd: null, part: null, written: 0, recording: false, sim: null };
let stopping = false;
const aliveChild = (c, exit) => !!c && !exit;
function killChromeNow() { // synchronous, last resort: Chrome runs in a process group of its own (detached), helpers included
  if (run.chrome && !run.chromeExit) { try { process.kill(-run.chrome.pid, "SIGKILL"); } catch { try { run.chrome.kill("SIGKILL"); } catch {} } }
}
process.on("exit", () => {
  killChromeNow();
  signalDemo(); // run.mjs stops its emulators itself
  if (run.tmp) try { rmSync(run.tmp, { recursive: true, force: true }); } catch {}
});
async function stopChrome() {
  if (!run.chrome || run.chromeExit) return;
  try { if (run.cdp && !run.cdp.closed) await run.cdp.send("Browser.close", {}, 3000); } catch {}
  if (!(await waitFor(() => run.chromeExit, 5000))) {
    try { process.kill(-run.chrome.pid, "SIGTERM"); } catch {}
    if (!(await waitFor(() => run.chromeExit, 3000))) killChromeNow();
  }
}
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(200); } return !!fn(); };
function signalDemo() { // once: run.mjs takes a second signal more than 1.5 s later as "hurry up" (it then kills its emulators)
  if (!aliveChild(run.demo, run.demoExit) || run.demoSignalled) return;
  run.demoSignalled = true;
  try { run.demo.kill("SIGTERM"); } catch {}
}
async function stopDemo() {
  if (!aliveChild(run.demo, run.demoExit)) return;
  info(dim(`Stopping its demo (port set ${K})…`));
  signalDemo();
  if (!(await waitFor(() => run.demoExit, 45000))) { warn("Its demo didn't stop in 45 s: killing it"); try { run.demo.kill("SIGKILL"); } catch {} await waitFor(() => run.demoExit, 3000); }
}
async function cleanup() {
  if (run.sim) run.sim.close();
  await stopChrome();
  await stopDemo();
  if (run.tmp) { try { rmSync(run.tmp, { recursive: true, force: true }); } catch {} run.tmp = null; }
}
/* Ctrl-C: keep what was recorded so far (<out>.part), then stop everything. A second Ctrl-C: at once. */
let firstSignal = 0;
async function onSignal(sig) {
  if (stopping) {
    if (Date.now() - firstSignal > 1500) { say(red("Forcing everything to stop…")); killChromeNow(); process.exit(130); }
    return;
  }
  stopping = true; firstSignal = Date.now();
  signalDemo(); // now, with the terminal's own Ctrl-C to it (the same keypress, not a second one)
  say(`\n${sig === "SIGINT" ? "Ctrl-C" : sig}: stopping…`);
  if (run.recording) {
    try { await Promise.race([evalIn("window.__rec.stop()"), sleep(4000)]); await Promise.race([drain(true), sleep(6000)]); } catch {}
    closeOut();
    if (run.written) warn(`What was recorded is in ${rel(run.part)} (${mb(run.written)}, cut off)`);
  }
  await cleanup();
  process.exit(130);
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => onSignal(sig));

/* ------------------------------------------------------------------ the DevTools protocol (Node 22's WebSocket) */
class CDP {
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("couldn't connect to Chrome's DevTools port")); });
    return new CDP(ws);
  }
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map(); this.handlers = new Map(); this.closed = false;
    ws.onmessage = (m) => {
      let j; try { j = JSON.parse(m.data); } catch { return; }
      if (j.id && this.pending.has(j.id)) {
        const p = this.pending.get(j.id); this.pending.delete(j.id); clearTimeout(p.t);
        if (j.error) p.rej(new Error(`${p.method}: ${j.error.message}`)); else p.res(j.result);
      } else if (j.method) for (const fn of this.handlers.get(j.method) || []) try { fn(j.params || {}); } catch {}
    };
    ws.onclose = () => {
      this.closed = true;
      for (const p of this.pending.values()) { clearTimeout(p.t); p.rej(new Error("Chrome closed the DevTools connection")); }
      this.pending.clear();
      for (const fn of this.handlers.get("close") || []) try { fn(); } catch {}
    };
  }
  send(method, params = {}, ms = 60000) {
    if (this.closed) return Promise.reject(new Error("Chrome closed the DevTools connection"));
    return new Promise((res, rej) => {
      const id = ++this.seq;
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`${method}: no answer in ${Math.round(ms / 1000)} s`)); }, ms);
      this.pending.set(id, { res, rej, t, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}
async function evalIn(expression, { gesture = false, ms = 60000 } = {}) {
  const r = await run.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: gesture }, ms);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error((d.exception && (d.exception.description || d.exception.value)) || d.text || "an error in the page");
  }
  return r.result ? r.result.value : undefined;
}

/* ------------------------------------------------------------------ in the page: the recorder
   window.__rec: capture() (getDisplayMedia of this tab), setup({audio, mbps}) (the MediaRecorder; with audio: StageAd.stream()'s
   track), start/pause/resume/stop, take(max) (base64 of what was recorded since the last take, at most max bytes unless one
   chunk is bigger). It follows the player: pauses while the show is paused or stuck, and while a reset before the first step
   takes more than 2.5 s; resumes when it plays. Events go to Node through the __recordAd binding. */
const PAGE_JS = String.raw`(() => {
  if (window.__rec) return "again";
  const css = document.createElement("style");
  css.id = "record-ad-css";
  css.textContent = "#fx-restart, #bar, #top .live, #lb-self, #lobby :is(.lb-foot, #lb-play-sub, .rm-key) { display: none !important; } html, body, body * { cursor: none !important; }";
  document.head.appendChild(css);
  const send = (o) => { try { window.__recordAd(JSON.stringify(o)); } catch (e) {} };
  const TYPES = {
    av: ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.4d0028,mp4a.40.2", "video/mp4;codecs=avc1.42E028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4",
      "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"],
    v: ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.4d0028", "video/mp4;codecs=avc1.42E028", "video/mp4;codecs=avc1", "video/mp4",
      "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
  };
  const R = window.__rec = {
    video: null, rec: null, armed: false, chunks: [], bytes: 0, activeMs: 0, segAt: 0, stopped: null, resetT: 0, ended: false,
    async capture() {
      const s = await Promise.race([
        navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, width: { max: ${W} }, height: { max: ${H} } }, audio: false,
          preferCurrentTab: true, selfBrowserSurface: "include", surfaceSwitching: "exclude", monitorTypeSurfaces: "exclude" }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("getDisplayMedia didn't answer in 20 s")), 20000)),
      ]);
      R.video = s.getVideoTracks()[0];
      R.video.addEventListener("ended", () => send({ kind: "fatal", error: "the tab capture ended" }));
      return R.video.getSettings();
    },
    setup(o) {
      const tracks = [R.video];
      let audio = null;
      if (o.audio && window.StageAd && typeof StageAd.stream === "function") { const st = StageAd.stream(); audio = st && st.getAudioTracks()[0]; if (audio) tracks.push(audio); }
      const type = TYPES[audio ? "av" : "v"].find((t) => MediaRecorder.isTypeSupported(t));
      if (!type) throw new Error("this Chrome's MediaRecorder can record neither mp4 nor webm");
      const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: Math.round(o.mbps * 1e6), audioBitsPerSecond: 192000 });
      rec.ondataavailable = (e) => { if (e.data && e.data.size) { R.chunks.push(e.data); R.bytes += e.data.size; } };
      rec.onerror = (e) => send({ kind: "fatal", error: "MediaRecorder: " + ((e.error && e.error.message) || "error") });
      R.stopped = new Promise((res) => rec.addEventListener("stop", res));
      R.rec = rec;
      const st = R.video.getSettings();
      return { type: rec.mimeType || type, audio: !!audio, width: st.width, height: st.height };
    },
    start() { R.rec.start(1000); R.segAt = performance.now(); },
    pause() { if (R.rec && R.rec.state === "recording") { R.rec.pause(); R.activeMs += performance.now() - R.segAt; send({ kind: "rec", what: "paused" }); } },
    resume() { if (R.rec && R.rec.state === "paused" && !R.ended) { R.rec.resume(); R.segAt = performance.now(); send({ kind: "rec", what: "resumed" }); } },
    async stop() {
      clearTimeout(R.resetT);
      if (!R.rec) return 0;
      if (R.rec.state !== "inactive") { if (R.rec.state === "recording") R.activeMs += performance.now() - R.segAt; R.ended = true; R.rec.stop(); }
      await R.stopped;
      try { R.video.stop(); } catch (e) {}
      return Math.round(R.activeMs);
    },
    async take(max) {
      const parts = []; let n = 0;
      while (R.chunks.length && (n === 0 || n + R.chunks[0].size <= max)) { const c = R.chunks.shift(); parts.push(c); n += c.size; }
      if (!n) return "";
      const url = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(new Blob(parts)); });
      return url.slice(url.indexOf(",") + 1);
    },
    onState(d) {
      const r = R.rec;
      if (!r || (r.state === "inactive" && !R.armed) || R.ended) return;
      const st = String(d.state || ""), stuck = st === "error" && window.StagePlayer && StagePlayer.busy;
      clearTimeout(R.resetT);
      if (st === "playing" && R.armed) { R.armed = false; R.start(); send({ kind: "rec", what: "started" }); } // the film: from its first frame
      else if (st === "playing") R.resume();
      else if (st === "paused" || stuck) R.pause();
      else if (st === "resetting" && !R.armed) R.resetT = setTimeout(R.pause, 2500); // a real reset: 10-30 s of "Getting the demo ready…"
    },
  };
  addEventListener("player:state", (e) => {
    const d = e.detail || {};
    R.onState(d);
    send({ kind: "state", state: d.state, error: d.error || null, busy: !!(window.StagePlayer && StagePlayer.busy) });
  });
  addEventListener("player:step", (e) => {
    const d = e.detail || {};
    send({ kind: "step", index: d.index, total: d.total, id: d.id, scene: d.scene, label: d.label, elapsedMs: d.elapsedMs });
  });
  addEventListener("resize", () => { if (R.rec && R.rec.state !== "inactive") send({ kind: "resize", width: innerWidth, height: innerHeight }); });
  return "ok";
})()`;

/* ------------------------------------------------------------------ copying the video out of the page */
let draining = null;
function drain(all = false) {
  if (draining) return draining.then(() => (all ? drain(true) : undefined));
  draining = (async () => {
    try {
      for (;;) {
        const b64 = await evalIn(`window.__rec.take(${4 << 20})`, { ms: 30000 });
        if (!b64) break;
        const buf = Buffer.from(b64, "base64");
        writeSync(run.fd, buf);
        run.written += buf.length;
        if (!all) break;
      }
    } finally { draining = null; }
  })();
  return draining;
}
function closeOut() { if (run.fd !== null) { try { closeSync(run.fd); } catch {} run.fd = null; } }

/* ------------------------------------------------------------------ the window: exactly W x H of page (headless)
   Chrome adds bars above the page that shrink it: one some seconds after it starts (on a fresh profile; later when the
   machine is busy) and "sharing this tab" once the capture starts. In an mp4, the frames after a size change can't be
   decoded until the size comes back, so: wait for the first bar, capture, wait for the second, then fit the window until
   the page is W x H and has stayed so for 1.5 s. A bar that still comes while recording gets the window fitted again at
   once (a moment of broken video, then fine). */
const uiHeight = () => evalIn("outerHeight - innerHeight"); // Chrome's own bars above the page, in px
const waitForBar = (base, ms) => until(async () => (await uiHeight().catch(() => base)) > base, ms, 200);
async function fitViewport() {
  const { windowId } = await run.cdp.send("Browser.getWindowForTarget", {});
  for (let i = 0; i < 6; i++) {
    const [w, h] = await evalIn("[innerWidth, innerHeight]");
    if (w === W && h === H) return true;
    const { bounds } = await run.cdp.send("Browser.getWindowBounds", { windowId });
    await run.cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: bounds.width + W - w, height: bounds.height + H - h } });
    await sleep(300);
  }
  return false;
}
async function settleViewport() {
  const end = Date.now() + 20000;
  let since = 0;
  while (Date.now() < end) {
    await fitViewport();
    const [w, h] = await evalIn("[innerWidth, innerHeight]");
    if (w === W && h === H) { if (!since) since = Date.now(); else if (Date.now() - since >= 1500) return true; }
    else since = 0;
    await sleep(250);
  }
  return false;
}

/* ------------------------------------------------------------------ main */
async function main() {
  if (opt.film) say(bold(`Recording the film${opt.lines ? " with the presenter's lines" : ""}`) + dim(`  port set ${K}, ${opt.headful ? "a Chrome window" : "headless Chrome"}`));
  else say(bold(`Recording the interactive ad${opt.play ? ` with ${opt.play} simulated phones` : ""}${opt.fast ? " (fast: a quick video-only check)" : ""}`) + dim(`  port set ${K}, ${opt.headful ? "a Chrome window" : "headless Chrome"}`));

  /* 1. Chrome first: on a fresh profile it adds a bar above the page a few seconds after its first real page (which
     shrinks the page). Get that over with on Chrome's own /json/version page while the demo starts. */
  const ports = [...P.emulatorPorts, P.app, ...P.phones, ...P.phones.map((x) => x + 10), P.stage, P.upload, ...(opt.play ? [P.mobile, P.mobileFirestore, P.mobileAuth] : [])];
  const busy = [];
  for (const p of ports) if (!(await canBind(p))) busy.push(p);
  if (busy.length) fail(`Port set ${K} is busy (${busy.join(", ")}): is a demo or a test running on it? Stop it, or pick another set: npm run demo:record -- --ports 7`);
  if (!existsSync(CHROME)) fail(`Google Chrome isn't at ${CHROME}`);
  mkdirSync(LOGS, { recursive: true });
  run.tmp = mkdtempSync(path.join(os.tmpdir(), "receipts-record-"));

  step(`Chrome (${opt.headful ? "a window" : "headless"}, a temporary profile)`);
  const profile = path.join(run.tmp, "chrome");
  mkdirSync(path.join(profile, "Default"), { recursive: true });
  // the same quiet profile as run.mjs's stage window: no password, autofill or translate offers during the Day-1 sign-up
  writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({
    credentials_enable_service: false, credentials_enable_autosignin: false, profile: { password_manager_enabled: false },
    autofill: { enabled: false, profile_enabled: false, credit_card_enabled: false }, translate: { enabled: false },
  }));
  const cdpPort = await freePort();
  const chromeArgs = [
    `--user-data-dir=${profile}`, `--remote-debugging-port=${cdpPort}`,
    "--auto-accept-this-tab-capture", "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    `--window-size=${W},${H}`, "--no-first-run", "--no-default-browser-check", "--force-color-profile=srgb", "--hide-scrollbars",
    "--use-angle=metal", "--enable-gpu", // the 3D world: without them a headless Chrome draws WebGL on the CPU
    ...(opt.headful ? [] : ["--headless=new"]), ...(opt.sound ? [] : ["--mute-audio"]),
    "about:blank",
  ];
  run.chrome = spawn(CHROME, chromeArgs, { detached: true, stdio: "ignore" });
  run.chrome.on("exit", (code, sig) => { run.chromeExit = { code, sig }; });
  run.chrome.on("error", (e) => { run.chromeExit = { error: e.message }; });
  const target = await until(async () => {
    if (run.chromeExit) fail(`Chrome stopped at once: ${JSON.stringify(run.chromeExit)}`);
    const list = await getJson(`http://${HOST}:${cdpPort}/json/list`, 1500);
    return list && list.find((t) => t.type === "page");
  }, 30000, 300);
  if (!target) fail("Chrome didn't open a tab in 30 s");
  run.cdp = await CDP.connect(target.webSocketDebuggerUrl);
  const pageLog = createWriteStream(path.join(LOGS, "record-page.log")); // the page's errors and warnings
  pageLog.on("error", () => {});
  const events = [];
  let wake = null;
  const push = (e) => { events.push(e); if (wake) { const w = wake; wake = null; w(); } };
  run.cdp.on("Runtime.bindingCalled", (p) => { if (p.name === "__recordAd") { try { push(JSON.parse(p.payload)); } catch {} } });
  run.cdp.on("Runtime.exceptionThrown", (p) => pageLog.write(`[exception] ${(p.exceptionDetails && ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text)) || ""}\n`));
  run.cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") pageLog.write(`[${p.type}] ${(p.args || []).map((a) => a.value !== undefined ? a.value : a.description || "").join(" ")}\n`); });
  run.cdp.on("Runtime.executionContextsCleared", () => { if (run.recording) push({ kind: "fatal", error: "the stage page reloaded" }); });
  run.cdp.on("close", () => { if (!stopping) push({ kind: "fatal", error: "Chrome closed" }); });
  await run.cdp.send("Runtime.enable");
  await run.cdp.send("Runtime.addBinding", { name: "__recordAd" });
  const ui0 = await uiHeight().catch(() => null);
  await run.cdp.send("Page.navigate", { url: `http://${HOST}:${cdpPort}/json/version` });
  const startupBar = ui0 === null ? Promise.resolve(null) : waitForBar(ui0, 30000).catch(() => null);
  ok(`Chrome ${opt.headful ? "window" : "(headless)"}${opt.sound ? "" : ", muted (the recording has the sound)"}`);

  /* 2. a demo of its own */
  step(`A demo of its own on port set ${K} (stage ${P.stage})`);
  const desktop = path.join(run.tmp, "desktop"); // run.mjs puts its copy of the live photo here, not on your Desktop
  mkdirSync(desktop, { recursive: true });
  const demoLog = path.join(LOGS, "record-demo.log");
  const logStream = createWriteStream(demoLog);
  logStream.on("error", () => {});
  let out = "";
  const args = [path.join(ROOT, "scripts", "demo", "run.mjs"), "--ports", String(K), "--no-open", ...(opt.play ? ["--phone-ip", HOST] : ["--no-phone"])];
  info(dim(`node scripts/demo/run.mjs ${args.slice(1).join(" ")}   (log: ${rel(demoLog)})`));
  run.demo = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(K), NO_UPDATE_NOTIFIER: "1", DEMO_DESKTOP: desktop }, stdio: ["ignore", "pipe", "pipe"] });
  let partial = "";
  const onOut = (d) => {
    const s = d.toString(); out += s; logStream.write(s);
    if (out.length > 400000) out = out.slice(-200000);
    partial += s;
    const lines = partial.split("\n"); partial = lines.pop();
    for (const l of lines) { const m = /^\[(\d+)\] (.+)$/.exec(stripAnsi(l).trim()); if (m) info(dim(`demo [${m[1]}] ${m[2]}`)); }
  };
  run.demo.stdout.on("data", onOut); run.demo.stderr.on("data", onOut);
  run.demo.on("exit", (code, sig) => { run.demoExit = { code, sig }; });
  run.demo.on("close", () => logStream.end()); // after its output has been read to the end
  const t0 = Date.now();
  const ready = await until(() => (/READY\s+Receipts demo/.test(stripAnsi(out)) && /Ctrl-C stops everything/.test(stripAnsi(out)) ? "ready" : run.demoExit ? "exit" : null), 300000, 300);
  if (ready !== "ready") {
    const tail = stripAnsi(out).trim().split("\n").slice(-20).map((l) => "      " + l).join("\n");
    fail(`Its demo ${ready === "exit" ? `stopped (${JSON.stringify(run.demoExit)})` : "didn't get to READY in 5 minutes"}. The end of ${rel(demoLog)}:\n${tail}`);
  }
  if (!(await until(async () => { const h = await getJson(STAGE + "__health"); return h && h.ok; }, 15000))) fail(`The stage at ${STAGE} doesn't answer`);
  ok(`Demo READY after ${Math.round((Date.now() - t0) / 1000)} s: stage ${STAGE}`);
  if (!(await startupBar)) info(dim("(Chrome showed no start-up bar)"));
  await run.cdp.send("Page.navigate", { url: STAGE + (opt.film ? "?film=1" + (opt.lines ? "&lines=1" : "") : "?lobby=1") });

  /* 3. the lobby, the phones, the ad's audio */
  step(opt.film ? "The stage, the phones and the music" : "The lobby, the phones and the ad's audio");
  const look = () => evalIn(`(() => {
    const S = window.Stage, L = document.getElementById("lobby");
    const phones = S && S.config ? S.phones().map((k) => { const p = S.phone(k); return [k, !!(p && p.ready)]; }) : [];
    return { stage: !!(S && S.config), player: !!window.StagePlayer, ad: !!window.StageAd, retired: !!(S && S.retired),
      lobby: !!(L && !L.hidden && document.body.classList.contains("fx-lobby")), play: !!document.getElementById("lb-play"), phones };
  })()`).catch(() => null);
  const lobby = await until(async () => { const s = await look(); return s && s.stage && s.player && (s.lobby || opt.film) ? s : null; }, 60000, 400);
  if (!lobby) { const s = await look(); fail(`The stage didn't show ${opt.film ? "itself" : "its lobby"} with the player in 60 s (${JSON.stringify(s)})`); }
  ok(`${opt.film ? "Stage" : "Lobby"} up, the player loaded`);
  const phones = await until(async () => { const s = await look(); return s && s.phones.length && s.phones.every(([, r]) => r) ? s : null; }, 90000, 500);
  if (phones) ok(`Every phone has drawn (${phones.phones.map(([k]) => k).join(", ")})`);
  else warn("Some phones are still loading after 90 s: the player waits for them");
  const gpu = await evalIn(`(() => { try { const g = document.createElement("canvas").getContext("webgl2"); if (!g) return ""; const d = g.getExtension("WEBGL_debug_renderer_info"), n = String(g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER)); const l = g.getExtension("WEBGL_lose_context"); if (l) l.loseContext(); return n; } catch (e) { return ""; } })()`).catch(() => "");
  if (!gpu) warn("No WebGL in this Chrome: the film falls back to its flat 2D version");
  else if (/swiftshader|software|llvmpipe/i.test(gpu)) warn(`WebGL runs on the CPU (${gpu}): the 3D world will stutter`);
  else ok(`WebGL on the GPU (${gpu.replace(/^ANGLE \(|\)$/g, "").slice(0, 70)})`);
  let audio = false, noAudio = "";
  if (opt.fast) noAudio = "--fast records video only (the ad stays silent in a fast run)";
  else {
    const hasAd = await until(async () => { const s = await look(); return s && s.ad; }, 5000, 250);
    if (!hasAd) noAudio = "window.StageAd is missing (scripts/demo/stage-ad.js isn't loaded by the stage)";
    else {
      const r = await evalIn(`Promise.race([Promise.resolve(window.StageAd.ready).then((v) => v === false ? "false" : "true", (e) => "error: " + ((e && e.message) || e)), new Promise((r) => setTimeout(() => r("timeout"), 60000))])`, { ms: 70000 });
      if (r === "true") { audio = true; ok("The ad's audio is decoded (StageAd.ready)"); }
      else noAudio = r === "false" ? "StageAd.ready said there is no ad audio (render it: npm run demo:ad)" : r === "timeout" ? "StageAd.ready didn't settle in 60 s" : `StageAd.ready failed (${r})`;
    }
  }
  if (noAudio) warn(`Video only: ${noAudio}`);
  const fresh = await until(async () => { const s = await getJson(STAGE + "__stage/state"); return s && s.fresh === true; }, 30000, 1000);
  if (fresh) ok("Fresh demo data: Play starts at once");
  else warn("The data isn't fresh: Play resets the demo first (10-30 s; the recording waits for it)");
  const injected = await evalIn(PAGE_JS);
  if (injected !== "ok" && injected !== "again") fail("Couldn't set up the recorder in the page");
  if (!opt.film) { // (the film goes onto a projector in a lit room: it keeps the lights on)
    const look3d = await evalIn(LIGHTS_OFF).catch(() => null);
    if (look3d === "off") info(dim("Lights off: the darker look, for a screen"));
  }
  info(dim("Hid ↺ Restart, the control bar and the cursor"));

  /* 4. capture the tab and set up the recorder */
  step("Capturing the tab");
  if (!opt.headful) await fitViewport().catch(() => false);
  const uiBefore = await uiHeight();
  let cap;
  try { cap = await evalIn("window.__rec.capture()", { gesture: true, ms: 30000 }); }
  catch (e) { fail(`Couldn't capture the tab: ${e.message}`); }
  if (!opt.headful && !(await waitForBar(uiBefore, 5000))) info(dim("(no \"sharing this tab\" bar)"));
  const settled = opt.headful ? (await sleep(1500), false) : await settleViewport().catch(() => false);
  const [vw, vh] = await evalIn("[innerWidth, innerHeight]");
  if (settled) ok(`Page is ${vw}x${vh}`);
  else if (vw !== W || vh !== H) warn(`The page is ${vw}x${vh}, not ${W}x${H}${opt.headful ? " (a Chrome window can't be bigger than the screen; headless can)" : ""}`);
  const rec = await evalIn(`window.__rec.setup(${JSON.stringify({ audio, mbps: opt.mbps })})`);
  if (audio && !rec.audio) { audio = false; warn("Video only: StageAd.stream() has no audio track"); }
  const ext = /mp4/i.test(rec.type) ? "mp4" : "webm";
  const outFile = OUT_BASE.replace(/\.(mp4|webm|mov|m4v|mkv)$/i, "") + "." + ext;
  if (ext !== "mp4") warn(`This Chrome can't record mp4 here: writing webm (${rec.type})`);
  mkdirSync(path.dirname(outFile), { recursive: true });
  run.part = outFile + ".part";
  run.fd = openSync(run.part, "w");
  ok(`${rec.width}x${rec.height} (capture ${cap.width}x${cap.height}), ${rec.type}, ${audio ? "with the ad's audio" : "no audio"}, ${opt.mbps} Mbit/s`);

  /* 5. record, then Play */
  step(`Recording to ${rel(outFile)}`);
  await evalIn(opt.film ? "window.__rec.armed = true" : "window.__rec.start()");
  run.recording = true;
  if (opt.play) {
    const s = await getJson(STAGE + "__stage/state"), url = s && s.phone && s.phone.audienceUrl;
    if (!url) fail("The demo has no audience link, so the simulated phones can't come in");
    simRoom({ url, n: opt.play }).then((r) => { run.sim = r; if (stopping) r.close(); info(`${r.phones} simulated phones are in (not people: the film's numbers about the room are made up)`); }, (e) => push({ kind: "fatal", error: "the simulated phones: " + e.message }));
  }
  const drainLoop = (async () => { while (run.recording && !stopping) { try { await drain(); } catch (e) { if (!stopping) push({ kind: "fatal", error: "copying the video out: " + e.message }); return; } await sleep(2000); } })();
  if (!opt.film) { await sleep(LEAD_MS); await evalIn(LIGHTS_OFF).catch(() => null); }
  const playedAt = Date.now();
  if (opt.fast) {
    await evalIn("(window.StagePlayer.play({ fast: true }), true)", { gesture: true });
    info("Play (fast)");
  } else if (opt.film) {
    await evalIn("(window.StageAd.unlock(), window.StagePlayer.play(), true)", { gesture: true });
    info("Play");
  } else {
    try { await evalIn("window.StageAd && window.StageAd.unlock && window.StageAd.unlock(), true", { gesture: true }); } catch {}
    const btn = await evalIn(`(() => { const l = document.getElementById("lb-play-label"); const b = document.getElementById("lb-play") || (l && (l.closest("button") || l));
      if (!b) return null; const r = b.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
    if (btn) {
      const mouse = (type, extra = {}) => run.cdp.send("Input.dispatchMouseEvent", { type, x: btn.x, y: btn.y, ...extra });
      await mouse("mouseMoved"); await mouse("mousePressed", { button: "left", buttons: 1, clickCount: 1 }); await mouse("mouseReleased", { button: "left", buttons: 0, clickCount: 1 });
      await run.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: 4 }); // off the phones, so nothing stays hovered
      info("Clicked ▶ Play");
    }
    const began = await until(() => events.some((e) => e.kind === "state" && (e.state === "resetting" || e.state === "playing")) || null, 5000, 100);
    if (!began) { await evalIn("(window.StagePlayer.play(), true)", { gesture: true }); info(btn ? "Play didn't start it: StagePlayer.play()" : "No Play button: StagePlayer.play()"); }
  }

  /* follow the show */
  const limit = (opt.fast ? 6 : 12) * 60000;
  let state = "", started = false, total = 0, done = false, stuckCount = 0;
  const stuckSteps = [], resizes = [];
  let stuckSince = 0, lastStep = null, resetNoted = false;
  while (!done) {
    if (stopping) return;
    if (!events.length) {
      await Promise.race([new Promise((r) => { wake = r; }), sleep(1000)]);
      wake = null;
      if (Date.now() - playedAt > limit) fail(`The show hasn't finished after ${Math.round(limit / 60000)} minutes (last state: ${state || "none"})`);
      if (stuckSince && Date.now() - stuckSince > (opt.headful ? 90000 : 1500)) {
        stuckSince = 0;
        info(yellow("  carrying on with the next step (StagePlayer.resume())"));
        await evalIn("window.StagePlayer.resume()").catch(() => {});
      }
      if (state === "resetting" && !started && !resetNoted && Date.now() - playedAt > 3500) { resetNoted = true; info(dim("Resetting the demo first: the recording waits")); }
      continue;
    }
    const e = events.shift();
    if (e.kind === "fatal") fail(e.error);
    else if (e.kind === "resize") {
      if (e.width === rec.width && e.height === rec.height) continue; // back to the recording's size
      if (!opt.headful) await fitViewport().catch(() => false);
      const where = lastStep ? `during "${lastStep.label || lastStep.id}"` : "before the first step";
      if (!resizes.includes(where)) { resizes.push(where); warn(`Chrome changed the page's size while recording (${e.width}x${e.height}, ${where})${opt.headful ? "" : ": fitted it back"}. The video glitches there for a moment`); }
    }
    else if (e.kind === "rec") { if (started) info(dim(`recording ${e.what}`)); }
    else if (e.kind === "step") {
      total = e.total || total; started = true; lastStep = e;
      say(`  ${dim(clock(e.elapsedMs))}  ${cyan(`${(e.index || 0) + 1}/${e.total}`)}  ${e.label || e.id}${e.scene ? dim("  · " + e.scene) : ""}  ${dim(mb(run.written))}`);
    } else if (e.kind === "state") {
      const was = state; state = e.state;
      if (state === "playing") { stuckSince = 0; if (was !== "playing") info(dim(was === "resetting" || !was ? "playing" : "playing again")); }
      else if (state === "paused") info(yellow("paused (P on the stage): the recording waits"));
      else if (state === "error" && e.busy) {
        stuckCount++; stuckSince = Date.now();
        stuckSteps.push(`${lastStep ? lastStep.label || lastStep.id : "?"}: ${e.error}`);
        warn(`Stuck: ${e.error}${opt.headful ? ". Do it by hand in the Chrome window and press P (carries on by itself in 90 s)" : ""}`);
      } else if (state === "error") fail(`The show stopped: ${e.error || "an error"}`);
      else if (state === "idle" && (started || was)) fail("The show was stopped (Esc, Restart or a new Play)");
      else if (state === "done") done = true;
    }
  }
  ok(`The show is done${stuckCount ? `, with ${stuckCount} stuck step${stuckCount === 1 ? "" : "s"} skipped` : ""}; ${TAIL_MS / 1000} s more`);
  await sleep(TAIL_MS);

  /* 6. stop and write the file */
  const activeMs = await evalIn("window.__rec.stop()", { ms: 30000 });
  run.recording = false;
  await drainLoop;
  await drain(true);
  closeOut();
  renameSync(run.part, outFile);
  run.part = null;
  const size = statSync(outFile).size;
  say("\n" + green(bold(`  Wrote ${rel(outFile)}`)));
  info(`${mb(size)}, about ${clock(activeMs)} long, ${rec.width}x${rec.height}, ${rec.type}`);
  if (run.sim) warn(`The room in it is simulated: ${opt.play} pretend phones, ${run.sim.sent.answers} answers, ${run.sim.sent.taps} taps. Never show its numbers as a real audience`);
  info(audio ? opt.film ? "Audio: the music and effects, no voice" : "Audio: the ad's music and voiceover" : `Audio: none (${noAudio || "no audio track"})`);
  if (stuckSteps.length) for (const s of stuckSteps) warn(`stuck and skipped: ${s}`);
  if (resizes.length) warn(`the page changed size while recording (${resizes.join(", ")}): check the video there`);
  if (!ext.startsWith("mp4")) info(dim("webm: QuickTime can't open it; Chrome can"));
}

main().then(async () => {
  if (stopping) return;
  stopping = true;
  await cleanup();
  process.exit(0);
}, async (e) => {
  if (stopping && e instanceof Fail && e.message === "stopping") return; // Ctrl-C: onSignal finishes
  if (stopping) return;
  stopping = true;
  say("\n" + red(bold("Recording failed: ")) + (e instanceof Fail ? e.message : (e && e.stack) || e));
  if (run.recording) {
    try { await Promise.race([evalIn("window.__rec.stop()"), sleep(4000)]); await Promise.race([drain(true), sleep(6000)]); } catch {}
    run.recording = false;
  }
  closeOut();
  if (run.part && run.written) warn(`What was recorded is in ${rel(run.part)} (${mb(run.written)})`);
  await cleanup();
  process.exit(1);
});
