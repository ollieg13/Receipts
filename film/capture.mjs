#!/usr/bin/env node
// Every picture of the app that the film uses: whole screens, tall pages, single layers, video frames, avatars and the numbers behind them,
// from a demo on port set 8 (never set 0). Same way of driving the app as scripts/demo/cards.mjs.
//
//   node film/capture.mjs                     starts a demo of its own on port set 8, captures everything, stops it
//   node film/capture.mjs --join              uses a demo that already runs on that set (started with DEMO_PHOTOS_BUILD=demo/.ad/film3d/photos-build)
//   node film/capture.mjs --join --only home  only these parts (see PARTS); --reset resets the demo first
//   node film/capture.mjs --photos            only writes the photo manifest without S28 and S14 (demo/.ad/film3d/photos-build)
//
// Writes demo/.ad/film3d/screens/<name>.png and screens.json {name: {url, w, h, scale, kind, shows, rects, at}}. w, h and rects are CSS px
// (x, y from the top left of the picture itself; `at` = where a layer sits on the 390x844 screen). The pictures hold family photos: the folder is in .gitignore.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ROOT, portSet, setPaths } from "../scripts/demo/ports.mjs";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const HOST = "127.0.0.1", W = 390, H = 844, SCALE = 3, TOP = 47, BOTTOM = 34; // TOP, BOTTOM: the status bar and the home indicator of a 390x844 iPhone
const SET = 8, P = portSet(SET);
const OUT = path.join(ROOT, "demo", ".ad", "film3d", "screens"), BUILD = path.join(ROOT, "demo", ".ad", "film3d", "photos-build");
const PARTS = ["home", "before", "avatars", "day1", "post", "phones", "board", "profile", "video", "fake", "more", "vote", "signup", "extra", "idea", "after"]; // in the order of the film where it matters: the post, then the void
const opt = { join: false, reset: false, only: PARTS, photos: false };
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--join") opt.join = true; else if (a === "--reset") opt.reset = true; else if (a === "--photos") opt.photos = true;
    else if (a === "--only") opt.only = argv[++i].split(","); else if (a === "--keep") continue;
    else { console.error("Unknown option " + a); process.exit(2); }
  }
}
const ORIGIN = { ollie: `http://${HOST}:${P.app}`, mom: `http://${HOST}:${P.phones[0]}`, grandma: `http://${HOST}:${P.phones[1]}`, day1: `http://${HOST}:${P.phones[2]}` };
const family = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "family.json"), "utf8"));
const day1 = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "day1.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), say = (m) => console.log(m);
async function until(fn, ms, what, every = 120) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what}: not there after ${Math.round(ms / 1000)} s`); await sleep(every); } }

/* ---------------------------------------------------------------- photos: S28 (a page with offensive text) and S14 (faces) never reach the demo */
function buildPhotos() {
  mkdirSync(BUILD, { recursive: true });
  execFileSync("python3", ["-c", `
import json, base64, io
from PIL import Image, ImageOps, ImageEnhance
p = json.load(open("demo/gullick/.build/photos.json"))
dec = lambda u: Image.open(io.BytesIO(base64.b64decode(u.split(",", 1)[1])))
def enc(im, lim, q=86):
    while True:
        b = io.BytesIO(); im.save(b, "JPEG", quality=q); u = "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()
        if len(u) <= lim or q < 45: return u
        q -= 6
def put(key, im):
    s = p["shots"][key]; a, t = dec(s["photo"]).size, dec(s["thumb"]).size
    s["photo"], s["thumb"] = enc(im.resize(a, Image.LANCZOS), 300000), enc(ImageOps.fit(im, t, Image.LANCZOS), 22000)
a = dec(p["shots"]["S28"]["photo"]).size; k = a[1] / a[0]
s = ImageOps.exif_transpose(Image.open("demo/gullick/photos/S06.jpg")).convert("RGB"); w, h = s.size
put("S28", ImageEnhance.Color(s.rotate(9, resample=Image.BICUBIC).crop((int(w*.10), int(h*.22), int(w*.82), int(h*.22 + w*.72*k)))).enhance(.85))
s = ImageOps.exif_transpose(Image.open("demo/gullick/photos/S18.jpg")).convert("RGB").transpose(Image.FLIP_LEFT_RIGHT); w, h = s.size
put("S14", s.crop((int(w*.2), int(h*.15), int(w*.82), int(h*.15 + w*.62*k))))
p["shots"]["S02"] = dict(p["shots"]["S02"], photo=p["shots"]["S08"]["photo"], thumb=p["shots"]["S08"]["thumb"]) # the first post: a walk in daylight instead of at night
json.dump(p, open("demo/.ad/film3d/photos-build/photos.json", "w"))
`], { cwd: ROOT, stdio: "inherit" });
}

/* ---------------------------------------------------------------- what this script started, and stopping it */
let demo = null, chrome = null, tmp = null, cdp = null;
const alive = (c) => !!c && c.exitCode === null && c.signalCode === null;
process.on("exit", () => {
  if (alive(chrome)) try { process.kill(-chrome.pid, "SIGKILL"); } catch {}
  if (alive(demo)) try { demo.kill("SIGTERM"); } catch {}
  if (tmp) try { rmSync(tmp, { recursive: true, force: true }); } catch {}
});
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, async () => { await stopAll(); process.exit(130); });
async function stopAll() {
  if (alive(chrome)) { try { await cdp.send("Browser.close"); } catch {} for (let i = 0; i < 20 && alive(chrome); i++) await sleep(100); }
  if (alive(demo)) { demo.kill("SIGTERM"); for (let i = 0; i < 300 && alive(demo); i++) await sleep(100); }
}

/* ---------------------------------------------------------------- the demo */
const ENV = { ...process.env, DEMO_PHOTOS_BUILD: BUILD };
const LOG = path.join(setPaths(SET).logs, "film-capture.log");
const health = async () => { try { return (await fetch(`http://${HOST}:${P.stage}/__health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };
const reset = () => new Promise((res, rej) => { const fd = openSync(LOG, "a"); spawn(process.execPath, ["scripts/demo/run.mjs", "--reset", "--ports", String(SET)], { cwd: ROOT, env: ENV, stdio: ["ignore", fd, fd] }).on("exit", (c) => (c === 0 ? res() : rej(new Error("reset failed, see " + LOG)))); });
async function ensureDemo() {
  mkdirSync(path.dirname(LOG), { recursive: true });
  if (await health()) {
    if (!opt.join) throw new Error(`a demo already runs on port set ${SET}: add --join`);
    if (opt.reset) { say("Resetting the demo"); await reset(); await sleep(1500); }
    return;
  }
  buildPhotos();
  say("Starting a demo on port set " + SET);
  const fd = openSync(LOG, "w");
  demo = spawn(process.execPath, ["scripts/demo/run.mjs", "--ports", String(SET), "--no-open", "--no-phone"], { cwd: ROOT, env: ENV, stdio: ["ignore", fd, fd] });
  await until(async () => { if (!alive(demo)) throw new Error("the demo stopped; see " + LOG); return (await health()) && /Ctrl-C stops everything/.test(readFileSync(LOG, "utf8")); }, 180000, "the demo", 500);
}

/* ---------------------------------------------------------------- Chrome over the DevTools protocol */
class CDP {
  static async connect(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("couldn't connect to Chrome")); }); return new CDP(ws); }
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map();
    ws.onmessage = (m) => { const j = JSON.parse(m.data), p = j.id && this.pending.get(j.id); if (!p) return; this.pending.delete(j.id); if (j.error) p.rej(new Error(`${p.method}: ${j.error.message}`)); else p.res(j.result); };
    ws.onclose = () => { for (const p of this.pending.values()) p.rej(new Error("Chrome closed")); this.pending.clear(); };
  }
  send(method, params = {}) { return new Promise((res, rej) => { const id = ++this.seq; this.pending.set(id, { res, rej, method }); this.ws.send(JSON.stringify({ id, method, params })); }); }
}
async function startChrome() {
  const port = await new Promise((res, rej) => { const s = net.createServer(); s.once("error", rej); s.listen(0, HOST, () => { const p = s.address().port; s.close(() => res(p)); }); });
  tmp = mkdtempSync(path.join(os.tmpdir(), "receipts-capture-"));
  chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmp}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--mute-audio", "--hide-scrollbars", `--window-size=${W},${H}`, "about:blank"], { detached: true, stdio: "ignore" });
  const list = await until(async () => { try { return (await (await fetch(`http://${HOST}:${port}/json`)).json()).find((t) => t.type === "page"); } catch { return null; } }, 20000, "Chrome");
  cdp = await CDP.connect(list.webSocketDebuggerUrl);
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable"); await size(H);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: TOP, topMax: TOP, bottom: BOTTOM, bottomMax: BOTTOM, left: 0, right: 0, leftMax: 0, rightMax: 0 } });
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
}
const size = (h) => cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: h, deviceScaleFactor: SCALE, mobile: false });
async function run(expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}
const call = (fn, ...args) => run(`(${fn})(${args.map((a) => JSON.stringify(a ?? null)).join(",")})`);

/* ---------------------------------------------------------------- driving the app the way a person does */
const act = (a, more = "") => `[data-act="${a}"]${more}`;
const FIND = `(sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text)) || null`;
const has = (sel, text) => run(`!!(${FIND})(${JSON.stringify(sel)}, ${JSON.stringify(text || "")})`);
const wait = (sel, text, ms = 15000) => until(() => has(sel, text).catch(() => false), ms, text ? `${sel} "${text}"` : sel);
async function tap(sel, text, { settle = 500 } = {}) { await wait(sel, text); await run(`(${FIND})(${JSON.stringify(sel)}, ${JSON.stringify(text || "")}).click()`); await sleep(settle); }
const type = (sel, value) => call((s, v) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, sel, value);
const tab = (t) => tap(`.dock-btn[data-tab="${t}"]`);
async function open(phone, member) {
  await cdp.send("Page.navigate", { url: ORIGIN[phone] + (member ? `/__start?as=${member}` : "/__start?fresh=1") });
  if (member) { await wait(".app-shell", "", 45000); await wait(".post", "", 30000); } else await wait(act("fb-mode"), "", 45000);
  await dress(); await sleep(900);
}
/* the host the deployed app shows, no share sheet of the Mac, and no notice about last week's results over the home screen */
async function dress() {
  await run(`(() => { const p = CanvasRenderingContext2D.prototype, draw = p.fillText; if (!p.__host) { p.__host = 1; p.fillText = function (t, ...a) { return draw.call(this, String(t).replace(/(127\\.0\\.0\\.1|localhost):\\d+/, "receipts-crew.web.app"), ...a); }; } navigator.canShare = () => false; const s = document.createElement("style"); s.textContent = ".steps.onb em { white-space: nowrap; }"; document.head.appendChild(s); })()`);
}
const noToast = () => until(() => run(`!document.querySelector("#toast.show")`), 8000, "the notice at the bottom").catch(() => {}).then(() => sleep(250));
const pictures = () => until(() => run(`[...document.images].filter((i) => i.offsetWidth && i.getBoundingClientRect().top < innerHeight).every((i) => i.complete && i.naturalWidth) && ![...document.querySelectorAll(".post-photo-wrap.waiting")].some((e) => e.getBoundingClientRect().top < innerHeight && e.getBoundingClientRect().bottom > 0)`), 12000, "the pictures").catch(() => {});
const scrollTo = (y) => run(`(scrollTo({ top: ${y}, behavior: "instant" }), 0)`).then(() => sleep(300));
const reveal = (sel, text, block = "center") => call((s, t, b) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.textContent.includes(t)); e.scrollIntoView({ block: b, behavior: "instant" }); }, sel, text, block).then(() => sleep(350));

/* ---------------------------------------------------------------- pictures */
const shots = existsSync(path.join(OUT, "screens.json")) ? JSON.parse(readFileSync(path.join(OUT, "screens.json"), "utf8")) : {};
const missing = [];
const KEEP = process.argv.includes("--keep"); // only add pictures that are not there yet
function save(name, entry, b64) {
  if (KEEP && existsSync(path.join(OUT, name + ".png"))) return;
  if (b64) { const f = path.join(OUT, name + ".png"); writeFileSync(f + ".part", Buffer.from(b64, "base64")); renameSync(f + ".part", f); }
  const now = existsSync(path.join(OUT, "screens.json")) ? JSON.parse(readFileSync(path.join(OUT, "screens.json"), "utf8")) : {};
  shots[name] = now[name] = { url: `/demo/.ad/film3d/screens/${name}.png`, ...entry };
  const f = path.join(OUT, "screens.json"); writeFileSync(f + ".part", JSON.stringify(now, null, 1) + "\n"); renameSync(f + ".part", f);
  say(`  ${name.padEnd(26)} ${entry.kind.padEnd(6)} ${entry.w}x${entry.h}  ${Object.keys(entry.rects || {}).join(" ")}`);
}
/* The iPhone's own status bar and home indicator, drawn over the app (the app leaves their place free). on: "light" | "dark" | "auto" = the ink. */
const BARS = (show, ink, H, TOP) => {
  document.getElementById("ios-bars")?.remove(); if (!show) return;
  const d = document.createElement("div"); d.id = "ios-bars"; const c = ink;
  d.style.cssText = `position:fixed;inset:0 auto auto 0;width:390px;height:${H}px;z-index:2147483647;pointer-events:none;color:${c};font-family:-apple-system,"SF Pro Text",system-ui;`;
  d.innerHTML = `<div data-sb style="position:absolute;left:0;top:0;width:390px;height:${TOP}px;${document.querySelector(".gate") && scrollY > 4 ? `background:${getComputedStyle(document.querySelector(".gate")).backgroundColor}` : ""}"><span style="position:absolute;left:33px;width:54px;text-align:center;top:14px;font-size:17px;line-height:22px;font-weight:600;letter-spacing:-.3px">9:41</span>
    <svg style="position:absolute;right:26px;top:18px" width="78" height="14" viewBox="0 0 78 14" fill="${c}"><rect x="0" y="8.5" width="3.2" height="4.5" rx="1"/><rect x="5" y="6" width="3.2" height="7" rx="1"/><rect x="10" y="3.2" width="3.2" height="9.8" rx="1"/><rect x="15" y=".5" width="3.2" height="12.5" rx="1"/>
    <path d="M32.5 2.6c2.4 0 4.6.9 6.2 2.5.1.1.3.1.4 0l1.2-1.2c.1-.1.1-.3 0-.5a11.300 11.300 0 0 0-15.600 0c-.1.1-.1.3 0 .5l1.200 1.200c.1.1.3.1.4 0a8.900 8.900 0 0 1 6.200-2.500Zm0 4c1.300 0 2.600.5 3.500 1.400.1.1.3.1.5 0l1.200-1.200c.1-.2.1-.4 0-.5a7.500 7.500 0 0 0-10.400 0c-.1.1-.1.3 0 .5l1.200 1.200c.1.1.3.1.5 0 .9-.9 2.200-1.400 3.500-1.400Zm2.300 2.700c.1.1.1.3 0 .5l-2 2.100c-.1.1-.2.100-.300.100s-.200 0-.300-.100l-2.100-2.100c-.1-.1-.1-.3 0-.5a3.500 3.500 0 0 1 4.700 0Z"/>
    <rect x="48.500" y=".9" width="23" height="11.600" rx="3.600" fill="none" stroke="${c}" stroke-opacity=".4"/><rect x="50" y="2.400" width="20" height="8.600" rx="2.300"/><path d="M73 4.600v4.200c.8-.3 1.400-1.200 1.400-2.100S73.800 4.900 73 4.600Z" opacity=".45"/></svg></div>
    <div data-hi style="position:absolute;left:125px;top:${H - 13}px;width:140px;height:5px;border-radius:3px;background:${c}"></div>`;
  document.body.appendChild(d);
};
let dark = false;
const bars = (on, ink) => call(BARS, on, ink || (dark ? "#fff" : "#0b0d10"), H, TOP);
/* rects: {name: "selector" | ["selector", "text", nth] | {sel, text, nth, closest, union}} -> {name: [x, y, w, h]} from the top left of the picture */
const RECTS = (spec, ox, oy) => {
  const out = {};
  for (const [k, v] of Object.entries(spec || {})) {
    const o = typeof v === "string" ? { sel: v } : Array.isArray(v) ? { sel: v[0], text: v[1], nth: v[2] } : v;
    let f = [...document.querySelectorAll(o.sel)].filter((e) => e.getClientRects().length && (!o.text || e.textContent.includes(o.text)));
    if (o.closest) f = f.map((e) => e.closest(o.closest)).filter(Boolean);
    if (o.all) { f.slice(0, o.all === true ? 40 : o.all).forEach((e, i) => { const r = e.getBoundingClientRect(); out[`${k}-${i + 1}`] = [r.x - ox, r.y - oy, r.width, r.height].map((n) => Math.round(n * 10) / 10); }); continue; }
    const e = f[o.nth || 0]; if (!e) continue; let r = e.getBoundingClientRect();
    if (o.textOnly) { const g = document.createRange(); g.selectNodeContents(e); r = g.getBoundingClientRect(); }
    out[k] = [r.x - ox, r.y - oy, r.width, r.height].map((n) => Math.round(n * 10) / 10);
  }
  return out;
};
const frames2 = () => run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))");
const still = (on) => run(on ? `(() => { let s = document.getElementById("still"); if (!s) { s = document.createElement("style"); s.id = "still"; s.textContent = "*{caret-color:transparent!important}"; document.head.appendChild(s); } })()` : `document.getElementById("still")?.remove()`);
/* the whole phone screen, with the status bar and the home indicator */
async function screen(name, shows, rects, o = {}) {
  try {
    await size(H); if (!o.quick) { await noToast(); await pictures(); await sleep(250); }
    await still(true); await bars(true, o.ink); await frames2();
    const r = await call(RECTS, rects, 0, 0);
    const s = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: await run("scrollX"), y: await run("scrollY"), width: W, height: H, scale: 1 } });
    save(name, { w: W, h: H, scale: SCALE, kind: "screen", shows, rects: r }, s.data);
  } catch (e) { missing.push(`${name}: ${e.message}`); say(`  ${name} MISSING ${e.message}`); } finally { await bars(false).catch(() => {}); }
}
const ground = (c) => cdp.send("Emulation.setDefaultBackgroundColorOverride", c ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
/* a whole page as one picture. Its y = 0 is the top of the phone screen when the page is not scrolled: draw it at -scroll, then the bars (layers) on top. */
async function tall(name, shows, rects, { max = 3000, hide = "", from = 0 } = {}) {
  try {
    for (let y = 0; y < max; y += 420) { // every post fetches its large picture when it comes into view
      if (y > (await run("document.documentElement.scrollHeight"))) break; await scrollTo(y); await pictures();
    }
    await scrollTo(0); await noToast();
    const full = await run(`Math.ceil(document.querySelector(".app-shell, .gate").getBoundingClientRect().height)`);
    await size(Math.min(max, Math.max(H, full))); await sleep(700); await pictures(); await sleep(900); await pictures(); // photos load when they come into view
    await still(true); await run(`(() => { const s = document.createElement("style"); s.id = "tall-css"; s.textContent = ".top, .dock, #toast${hide ? ", " + hide : ""} { visibility: hidden !important; }"; document.head.appendChild(s); })()`); await frames2();
    const h = Math.min(max, await run(`Math.ceil(document.querySelector(".app-shell, .gate").getBoundingClientRect().height)`));
    const r = await call(RECTS, rects, 0, from);
    const s = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: from, width: W, height: h - from, scale: 1 }, captureBeyondViewport: true });
    save(name, { w: W, h: h - from, scale: SCALE, kind: "tall", shows, rects: r, at: [0, from, W, h - from] }, s.data);
  } catch (e) { missing.push(`${name}: ${e.message}`); say(`  ${name} MISSING ${e.message}`); } finally { await run(`document.getElementById("tall-css")?.remove()`).catch(() => {}); await size(H); await sleep(200); }
}
/* one or more elements alone on a transparent ground; at = their place on the phone screen */
async function layer(name, shows, sel, rects, o = {}) {
  try {
    await size(H); await pictures(); await still(true);
    if (o.bars) await bars(true);
    const box = await call((o, W, H) => {
      const els = o.list.flatMap((p) => { const f = [...document.querySelectorAll(p.sel)].filter((e) => e.getClientRects().length && (!p.text || e.textContent.includes(p.text))); return p.all ? f : f.slice(p.nth || 0, (p.nth || 0) + 1); }).map((e) => (o.closest ? e.closest(o.closest) : e));
      if (!els.length) return null;
      els.forEach((e) => (e.dataset.lay = ""));
      const s = document.createElement("style"); s.id = "lay-css";
      s.textContent = `html, body { background: transparent !important; } body * { visibility: hidden !important; } [data-lay], [data-lay] * { visibility: visible !important; } ${o.bars ? "#ios-bars, #ios-bars * { visibility: visible !important; }" : ""} #lay-ground { visibility: visible !important; } ${o.clear ? "[data-lay] { background: transparent !important; border-color: transparent !important; }" : ""} ${o.hide ? `[data-lay] :is(${o.hide}) { visibility: hidden !important; }` : ""}`;
      document.head.appendChild(s);
      if (o.at) return { x: o.at[0], y: o.at[1], w: o.at[2], h: o.at[3] };
      const r = els.map((e) => e.getBoundingClientRect()), x = Math.min(...r.map((b) => b.left)), y = Math.min(...r.map((b) => b.top)), p = o.pad || 0;
      const X = Math.max(0, Math.floor(x - p)), Y = Math.floor(y - p), B = { x: X, y: Y, w: Math.min(W, Math.ceil(Math.max(...r.map((b) => b.right)) + p)) - X, h: Math.ceil(Math.max(...r.map((b) => b.bottom)) + p) - Y };
      if (o.ground) { const g = document.createElement("div"); g.id = "lay-ground"; g.style.cssText = `position:absolute;z-index:-1;left:${B.x}px;top:${B.y + scrollY}px;width:${B.w}px;height:${B.h}px;background:${o.ground};border-radius:${o.round || 0}px`; document.body.appendChild(g); if (o.round && !p) els.forEach((e) => (e.style.borderRadius = o.round + "px")); }
      return B;
    }, { ...o, list: (Array.isArray(sel) ? sel : [sel]).map((s) => (typeof s === "string" ? { sel: s } : s)) }, W, H);
    if (!box) throw new Error("not on this screen");
    if (o.hideBar) await run(`document.querySelector("#ios-bars ${o.hideBar}")?.remove()`);
    await ground(true); await frames2();
    const r = await call(RECTS, rects, box.x, box.y);
    const sy = await run("scrollY");
    const s = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y + sy, width: box.w, height: box.h, scale: 1 }, captureBeyondViewport: box.h > H || box.y < 0 || box.y + box.h > H });
    save(name, { w: box.w, h: box.h, scale: SCALE, kind: "layer", shows, rects: r, at: [box.x, box.y, box.w, box.h] }, s.data);
  } catch (e) { missing.push(`${name}: ${e.message}`); say(`  ${name} MISSING ${e.message}`); } finally {
    await ground(false).catch(() => {}); await bars(false).catch(() => {});
    await run(`(document.getElementById("lay-css")?.remove(), document.getElementById("lay-ground")?.remove(), document.querySelectorAll("[data-lay]").forEach((e) => e.removeAttribute("data-lay")))`).catch(() => {});
  }
}
async function theme(name) { dark = name === "dark"; await run(`(localStorage.setItem("rcpt:theme", ${JSON.stringify(name)}), document.documentElement.dataset.theme = ${JSON.stringify(name)}, 0)`); await sleep(350); }

/* the numbers behind the pictures */
const DATA = path.join(OUT, "data.json");
function data(part) { const d = existsSync(DATA) ? JSON.parse(readFileSync(DATA, "utf8")) : {}; Object.assign(d, part); writeFileSync(DATA, JSON.stringify(d, null, 1) + "\n"); }

/* ---------------------------------------------------------------- the walk */
const password = family.login.password;
const livePhoto = () => ["jpg", "jpeg", "png"].map((e) => path.join(ROOT, "demo", "gullick", "live", "workout." + e)).find(existsSync);
async function putPhoto(file) {
  const { root } = await cdp.send("DOM.getDocument", {}), { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#photo-input" });
  await run(`document.querySelector("#photo-input").dataset.act = "photo-file"`);
  await cdp.send("DOM.setFileInputFiles", { files: [file], nodeId });
}
const DOCK = { home: '.dock-btn[data-tab="home"]', standings: '.dock-btn[data-tab="standings"]', plus: act("open-create"), penalty: '.dock-btn[data-tab="vote"]', profile: '.dock-btn[data-tab="you"]' };
const HOME = { top: ".top", rankCard: ".board-card", numbers: ".bc-nums", line: ".bc-line", timeLeft: ".bc-clock", streak: ".bc-foot", strip: ".strip", ring: { sel: ".strip .pp", all: 6 }, dock: ".dock", ...DOCK };
const closeNotice = () => call(() => { const c = [...document.querySelectorAll("main .card, main section, main div")].find((e) => /is final\./.test(e.textContent) && e.querySelector("button") && e.textContent.length < 120); const b = c && [...c.querySelectorAll("button")].pop(); if (b) b.click(); return !!b; }).then(() => sleep(400));

const NOTE = "Morning workout";
const KEY = `(e) => (e.dataset.id || "").replace("gk_", "")`;
/* the rows of the leaderboard on the screen: place, person, points */
const board = () => run(`[...document.querySelectorAll(".lb-row")].map((r) => { const t = (s) => (r.querySelector(s)?.textContent || "").replace(/\\s+/g, " ").trim(); return { place: t(".rk"), id: (${KEY})(r), name: t(".pn") || t(".lb-who b"), points: +t(".lb-pts b").replace(/,/g, ""), note: t("small"), move: t(".mv, .up, .down, .lb-mv") }; })`);
const leaders = () => run(`[...document.querySelectorAll(".king")].map((k) => ({ category: k.querySelector(".lbl").textContent.trim(), id: (${KEY})(k), name: k.querySelector(".king-who b").textContent.trim(), points: +k.querySelector(".king-pts b").textContent.replace(/,/g, "") }))`);
async function rows(period) { // every row alone, named after the person, so that the same slat can move from place to place
  const list = await run(`[...document.querySelectorAll(".lb-row")].map(${KEY})`);
  for (const [i, k] of list.entries()) await layer(`row-${period}-${k}`, `Layer: the row of ${k}, ${{ before: "this week before the post", week: "this week after the post", last: "last week", all: "all time", void: "this week after the void" }[period]}, place ${i + 1}`, { sel: ".lb-row", nth: i }, { points: { sel: ".lb-row .lb-pts b", nth: i }, place: { sel: ".lb-row .rk", nth: i }, avatar: { sel: ".lb-row .av", nth: i } }, k === "ollie" ? {} : { ground: "#fff" });
}
const POST = (id) => { const me = { sel: act("react", `[data-id="${id}"][data-emoji="❤️"]`), closest: "article" }; return { post: me, photo: { sel: `article:has([data-id="${id}"]) .post-photo-wrap, article:has([data-id="${id}"]) .post-photo` }, reactions: { sel: `article:has([data-id="${id}"]) .rx-row` }, chip: { sel: `[data-id="${id}"].rx-chip`, all: 6 }, actions: { sel: `article:has([data-id="${id}"]) .post-actions` }, comments: act("comments-open", `[data-id="${id}"]`), points: { sel: `article:has([data-id="${id}"]) .num` }, dock: ".dock", ...DOCK }; };
/* the composer, step by step, up to the finger on Post. when: "before" keeps every picture and closes it again, "post" only fills it */
async function composer(when) {
  const C = { sheet: ".sheet-card", post: act("confirm-log"), photo: ".sheet-card .drop, .sheet-card .photo-drop, .sheet-card :has(> img)", note: "#log-note" }, pics = when === "before";
  await tap(act("open-create")); await wait(act("pick-task")); await sleep(400);
  if (pics) await screen("composer-tasks", "New post: the list of tasks with their points", { sheet: ".sheet-card", task: { sel: act("pick-task"), all: 9 }, workout: act("pick-task", '[data-id="t_workout"]') });
  await tap(act("pick-task", '[data-id="t_workout"]')); await sleep(300);
  if (pics) await screen("composer-workout", "New post: Workout is picked, no photo yet", C);
  await putPhoto(livePhoto()); await wait(act("confirm-log", ":not([disabled])"), "", 20000); await sleep(600); await noToast();
  if (pics) await screen("composer-photo", "New post: the photo is in, Post is ready", C);
  await type("#log-note", NOTE); await run("document.activeElement.blur()"); await sleep(400); await noToast();
  if (pics) { await screen("composer-ready", "New post: photo, task and note; the next tap is Post", C); await layer("composer-sheet", "Layer: the sheet of the new post alone", ".sheet-card", {}); await tap(act("close-modal")); }
}
/* the film shows Matthew's false post at 147 and not before: the long pictures of the feed leave it out */
const hideFake = (on) => run(on ? `(() => { if (document.getElementById("nofake")) return 0; const s = document.createElement("style"); s.id = "nofake"; s.textContent = 'article:has([data-id="w0_matthew_fake"]) { display: none !important; }'; document.head.appendChild(s); return 0; })()` : `(document.getElementById("nofake")?.remove(), 0)`);
/* the same avatar as in the family's own group */
const avatar = async (key) => { const m = family.members.find((x) => x.key === key); await tap(act("av-color", `[data-i="${m.avatarColor}"]`), "", { settle: 150 }); await run(`(window.__random = Math.random, Math.random = () => ${(m.avatarSeed + 0.5) / 1e9}, 0)`); await tap(act("av-shuffle"), "", { settle: 150 }); await run(`(Math.random = window.__random, 0)`); };
/* a text cursor in a one-line field; a field typed letter by letter, one picture each */
const lineCaret = (sel, n) => call((sel, n) => { document.getElementById("film-caret")?.remove(); document.querySelectorAll("input").forEach((e) => (e.style.borderColor = "")); if (!sel) return; const t = document.querySelector(sel), c = getComputedStyle(t), r = t.getBoundingClientRect(), x = document.createElement("canvas").getContext("2d"); x.font = c.font; x.letterSpacing = c.letterSpacing === "normal" ? "0px" : c.letterSpacing; const w = x.measureText(t.type === "password" ? "\u2022".repeat(n) : t.value.slice(0, n)).width, d = document.createElement("div"), green = c.getPropertyValue("--accent") || "#0b7a34"; d.id = "film-caret"; d.style.cssText = `position:fixed;left:${r.x + parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth) + w + 0.5}px;top:${r.top + r.height / 2 - 11}px;width:2px;height:22px;border-radius:1px;background:${green};z-index:99`; document.body.appendChild(d); t.style.borderColor = green; }, sel, n);
let last = 0; const typing = async (sel, word, name, shows, rects, loose) => { for (let i = 0; i <= word.length; i++) { await type(sel, word.slice(0, i)); await run("document.activeElement.blur()"); await lineCaret(sel, i); const id = `${name}-${String(i).padStart(2, "0")}`, bytes = () => statSync(path.join(OUT, id + ".png")).size;
      for (let k = 0; k < 6; k++) { await screen(id, `${shows}: ${i} letters`, rects, { quick: true }); if (loose || i < 2 || Math.abs(bytes() / last - 1) < 0.04) break; say(`  ${id}: Chrome drew a broken picture, once more`); rmSync(path.join(OUT, id + ".png")); await size(H + 2); await sleep(250); await size(H); await sleep(250); } last = bytes(); } };
const parts = {
  async probe() { // for working on this script: prints parts of the page
    const html = (sel, n = 900) => run(`(document.querySelector(${JSON.stringify(sel)})?.outerHTML || "none").slice(0, ${n})`);
    await open("ollie", "ollie"); say(await html(".strip .pp", 1500)); say(await run(`document.querySelectorAll(".strip .pp").length`));
    await tab("standings"); await wait(".lb-row"); say(await html(".lb-row", 2500)); say(await html(".king", 1200)); say(await html(".matchup", 3500));
    await tab("you"); await tap(act("profile-tab", '[data-t="stats"]')); await sleep(800); say(await html(".heat-card", 2200)); say(await html(".formguide", 1800)); say(await html(".cells", 1500)); say(await html(".chal", 900)); say(await html(".badge:not(.locked)", 900));
  },
  async home() {
    await open("ollie", "ollie");
    await screen("home", "Home before the post: third, 16 points", HOME);
    await hideFake(true);
    for (const [n, y] of [["home-scrolled", 420]]) { await scrollTo(y); await screen(n, "Home, scrolled down the feed", { post: { sel: ".post", all: 4 }, dock: ".dock", ...DOCK }); }
    await scrollTo(0);
    await layer("bar-top", "Status bar and the app's top bar, to lay over a scrolling page", ".top", {}, { bars: true, hideBar: "[data-hi]", at: [0, 0, W, 100] });
    await layer("bar-dock", "The tab bar with the home indicator, to lay over a scrolling page (Home is selected)", ".dock", DOCK, { bars: true, hideBar: "[data-sb]" });
    await layer("home-rank", "Layer: the rank card (#3, 16 pts)", ".board-card", { numbers: ".bc-nums", line: ".bc-line", timeLeft: ".bc-clock", streak: ".bc-foot" });
    await layer("home-strip", "Layer: the row of story rings", ".strip", { ring: { sel: ".strip .pp", all: 6 } });
    await layer("home-vote-card", "Layer: the notice to vote", { sel: "main .card, main button", text: "Cast your ballot" }, {}, { ground: "#fff", round: 18 });
    await layer("home-seg", "Layer: Latest / Top posts", { sel: act("feed-sort") }, {}, { closest: "[role=tablist]" });
    await layer("home-post", "Layer: the first post of the feed (Nick's penalty, done)", ".post", {});
    await call(() => { const s = document.createElement("style"); s.id = "empty-css"; s.textContent = "main > *, main .board-card, main .strip, main .post, main .seg { visibility: hidden !important; } main * { visibility: hidden !important; }"; document.head.appendChild(s); });
    await sleep(900); // at once, Chrome tiles the picture
    await screen("home-empty", "Home without its cards: the ground for the layers home-rank, home-strip, home-vote-card, home-seg, home-post", { top: ".top", dock: ".dock" });
    await run(`document.getElementById("empty-css")?.remove()`);
    await tall("tall-home", "The whole home feed (without Matthew's later voided post). Lay bar-top and bar-dock over it", { rankCard: ".board-card", strip: ".strip", post: { sel: ".post", all: 8 } }, { max: 3000 });
  },
  async before() { // what is there before the post: standings, ballot, stories, composer
    await open("ollie", "ollie"); await tab("standings"); await wait(".lb-row"); await sleep(500);
    await screen("standings-before", "Standings this week before the post: Matthew 21, Grandma 18, Ollie 16", { row: { sel: ".lb-row", all: 13 }, me: ".lb-row.me", period: act("period"), dock: ".dock" });
    data({ before: await board(), leadersBefore: await leaders() });
    await rows("before");
    await tab("home"); await scrollTo(0);
    for (const [i, m] of ["keilah", "maddy", "mom"].entries()) {
      await tap(act("story-open", `[data-id="gk_${m}"]`)); await wait(".lightbox"); await sleep(700);
      await screen(`story-${i + 1}`, `Story: the post of the last day of ${m[0].toUpperCase() + m.slice(1)}, full screen`, { picture: ".lightbox img", top: ".lb-top", caption: ".lightbox .cap", close: act("close-lightbox") }, { ink: "#fff" });
      await layer(`story-${i + 1}-text`, "Layer: the name and the caption of this story, without the picture", ".lightbox", {}, { at: [0, 0, W, H], clear: true, hide: "img, .lb-bg" });
      await tap(has(act("close-lightbox")) && (await has(act("close-lightbox"))) ? act("close-lightbox") : ".lightbox");
    }
    await composer("before");
  },
  async post() { // posts the workout: everything after this shows 31 points
    await open("ollie", "ollie"); await closeNotice(); await composer("post");
    await tap(act("confirm-log"), "", { settle: 0 });
    await until(async () => !(await has(act("confirm-log"))), 15000, "the post"); const t0 = Date.now(); await sleep(420);
    await scrollTo(0); await screen("home-posted", "Home right after the post, with the app's notice", { ...HOME, toast: "#toast" }, { quick: true });
    const mine = await until(() => run(`[...document.querySelectorAll(".post")].find((p) => p.textContent.includes("Workout") && p.textContent.includes(${JSON.stringify(NOTE)}))?.querySelector('[data-act="react"]')?.dataset.id || ""`), 10000, "the new post");
    const q = act("react", `[data-id="${mine}"][data-emoji="❤️"]`); data({ livePostId: mine });
    await call((s) => document.querySelector(s).closest("article").scrollIntoView({ block: "start", behavior: "instant" }), q); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(250);
    let last = "", n = 0; // the family reacts by itself over 15 seconds: one picture per change
    while (Date.now() - t0 < 18500) {
      const now = await run(`(() => { const a = document.querySelector(${JSON.stringify(q)})?.closest("article"); return a ? [...a.querySelectorAll(".rx-row, .rx-chip, .post-actions, .cm-link, [data-act='comments-open'], .cm-peek, .cm")].map((e) => e.textContent.replace(/\\s+/g, " ")).join("|") : ""; })()`);
      if (now && now !== last) {
        last = now; await run(`document.querySelector("#toast")?.style.setProperty("visibility", "hidden")`);
        await screen(`post-live-${n}`, `The new post on Ollie's phone, ${n ? n + " changes after posting" : "nobody has reacted yet"}`, POST(mine), { quick: true });
        await layer(`post-live-card-${n}`, "Layer: the new post alone, same moment", { sel: q }, {}, { closest: "article" }); n++;
      }
      await sleep(150);
    }
    data({ postLiveStates: n }); await run(`document.querySelector("#toast")?.style.removeProperty("visibility")`);
    await screen("post-reactions", "The new post with everyone's reactions", POST(mine));
    await tap(act("comments-open", `[data-id="${mine}"]`)); await wait(".cm-item"); await sleep(500);
    await screen("comments", "The comments on the new post", { sheet: ".sheet-card", item: { sel: ".cm-item", all: 4 } });
    const c = await run(`document.querySelectorAll(".cm-item").length`); for (let i = 0; i < c; i++) await layer(`comment-${i + 1}`, "Layer: one comment", { sel: ".cm-item", nth: i }, {}, { pad: 14, ground: "#fff", round: 16 });
    await tap(act("close-modal"));
    await scrollTo(0); await noToast(); await screen("home-after", "Home after the post: first, 31 points", HOME);
    await layer("home-rank-after", "Layer: the rank card after the post (#1, 31 pts)", ".board-card", { numbers: ".bc-nums", line: ".bc-line", timeLeft: ".bc-clock", streak: ".bc-foot" });
    await layer("home-strip-after", "Layer: the row of story rings after the post", ".strip", {});
    await hideFake(true); await tall("tall-home-after", "The home feed after the post: the new post first below the pinned one", { rankCard: ".board-card", strip: ".strip", post: { sel: ".post", all: 8 } }, { max: 3000 }); await scrollTo(0);
    await theme("dark"); await screen("home-after-dark", "The same screen in dark mode", HOME); await layer("home-rank-after-dark", "Layer: the rank card in dark mode", ".board-card", {}); await theme("light");
    await tap(act("open-activity")); await wait(".act-row"); await sleep(500); await screen("activity", "Activity: who reacted and commented", { sheet: ".sheet-card", row: { sel: ".act-row", all: 8 } }); await tap(act("close-modal"));
    for (const who of ["mom", "grandma"]) {
      await open(who, who); await closeNotice(); await screen(`${who}-home`, `Home on ${who === "mom" ? "Mom" : "Grandma"}'s phone after Ollie's post`, HOME);
      await wait(q); await call((s) => document.querySelector(s).closest("article").scrollIntoView({ block: "start", behavior: "instant" }), q); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(400);
      await screen(`${who}-post`, `Ollie's new post on ${who === "mom" ? "Mom" : "Grandma"}'s phone`, POST(mine));
    }
  },
  async phones() { // Mom's and Grandma's phones while the reactions arrive: the post as it was at each moment, with their own bars around it
    execFileSync("python3", ["-c", `
import json
from PIL import Image
D = "demo/.ad/film3d/screens/"; j = json.load(open(D + "screens.json")); n = json.load(open(D + "data.json"))["postLiveStates"]
for who in ("mom", "grandma"):
    own = Image.open(D + who + "-post.png").convert("RGB"); y0 = round(j[who + "-post"]["rects"]["post"][1] * 3); y1 = round(j["post-live-0"]["rects"]["post"][1] * 3); dock = round(j[who + "-post"]["rects"]["dock"][1] * 3)
    for i in range(n):
        im = Image.open(D + f"post-live-{i}.png").convert("RGB"); out = own.copy(); top = 306
        out.paste(im.crop((0, top - y0 + y1, 1170, dock - y0 + y1)), (0, top)); edge = min(round(j[who + "-post"]["rects"]["photo"][1] * 3), round(j["post-live-0"]["rects"]["photo"][1] * 3) + y0 - y1) - 4; out.paste(own.crop((1000, 306, 1170, edge)), (1000, 306)); out.paste(own.crop((0, dock, 1170, 2532)), (0, dock))
        out.save(D + f"{who}-live-{i}.png")
`], { cwd: ROOT, stdio: "inherit" });
    const n = JSON.parse(readFileSync(DATA, "utf8")).postLiveStates, all = JSON.parse(readFileSync(path.join(OUT, "screens.json"), "utf8"));
    for (const [who, name] of [["mom", "Mom"], ["grandma", "Grandma"]]) for (let i = 0; i < n; i++) save(`${who}-live-${i}`, { w: W, h: H, scale: SCALE, kind: "screen", shows: `The new post on ${name}'s phone at the same moment as post-live-${i}`, rects: all[`post-live-${i}`].rects });
  },
  async link() { // the link as a card on one line
    await open("ollie", "ollie"); const { inviteUrl } = JSON.parse(readFileSync(DATA, "utf8")); await call((u) => { const d = document.createElement("div"); d.id = "link-card"; d.textContent = u; d.style.cssText = `position:fixed;left:4px;top:300px;z-index:999;white-space:nowrap;font:600 13.5px/20px "JetBrains Mono", ui-monospace, Menlo, monospace;letter-spacing:-.2px;color:#0b1220;background:#fff;border:1px solid #dfe4ea;border-radius:14px;padding:14px`; document.body.appendChild(d); }, inviteUrl);
    await layer("invite-link", "Layer: the link alone, as a card", "#link-card", {});
  },
  async board() {
    await open("ollie", "ollie"); await tab("standings"); await wait(".lb-row"); await sleep(500);
    const R = { row: { sel: ".lb-row", all: 13 }, me: ".lb-row.me", period: act("period"), dock: ".dock" };
    await screen("standings", "Standings this week after the post: Ollie first with 31", R); data({ after: await board(), leadersAfter: await leaders() }); await rows("week");
    await layer("bar-dock-standings", "The tab bar, Standings selected", ".dock", DOCK, { bars: true, hideBar: "[data-sb]" });
    await tall("tall-standings", "The whole standings page: this week, category leaders, compare", { ...R, dock: undefined, leaders: ".kings", leader: { sel: ".king", all: 6 }, compare: ".matchup" });
    await theme("dark"); await screen("standings-dark", "Standings in dark mode", R); await theme("light");
    const last = await run(`[...document.querySelector('[data-act="period"]').options][2]?.value`);
    await type(act("period"), last); await sleep(700); await screen("standings-last-week", "Standings of last week", R); data({ lastWeek: await board() }); await rows("last");
    await type(act("period"), "overall"); await sleep(700); await screen("standings-all-time", "Standings of all time", R); data({ allTime: await board() }); await rows("all");
    await run(`(() => { const s = document.querySelector('[data-act="period"]'); s.selectedIndex = 0; s.dispatchEvent(new Event("change", { bubbles: true })); })()`); await sleep(600);
    await reveal(".kings"); await screen("category-leaders", "Who leads each category this week", { leaders: ".kings", leader: { sel: ".king", all: 6 } });
    const n = await run(`document.querySelectorAll(".king").length`);
    for (let i = 0; i < Math.min(6, n); i++) { await call((k) => document.querySelectorAll(".king")[k].scrollIntoView({ inline: "center", block: "center", behavior: "instant" }), i); await sleep(150); await layer(`leader-${i + 1}`, "Layer: who leads one category", { sel: ".king", nth: i }, {}); }
    for (const [name, other] of [["compare-grandma", "gk_grandma"], ["compare", "gk_matthew"]]) {
      await type(act("rival-a"), "gk_ollie"); await type(act("rival-b"), other); await reveal(".matchup"); await sleep(1300);
      const C = { card: ".matchup", a: ".mu-side.a", b: ".mu-side.b", aPoints: ".mu-side.a .mu-n", bPoints: ".mu-side.b .mu-n", bar: ".split", row: { sel: ".vs-row", all: 4 } };
      await screen(name, "Two people side by side: points this week, weeks won, all-time points, streaks", C);
      await layer(name + "-card", "Layer: the comparison alone", ".matchup", C);
      data({ [name]: await run(`(() => { const t = (e) => e ? e.textContent.replace(/\\s+/g, " ").trim() : ""; const m = document.querySelector(".matchup"); return { a: t(m.querySelector(".mu-side.a b")), aPoints: +t(m.querySelector(".mu-side.a .mu-n")), b: t(m.querySelector(".mu-side.b b")), bPoints: +t(m.querySelector(".mu-side.b .mu-n")), lead: t(m.querySelector(".mu-mid em")), split: [...m.querySelectorAll(".split *")].map((e) => e.getAttribute("style")).filter(Boolean), rows: [...m.querySelectorAll(".vs-row")].map((r) => [...r.children].map(t)) }; })()`) });
    }
    await tap(act("share-results")); await wait(".share-card", "", 30000); await sleep(600);
    await screen("share-image-sheet", "The standings as a picture, in the app", { image: ".share-card", sheet: ".sheet-card" });
    const src = await run(`(async () => { const i = document.querySelector(".share-card"), c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); return { w: c.width, h: c.height, b64: c.toDataURL("image/png").split(",")[1] }; })()`);
    save("share-image", { w: Math.round(src.w / 3), h: Math.round(src.h / 3), scale: 3, kind: "layer", shows: "The picture of the standings that the app draws", rects: {} }, src.b64);
    await tap(act("close-modal"));
  },
  async profile() {
    await open("ollie", "ollie"); await tab("you"); await sleep(500);
    await screen("profile", "Profile: name, title, rank, points, streak, photos", { head: ".pf", photo: { sel: ".grid3 button", all: 9 }, stats: act("profile-tab", '[data-t="stats"]') });
    await layer("bar-dock-profile", "The tab bar, Profile selected", ".dock", DOCK, { bars: true, hideBar: "[data-sb]" });
    await tap(act("profile-tab", '[data-t="stats"]')); await sleep(1000);
    const S = { activity: ".heat-card", grid: ".heat", weeks: ".formguide", week: { sel: ".formguide .fb", all: 6 }, cells: ".cells", cell: { sel: ".cells .cell", all: 6 }, challenge: { sel: ".chal", all: 3 }, badge: { sel: ".badge:not(.locked)", all: 8 } };
    await screen("profile-stats", "Profile, Stats: activity of 26 weeks and points per week", S);
    await reveal(".heat-card"); await screen("profile-activity", "Profile, Stats: the activity grid in the middle", S);
    await reveal(".formguide"); await screen("profile-weeks", "Profile, Stats: points per week", S);
    await reveal(".badges"); await screen("profile-badges", "Profile, Stats: badges", S);
    await reveal(".challenges"); await screen("profile-challenges", "Profile, Stats: the three weekly challenges", S);
    await tall("tall-profile-stats", "The whole Stats page of the profile", S);
    await layer("activity-grid", "Layer: the activity grid", ".heat-card", { grid: ".heat" }); await layer("weekly-bars", "Layer: points per week", ".formguide", {}, { pad: 4 });
    for (let i = 0; i < 3; i++) await layer(`challenge-${i + 1}`, "Layer: a weekly challenge", { sel: ".chal", nth: i }, { bar: { sel: ".meter", nth: i } });
    const nb = await run(`document.querySelectorAll(".badge:not(.locked)").length`);
    data({ profile: await run(`(() => { const t = (e) => e ? e.textContent.replace(/\\s+/g, " ").trim() : ""; const A = (s) => [...document.querySelectorAll(s)]; return {
      activity: { columns: 26, rows: 7, order: "column by column from the top, oldest week first; -1 = still to come", levels: A(".heat i").map((i) => i.classList.contains("fut") ? -1 : +((i.className.match(/l(\\d)/) || [0, 0])[1])), text: t(document.querySelector(".heat-card .hint")) },
      weeks: A(".formguide .fb").map((f) => ({ week: t(f.querySelector("em")), points: +t(f.querySelector("b")), best: f.classList.contains("best"), now: f.classList.contains("now") })),
      cells: A(".cells .cell").map((c) => ({ label: t(c.querySelector("span")), value: t(c.querySelector("b")) })),
      challenges: A(".chal").map((c) => ({ name: t(c.querySelector(".chal-t span:nth-child(2)")), progress: t(c.querySelector("b")), bar: c.querySelector(".meter i")?.style.width })),
      badges: A(".badge:not(.locked)").map((b) => ({ name: t(b.querySelector("b")), how: t(b.querySelector("small")), metal: b.className.replace("badge", "").trim(), icon: b.querySelector("svg")?.outerHTML })),
      lockedBadges: A(".badge.locked").map((b) => t(b.querySelector("b"))) }; })()`) });
    for (let i = 0; i < nb; i++) await layer(`badge-${i + 1}`, "Layer: an earned badge", { sel: ".badge:not(.locked)", nth: i }, {});
  },
  async more() {
    await open("ollie", "ollie"); await tab("you"); await tap(act("open-statement")); await wait(".stmt"); await sleep(400);
    await screen("weekly-summary", "The week's summary as a receipt", { sheet: ".sheet-card", receipt: ".stmt" });
    data({ weeklySummary: await run(`document.querySelector(".stmt").innerText.split("\\n").map((s) => s.trim()).filter(Boolean)`), weeklySummaryRows: await run(`[...document.querySelectorAll(".stmt > *, .stmt li, .stmt .row, .stmt div")].filter((e) => e.children.length === 2 && e.offsetHeight < 60).map((e) => [...e.children].map((c) => c.textContent.replace(/\\s+/g, " ").trim()))`) });
    await layer("weekly-summary-receipt", "Layer: the receipt of the weekly summary alone", ".stmt", {}, { pad: 14, ground: "#fff", round: 16 });
    await tap(act("close-modal"));
    await tap(act("profile-tab", '[data-t="more"]')); await tap(act("you-page", '[data-you="hallOfFame"]')); await wait(".awards"); await sleep(400);
    await screen("season-awards", "The season's awards and past seasons", { awards: ".awards", award: { sel: ".awards > *", all: 8 } });
    data({ seasonAwards: await run(`[...document.querySelectorAll(".awards > *")].map((e) => e.innerText.split("\\n").map((s) => s.trim()).filter(Boolean))`), seasonsPage: await run(`document.querySelector("main").innerText.split("\\n").map((s) => s.trim()).filter(Boolean)`) });
    await tap(act("you-back")); await tap(act("you-page", '[data-you="party"]')); await wait("#ct-name");
    const toForm = async () => { await reveal(".form-grid", "", "start"); await run(`scrollBy({ top: -168, behavior: "instant" })`); await sleep(250); };
    await toForm(); await screen("custom-task-empty", "A task of your own: the empty form", { name: "#ct-name", points: "#ct-pts", category: "#ct-cat", limit: "#ct-freq" });
    await type("#ct-name", "Practice Spanish"); await type("#ct-cat", "Mind"); await type("#ct-pts", "12"); await type("#ct-freq", "day:1"); await run("document.activeElement.blur()"); await toForm();
    await screen("custom-task", "A task of your own: name, category, points and limit", { card: { sel: "#ct-name", closest: ".card" }, name: "#ct-name", points: "#ct-pts", category: "#ct-cat", limit: "#ct-freq" });
    await layer("custom-task-card", "Layer: the form alone", "#ct-name", {}, { closest: ".card" });
    await tab("home"); await tap(act("open-parties")); await wait(".sheet", "Your parties"); await sleep(400);
    await screen("party-switcher", "All the groups you are in", { sheet: ".sheet-card", group: { sel: ".sheet-card .list > *, .sheet-card [data-act='switch-party']", all: 6 } });
    data({ groups: await run(`document.querySelector(".sheet-card").innerText.split("\\n").map((s) => s.trim()).filter(Boolean)`) });
    await tap(act("close-modal"));
    await tab("you"); if (await has(act("you-back"))) await tap(act("you-back")); if (!(await has(act("you-page", '[data-you="settings"]')))) await tap(act("profile-tab", '[data-t="more"]')); await tap(act("you-page", '[data-you="settings"]')); await wait(act("set-theme", '[data-v="dark"]')); await sleep(400);
    await tap(act("set-theme", '[data-v="light"]')); await reveal(act("set-theme", '[data-v="dark"]'));
    const T = { light: act("set-theme", '[data-v="light"]'), dark: act("set-theme", '[data-v="dark"]'), system: act("set-theme", '[data-v="system"]') };
    await screen("settings", "Settings: appearance, light", T); await tap(T.dark); dark = true; await reveal(T.dark); await screen("settings-dark", "Settings: appearance, dark", T); await tap(T.light); dark = false;
  },
  async video() { // the penalty proof as frames, out of the video itself
    const man = JSON.parse(readFileSync(path.join(BUILD, "photos.json"), "utf8"));
    await cdp.send("Page.navigate", { url: "about:blank" }); await sleep(300);
    for (const [name, id, what] of [["proof", "V01", "Nick washed Grandma's car"], ["proof-2", "V02", "Dad did the dishes"]]) {
      const v = man.videos[id]; if (!v) continue; const dir = path.join(OUT, name); mkdirSync(dir, { recursive: true });
      const info = await call(async (src) => { const v = (window.__v = document.createElement("video")); v.muted = true; v.src = src; await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("video")); }); return { w: v.videoWidth, h: v.videoHeight, d: v.duration }; }, v.video);
      const FPS = 15, n = Math.min(60, Math.floor(info.d * FPS));
      for (let i = 0; i < n; i++) {
        const b = await call(async (t) => { const v = window.__v; if (Math.abs(v.currentTime - t) > 1e-4) { v.currentTime = t; await new Promise((r) => (v.onseeked = r)); } const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0); return c.toDataURL("image/jpeg", 0.86).split(",")[1]; }, (i + 0.5) / FPS);
        writeFileSync(path.join(dir, String(i + 1).padStart(3, "0") + ".jpg"), Buffer.from(b, "base64"));
      }
      save(name, { url: `/demo/.ad/film3d/screens/${name}/001.jpg`, pattern: `/demo/.ad/film3d/screens/${name}/%03d.jpg`, w: info.w, h: info.h, scale: 1, kind: "frames", count: n, fps: FPS, seconds: n / FPS, shows: "Video proof of a penalty: " + what, rects: {} });
    }
    await open("mom", "mom"); await wait("video.post-video", "", 20000); await run(`(document.querySelector("video.post-video").pause(), 0)`);
    await call(() => document.querySelector("video.post-video").closest("article").scrollIntoView({ block: "start", behavior: "instant" })); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(900);
    await run(`(async () => { const v = document.querySelector("video.post-video"); v.pause(); v.currentTime = 0.5 / 15; await new Promise((r) => { v.onseeked = r; setTimeout(r, 1500); }); return 0; })()`);
    await screen("proof-phone", "The finished penalty in the feed, proved with a video (frame 1 of proof; lay the frames over rects.video)", { video: "video.post-video", post: { sel: "video.post-video", closest: "article" }, dock: ".dock" });
  },
  async fake() {
    await open("ollie", "ollie"); await tab("standings"); await tap(act("board-view", '[data-v="feed"]'));
    const id = "w0_matthew_fake", q = act("toggle-void", `[data-id="${id}"]`), A = { sel: q, closest: "article" };
    const F = { post: A, photo: { sel: `article:has([data-id="${id}"]) .post-photo-wrap` }, voidButton: q, points: { sel: `article:has([data-act="toggle-void"][data-id="${id}"]) .num` }, stamp: { sel: `article:has([data-id="${id}"]) .void-stamp` }, caption: { sel: `article:has([data-id="${id}"]) .cap` }, dock: ".dock" };
    await wait(q); await call((x) => document.querySelector(x).closest("article").scrollIntoView({ block: "start", behavior: "instant" }), q); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(700);
    await screen("fake-top", "Matthew's post from its top: his name, the photo, +15 (the Void button is below the tab bar)", F);
    await call((x) => { const r = document.querySelector(x).closest("article").getBoundingClientRect(); scrollBy({ top: r.bottom - 748, behavior: "instant" }); }, q); await sleep(700);
    await screen("fake", "Matthew's post: Ran 26 miles before breakfast, 15 points, with the Void button", F); await layer("fake-card", "Layer: that post alone", A, F, { closest: "article", ground: "#fff" });
    await tap(q, "", { settle: 0 }); await wait(q + ".on"); await sleep(350); await run(`document.querySelector("#toast")?.style.setProperty("visibility", "hidden")`);
    await screen("fake-voided-first", "The same post right after Void", F, { quick: true }); await layer("fake-voided-card", "Layer: the voided post alone", A, F, { closest: "article", ground: "#fff" });
    await sleep(7500); await run(`document.querySelector("#toast")?.style.removeProperty("visibility")`); await screen("fake-voided", "The same post after Void: no points, two comments", F);
    await tap(act("board-view", '[data-v="board"]')); await wait(".lb-row"); await scrollTo(0); await sleep(500);
    await screen("standings-void", "Standings after the void: Matthew has 6 points", { row: { sel: ".lb-row", all: 13 }, me: ".lb-row.me", dock: ".dock" }); data({ afterVoid: await board() }); { const d = JSON.parse(readFileSync(DATA, "utf8")), order = d.before.map((r) => r.id), v = (k) => order.map((id) => (d[k] || []).find((r) => r.id === id)?.points ?? 0); data({ bars: { order, before: v("before"), after: v("after"), afterVoid: v("afterVoid"), lastWeek: v("lastWeek"), allTime: v("allTime") } }); } await rows("void");
  },
  async vote() {
    await open("ollie", "ollie"); await tab("vote"); await wait(act("approve-toggle")); await sleep(500);
    const B = { ticket: ".ticket", option: { sel: ".ballot .opt", all: 4 }, box: { sel: act("approve-toggle"), all: 4 }, submit: act("submit-ballot"), dock: ".dock" };
    await screen("ballot", "The penalty ballot: Joe is last, 12 of 13 have voted, four options", B); await tall("tall-ballot", "The whole ballot page", { ...B, dock: undefined });
    await layer("bar-dock-vote", "The tab bar, Penalty selected", ".dock", DOCK, { bars: true, hideBar: "[data-sb]" });
    data({ ballot: await run(`document.querySelector(".ticket").innerText.split("\\n").map((s) => s.trim()).filter(Boolean)`), options: family.currentVote.options.map((o) => ({ text: o.text, votesBefore: o.approvedBy.length, suggestedBy: o.by })) });
    await reveal(act("submit-ballot")); await screen("ballot-options", "The four options, nothing ticked", B);
    for (let i = 0; i < 4; i++) await layer(`option-${i + 1}`, "Layer: one option of the ballot", { sel: ".ballot .opt", nth: i }, {});
    await tap(act("approve-toggle"), family.currentVote.options[0].text); await reveal(act("submit-ballot")); await screen("ballot-ticked", "Rake the leaves is ticked; the next tap is Submit", B); await layer("option-1-ticked", "Layer: the option Rake the leaves, ticked", { sel: ".ballot .opt", nth: 0 }, {});
    await tap(act("submit-ballot"), "", { settle: 0 }); await wait(".verdict"); await sleep(2100); await scrollTo(0);
    await run(`document.querySelector("#toast")?.style.setProperty("visibility", "hidden")`);
    const V = { verdict: ".verdict", results: ".results", row: { sel: ".results > *", all: 4 }, ticket: ".ticket", dock: ".dock" };
    await screen("ballot-result", "The result: Rake the leaves, 7 of 13", V, { quick: true }); await layer("verdict", "Layer: the penalty that was chosen", ".verdict", {});
    await reveal(".results"); await screen("ballot-counts", "The votes for every option: 7 6 6 6", V, { quick: true }); await sleep(1500); await layer("vote-counts", "Layer: the votes for every option", ".results", {}, { pad: 16, ground: "#fff", round: 18 });
    data({ result: await run(`document.querySelector(".ticket").innerText.split("\\n").map((s) => s.trim()).filter(Boolean)`) });
    await sleep(3500); await run(`document.querySelector("#toast")?.style.removeProperty("visibility")`); await scrollTo(0); await tall("tall-result", "The whole result page, with Joe's answer", { ...V, dock: undefined });
  },
  /* opening the app for the first time: sign up, start or join, the group's name; one picture per typed letter. The password on screen is only dots of a made-up word. */
  async signup() {
    await open("day1", null); await tap(act("fb-mode", '[data-v="signup"]'), "", { settle: 700 }); await run("document.activeElement.blur()");
    const A = { email: "#fb-email", pass: "#fb-pass", submit: act("fb-email-submit") }; await screen("auth-empty", "The first screen: create an account", A);
    await typing("#fb-email", day1.account.email, "auth-email", "Sign up, the email", A); await typing("#fb-pass", "abcdefghij", "auth-pass", "Sign up, the password as dots", A); await lineCaret(null); await screen("auth-full", "Sign up, both fields filled in", A);
    await type("#fb-pass", password); await tap(act("fb-email-submit")); await wait(act("onb-mode", '[data-mode="create"]')); await sleep(900);
    await screen("chooser", "Start a group or join one", { create: act("onb-mode", '[data-mode="create"]') }); await tap(act("onb-mode", '[data-mode="create"]'), "", { settle: 800 }); await type("#f-party", ""); await type("#f-name", ""); await avatar("ollie"); await run("document.activeElement.blur()");
    const G = { party: "#f-party", name: "#f-name", next: act("onb-continue-basics") }; await screen("start-empty", "A new group: empty", G);
    await typing("#f-party", day1.party.name, "start-party", "A new group, its name", G); await typing("#f-name", day1.account.name, "start-name", "A new group, your name", G); await lineCaret(null); await screen("start-full", "A new group: filled in", G);
  },
  /* more of the app: the tutorial, search, the reaction picker, a typed comment, top posts, reporting, a penalty idea, a task of your own. Needs a fresh demo. */
  async extra() {
    const noFocus = () => run("document.activeElement.blur()");
    await open("day1", null); await tap(act("fb-mode", '[data-v="signup"]'), "", { settle: 500 }); await type("#fb-email", day1.account.email); await type("#fb-pass", password); await tap(act("fb-email-submit")); await tap(act("onb-mode", '[data-mode="create"]'), "", { settle: 700 });
    await type("#f-party", day1.party.name); await type("#f-name", day1.account.name); await avatar("ollie"); await tap(act("onb-continue-basics"), "", { settle: 700 }); await tap(act("onb-pick-mode", '[data-mode="themed"]'), "", { settle: 600 }); await type("#f-theme", day1.tasks.description); await tap(act("onb-theme-generate")); await wait(".ai-row", "", 30000); await sleep(500);
    await tap(act("onb-confirm-review")); await wait(act("tut-next"), "", 45000); await sleep(1500);
    for (let i = 1; i <= 6; i++) { await screen(`tour-${i}`, `The tutorial, page ${i}`, { next: act("tut-next") }); await tap(act("tut-next"), "", { settle: 1700 }); } await screen("tour-7", "The tutorial, last page", { done: act("tut-done") });
    await open("ollie", "ollie"); await closeNotice(); await hideFake(true);
    await tap(act("open-create")); await wait(act("pick-task")); await sleep(400); await typing("#log-q", "work", "composer-q", "New post, a search for a task", { field: "#log-q", first: act("pick-task") }, true); await lineCaret(null); await tap(act("close-modal"));
    await reveal(act("feed-sort", '[data-v="top"]'), "", "start"); await run(`scrollBy({ top: -120, behavior: "instant" })`); await sleep(300); const F = { latest: act("feed-sort", '[data-v="latest"]'), top: act("feed-sort", '[data-v="top"]') }; await screen("feed-latest", "The feed, latest first", F);
    await tap(F.top, "", { settle: 900 }); await scrollTo(0); await tall("tall-top-posts", "Home with the top posts", F, { max: 2600 }); await tap(F.latest);
    const menu = await run(`[...document.querySelectorAll('[data-act="post-menu"]')][1]?.dataset.id || ""`); if (menu) { await reveal(act("post-menu", `[data-id="${menu}"]`), "", "start"); await run(`scrollBy({ top: -120, behavior: "instant" })`); await sleep(400); await screen("other-post", "Someone else's post", { more: act("post-menu", `[data-id="${menu}"]`) }); await tap(act("post-menu", `[data-id="${menu}"]`)); await wait(act("report-open")); await sleep(400);
      await screen("post-menu", "The menu of a post: report it, report or block the person", { sheet: ".sheet-card", report: act("report-open", '[data-kind="post"]') }); await tap(act("report-open", '[data-kind="post"]')); await wait(act("report-reason")); await sleep(400); await screen("report", "Report a post: the reasons", { sheet: ".sheet-card", reason: { sel: act("report-reason"), all: 6 } }); await tap(act("close-modal")); } else missing.push("post menu");
    await composer("post"); await tap(act("confirm-log"), "", { settle: 0 }); await until(async () => !(await has(act("confirm-log"))), 15000, "the post"); await sleep(19000); await noToast();
    const mine = await until(() => run(`[...document.querySelectorAll(".post")].find((p) => p.textContent.includes("Workout") && p.textContent.includes(${JSON.stringify(NOTE)}))?.querySelector('[data-act="react"]')?.dataset.id || ""`), 10000, "the new post"), q = act("react", `[data-id="${mine}"][data-emoji="❤️"]`);
    await call((s) => document.querySelector(s).closest("article").scrollIntoView({ block: "start", behavior: "instant" }), q); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(300);
    await tap(act("react-picker", `[data-id="${mine}"]`), "", { settle: 600 }); await screen("react-picker", "More reactions to choose from", { ...POST(mine), picker: act("react-picker", `[data-id="${mine}"]`) }); await tap(act("react-picker", `[data-id="${mine}"]`));
    await tap(act("comments-open", `[data-id="${mine}"]`)); await wait(".cm-item"); await sleep(500); const C = { sheet: ".sheet-card", field: ".comment-input", send: act("comment-send"), item: { sel: ".cm-item", all: 4 } };
    await typing(".comment-input", "See you Saturday", "comment-typed", "A comment", C); await lineCaret(null); await tap(act("comment-send"), "", { settle: 1200 }); await noFocus(); await noToast(); await screen("comment-sent", "The comment is there", C); await tap(act("close-modal"));
    await tab("you"); if (!(await has(act("you-page", '[data-you="party"]')))) await tap(act("profile-tab", '[data-t="more"]')); await tap(act("you-page", '[data-you="party"]')); await wait("#ct-name"); await reveal(".form-grid", "", "start"); await run(`scrollBy({ top: -168, behavior: "instant" })`); await sleep(250);
    const T = { name: "#ct-name", points: "#ct-pts", category: "#ct-cat", limit: "#ct-freq" }; await typing("#ct-name", "Practice Spanish", "custom-name", "A task of your own, its name", T); await lineCaret(null);
  },
  /* home, dark mode and the shared standings once the false post is void and the vote is decided: run it as --only post,fake,vote,after --keep. And two week labels, for the first day (five weeks before) and for the Monday after. */
  async after() {
    await open("ollie", "ollie"); await closeNotice(); await hideFake(true); await scrollTo(0); await noToast(); await screen("home-void", "Home after the void and the vote", HOME);
    for (const w of [46, 52]) { await run(`(() => { const e = document.querySelector(".bc-top .cap"); e.dataset.was ||= e.textContent; e.textContent = "Week ${w}"; return 0; })()`); await frames2(); const c = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 30, y: 130, width: 90, height: 24, scale: 1 } }); save(`label-week-${w}`, { w: 90, h: 24, scale: SCALE, kind: "layer", shows: "A week label", rects: {} }, c.data); }
    await run(`(() => { const e = document.querySelector(".bc-top .cap"); e.textContent = e.dataset.was; return 0; })()`); await theme("dark"); await screen("home-void-dark", "The same in dark mode", HOME); await theme("light");
    await tab("standings"); await wait(".lb-row"); await tap(act("share-results")); await wait(".share-card", "", 30000); await sleep(800); await screen("share-void", "The standings as a picture, after the void", { image: ".share-card", sheet: ".sheet-card" });
  },
  async idea() {
    const noFocus = () => run("document.activeElement.blur()"); await open("ollie", "ollie"); await tab("vote"); await wait("#pu-new"); await sleep(500);
    await run(`[...document.querySelectorAll("details.fold")].find((d) => d.querySelector("#pu-new")).open = true`); await reveal("#pu-new", "", "center"); const I = { field: "#pu-new", add: act("add-punish"), row: { sel: ".pool-row", all: 8 } };
    await typing("#pu-new", "Cook dinner for everyone", "idea", "A penalty idea", I); await lineCaret(null); await tap(act("add-punish"), "", { settle: 900 }); await noFocus(); await noToast(); await run(`(() => { const d = [...document.querySelectorAll("details.fold")].find((d) => d.querySelector("#pu-new")); d.open = true; })()`); await reveal("#pu-new", "", "center"); await screen("idea-added", "The idea is in the list", I);
  },
  async day1() {
    const SENTENCE = day1.tasks.description, gate = { button: ".gate .btn.wide, .gate .btn" };
    await open("day1", null); await tap(act("fb-mode", '[data-v="signup"]')); await type("#fb-email", day1.account.email); await type("#fb-pass", password);
    await tap(act("fb-email-submit")); await tap(act("onb-mode", '[data-mode="create"]'), "", { settle: 700 });
    await type("#f-party", day1.party.name); await type("#f-name", day1.account.name); await avatar("ollie"); await run("document.activeElement.blur()");
    await screen("group-name", "A new group: its name and yours", { party: "#f-party", name: "#f-name", next: act("onb-continue-basics") });
    await tap(act("onb-continue-basics"), "", { settle: 900 }); await screen("group-how", "How to get tasks: suggestions from a description, or your own", { themed: act("onb-pick-mode", '[data-mode="themed"]') });
    await tap(act("onb-pick-mode", '[data-mode="themed"]'), "", { settle: 700 });
    const G = { field: "#f-theme", suggest: act("onb-theme-generate") };
    await screen("describe-empty", "Describe your group: the empty field", G);
    const caret = (n) => call((n) => { // the app's own text field with a text cursor that is always on
      const t = document.querySelector("#f-theme"), c = getComputedStyle(t), m = document.createElement("div"), r = t.getBoundingClientRect(); document.getElementById("film-caret")?.remove();
      for (const p of ["font", "letterSpacing", "lineHeight", "padding", "border", "boxSizing", "wordSpacing", "textIndent"]) m.style[p] = c[p];
      m.style.cssText += `;position:fixed;left:${r.x}px;top:${r.y}px;width:${r.width}px;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word`; m.textContent = t.value.slice(0, n); const s = document.createElement("span"); s.textContent = "​"; m.appendChild(s); document.body.appendChild(m);
      const b = s.getBoundingClientRect(); m.remove(); const d = document.createElement("div"); d.id = "film-caret"; d.style.cssText = `position:fixed;left:${b.right - 0.5}px;top:${b.top + b.height / 2 - 11}px;width:2px;height:22px;border-radius:1px;background:${getComputedStyle(document.documentElement).getPropertyValue("--accent") || "#0b7a34"};z-index:99`; document.body.appendChild(d);
      t.style.borderColor = getComputedStyle(document.documentElement).getPropertyValue("--accent");
    }, n);
    for (let i = 0; i <= SENTENCE.length; i++) {
      await type("#f-theme", SENTENCE.slice(0, i)); await caret(i); const nn = String(i).padStart(2, "0");
      const r = await call(RECTS, { field: "#f-theme", caret: "#film-caret" }, 0, 0);
      if (i % 2 === 0 || i === SENTENCE.length) await screen(`describe-${nn}`, `Describe your group: ${i} characters typed`, { ...G, caret: "#film-caret" }, { quick: true });
      const [x, y, w, h] = r.field; const s = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: Math.floor(x) - 4, y: Math.floor(y) - 4, width: Math.ceil(w) + 8, height: Math.ceil(h) + 8, scale: 1 } });
      save(`describe-field-${nn}`, { w: Math.ceil(w) + 8, h: Math.ceil(h) + 8, scale: SCALE, kind: "layer", shows: `The text field alone, ${i} characters typed; lay it over describe-empty at 'at'`, rects: { caret: [r.caret[0] - Math.floor(x) + 4, r.caret[1] - Math.floor(y) + 4, 2, 22] }, at: [Math.floor(x) - 4, Math.floor(y) - 4, Math.ceil(w) + 8, Math.ceil(h) + 8] }, s.data);
    }
    await run(`document.getElementById("film-caret")?.remove()`); await run("document.activeElement.blur()"); await run(`document.querySelector("#f-theme").style.borderColor = ""`); await screen("describe-full", "Describe your group: the sentence is complete", G);
    data({ sentence: SENTENCE });
    await run(`window.__random = Math.random, Math.random = () => 0.5 + __random() / 2`); await tap(act("onb-theme-generate")); await wait(".ai-row", "", 30000); await run(`Math.random = __random`); await noToast();
    await call(() => { const w = document.createTreeWalker(document.querySelector(".gate"), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (/couldn.t be reached/.test(n.data)) { let e = n.parentElement; while (e.parentElement && e.parentElement.textContent.trim() === e.textContent.trim()) e = e.parentElement; e.style.display = "none"; break; } }); await scrollTo(0);
    const L = { row: { sel: ".ai-row", all: 15 }, points: { sel: ".ai-row .ai-pts", all: 15 }, confirm: act("onb-confirm-review") };
    await screen("suggested", "The suggested tasks, top of the list", L); await tall("tall-suggested", "The whole list of suggested tasks", L);
    data({ suggested: await run(`[...document.querySelectorAll(".ai-row")].map((r) => ({ name: r.querySelector(".ai-name").value, category: r.querySelector(".ai-cat")?.value, points: +r.querySelector(".ai-pts").value }))`) });
    await reveal(".ai-row", "", "start"); await run(`scrollBy({ top: -70, behavior: "instant" })`); await sleep(250); await screen("suggested-rows", "The suggested tasks, the first rows", L);
    const pick = async (name) => run(`[...document.querySelectorAll(".ai-row")].findIndex((r) => r.querySelector(".ai-name").value === ${JSON.stringify(name)})`);
    const SUG = ["Go for a run", "Cook a balanced dinner", "Do a mobility or yoga session", "Get 8+ hours of sleep", "Stretch for 10 minutes", "Lift weights"];
    for (const [i, name] of SUG.entries()) { const nth = await pick(name); if (nth < 0) { missing.push("task " + name); continue; } await layer(`task-${i + 1}`, `Layer: a suggested task (${name})`, { sel: ".ai-row", nth }, { name: { sel: ".ai-row .ai-name", nth }, points: { sel: ".ai-row .ai-pts", nth } }, { ground: "#fff", round: 14 }); }
    const nth = await pick("Go for a run"); await call((n) => { const e = document.querySelectorAll(".ai-row .ai-pts")[n]; e.value = "12"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, nth); await sleep(250);
    await layer("task-1-changed", "Layer: the same task (Go for a run) with its points changed from 15 to 12", { sel: ".ai-row", nth }, { name: { sel: ".ai-row .ai-name", nth }, points: { sel: ".ai-row .ai-pts", nth } }, { ground: "#fff", round: 14 });
    await screen("suggested-changed", "The same rows, Go for a run now gives 12 points", L);
    await call((n) => { const e = document.querySelectorAll(".ai-row .ai-pts")[n]; e.value = "15"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, nth);
    await tap(act("onb-confirm-review")); await wait(`${act("tut-skip")}, .app-shell`, "", 45000); if (await has(act("tut-skip"))) await tap(act("tut-skip")); await wait(".app-shell"); await sleep(700);
    await screen("day1-alone", "The new group: one person, no posts", { ...HOME, invite: act("share-invite") });
    await tap(act("share-invite")); await wait(".sheet", "Invite"); await sleep(400);
    const code = await run(`(document.querySelector(".sheet-card").textContent.match(/join=([A-Z0-9]{5})/) || [])[1]`);
    await run(`document.querySelectorAll(".inv-link").forEach((e) => { e.textContent = e.textContent.replace(/^(127\\.0\\.0\\.1|localhost):\\d+/, "receipts-crew.web.app"); })`);
    await screen("invite", "The invite: the link and the code", { sheet: ".sheet-card", link: ".inv-link", share: act("invite-share") }); await layer("invite-sheet", "Layer: the invite sheet alone", ".sheet-card", { link: ".inv-link" }); await call(() => { const s = document.querySelector(".inv-link"), d = document.createElement("div"); d.id = "link-card"; d.textContent = s.textContent.replace(/\s+/g, ""); d.style.cssText = `position:fixed;left:4px;top:300px;z-index:999;white-space:nowrap;font:600 13.5px/20px ${getComputedStyle(s).fontFamily};letter-spacing:-.2px;color:#0b1220;background:#fff;border:1px solid #dfe4ea;border-radius:14px;padding:14px 14px`; document.body.appendChild(d); });
    await layer("invite-link", "Layer: the link alone, as a card", "#link-card", {}); await run(`document.getElementById("link-card").remove()`);
    await tap(act("close-modal")); if (!code) throw new Error("no invite code"); data({ inviteUrl: `receipts-crew.web.app/?join=${code}&from=Ollie` });
    /* the second phone */
    await open("mom", "mom"); await cdp.send("Page.navigate", { url: `${ORIGIN.mom}/?join=${code}&from=Ollie` }); await wait(act("do-join"), "", 30000); await dress(); await sleep(900);
    await avatar("mom"); const J = { code: "#f-code", name: "#f-name", join: act("do-join"), card: ".gate .card" };
    for (const [n, v] of [["join", ""], ["join-name-1", "M"], ["join-name-2", "Mo"], ["join-name", "Mom"]]) { await type("#f-name", v); await screen(n, `The second phone opens the link: You're invited, ${v ? `"${v}" typed` : "choose a name"}`, J, { quick: n !== "join" }); }
    await tap(act("do-join"), "", { settle: 0 }); await wait(`${act("tut-skip")}, .app-shell`, "", 30000); await sleep(400); if (await has(act("tut-skip"))) await tap(act("tut-skip"));
    await wait(".app-shell .strip", "", 20000); await noToast(); await screen("joined", "The second phone after joining: the group's home", HOME);
    await cdp.send("Page.navigate", { url: ORIGIN.day1 + "/" }); await wait(".app-shell", "", 30000); await dress();
    let seen = 0; const end = Date.now() + 45000; // the rest of the family joins by itself, then Grandma posts
    while (Date.now() < end) { const n = await run(`document.querySelectorAll(".strip .pp").length`), p = await run(`document.querySelectorAll(".post").length`); if (n !== seen) { seen = n; if (!p) await screen(`day1-people-${String(n).padStart(2, "0")}`, `The new group with ${n} people, nobody has points`, HOME, { quick: true }); } if (p && n >= 13) break; await sleep(150); }
    data({ day1People: seen }); await noToast(); await sleep(800); await scrollTo(0);
    await screen("day1-first-post", "Day 1: everybody is in, and the first post has arrived", { ...HOME, post: ".post" });
    await layer("day1-post", "Layer: the first post alone", ".post", {}); await reveal(".post", "", "start"); await run(`scrollBy({ top: -104, behavior: "instant" })`); await sleep(300); await screen("day1-post-phone", "Day 1: the first post", { post: ".post", dock: ".dock" });
    await scrollTo(0); await tab("standings"); await wait(".lb-row"); await screen("day1-standings", "Day 1: the standings with the first points", { row: { sel: ".lb-row", all: 13 } }); data({ day1: (await board()).map((r) => (r.name === "Ollie" ? { ...r, id: "ollie" } : r)) });
  },
  async avatars() {
    await open("ollie", "ollie"); await tab("standings"); await wait(".lb-row"); await sleep(300);
    const d = existsSync(DATA) ? JSON.parse(readFileSync(DATA, "utf8")) : {}, order = (d.before || []).map((b) => b.id); if (order.length !== 13) throw new Error("run the part before first");
    for (const [i, id] of order.entries()) for (const [suffix, disc, what] of [["", "#ffffff", "on a white disc"], ["-dark", "#141b24", "on a dark disc"]]) {
      await call((id, disc) => { document.getElementById("av-big")?.remove(); const a = document.querySelector(`.lb-row[data-id="gk_${id}"] .av`).cloneNode(true); a.setAttribute("width", 160); a.setAttribute("height", 160); a.style.cssText = "display:block;width:160px;height:160px"; const w = document.createElement("div"); w.id = "av-big"; w.style.cssText = `position:fixed;left:20px;top:20px;width:160px;height:160px;border-radius:50%;overflow:hidden;background:${disc};z-index:999`; w.appendChild(a); document.body.appendChild(w); }, id, disc);
      await layer(`avatar-${i + 1}${suffix}`, `Avatar of ${d.before[i].name}, ${what}; number ${i + 1} in the order before the post`, "#av-big", {});
    }
    await run(`document.getElementById("av-big")?.remove()`);
    data({ avatars: order.map((id, i) => ({ file: `avatar-${i + 1}`, id, name: d.before[i].name })) });
    data({ avatarColors: await run(`Object.fromEntries([...document.querySelectorAll(".lb-row")].map((r) => [${KEY.replace("(e) =>", "((e) =>")})(r), r.querySelector(".ring0").getAttribute("stroke")]))`) });
  },
};

try {
  mkdirSync(OUT, { recursive: true });
  if (opt.photos) { buildPhotos(); process.exit(0); }
  await ensureDemo(); await startChrome();
  for (const name of opt.only) {
    if (!parts[name]) { say(`no part "${name}"`); continue; }
    say(`\n${name}`);
    try { await parts[name](); } catch (e) { missing.push(`${name}: ${e.message}`); say(`  stopped here: ${e.stack}`); }
  }
  say(`\n${Object.keys(shots).length} pictures`); if (missing.length) say("Missing:\n  " + missing.join("\n  "));
} catch (e) { console.error(e.stack); process.exitCode = 1; }
await stopAll();
process.exit(process.exitCode || 0);
