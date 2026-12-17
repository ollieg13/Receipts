// The self-playing show's plumbing, in a headless Chrome, without emulators or the app:
//   scripts/demo/demo-bridge.js   contract [B]: every command op, and who it obeys (only the stage that framed it: not a
//                                 sibling frame, not an opaque-origin parent, not a message with the wrong source)
//   scripts/demo/stage.html       contract [C]: window.Stage, "stage:ready" / "stage:scene" / "stage:state"
//   scripts/demo/stage-player.js  contract [C]: StagePlayer (the reset before Play, taps that wait / re-tap once / get stuck,
//                                 typing, the demo password typed inside the phone, the workout photo and the drawn
//                                 stand-in, pause / resume / stop, a reset from elsewhere, Play from the server, reports,
//                                 the work done off screen and its hand-over, the room's questions, the film's holds),
//                                 and the show itself (12 steps at their times, its data in step with the JSON files)
//   scripts/demo/autoplay.mjs     the terminal's thin client: follows the show, exit 0 when done, 1 when stuck
// The stage is the real one (scripts/demo/stage.mjs createStageServer + stage.html); the phones are a small lab page with
// the real bridge, on their own origins. The effects (stage-fx.js/.css) are left out (empty files): they are FX's own tests.
//
//   DEMO_PORT_SET=8 node tests/demo-bridge.test.mjs     (7 ports from 30100 + 10 * (set % 10), set 8: 30180-30186; the
//                                                        next free block of 30100-30199 when those are taken)
//
// It never binds a port of the real demo (set 0) and uses its own Chrome with a temporary profile (stopped at the end).
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { ROOT, portSetIndex } from "../scripts/demo/ports.mjs";
import { createStageServer, STAGE_FILES } from "../scripts/demo/stage.mjs";

const K = process.env.DEMO_PORT_SET ? portSetIndex() : 8;
const canBind = (port) => new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(port, "127.0.0.1", () => s.close(() => res(true))); });
/* seven ports in 30100-30199: the block of this port set (30100 + 10 * (set % 10)), or the next free one */
let BASE = 0;
for (let i = 0; i < 10 && !BASE; i++) {
  const b = 30100 + ((K + i) % 10) * 10;
  let free = true;
  for (let p = b; p < b + 7 && free; p++) free = await canBind(p);
  if (free) BASE = b;
}
if (!BASE) { console.error("tests/demo-bridge.test.mjs: no seven free ports in 30100-30199 (another run?)"); process.exit(1); }
const PORT = { stage: BASE, app: BASE + 1, phones: [BASE + 2, BASE + 3, BASE + 4], evil: BASE + 5, lab: BASE + 6 };
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BRIDGE_FILE = path.join(ROOT, "scripts", "demo", "demo-bridge.js");
const SECRET = "lab-secret-42"; // the lab phones' fake demo password (their /__start page)
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.stack) || e).split("\n").slice(0, 6).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  let last;
  for (;;) { last = await fn(); if (last) return last; if (Date.now() > end) throw new Error("timed out waiting for " + what); await sleep(100); }
}
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

/* ------------------------------------------------------------------ the lab: phones, a sibling, a parent */
const LAB_APP = `<!doctype html><html><head><meta charset="utf-8"><title>Lab phone</title>
<style>html,body{margin:0;height:100%;font:16px system-ui}.main{height:100%;overflow:auto}button,input{display:block;margin:6px 10px;padding:8px}.spacer{height:2000px}</style></head>
<body><div id="app"><div class="app-shell"><main class="main">
<h1 id="title">Lab phone</h1>
<button data-act="fb-mode" data-v="signup">Create account</button>
<button data-act="a">Alpha</button><button data-act="b">Bravo</button><button data-act="c">Charlie</button><button data-act="d">Delta</button><button data-act="e">Echo</button>
<div id="slot"></div>
<button data-act="flaky">Flaky</button><button data-act="never">Never</button><button data-act="dis" disabled>Disabled</button>
<button data-act="opt" data-k="x">Option one</button><button data-act="opt" data-k="y">Option two</button>
<button data-act="evil-target">Evil target</button>
<select id="sel"><option value="this">This week</option><option value="overall">All time</option></select>
<button data-act="onb-theme-generate">Suggest tasks</button><button data-act="share-invite">Invite</button>
<div id="form"><input id="name"></div><input id="pw" type="password">
<input type="file" id="photo-input" accept="image/*" hidden><button data-act="pick-photo">Photo</button>
<div id="logs"></div><div class="spacer"></div><button data-act="far">Far</button><div style="height:800px"></div>
<article id="post-p9" style="height:260px;border:1px solid #ccc"><p>Ollie's post</p><button data-act="react" data-id="p9">Like</button></article><div style="height:900px"></div>
</main></div></div>
<script>
(function () {
  var clicks = {};
  var up = function (m) { try { if (parent !== window) parent.postMessage({ lab: m }, "*"); } catch (e) {} };
  function log(t) { var d = document.createElement("div"); d.className = "log"; d.textContent = t; document.getElementById("logs").appendChild(d); }
  function mark(id) { if (document.getElementById(id)) return; var d = document.createElement("div"); d.id = id; d.textContent = id; document.getElementById("title").after(d); }
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]"); if (!el) return;
    var a = el.dataset.act; clicks[a] = (clicks[a] || 0) + 1;
    log("click:" + a + (el.dataset.k ? ":" + el.dataset.k : "")); up("click:" + a);
    if (a === "a") { mark("after-a"); setTimeout(function () { if (!document.querySelector('[data-act="late"]')) document.getElementById("slot").innerHTML = '<button data-act="late">Late</button>'; }, 1500); }
    if (a === "late") mark("after-late");
    if (a === "b") mark("after-b"); if (a === "d") mark("after-d"); if (a === "far") mark("after-far");
    if (a === "flaky" && clicks.flaky >= 2) mark("after-flaky");
    if (a === "pick-photo") log("picker-opened");
    if (a === "onb-theme-generate") { var draws = []; for (var i = 0; i < 40; i++) draws.push(Math.random()); // as the app does: a shuffle, then the rows
      log("order:" + [1, 2, 3, 4, 5, 6, 7, 8].sort(function () { return Math.random() - 0.5; }).join("") + ":" + (new Set(draws).size === 40)); document.getElementById("slot").insertAdjacentHTML("beforeend", '<i class="ai-row"></i>'); }
    if (a === "share-invite") { var l = document.createElement("span"); l.className = "inv-link"; l.textContent = location.host + "/?join=ABCDE"; document.getElementById("logs").appendChild(l); }
  });
  document.addEventListener("input", function (e) {
    if (e.target.id !== "name") return;
    var v = e.target.value; log("input");
    document.getElementById("form").innerHTML = '<input id="name">'; // drawn again, as the app can
    document.getElementById("name").value = v;
  });
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (el.id === "name") log("changed:" + el.value);
    if (el.id === "sel") log("sel:" + el.value);
    if (el.id === "pw") log("pw:" + el.value);
    if (el.dataset && el.dataset.act === "photo-file") {
      var f = el.files && el.files[0]; if (!f) return;
      createImageBitmap(f).then(function (b) { return [b.width, b.height]; }, function () { return [0, 0]; }).then(function (wh) {
        log("photo:" + f.name + ":" + f.type + ":" + f.size + ":" + wh[0] + "x" + wh[1]); mark("photo-ok");
      });
    }
  });
  up("loaded");
})();
</script>
<script src="/demo-bridge.js"></script>
</body></html>`;
const START_PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script id="demo-config" type="application/json">{"code":"LABPT","password":"${SECRET}"}</script>
<script>location.replace("/" + location.search);</script></body></html>`;
const EVIL_PAGE = `<!doctype html><html><body><script>
var n = 0, got = 0;
addEventListener("message", function () { got++; });
setInterval(function () {
  n++;
  try { parent.frames[0].postMessage({ source: "receipts-stage", type: "cmd", id: "evil-" + n, op: "click", args: ['[data-act="evil-target"]'] }, "*"); } catch (e) {}
  parent.postMessage({ evil: { sent: n, got: got } }, "*");
}, 200);
</script></body></html>`;
const SANDBOX_PAGE = `<!doctype html><html><body><iframe id="ph" src="http://127.0.0.1:${PORT.phones[1]}/" width="300" height="300"></iframe><script>
var n = 0, got = 0, loaded = 0, evilClicks = 0;
addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.source === "receipts-demo-bridge") got++;
  if (d.lab === "loaded") loaded++;
  if (d.lab === "click:evil-target") evilClicks++;
});
setInterval(function () {
  n++;
  try { document.getElementById("ph").contentWindow.postMessage({ source: "receipts-stage", type: "cmd", id: "sb-" + n, op: "click", args: ['[data-act="evil-target"]'] }, "*"); } catch (e) {}
  parent.postMessage({ sandbox: { sent: n, got: got, loaded: loaded, evilClicks: evilClicks } }, "*");
}, 200);
</script></body></html>`;
const LAB_TOP = `<!doctype html><html><body>
<iframe id="phone" src="http://127.0.0.1:${PORT.phones[0]}/" width="390" height="700"></iframe>
<iframe id="evil" src="http://127.0.0.1:${PORT.evil}/evil" width="40" height="40"></iframe>
<iframe id="sandboxed" sandbox="allow-scripts" src="/sandboxed" width="320" height="320"></iframe>
<script>
window.LABP = { res: [], labClicks: [], evil: null, sandbox: null, status: 0, commands: [] };
var PHONE = "http://127.0.0.1:${PORT.phones[0]}", seq = 0, pending = {};
addEventListener("message", function (e) {
  var d = e.data || {};
  if (d.lab) LABP.labClicks.push(d.lab);
  if (d.evil) LABP.evil = d.evil;
  if (d.sandbox) LABP.sandbox = d.sandbox;
  if (d.source === "receipts-demo-bridge") {
    if (d.type === "status") LABP.status++;
    if (d.type === "command" && e.origin === PHONE) LABP.commands.push(d.command);
    if (d.type === "res") {
      LABP.res.push(d.id);
      var p = pending[d.id];
      if (p && e.origin === PHONE && e.source === document.getElementById("phone").contentWindow) { delete pending[d.id]; p(d); }
    }
  }
});
window.send = function (op, args, opts) {
  opts = opts || {};
  return new Promise(function (resolve) {
    var id = "t" + (++seq);
    pending[id] = resolve;
    document.getElementById("phone").contentWindow.postMessage({ source: opts.source || "receipts-stage", type: opts.type || "cmd", id: id, op: op, args: args || [] }, PHONE);
    setTimeout(function () { if (pending[id]) { delete pending[id]; resolve(null); } }, opts.ms || 4000);
  });
};
window.b64 = function (s) { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
</script></body></html>`;

const servers = [];
function serve(port, handler) {
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      try { handler(req, res); } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    s.once("error", reject);
    s.listen(port, "127.0.0.1", () => { servers.push(s); resolve(s); });
  });
}
const html = (res, body) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(body); };
function phoneHandler(req, res) {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/demo-bridge.js") { res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }); return res.end(readFileSync(BRIDGE_FILE)); }
  if (p === "/__start" || p === "/__start/") return html(res, START_PAGE);
  if (p === "/__health") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ app: "receipts-demo", ok: true })); }
  if (p === "/evil") return html(res, EVIL_PAGE);
  if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
  return html(res, LAB_APP);
}
function labHandler(req, res) {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/sandboxed") return html(res, SANDBOX_PAGE);
  if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
  return html(res, LAB_TOP);
}

/* ------------------------------------------------------------------ a headless Chrome of our own */
class Cdp {
  static async connect(url) {
    const c = new Cdp();
    c.ws = new WebSocket(url); c.id = 0; c.pending = new Map(); c.logs = [];
    await new Promise((res, rej) => { c.ws.addEventListener("open", res, { once: true }); c.ws.addEventListener("error", () => rej(new Error("no DevTools connection")), { once: true }); });
    c.ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && c.pending.has(m.id)) { const p = c.pending.get(m.id); c.pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); return; }
      if (m.method === "Runtime.exceptionThrown") c.logs.push("exception: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") c.logs.push("console.error: " + m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    });
    return c;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error(method + " got no answer")); } }, 60000);
    });
  }
  async open(url) {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    await this.send("Runtime.enable", {}, sessionId);
    await this.send("Page.enable", {}, sessionId);
    await this.send("Page.navigate", { url }, sessionId);
    const page = {
      targetId, sessionId,
      ev: async (expr) => {
        const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error("in the page: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
        return r.result.value;
      },
      close: () => this.send("Target.closeTarget", { targetId }).catch(() => {}),
      input: (method, params) => this.send("Input." + method, params, sessionId), // real mouse and keys (to the focused frame)
    };
    return page;
  }
}
async function startChrome(profile) {
  const proc = spawn(CHROME, [
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--mute-audio",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--disable-features=Translate,MediaRouter,OptimizationHints", "--window-size=1600,1000",
    `--user-data-dir=${profile}`, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore" });
  const file = path.join(profile, "DevToolsActivePort");
  const port = await until(() => { try { return Number(readFileSync(file, "utf8").split("\n")[0]) || null; } catch { return null; } }, 20000, "Chrome's DevTools port");
  const ver = await until(async () => { try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { return null; } }, 10000, "Chrome's DevTools");
  return { proc, ws: ver.webSocketDebuggerUrl };
}

function httpReq(method, port, p, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, agent: false, timeout: 15000, headers: body ? { "Content-Type": "application/json" } : {} }, (res) => {
      const parts = []; res.on("data", (d) => parts.push(d));
      res.on("end", () => { const t = Buffer.concat(parts).toString(); let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json: j, text: t }); });
    });
    r.on("error", reject); r.on("timeout", () => r.destroy(new Error("no answer")));
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

/* ------------------------------------------------------------------ main */
const TMP = mkdtempSync(path.join(os.tmpdir(), "receipts-bridge-test-"));
let chrome = null, cdp = null;
const shutdown = async () => {
  try { cdp && cdp.ws.close(); } catch {}
  if (chrome && chrome.proc.exitCode === null) {
    chrome.proc.kill("SIGTERM");
    for (let i = 0; i < 30 && chrome.proc.exitCode === null; i++) await sleep(100);
    if (chrome.proc.exitCode === null) chrome.proc.kill("SIGKILL");
  }
  for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch {} }
  rmSync(TMP, { recursive: true, force: true });
};
process.on("SIGINT", () => { shutdown().finally(() => process.exit(130)); });
// whatever happens (a crash, a closed pipe), our own Chrome and its profile don't outlive the test
process.on("exit", () => { try { if (chrome && chrome.proc.exitCode === null) chrome.proc.kill("SIGKILL"); } catch {} try { rmSync(TMP, { recursive: true, force: true }); } catch {} });
process.stdout.on("error", () => {});

if (!existsSync(CHROME)) { console.error("tests/demo-bridge.test.mjs needs Google Chrome in /Applications"); process.exit(1); }

const sv = { fresh: false, resets: 0, photo: path.join(TMP, "workout.png"), events: [] };
writeFileSync(sv.photo, PNG_1x1);
writeFileSync(path.join(TMP, "fx.js"), "/* the effects are left out of this test */\n");
writeFileSync(path.join(TMP, "fx.css"), "/* the effects are left out of this test */\n");
const stageServer = createStageServer({
  ports: { set: K, app: PORT.app, phones: PORT.phones, stage: PORT.stage, upload: 0 },
  getState: () => ({ generation: 0, day1Code: null, clockOffset: 0 }),
  getFresh: () => sv.fresh,
  getEvents: () => sv.events,
  livePhoto: () => sv.photo,
  onReset: async () => { sv.resets++; await sleep(300); stageServer.bumpGeneration(); return { ok: true }; },
  files: { fx: path.join(TMP, "fx.js"), fxCss: path.join(TMP, "fx.css") },
});
await new Promise((res, rej) => { stageServer.once("error", rej); stageServer.listen(PORT.stage, "127.0.0.1", res); });
servers.push(stageServer);
for (const p of [PORT.app, ...PORT.phones, PORT.evil]) await serve(p, phoneHandler);
await serve(PORT.lab, labHandler);

try {
  chrome = await startChrome(path.join(TMP, "chrome"));
  cdp = await Cdp.connect(chrome.ws);
  console.log(`Bridge, stage API and player in headless Chrome (ports ${BASE}-${BASE + 6})`);

  /* ================================================================ the bridge, in the lab */
  const lab = await cdp.open(`http://127.0.0.1:${PORT.lab}/`);
  await until(() => lab.ev("!!(window.LABP && LABP.status > 0)").catch(() => false), 15000, "the lab phone's bridge");
  const send = (op, args, opts) => lab.ev(`send(${JSON.stringify(op)}, ${JSON.stringify(args || [])}, ${JSON.stringify(opts || {})})`);
  const labText = async () => (await send("text")).value;
  const count = (text, line) => text.split("\n").filter((l) => l.trim() === line).length;

  await check("bridge: ping, has (with text), enabled, probe; a bad selector is ok: false", async () => {
    const ping = await send("ping");
    eq([ping.ok, ping.value.path, ping.value.ready, ping.value.shell], [true, "/", true, true], "ping");
    eq(ping.source, "receipts-demo-bridge");
    eq((await send("has", ['[data-act="a"]'])).value, true, "has");
    eq((await send("has", ['[data-act="opt"]', "Option two"])).value, true, "has with text");
    eq((await send("has", ['[data-act="opt"]', "Option nine"])).value, false, "has, text not there");
    eq((await send("has", ["#nothing"])).value, false, "has, missing");
    eq((await send("enabled", ['[data-act="dis"]'])).value, false, "enabled: disabled");
    eq((await send("enabled", ['[data-act="a"]'])).value, true, "enabled");
    eq((await send("probe", [[{ sel: '[data-act="a"]' }, { sel: "#nothing" }, { sel: '[data-act="dis"]', enabled: true }, { sel: '[data-act="opt"]', text: "two" }, { sel: '[data-act="dis"]' }]])).value, [true, false, false, true, true], "probe");
    const bad = await send("has", ["[[nope"]);
    assert(bad && bad.ok === false && /nope|selector|valid/i.test(bad.error), "a bad selector: " + JSON.stringify(bad));
    const unknown = await send("launchMissiles");
    assert(unknown && unknown.ok === false && /unknown op/.test(unknown.error), "an unknown op: " + JSON.stringify(unknown));
  });

  await check("bridge: click (by text), a disabled or missing element is not clicked, rect is the box in the phone's px", async () => {
    const r = await send("click", ['[data-act="opt"]', "Option two"]);
    eq([r.ok, r.value], [true, true], "clicked");
    assert(r.rect && r.rect.w > 0 && r.rect.h > 0 && r.rect.vw === 390 && r.rect.vh === 700, "rect: " + JSON.stringify(r.rect));
    const t = await labText();
    eq([count(t, "click:opt:y"), count(t, "click:opt:x")], [1, 0], "the second option, once");
    const d = await send("click", ['[data-act="dis"]']);
    eq([d.ok, d.value, d.error], [true, false, "disabled"], "disabled");
    eq((await send("click", ["#nothing"])).value, false, "missing");
    eq(count(await labText(), "click:dis"), 0, "the disabled button got no click");
    const rr = await send("rect", ['[data-act="a"]']);
    assert(rr.value && rr.value.vw === 390 && rr.value.y > 0, "rect op: " + JSON.stringify(rr));
    eq((await send("rect", ["#nothing"])).value, null, "rect of nothing");
  });

  await check("bridge: click scrolls a far button to the middle first (smoothly), then taps it", async () => {
    const before = (await send("rect", ['[data-act="far"]'])).value;
    assert(before.y > 700, "far starts below the fold: " + before.y);
    const r = await send("click", ['[data-act="far"]'], { ms: 6000 });
    eq([r.ok, r.value], [true, true]);
    assert(r.rect.y > 100 && r.rect.y + r.rect.h < 600, "tapped in view, near the middle: " + JSON.stringify(r.rect));
    eq(count(await labText(), "click:far"), 1);
    const s = await send("scroll", [-300]);
    eq(s.value, true, "scroll");
    await sleep(700);
    const after = (await send("rect", ['[data-act="far"]'])).value;
    assert(after.y > r.rect.y + 200, `scroll(-300) moved the page: ${r.rect.y} -> ${after.y}`);
  });

  await check("bridge: reveal scrolls a post (the closest article of its like button) to the middle, says where; nothing to find: false", async () => {
    const sel = '[data-act="react"][data-id="p9"]';
    const before = (await send("rect", [sel])).value;
    assert(before.y > 700, "the post starts below the fold: " + before.y);
    const r = await send("reveal", [sel, null, { closest: "article", block: "center" }], { ms: 6000 });
    eq([r.ok, r.value], [true, true]);
    assert(r.rect.h >= 250 && r.rect.y > 100 && r.rect.y + r.rect.h < 650, "the article's box, in view near the middle: " + JSON.stringify(r.rect));
    const again = await send("reveal", [sel, null, { closest: "article" }], { ms: 6000 });
    eq([again.value, Math.round(again.rect.y)], [true, Math.round(r.rect.y)], "already in view: nothing moves");
    eq((await send("reveal", ['[data-act="react"][data-id="nope"]', null, { closest: "article" }])).value, false, "missing");
    eq(count(await labText(), "click:react"), 0, "reveal never taps");
    await send("scroll", [-6000]); await sleep(700);
  });

  await check("bridge: Ctrl+Shift+P inside a phone tells the stage \"play\" (P: play, pause, or carry on when stuck)", async () => {
    const box = await lab.ev(`(() => { const r = document.getElementById("phone").getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
    const a = (await send("rect", ['[data-act="a"]'])).value;
    const x = box.x + a.x + a.w / 2, y = box.y + a.y + a.h / 2;
    await lab.input("dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await lab.input("dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await sleep(200);
    const key = (type, k) => lab.input("dispatchKeyEvent", { type, modifiers: 2 | 8, key: k.key, code: k.code, windowsVirtualKeyCode: k.vk });
    for (const k of [{ key: "P", code: "KeyP", vk: 80 }, { key: "Z", code: "KeyZ", vk: 90 }]) { await key("rawKeyDown", k); await key("keyUp", k); }
    await until(() => lab.ev("LABP.commands.length >= 2"), 3000, "the commands");
    eq(await lab.ev("LABP.commands"), ["play", "zoom"]);
  });

  await check("bridge: type re-finds the field each character (the form is drawn again), then a change event", async () => {
    const text = "Gullick Family 💪";
    const r = await send("type", ["#name", text, 5], { ms: 8000 });
    eq([r.ok, r.value], [true, true]);
    const t = await labText();
    eq(count(t, "input"), Array.from(text).length, "one input event per character");
    eq(count(t, "changed:" + text), 1, "the whole text, then change");
  });

  await check("bridge: select sets a <select> and the app hears it; null is its first option; no such field: false", async () => {
    eq([(await send("select", ["#sel", "overall"])).value, (await send("select", ["#sel", null])).value, (await send("select", ["#nothing", "x"])).value], [true, true, false]);
    const t = await labText();
    eq([count(t, "sel:overall"), count(t, "sel:this")], [1, 1]);
  });

  await check("bridge: Suggest tasks keeps the built-in list in its own order (ids stay unique), and Math.random is itself again after it", async () => {
    await send("click", ['[data-act="onb-theme-generate"]']);
    eq(count(await labText(), "order:12345678:true"), 1, await labText());
    await sleep(200);
    await send("click", ['[data-act="share-invite"]']); await sleep(50);
    assert((await labText()).includes("receipts-crew.web.app/?join=ABCDE"), "the invite link shows the deployed app's host");
  });

  await check("bridge: typeSecret types the demo password from the phone's own /__start, and never sends it back", async () => {
    const r = await send("typeSecret", ["#pw", "password", 2], { ms: 8000 });
    eq([r.ok, r.value], [true, true]);
    assert(!JSON.stringify(r).includes(SECRET), "the answer doesn't carry the password");
    eq(count(await labText(), "pw:" + SECRET), 1, "typed into the field");
    const bad = await send("typeSecret", ["#pw", "apiKey", 2]);
    assert(bad.ok === false && /unknown secret/.test(bad.error), "only the password: " + JSON.stringify(bad));
    eq((await send("typeSecret", ["#missing", "password", 2])).value, false, "no field: false");
  });

  await check("bridge: photo puts the file into #photo-input as the app's picker would (no picker opens)", async () => {
    const r = await lab.ev(`send("photo", [{ name: "w.png", type: "image/png", buffer: b64(${JSON.stringify(PNG_1x1.toString("base64"))}) }])`);
    eq([r.ok, r.value], [true, true]);
    assert(r.rect && r.rect.w > 0, "rect = the Photo button");
    await until(async () => count(await labText(), `photo:w.png:image/png:${PNG_1x1.length}:1x1`) === 1, 5000, "the app's change handler to read the photo");
    eq(count(await labText(), "picker-opened"), 0, "the Photo button wasn't pressed");
    const none = await send("photo", [{ name: "x" }]);
    assert(none.ok === false, "no bytes: an error");
  });

  await check("bridge: obeys only its parent stage: a sibling frame, an opaque-origin parent, a wrong source or type are ignored", async () => {
    await until(() => lab.ev("LABP.evil && LABP.evil.sent > 5 && LABP.sandbox && LABP.sandbox.sent > 5 && LABP.sandbox.loaded > 0"), 10000, "the evil frames to try");
    const st = await lab.ev("JSON.stringify(LABP)").then(JSON.parse);
    eq(st.res.filter((id) => /^evil|^sb/.test(id)), [], "no answers to the evil frames");
    eq(st.labClicks.filter((c) => c === "click:evil-target"), [], "the lab phone never clicked for the sibling");
    eq(count(await labText(), "click:evil-target"), 0, "no click in the phone's log");
    eq([st.sandbox.got, st.sandbox.evilClicks], [0, 0], "the phone under an opaque-origin (sandboxed) parent ignored it and said nothing");
    eq(await send("ping", [], { source: "someone-else", ms: 1200 }), null, "wrong source: no answer");
    eq(await send("ping", [], { type: "command", ms: 1200 }), null, "wrong type: no answer");
  });
  await lab.close();

  /* ================================================================ window.Stage and the player, on the real stage */
  const stage = await cdp.open(`http://127.0.0.1:${PORT.stage}/`);
  await until(() => stage.ev("!!(window.Stage && Stage.config && window.StagePlayer)").catch(() => false), 20000, "the stage and its player");
  await stage.ev(`(() => {
    window.__T = { ev: [] };
    for (const n of ["stage:scene", "stage:state", "player:state", "player:step", "player:tap", "player:aim", "player:type", "player:action", "player:cue"])
      addEventListener(n, (e) => __T.ev.push({ n, t: Date.now(), d: n === "stage:state" ? { gen: e.detail.generation, fresh: e.detail.fresh, play: e.detail.play } : e.detail }));
    let seq = 0;
    window.__q = (key, op, args, ms) => new Promise((resolve) => {
      const ph = Stage.phone(key), id = "q" + ++seq;
      const on = (e) => { const d = e.data; if (d && d.source === "receipts-demo-bridge" && d.type === "res" && d.id === id && e.origin === ph.origin) { removeEventListener("message", on); resolve(d); } };
      addEventListener("message", on);
      ph.iframe.contentWindow.postMessage({ source: "receipts-stage", type: "cmd", id, op, args: args || [] }, ph.origin);
      setTimeout(() => { removeEventListener("message", on); resolve(null); }, ms || 4000);
    });
    return true;
  })()`);
  const T = () => stage.ev("JSON.stringify(__T.ev)").then(JSON.parse);
  const phoneText = async (key) => { const r = await stage.ev(`__q(${JSON.stringify(key)}, "text")`); return (r && r.value) || ""; };
  const playerState = () => stage.ev("StagePlayer.state");
  const allReady = () => stage.ev("Stage.phones().every((k) => Stage.phone(k).ready)");
  await until(allReady, 30000, "every phone on the stage to draw");

  await check("window.Stage: config, state(), phones(), phone(key), serverState(); stage:state carries the server's fields", async () => {
    const s = await stage.ev(`(() => { const p = Stage.phone("ollie"); return { keys: Stage.phones(), st: Stage.state(), p: { key: p.key, origin: p.origin, port: p.port, ready: p.ready, iframe: p.iframe.tagName, el: !!p.el, startedAt: p.startedAt > 0 },
      none: Stage.phone("nobody"), server: Stage.serverState(), api: Object.keys(Stage).sort() }; })()`);
    eq(s.keys, ["ollie", "mom", "grandma", "day1"]);
    eq(s.p, { key: "ollie", origin: `http://127.0.0.1:${PORT.app}`, port: PORT.app, ready: true, iframe: "IFRAME", el: true, startedAt: true });
    eq(s.none, null);
    eq([s.st.sceneId, s.st.kind], [readJson(STAGE_FILES.stage).scenes[s.st.scene].key, readJson(STAGE_FILES.stage).scenes[s.st.scene].kind]);
    for (const k of ["generation", "boot", "fresh", "play", "events", "phone"]) assert(k in s.server, "serverState()." + k);
    for (const k of ["config", "go", "invite", "next", "phone", "phones", "prev", "restartScene", "serverState", "state", "takeKeys", "toast"]) assert(s.api.includes(k), "Stage." + k);
    const states = (await T()).filter((e) => e.n === "stage:state");
    assert(states.length >= 1 && states.at(-1).d.play && typeof states.at(-1).d.play.requested === "number", "stage:state events");
    const html = readFileSync(STAGE_FILES.html, "utf8"), end = html.indexOf("</body>"), tail = html.slice(html.lastIndexOf("})();", end), end + 7);
    for (const tag of ['href="/__stage/fx.css"', 'src="/__stage/fx.js"', 'src="/__stage/player.js"']) assert(tail.includes(tag) && tail.indexOf(tag) < tail.indexOf("</body>"), tag + " right before </body>");
  });

  await check("window.Stage: go() and next() move the stage and fire stage:scene", async () => {
    await stage.ev("Stage.go(0, 0)");
    const n0 = (await T()).length;
    await stage.ev("Stage.next()");
    const st = await stage.ev("Stage.state()");
    eq([st.sceneId, st.beatId, st.kind], ["day1", "signup", "phones"]);
    const ev = (await T()).slice(n0).filter((e) => e.n === "stage:scene");
    eq(ev.length, 1, "one stage:scene");
    eq([ev[0].d.scene, ev[0].d.beat, ev[0].d.sceneId, ev[0].d.beatId, ev[0].d.how], [1, 0, "day1", "signup", "next"]);
    await stage.ev("Stage.go(0, 0)");
  });

  await check("the stage never stays scrolled (a phone's scrollIntoView or focus() scrolls the page around its frame too)", async () => {
    const y = await stage.ev(`(async () => {
      const d = document.createElement("div");
      d.style.cssText = "position:absolute;left:0;top:0;width:1px;height:" + innerHeight * 2 + "px";
      document.body.appendChild(d);
      scrollTo(0, 300);
      await new Promise((r) => setTimeout(r, 150));
      const y = scrollY;
      d.remove();
      return y;
    })()`);
    eq(y, 0);
  });

  await check("StagePlayer.script: the 12 steps of the show at their times, on beats that exist; its data matches the JSON files", async () => {
    const r = await stage.ev("({ script: StagePlayer.script, total: StagePlayer.totalMs, d: StagePlayer.defaults, scenes: Stage.config.scenes.map((s) => ({ key: s.key, beats: s.beats.map((b) => b.id) })) })");
    eq(r.script.map((s) => s.id), ["title", "create", "invite", "join", "family", "home", "post", "reacts", "void", "vote", "standings", "next"]);
    eq(r.script.map((s) => s.at), [0, 17, 31, 37, 43, 53, 67, 81, 93, 120, 148, 164], "Title 0:00, Setup 0:17 … coming next 2:44 (the interactive ad)");
    eq(r.total, 188000, "3:08");
    // Standings is tapped twice (to reach Posts for the void, then for the standings), in the tab bar: Home's rank card is
    // a [data-act="tab"][data-tab="standings"] too, and comes first in the page
    const taps = [...readFileSync(path.join(ROOT, "scripts", "demo", "stage-player.js"), "utf8").matchAll(/tap\("ollie", "Standings", `([^`]*)`/g)].map((m) => m[1]);
    eq(taps, ['.dock-btn${act("tab")}[data-tab="standings"]', '.dock-btn${act("tab")}[data-tab="standings"]'], "the tab bar's Standings");
    for (const s of r.script) {
      const sc = r.scenes.find((x) => x.key === s.scene);
      assert(sc && sc.beats.includes(s.beat), `step ${s.id}: ${s.scene}/${s.beat} is on the stage`);
      assert(s.say && s.say.length > 10, `step ${s.id} has its words`);
    }
    assert(r.script[0].say.startsWith("It's easy to set a goal on Monday.") && r.script[11].say.endsWith("Weekly goals, with photo proof."), "the first and last words (the ad's voiceover, scripts/demo/ad-copy.json)");
    // the post waits for its moment: what it is worth first, "The post goes up..." with the tap on Post
    eq(r.script.filter((s) => "cue" in s).map((s) => [s.id, s.say.split(/\s+/).slice(0, s.cue).join(" "), s.say.split(/\s+/)[s.cue]]), [["post", "A workout is worth fifteen points, which is enough for first place.", "The"]], "the post's cue");
    const src = readFileSync(path.join(ROOT, "scripts", "demo", "stage-player.js"), "utf8");
    assert(/tap\("ollie", "Post", act\("confirm-log"\), \{.*cue: true \}\)/.test(src), "the Post tap carries the cue");
    assert(/id: "reacts"[^\n]*\n\s*\{ do: "reveal", member: "ollie", phones: \["ollie", "mom", "grandma"\][^\n]*optional: true/.test(src), "the reactions beat first scrolls the phones to Ollie's post (optional)");
    assert(/id: "void"[^\n]*\n\s*stage\("later", "void"\),\n\s*\{ do: "scroll", phone: "mom", dy: -6000 \}, \{ do: "scroll", phone: "grandma", dy: -6000 \}/.test(src), "the void beat scrolls Mom and Grandma back to the top");
    assert(/\{ do: "reveal", target: fake, phones: \["ollie"\][^\n]*\n[^\n]*\n\s*\{ do: "open", ask: "fake"/.test(src), "Matthew's post is on the phone before the room is asked about it");
    assert(/id: "title"[^\n]*hideBy: 16/.test(src) && /\]\.map\(\(x\) => Object\.assign\(x, \{ hidden: true \}\)\)/.test(src), "the account is made under the title, off screen");
    // the cues of the film wait for these taps: the labels have to exist
    const labels = [...src.matchAll(/tap\("\w+", "([^"]+)"/g)].map((m) => m[1]), copy = readJson(path.join(ROOT, "scripts", "demo", "ad-copy.json"));
    eq(Object.keys(copy.steps), r.script.map((s) => s.id), "ad-copy.json has the same steps");
    const whens = JSON.stringify(copy.steps).match(/"(?:aim|tap):[^"]+"/g).map((w) => JSON.parse(w).replace(/^(aim|tap):/, ""));
    eq([...new Set(whens)].filter((w) => !labels.some((l) => l.startsWith(w))), [], "every aim: and tap: cue has its tap");
    const day1 = readJson(STAGE_FILES.day1), family = readJson(STAGE_FILES.family), live = readJson(path.join(ROOT, "demo", "gullick", "live.json"));
    eq([r.d.email, r.d.name, r.d.colorIdx, r.d.colorButton, r.d.partyName, r.d.description],
      [day1.account.email, day1.account.name, day1.account.colorIdx, day1.account.colorButton, day1.party.name, day1.tasks.description], "day1.json");
    eq(r.d.fakePostId, live.fakeVoided.postId, "live.json fakeVoided.postId");
    eq(r.d.liveTask, family.liveTask || family.thisWeek.liveTask, "family.json liveTask");
    assert(!JSON.stringify(r).includes(family.login.password), "no password in the player");
    assert(!readFileSync(path.join(ROOT, "scripts", "demo", "stage-player.js"), "utf8").includes(family.login.password), "nor in its file");
  });

  /* a short show on the lab phones (fast: no waiting for times or speaking) */
  const SHOW_A = [
    { id: "a1", at: 0, scene: "title", beat: "title", label: "Title", say: "Hello there, lab.", acts: [{ do: "stage", scene: "title", beat: "title" }] },
    { id: "a2", at: 1, scene: "day1", beat: "signup", label: "Taps", say: "Tap, wait, tap again.", acts: [
      { do: "stage", scene: "day1", beat: "signup" },
      { do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]', after: "#after-a" },
      { do: "tap", phone: "day1", label: "Late", target: '[data-act="late"]', after: "#after-late" },
      { do: "tap", phone: "day1", label: "Flaky", target: '[data-act="flaky"]', after: "#after-flaky", afterMs: 1500 },
      { do: "type", phone: "day1", sel: "#name", text: "Gullick Family" },
      { do: "secret", phone: "day1", sel: "#pw", name: "password" },
      { do: "photo", phone: "day1", target: '[data-act="pick-photo"]', after: "#photo-ok" },
      { do: "tap", phone: "day1", label: "Far", target: '[data-act="far"]', after: "#after-far" },
      { do: "tap", phone: "day1", label: "Option two", target: { sel: '[data-act="opt"]', text: "two" }, after: { sel: ".log", text: "click:opt:y" } },
      { do: "tap", phone: "day1", label: "Already done", target: '[data-act="zzz"]', done: "#after-a" },
      { do: "wait", phone: "day1", cond: { all: ["#after-a", { not: "#nothing" }, { any: ["#nothing", "#after-far"] }] }, ms: 2000 },
      { do: "wait", phone: "day1", cond: "#nothing", ms: 400, optional: true, label: "an optional wait" },
    ] },
    { id: "a3", at: 2, scene: "later", beat: "home", label: "Later", say: "The end.", acts: [{ do: "stage", scene: "later", beat: "home" }, { do: "tap", phone: "ollie", label: "Bravo", target: '[data-act="b"]', after: "#after-b" }] },
  ];
  await check("play() on a demo that isn't fresh: POST /__stage/reset, every phone restarts, then the show; taps wait, re-tap once, type, photo", async () => {
    sv.fresh = false;
    const r0 = sv.resets, t0 = await stage.ev("Date.now()");
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(SHOW_A)}); StagePlayer.play({ fast: true }); true`);
    await until(async () => ["done", "error"].includes(await playerState()), 60000, "the show to finish");
    eq([await playerState(), await stage.ev("StagePlayer.error")], ["done", null]);
    eq(sv.resets - r0, 1, "one reset");
    const started = await stage.ev("Stage.phones().map((k) => Stage.phone(k).startedAt)");
    assert(started.every((t) => t >= t0), "every phone restarted after Play: " + JSON.stringify(started.map((t) => t - t0)));
    const ev = await T(), mine = ev.filter((e) => e.t >= t0);
    eq(mine.filter((e) => e.n === "player:state").map((e) => e.d.state), ["resetting", "playing", "done"], "states");
    const steps = mine.filter((e) => e.n === "player:step").map((e) => e.d);
    eq(steps.map((s) => [s.index, s.total, s.id, s.scene, s.beat, s.label]), [[0, 3, "a1", "title", "title", "Title"], [1, 3, "a2", "day1", "signup", "Taps"], [2, 3, "a3", "later", "home", "Later"]]);
    for (const s of steps) for (const k of ["say", "atMs", "durationMs", "speakMs", "elapsedMs"]) assert(k in s, "player:step has " + k);
    const taps = mine.filter((e) => e.n === "player:tap");
    eq(taps.map((e) => e.d.label), ["Alpha", "Late", "Flaky", "Flaky", "Photo", "Far", "Option two", "Bravo"], "taps (Flaky twice)");
    const win = await stage.ev("({ w: innerWidth, h: innerHeight })");
    for (const t of taps.filter((e) => e.d.phone === "day1")) {
      const r = t.d.rect, s = t.d.stageRect;
      assert(r && r.vw === 390 && r.w > 0 && s && s.scale > 0.3 && s.scale < 2 && Math.abs(s.w - r.w * s.scale) < 0.5, "tap " + t.d.label + ": rect and stageRect " + JSON.stringify({ r, s }));
      assert(s.x >= 0 && s.y >= 0 && s.x + s.w <= win.w && s.y + s.h <= win.h, "tap " + t.d.label + " is on the stage: " + JSON.stringify({ s, win }));
    }
    const late = taps.find((e) => e.d.label === "Late").t - taps.find((e) => e.d.label === "Alpha").t;
    assert(late >= 1300, "Late was waited for (it shows 1.5 s after Alpha): " + late + " ms");
    const types = mine.filter((e) => e.n === "player:type").map((e) => e.d);
    eq(types.map((d) => d.text), ["Gullick Family", "••••••••"], "player:type (the password as dots)");
    const t = await phoneText("day1");
    const lines = (l) => t.split("\n").filter((x) => x.trim() === l).length;
    eq([lines("click:a"), lines("click:late"), lines("click:flaky"), lines("click:far"), lines("click:opt:y"), lines("click:pick-photo")], [1, 1, 2, 1, 1, 0], "what the Day-1 phone saw");
    eq([lines("changed:Gullick Family"), lines("pw:" + SECRET), lines(`photo:workout.png:image/png:${PNG_1x1.length}:1x1`)], [1, 1, 1], "typed, the password, the live photo (with its name)");
    assert(!JSON.stringify(ev).includes(SECRET), "the password never reached the stage page's events");
    const st = (await httpReq("GET", PORT.stage, "/__stage/state")).json;
    eq([st.player.state, st.player.step, st.player.total, st.player.scene], ["done", 2, 3, "later"], "the report reached the server");
    assert(!JSON.stringify(st).includes(SECRET), "nor the server");
    eq(lines("click:b"), 0, "Bravo was on Ollie's phone, not Day 1's");
    assert((await phoneText("ollie")).split("\n").some((l) => l.trim() === "click:b"), "Ollie's phone got Bravo");
  });

  await check("a fresh demo (fresh: true, the Day-1 phone on its sign-in screen) plays without a reset; no live photo: a drawn 1080x1080 picture", async () => {
    sv.fresh = true; sv.photo = null;
    const r0 = sv.resets;
    const show = [{ id: "p1", at: 0, scene: "day1", beat: "signup", label: "Photo", say: "A picture.", acts: [{ do: "stage", scene: "day1", beat: "signup" }, { do: "photo", phone: "day1", target: '[data-act="pick-photo"]', after: { sel: ".log", text: ":1080x1080" } }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true }); true`);
    await until(async () => ["done", "error"].includes(await playerState()), 30000, "the show");
    eq([await playerState(), sv.resets - r0], ["done", 0], "done, no reset");
    assert((await phoneText("day1")).split("\n").some((l) => /^photo:workout\.jpg:image\/jpeg:\d+:1080x1080$/.test(l.trim())), "the drawn picture");
    sv.photo = path.join(TMP, "workout.png");
  });

  await check("a step that fails: re-tapped once, then state error + a toast; resume() (P) carries on with the next step", async () => {
    sv.fresh = true;
    const show = [
      { id: "b1", at: 0, scene: "day1", beat: "signup", label: "Never", say: "Never.", acts: [{ do: "stage", scene: "day1", beat: "signup" },
        { do: "tap", phone: "day1", label: "Never", target: '[data-act="never"]', after: "#after-never", afterMs: 600, afterMs2: 600 },
        { do: "tap", phone: "day1", label: "Charlie", target: '[data-act="c"]' }] },
      { id: "b2", at: 0, scene: "day1", beat: "create", label: "After", say: "After.", acts: [{ do: "tap", phone: "day1", label: "Delta", target: '[data-act="d"]', after: "#after-d" }] },
    ];
    const before = await phoneText("day1"), n = (t, l) => t.split("\n").filter((x) => x.trim() === l).length;
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true }); true`);
    await until(async () => (await playerState()) === "error", 30000, "the stuck state");
    const err = await stage.ev("StagePlayer.error");
    assert(/Never/.test(err) && /didn't come/.test(err), "says what failed: " + err);
    assert(/stuck/i.test(await stage.ev("document.getElementById('toast').textContent")), "a toast");
    let t = await phoneText("day1");
    eq([n(t, "click:never") - n(before, "click:never"), n(t, "click:c") - n(before, "click:c")], [2, 0], "tapped twice, then stopped there");
    const rep = (await httpReq("GET", PORT.stage, "/__stage/state")).json.player;
    eq([rep.state, rep.step], ["error", 0], "reported");
    assert(rep.error && /Never/.test(rep.error), "with the reason");
    await sleep(600);
    eq(await playerState(), "error", "it waits for the presenter");
    await stage.ev("StagePlayer.play(); true"); // P on the stage: play() while stuck = resume()
    await until(async () => (await playerState()) === "done", 15000, "the show to carry on");
    t = await phoneText("day1");
    eq([n(t, "click:c") - n(before, "click:c"), n(t, "click:d") - n(before, "click:d")], [0, 1], "the rest of the failed step is skipped, the next step plays");
  });

  await check("retap: false taps once; stop() while stuck ends the run (idle)", async () => {
    const show = [{ id: "c1", at: 0, scene: "day1", beat: "signup", label: "Once", say: "Once.", acts: [{ do: "tap", phone: "day1", label: "Never", target: '[data-act="never"]', after: "#after-never", afterMs: 500, retap: false }] },
      { id: "c2", at: 0, scene: "day1", beat: "signup", label: "No", say: "No.", acts: [{ do: "tap", phone: "day1", label: "Echo", target: '[data-act="e"]' }] }];
    const before = await phoneText("day1"), n = (t, l) => t.split("\n").filter((x) => x.trim() === l).length;
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "error", 20000, "the stuck state");
    eq(n(await phoneText("day1"), "click:never") - n(before, "click:never"), 1, "one tap");
    eq(await stage.ev("StagePlayer.stop()"), true);
    eq(await playerState(), "idle");
    await sleep(800);
    eq([await playerState(), n(await phoneText("day1"), "click:e") - n(before, "click:e")], ["idle", 0], "nothing more");
  });

  await check("pause() stops the show's clock between taps (and holds a run that is getting ready); resume() carries on; stop() ends it at once", async () => {
    const show = [{ id: "d1", at: 0, scene: "day1", beat: "signup", label: "Hold", say: "Hold.", acts: [{ do: "sleep", ms: 1200, fastMs: 1200 }] },
      { id: "d2", at: 0, scene: "day1", beat: "signup", label: "Then", say: "Then.", acts: [{ do: "tap", phone: "day1", label: "Delta", target: '[data-act="d"]' }] }];
    const before = await phoneText("day1"), n = (t, l) => t.split("\n").filter((x) => x.trim() === l).length;
    const t0 = Date.now();
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "playing", 15000, "playing");
    await sleep(300);
    eq(await stage.ev("StagePlayer.pause()"), true);
    eq(await playerState(), "paused");
    await sleep(1600);
    eq([await playerState(), await stage.ev("StagePlayer.step"), n(await phoneText("day1"), "click:d") - n(before, "click:d")], ["paused", 0, 0], "held");
    const el = await stage.ev("StagePlayer.elapsedMs");
    assert(el < 900, "the clock stopped while paused: " + el);
    eq(await stage.ev("StagePlayer.resume()"), true);
    await until(async () => (await playerState()) === "done", 15000, "done");
    assert(Date.now() - t0 >= 1200 + 1500, "the pause added to the time");
    eq(n(await phoneText("day1"), "click:d") - n(before, "click:d"), 1, "then the tap");
    // stop
    const show2 = [{ id: "e1", at: 0, scene: "day1", beat: "signup", label: "Hold", say: "Hold.", acts: [{ do: "sleep", ms: 1500, fastMs: 1500 }] },
      { id: "e2", at: 0, scene: "day1", beat: "signup", label: "Never", say: "Never.", acts: [{ do: "tap", phone: "day1", label: "Echo", target: '[data-act="e"]' }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show2)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "playing", 15000, "playing");
    await sleep(300);
    eq(await stage.ev("StagePlayer.stop()"), true);
    eq(await playerState(), "idle", "idle at once");
    await sleep(2000);
    eq([await playerState(), n(await phoneText("day1"), "click:e") - n(before, "click:e")], ["idle", 0], "no more taps");
    // paused while getting ready (a navigation key during "resetting"): it holds before the first step
    const show3 = [{ id: "g1", at: 0, scene: "day1", beat: "signup", label: "Foxtrot", say: "Then.", acts: [{ do: "tap", phone: "day1", label: "Foxtrot", target: '[data-act="e"]' }] }];
    eq(await stage.ev(`(() => { StagePlayer.setShow(${JSON.stringify(show3)}); StagePlayer.play({ fast: true, reset: false }); const a = StagePlayer.state, b = StagePlayer.pause(); return [a, b, StagePlayer.state]; })()`),
      ["resetting", true, "paused"], "pause while getting ready");
    await sleep(1500);
    eq([await playerState(), await stage.ev("StagePlayer.step"), n(await phoneText("day1"), "click:e") - n(before, "click:e")], ["paused", -1, 0], "held before step 1");
    eq(await stage.ev("StagePlayer.resume()"), true);
    await until(async () => (await playerState()) === "done", 15000, "done");
    eq(n(await phoneText("day1"), "click:e") - n(before, "click:e"), 1, "then the tap");
    eq(await stage.ev("StagePlayer.pause()"), false, "nothing to pause when done");
  });

  await check("StagePlayer.busy and .page; every report carries the page's id (the terminal follows that page)", async () => {
    const page = await stage.ev("StagePlayer.page");
    assert(/^[a-z0-9]+-[a-z0-9]+$/.test(page), "page id: " + page);
    eq(await stage.ev("StagePlayer.busy"), false, "nothing on");
    const show = [{ id: "b1", at: 0, scene: "day1", beat: "signup", label: "Busy", say: "Busy.", acts: [{ do: "sleep", ms: 1500, fastMs: 1500 }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "playing", 15000, "playing");
    eq(await stage.ev("StagePlayer.busy"), true, "a run is on");
    await until(() => (httpReq("GET", PORT.stage, "/__stage/state")).then((r) => r.json.player && r.json.player.state === "playing" && r.json.player.page === page), 6000, "a report with the page");
    await until(async () => (await playerState()) === "done", 15000, "done");
    eq(await stage.ev("StagePlayer.busy"), false, "done: not busy");
  });

  await check("a cue: the step says its first words, holds until the cue's tap (player:cue), then says the rest before the next step", async () => {
    await stage.ev("__T.ev.length = 0");
    const show = [
      { id: "c1", at: 0, scene: "day1", beat: "signup", label: "Cue", say: "One two three four five six.", cue: { word: 3 }, acts: [
        { do: "sleep", ms: 900, fastMs: 900 }, { do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]', cue: true }] },
      { id: "c2", at: 0, scene: "day1", beat: "signup", label: "After", say: "After.", acts: [] },
    ];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ reset: false }); true`);
    await until(async () => (await playerState()) === "done", 20000, "done");
    const ev = await T();
    const step = ev.filter((e) => e.n === "player:step"), cue = ev.filter((e) => e.n === "player:cue"), tap = ev.find((e) => e.n === "player:tap");
    eq([step.length, step[0].d.cue, step[1].d.cue], [2, { word: 3, speakMs: 1154 }, null], "the step says where the cue is");
    eq(cue.length, 1, "one cue"); eq([cue[0].d.index, cue[0].d.word, cue[0].d.speakMs], [0, 3, 1154]);
    assert(tap && cue[0].t >= tap.t, "the cue comes with the tap");
    assert(step[1].t - cue[0].t >= 1000, "the rest of the line is said before the next step: " + (step[1].t - cue[0].t) + " ms");
    // fast mode (the rehearsal): no cue
    await stage.ev("__T.ev.length = 0");
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "done", 20000, "done (fast)");
    const ev2 = await T();
    eq([ev2.filter((e) => e.n === "player:cue").length, ev2.find((e) => e.n === "player:step").d.cue], [0, null], "fast: no cue");
  });

  await check("a question for the room: with nobody playing it stays up 3.5 s at most and the show moves up; a room that has answered moves it up too", async () => {
    const show = [
      { id: "q1", at: 0, scene: "day1", beat: "signup", label: "Ask", say: "One.", acts: [{ do: "open", ask: "fake", ms: 4200, lead: 800 }, { do: "ready", ask: "fake" }, { do: "gather", ask: "fake" }] },
      { id: "q2", at: 6, scene: "day1", beat: "signup", label: "Until", say: "Two.", acts: [{ do: "until", s: 1 }, { do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]' }, { do: "tap", phone: "day1", label: "Bravo", target: '[data-act="b"]', if: "fake:real" }, { do: "tap", phone: "day1", label: "Charlie", target: '[data-act="c"]', if: "fake:fake" }, { do: "spare", by: "players", ms: 1500 }, { do: "spare", by: "players", is: "few", ms: 9000 }] },
      { id: "q3", at: 10, scene: "day1", beat: "signup", label: "After", say: "Three.", acts: [] },
    ];
    const run = async (room) => {
      await stage.ev(`(() => { __T.ev.length = 0; window.__room0 = window.StageRoom; const t0 = performance.now(), ms = () => Math.round(performance.now() - t0); window.__ask = { open: null, close: null, ready: null };
        window.StageRoom = Object.assign({ open(id, ms0, lead) { __ask.open = { id, ms: ms0, lead, at: ms() }; }, formReady(id) { __ask.ready = id; }, close(id) { __ask.close = { id, at: ms() }; }, choiceText: () => null }, ${room});
        StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ reset: false }); return true; })()`);
      await until(async () => (await playerState()) === "done", 25000, "done");
      const q = await stage.ev("(() => { const q = window.__ask; window.StageRoom = window.__room0; return q; })()"), ev = await T(), at = (i) => ev.filter((e) => e.n === "player:step")[i].t, tap = ev.find((e) => e.n === "player:tap").t;
      return { ms: [q.open.ms, q.open.lead, q.ready], taps: ev.filter((e) => e.n === "player:tap").map((e) => e.d.label), asked: q.close.at - q.open.at, two: at(1) - at(0), tap: tap - at(1), three: at(2) - at(0) };
    };
    const near = (n, want, by, what) => assert(Math.abs(n - want) <= by, `${what}: ${Math.round(n)} ms, not about ${want}`);
    const none = await run(`{ playing: false, allIn: () => false, outcome: () => "none" }`);
    eq(none.ms, [2700, 800, "fake"], "nobody plays: the question stands for 3.5 s, the time to read it included"); eq(none.taps, ["Alpha"], "what depends on an outcome is left out"); near(none.asked, 3500, 500, "and closes then");
    near(none.two, 4500, 600, "the next step comes 1.5 s early"); assert(none.tap >= 1000, "until 1 s into the step: " + none.tap); near(none.three, 7000, 700, "spare gives back the scoreboard's 1.5 s");
    const some = await run(`{ playing: true, allIn: () => performance.now() - t0 > 600, outcome: (by) => (by === "fake" ? "fake" : "some") }`);
    eq(some.ms, [4200, 800, "fake"], "a room gets its whole time"); eq(some.taps, ["Alpha", "Charlie"], "if: only with that outcome"); near(some.asked, 1600, 700, "unless everyone has answered"); near(some.two, 6000 - (5000 - some.asked), 700, "then the show moves up too"); near(some.three - some.two, 4000, 500, "its scoreboard keeps its time");
  });

  await check("off screen: hidden work sends no finger and no events; what isn't done by hideBy is done on screen in the next step, and the show gets that much longer", async () => {
    const show = [
      { id: "h1", at: 0, scene: "title", beat: "title", label: "Title", say: "Hidden.", hideBy: 1.2, acts: [{ do: "stage", scene: "title", beat: "title" },
        ...[{ do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]', after: "#after-a" }, { do: "type", phone: "day1", sel: "#name", text: "Ollie" },
          { do: "tap", phone: "day1", label: "Late", target: '[data-act="late"]', after: "#after-late" }, // (there 1.5 s after Alpha: too late to stay hidden)
          { do: "tap", phone: "day1", label: "Delta", target: '[data-act="d"]', after: "#after-d" }].map((a) => Object.assign(a, { hidden: true }))] },
      { id: "h2", at: 3, scene: "day1", beat: "create", label: "On screen", say: "On screen.", acts: [{ do: "stage", scene: "day1", beat: "create" }, { do: "until", s: 2 }, { do: "tap", phone: "day1", label: "Echo", target: '[data-act="e"]' }] },
      { id: "h3", at: 7, scene: "day1", beat: "create", label: "After", say: "After.", acts: [] },
    ];
    sv.fresh = false; // (every phone starts over: no Late button yet)
    await stage.ev(`__T.ev.length = 0; StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play(); true`);
    await until(async () => ["done", "error"].includes(await playerState()), 60000, "the show");
    eq([await playerState(), await stage.ev("StagePlayer.error")], ["done", null]);
    sv.fresh = true;
    const ev = await T(), step = ev.filter((e) => e.n === "player:step").map((e) => e.t), in1 = ev.filter((e) => /aim|tap|type/.test(e.n) && e.t < step[1]), taps = ev.filter((e) => e.n === "player:tap");
    eq(in1.map((e) => e.n + " " + e.d.label), [], "nothing of it is shown under the title");
    eq(taps.map((e) => e.d.label), ["Late", "Delta", "Echo"], "the rest, in front of everybody, before the step's own work");
    const lines = (await phoneText("day1")).split("\n").map((l) => l.trim()), n = (l) => lines.filter((x) => x === l).length;
    eq([n("click:a"), n("changed:Ollie"), n("click:late"), n("click:d")], [1, 1, 1, 1], "each once");
    const at = (l) => taps.find((e) => e.d.label === l).t, over = step[2] - step[0] - 7000;
    assert(at("Late") - step[1] >= 600, "with the finger first: " + (at("Late") - step[1]));
    assert(over > 1000 && over < 6000, "the show is longer by the time it took: " + over + " ms");
    assert(at("Echo") - at("Delta") >= 1500, "the step's own times count from after it: " + (at("Echo") - at("Delta")));
  });

  await check("sleep {film}: the step lasts until the film lets go (StageAd.holding), at most that much longer", async () => {
    const show = [{ id: "s1", at: 0, scene: "day1", beat: "signup", label: "Hold", say: "Hold.", acts: [{ do: "sleep", ms: 400, film: 1500 }, { do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]' }] }];
    const run = async (holding) => {
      await stage.ev(`(() => { __T.ev.length = 0; window.__ad0 = window.StageAd; const t0 = performance.now(); window.StageAd = { get holding() { return ${holding}; } }; StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ reset: false }); return true; })()`);
      await until(async () => (await playerState()) === "done", 20000, "done");
      const ev = await T(); await stage.ev("window.StageAd = window.__ad0; true");
      return ev.find((e) => e.n === "player:aim").t - ev.find((e) => e.n === "player:step").t;
    };
    const free = await run("false"), short = await run("performance.now() - t0 < 1500"), long = await run("true");
    assert(free < 1100, "free: " + free); assert(short > free + 300 && short < long, "held until it lets go: " + short); assert(long >= 1850 && long < 2900, "never longer than its limit: " + long);
  });

  await check("StagePlayer.rect: where an element is on a phone's screen (a close-up is framed on it); nothing there: null", async () => {
    const r = await stage.ev(`StagePlayer.rect("ollie", '[data-act="a"]')`);
    assert(r && r.vw === 390 && r.w > 0 && r.h > 0 && r.y >= 0, "a box: " + JSON.stringify(r));
    eq(await stage.ev(`Promise.all([StagePlayer.rect("ollie", "#nothing"), StagePlayer.rect("nobody", "#title")])`), [null, null]);
  });

  await check("the keyboard stays with the stage while the show plays, also when a phone focuses a field of its own", async () => {
    const show = [{ id: "k1", at: 0, scene: "day1", beat: "signup", label: "Focus", say: "Focus.", acts: [{ do: "sleep", ms: 2500 }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ reset: false }); true`);
    await until(async () => (await playerState()) === "playing", 15000, "playing");
    const grab = `(async () => { const f = Stage.phone("day1").iframe; f.focus(); const had = document.activeElement === f; await new Promise((r) => setTimeout(r, 250)); return [had, document.activeElement === f]; })()`;
    eq(await stage.ev(grab), [true, false], "taken back");
    eq(await stage.ev("StagePlayer.pause()"), true);
    eq(await stage.ev(grab), [true, true], "not while it is paused: the presenter types");
    await stage.ev("Stage.takeKeys(); StagePlayer.stop(); true");
  });

  await check("reveal (the reactions beat): the phones scroll to the member's newest live post, from the feed's post event", async () => {
    const sel = '[data-act="react"][data-id="p9"]';
    for (const k of ["ollie", "mom"]) { const r = await stage.ev(`__q(${JSON.stringify(k)}, "rect", [${JSON.stringify(sel)}])`); assert(r && r.value && r.value.y > r.value.vh, k + " starts with the post below the fold"); }
    sv.events = [
      { kind: "post", member: "ollie", scene: "day1", target: "d1post", text: "Ollie posted (+5)" },
      { kind: "post", member: "ollie", scene: "later", target: "p9", text: "Ollie posted Workout (+15)" },
      { kind: "post", member: "mom", scene: "later", target: "m1", text: "Mom posted" },
    ];
    await until(() => stage.ev("Stage.serverState().events.length === 3"), 8000, "the events on the stage");
    const show = [{ id: "r1", at: 0, scene: "later", beat: "post", label: "Reveal", say: "Look.", acts: [{ do: "reveal", member: "ollie", phones: ["ollie", "mom"], ms: 3000 }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => ["done", "error"].includes(await playerState()), 20000, "done");
    eq([await playerState(), await stage.ev("StagePlayer.error")], ["done", null]);
    for (const k of ["ollie", "mom"]) {
      const r = await stage.ev(`__q(${JSON.stringify(k)}, "rect", [${JSON.stringify(sel)}])`);
      assert(r && r.value && r.value.y > 0 && r.value.y + r.value.h < r.value.vh, k + ": the post's like button is on screen: " + JSON.stringify(r && r.value));
    }
    // no live post (the family bot is off): optional, so the step goes on; a bad id is never used in a selector
    sv.events = [{ kind: "post", member: "ollie", scene: "later", target: '"]<x>', text: "odd" }];
    await until(() => stage.ev("Stage.serverState().events.length === 1"), 8000, "the odd event");
    const show2 = [{ id: "r2", at: 0, scene: "later", beat: "post", label: "Reveal", say: "Look.", acts: [{ do: "reveal", member: "ollie", phones: ["ollie"], ms: 800, optional: true }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show2)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => ["done", "error"].includes(await playerState()), 20000, "done");
    eq(await playerState(), "done", "optional: carries on");
    sv.events = [];
    for (const k of ["ollie", "mom"]) await stage.ev(`__q(${JSON.stringify(k)}, "scroll", [-6000])`);
  });

  await check("a reset from elsewhere (npm run demo:reset) while the show plays stops it with an error", async () => {
    const show = [{ id: "f1", at: 0, scene: "day1", beat: "signup", label: "Long", say: "Long.", acts: [{ do: "sleep", ms: 6000, fastMs: 6000 }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); StagePlayer.play({ fast: true, reset: false }); true`);
    await until(async () => (await playerState()) === "playing", 15000, "playing");
    eq((await httpReq("POST", PORT.stage, "/__stage/reload")).status, 200);
    await until(async () => (await playerState()) === "error", 5000, "the error");
    assert(/reset/.test(await stage.ev("StagePlayer.error")), "says why");
    await until(() => (httpReq("GET", PORT.stage, "/__stage/state")).then((r) => r.json.player && r.json.player.label === "autoplay stopped"), 5000, "the report");
    await until(allReady, 30000, "the phones to come back");
  });

  await check("POST /__stage/play (the terminal) starts the show on the open stage page", async () => {
    sv.fresh = true;
    const show = [{ id: "g1", at: 0, scene: "title", beat: "title", label: "Title", say: "From the terminal.", acts: [{ do: "stage", scene: "title", beat: "title" }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); true`);
    const r = await httpReq("POST", PORT.stage, "/__stage/play", {});
    eq(r.status, 200);
    await until(() => (httpReq("GET", PORT.stage, "/__stage/state")).then((x) => x.json.player && x.json.player.state === "done" && x.json.player.say === "From the terminal."), 20000, "the show to play and report");
  });

  await check("npm run demo:autoplay: follows the show, prints the words, exit 0 when done; exit 1 when it gets stuck", async () => {
    sv.fresh = true;
    const show = [
      { id: "h1", at: 0, scene: "title", beat: "title", label: "Title", say: "Words for the title.", acts: [{ do: "stage", scene: "title", beat: "title" }] },
      { id: "h2", at: 0, scene: "day1", beat: "signup", label: "Day 1", say: "Words for Day 1.", acts: [{ do: "stage", scene: "day1", beat: "signup" }, { do: "tap", phone: "day1", label: "Alpha", target: '[data-act="a"]', after: "#after-a" }, { do: "sleep", ms: 1500, fastMs: 1500 }] },
    ];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show)}); true`);
    const cli = (args) => new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(ROOT, "scripts", "demo", "autoplay.mjs"), "--stage", `http://127.0.0.1:${PORT.stage}/`, ...args], { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(K) } });
      let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
      const kill = setTimeout(() => p.kill("SIGKILL"), 60000);
      p.on("close", (code) => { clearTimeout(kill); resolve({ code, out }); });
    });
    const resets0 = sv.resets;
    const ok = await cli([]);
    assert(ok.code === 0, "exit 0: " + ok.out);
    eq(sv.resets, resets0, "fresh data: no reset by default (the stage's own choice)");
    for (const s of ["SAY", "Words for the title.", "Words for Day 1.", "1 · Receipts", "2 · Day 1", "Day 1: tap Alpha", "Done in"]) assert(ok.out.includes(s), `prints ${JSON.stringify(s)}:\n${ok.out}`);
    const stuck = [{ id: "i1", at: 0, scene: "day1", beat: "signup", label: "Stuck", say: "Stuck words.", acts: [{ do: "tap", phone: "day1", label: "Never", target: '[data-act="never"]', after: "#after-never", afterMs: 400, afterMs2: 400 }] }];
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(stuck)}); true`);
    const bad = await cli(["--error-wait", "0"]);
    assert(bad.code === 1 && /Stuck:/.test(bad.out) && /Never/.test(bad.out), "exit 1 and why: " + bad.out);
    await stage.ev("StagePlayer.stop()");
    await stage.ev(`StagePlayer.setShow(${JSON.stringify(show.slice(0, 1))}); true`);
    const forced = await cli(["--reset"]);
    assert(forced.code === 0 && /resetting the demo, then starting/.test(forced.out), "--reset: " + forced.out);
    eq(sv.resets, resets0 + 1, "--reset resets even fresh data");
    await until(allReady, 30000, "the phones to come back");
    const help = await cli(["--help"]);
    assert(help.code === 0 && /Usage: npm run demo:autoplay/.test(help.out), "--help");
    const wrong = await cli(["--bogus"]);
    eq(wrong.code, 2, "an unknown option");
  });

  await check("no errors in the stage page or the phones' consoles", async () => {
    const errs = cdp.logs.filter((l) => !/fonts\.(googleapis|gstatic)|ERR_|Failed to load resource|favicon/i.test(l));
    eq(errs, [], "console");
  });
  await stage.close();
} catch (e) {
  failed++;
  console.log("  FAIL the harness: " + ((e && e.stack) || e));
} finally {
  await shutdown();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
