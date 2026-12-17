#!/usr/bin/env node
// Captures single elements of the running app as PNG cards for the film (stage-world.js lifts them out of a phone's screen):
// the real app, the demo's own data, 390x844 at device scale 3, each element alone on a transparent ground with rounded corners.
//
//   node scripts/demo/cards.mjs                  starts a demo of its own on port set 8, captures everything, stops it
//   node scripts/demo/cards.mjs --ports 5        another set (1-9; never 0, the demo you present from)
//   node scripts/demo/cards.mjs --join           use a demo that is already running on that set (it is reset before and after:
//                                                the walk posts a workout and casts the last ballot)
//   node scripts/demo/cards.mjs --no-reset       with --join: don't reset it (the cards that need fresh data are then wrong)
//   node scripts/demo/cards.mjs --only home,vote only these parts (create home post board compare profile video void vote more dark)
//   node scripts/demo/cards.mjs --shots <dir>    also writes a picture of the whole phone for every screen it passes
//
// Writes demo/.ad/cards/<name>.png and cards.json: {name: {url, w, h, scale, rect, screen, phone}}. w, h: CSS px of the card;
// rect: where the element sits on a 390x844 phone when it is scrolled to the middle ({x, y, w, h, vw, vh}), or null when it is
// higher than the screen. The files hold the family's photos: demo/.ad is in .gitignore, and the stage serves them to this Mac only.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ROOT, portSet, portSetIndex, setPaths } from "./ports.mjs";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const HOST = "127.0.0.1", W = 390, H = 844, SCALE = 3;
const TALL = 2600; // px of window while a card is taken: everything on the page is drawn without scrolling
const OUT = path.join(ROOT, "demo", ".ad", "cards");
const PARTS = ["create", "home", "post", "board", "compare", "profile", "video", "void", "vote", "more", "dark"]; // in the film's order: the standings are the ones after the post

const opt = { set: 8, join: false, reset: true, only: PARTS, shots: null };
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === "--ports") opt.set = portSetIndex(value());
    else if (a === "--join") opt.join = true;
    else if (a === "--no-reset") opt.reset = false;
    else if (a === "--only") { opt.only = value().split(",").map((s) => s.trim()).filter(Boolean); const bad = opt.only.find((x) => !PARTS.includes(x)); if (bad) throw new Error(`--only: no part "${bad}" (${PARTS.join(" ")})`); }
    else if (a === "--shots") opt.shots = path.resolve(value());
    else { console.error(`Unknown option ${a}. See the top of scripts/demo/cards.mjs.`); process.exit(2); }
  }
  if (opt.set === 0) { console.error("--ports 0 is the demo you present from; use 1 to 9"); process.exit(2); }
}
const P = portSet(opt.set);
const ORIGIN = { ollie: `http://${HOST}:${P.app}`, mom: `http://${HOST}:${P.phones[0]}`, grandma: `http://${HOST}:${P.phones[1]}`, day1: `http://${HOST}:${P.phones[2]}` };
const family = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "family.json"), "utf8"));
const day1 = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "day1.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(m);
async function until(fn, ms, what, every = 120) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what}: not there after ${Math.round(ms / 1000)} s`); await sleep(every); }
}

/* ------------------------------------------------------------ what this script started, and stopping it */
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

/* ------------------------------------------------------------ the demo */
const health = async () => { try { const r = await fetch(`http://${HOST}:${P.stage}/__health`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; } };
function node(args, log) {
  return new Promise((res, rej) => {
    const fd = openSync(log, "a"), c = spawn(process.execPath, args, { cwd: ROOT, stdio: ["ignore", fd, fd] });
    c.on("error", rej); c.on("exit", (code) => (code === 0 ? res() : rej(new Error(`${args.join(" ")} stopped with code ${code}; see ${log}`))));
  });
}
const LOG = path.join(setPaths(opt.set).logs, "cards-demo.log");
async function ensureDemo() {
  mkdirSync(path.dirname(LOG), { recursive: true });
  if (await health()) {
    if (!opt.join) throw new Error(`a demo is already running on port set ${opt.set}: add --join to use it, or pick another set`);
    if (opt.reset) { say("Resetting the running demo"); await reset(); }
    return;
  }
  say(`Starting a demo on port set ${opt.set} (log: ${path.relative(ROOT, LOG)})`);
  const fd = openSync(LOG, "w");
  demo = spawn(process.execPath, ["scripts/demo/run.mjs", "--ports", String(opt.set), "--no-open", "--no-phone"], { cwd: ROOT, stdio: ["ignore", fd, fd] });
  await until(async () => { if (!alive(demo)) throw new Error(`the demo stopped; see ${LOG}`); return (await health()) && /Ctrl-C stops everything/.test(readFileSync(LOG, "utf8")); }, 180000, "the demo", 500);
}
const reset = () => node(["scripts/demo/run.mjs", "--reset", "--ports", String(opt.set)], LOG);

/* ------------------------------------------------------------ Chrome over the DevTools protocol */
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
  tmp = mkdtempSync(path.join(os.tmpdir(), "receipts-cards-"));
  chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmp}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio", "--hide-scrollbars", `--window-size=${W},${H}`, "about:blank"], { detached: true, stdio: "ignore" });
  const list = await until(async () => { try { return (await (await fetch(`http://${HOST}:${port}/json`)).json()).find((t) => t.type === "page"); } catch { return null; } }, 20000, "Chrome");
  cdp = await CDP.connect(list.webSocketDebuggerUrl);
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
  await size(H);
}
const size = (h) => cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: h, deviceScaleFactor: SCALE, mobile: false });
async function run(expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}
const call = (fn, ...args) => run(`(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`);

/* ------------------------------------------------------------ driving the app the way a person does */
const act = (a, more = "") => `[data-act="${a}"]${more}`;
const FIND = `(sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text)) || null`;
const has = (sel, text) => run(`!!(${FIND})(${JSON.stringify(sel)}, ${JSON.stringify(text || "")})`);
const wait = (sel, text, ms = 15000) => until(() => has(sel, text).catch(() => false), ms, text ? `${sel} "${text}"` : sel);
async function tap(sel, text, { settle = 450 } = {}) {
  await wait(sel, text);
  await run(`(${FIND})(${JSON.stringify(sel)}, ${JSON.stringify(text || "")}).click()`);
  await sleep(settle); // the app's own screen change
}
const type = (sel, value) => call((s, v) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, sel, value);
const tab = (t) => tap(`.dock-btn[data-tab="${t}"]`);
async function open(phone, member) {
  await cdp.send("Page.navigate", { url: ORIGIN[phone] + (member ? `/__start?as=${member}` : "/__start?fresh=1") });
  if (member) { await wait(".app-shell", "", 45000); await wait(".post"); } else await wait(act("fb-mode"), "", 45000);
  await run(`(() => { const p = CanvasRenderingContext2D.prototype, draw = p.fillText; p.fillText = function (t, ...a) { return draw.call(this, String(t).replace(/(127\\.0\\.0\\.1|localhost):\\d+/, "receipts-crew.web.app"), ...a); }; })()`); // the host the deployed app writes on the picture
  await run(`navigator.canShare = () => false`); // the Mac's share sheet can't be pictured: the app then shows the picture in a sheet of its own
  await sleep(900);
}
const noToast = () => until(() => run(`!document.querySelector("#toast.show")`), 6000, "the notice at the bottom").catch(() => {}).then(() => sleep(250));
/* every picture on the page is loaded and drawn (posts fetch their large picture when they come into view) */
const pictures = () => until(() => run(`[...document.images].filter((i) => i.offsetWidth && i.getBoundingClientRect().top < innerHeight).every((i) => i.complete && i.naturalWidth) && !document.querySelector("[data-card-pending]")`), 15000, "the pictures").catch(() => {});

/* ------------------------------------------------------------ one card */
const cards = existsSync(path.join(OUT, "cards.json")) ? JSON.parse(readFileSync(path.join(OUT, "cards.json"), "utf8")) : {};
const missing = [];
let screen = "", phoneNow = "ollie";
function saveJson() { const f = path.join(OUT, "cards.json"); writeFileSync(f + ".part", JSON.stringify(cards, null, 1) + "\n"); renameSync(f + ".part", f); }

/* In the page: marks the elements, measures them, and hides everything else. pick: {sel, text, nth, count, closest}.
   ground: the page's own colour behind elements without one; the rounding is cut into the ground and, for an element that
   reaches its edge (a photo), into the element. */
const PREP = (o) => {
  document.getElementById("card-css")?.remove(); document.getElementById("card-ground")?.remove();
  document.querySelectorAll("[data-card]").forEach((e) => { e.removeAttribute("data-card"); e.style.clipPath = ""; });
  let els = [];
  for (const p of o.picks) {
    let found = [...document.querySelectorAll(p.sel)].filter((e) => e.getClientRects().length && (!p.text || e.textContent.includes(p.text)));
    found = found.slice(p.nth || 0, (p.nth || 0) + (p.count || 1));
    if (p.closest) found = found.map((e) => e.closest(p.closest)).filter(Boolean);
    if (!found.length) return { missing: p.sel + (p.text ? ` "${p.text}"` : "") };
    els.push(...found);
  }
  const box = () => { const r = els.map((e) => e.getBoundingClientRect()); const x = Math.min(...r.map((b) => b.left)), y = Math.min(...r.map((b) => b.top)); return { x, y, w: Math.max(...r.map((b) => b.right)) - x, h: Math.max(...r.map((b) => b.bottom)) - y }; };
  if (o.measure) { // on the 844 px phone: scrolled to the middle
    if (o.phone && box().h > innerHeight) { scrollTo({ top: 0, behavior: "instant" }); return { rect: { x: 0, y: 0, w: innerWidth, h: innerHeight, vw: innerWidth, vh: innerHeight } }; }
    els[Math.floor((els.length - 1) / 2)].scrollIntoView({ block: "center", behavior: "instant" });
    const b = box(); return { rect: { x: b.x, y: b.y, w: b.w, h: b.h, vw: innerWidth, vh: innerHeight } };
  }
  const b = box(), pad = o.pad ?? (o.bare ? 0 : 12), left = Math.max(0, b.x - pad), right = Math.min(innerWidth, b.x + b.w + pad);
  const g = { x: left, y: b.y + scrollY - (o.padY ?? pad), w: right - left, h: b.h + 2 * (o.padY ?? pad) };
  if (o.inset) { g.x += o.inset; g.y += o.inset; g.w -= 2 * o.inset; g.h -= 2 * o.inset; } // cuts the element's own border off
  if (o.phone && g.h > innerHeight) { g.y = scrollY; g.h = innerHeight; } // the whole screen: no more than the phone shows
  const own = getComputedStyle(els[0]), clear = (c) => !c || c === "transparent" || /, 0\)$/.test(c);
  let ground = o.ground || "";
  for (let e = els[0].parentElement; !ground && e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!clear(c)) ground = c; }
  ground = ground || "#fff";
  const radius = o.radius ?? 18;
  const d = document.createElement("div");
  d.id = "card-ground"; d.dataset.card = "";
  d.style.cssText = `position:absolute;z-index:-1;left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px;border-radius:${radius}px;background:${o.bare ? "transparent" : ground};pointer-events:none`;
  document.body.appendChild(d);
  for (const e of els) { e.dataset.card = ""; if (o.phone && e.offsetHeight > innerHeight) e.style.clipPath = `inset(0 0 ${e.offsetHeight - innerHeight}px 0 round ${radius}px)`; else if (pad === 0 || o.bare) e.style.clipPath = `inset(${o.inset || 0}px round ${o.bare && o.radius == null ? own.borderRadius : radius + "px"})`; }
  const css = document.createElement("style"); css.id = "card-css";
  css.textContent = `html, body { background: transparent !important; } body * { visibility: hidden !important; caret-color: transparent !important; } [data-card], [data-card] * { visibility: visible !important; }${o.hide ? ` [data-card] :is(${o.hide}) { visibility: hidden !important; }` : ""}`;
  document.head.appendChild(css);
  return { clip: g };
};
const UNDO = () => { document.getElementById("card-css")?.remove(); document.getElementById("card-ground")?.remove(); document.querySelectorAll("[data-card]").forEach((e) => { e.removeAttribute("data-card"); e.style.clipPath = ""; }); };
/* card("name", "what it shows", pick | [picks], {pad, padY, radius, bare, ground, hide, inset, phone}) */
async function card(name, shows, picks, o = {}) {
  const spec = { ...o, picks: (Array.isArray(picks) ? picks : [picks]).map((p) => (typeof p === "string" ? { sel: p } : p)) };
  try {
    await size(H);
    const m = await call(PREP, { ...spec, measure: true });
    if (m.missing) throw new Error("not on this screen: " + m.missing);
    await sleep(60);
    if (!o.phone) await size(TALL); // phone: exactly what fits on the phone
    await sleep(160); await pictures();
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    let c, shot;
    for (let go = 0; ; go++) { // the app draws again when somebody reacts or comments: the marks are gone then, and the picture is empty
      const r = await call(PREP, spec);
      if (r.missing) throw new Error("not on this screen: " + r.missing);
      await run("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
      c = { x: Math.floor(r.clip.x), y: Math.floor(r.clip.y), width: Math.ceil(r.clip.w), height: Math.ceil(r.clip.h) };
      shot = await cdp.send("Page.captureScreenshot", { format: "png", clip: { ...c, scale: 1 }, captureBeyondViewport: !o.phone });
      if (await run(`document.querySelectorAll("[data-card]:not(#card-ground)").length >= ${spec.picks.length}`)) break;
      if (go === 4) throw new Error("the app kept drawing it again");
      await sleep(400);
    }
    const file = `${name}.png`, at = path.join(OUT, file);
    writeFileSync(at + ".part", Buffer.from(shot.data, "base64")); renameSync(at + ".part", at);
    const rect = m.rect.h <= m.rect.vh ? Object.fromEntries(Object.entries(m.rect).map(([k, v]) => [k, Math.round(v * 10) / 10])) : null;
    cards[name] = { url: `/__stage/cards/${file}`, w: c.width, h: c.height, scale: SCALE, rect, screen, phone: phoneNow, shows };
    saveJson();
    say(`  ${name.padEnd(24)} ${c.width}x${c.height}`);
  } catch (e) { missing.push(`${name}: ${e.message}`); say(`  ${name.padEnd(24)} MISSING (${e.message})`); }
  finally {
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {}).catch(() => {});
    await call(UNDO).catch(() => {});
    await size(H).catch(() => {});
  }
}
let shotNo = 0;
async function at(name) { // a screen: its name for cards.json, and a picture of the phone with --shots
  screen = name;
  if (!opt.shots) return;
  mkdirSync(opt.shots, { recursive: true }); await sleep(500); await pictures();
  const s = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 80 });
  writeFileSync(path.join(opt.shots, `${String(++shotNo).padStart(2, "0")}-${phoneNow}-${name}.jpg`), Buffer.from(s.data, "base64"));
}

/* ------------------------------------------------------------ the walk */
const password = family.login.password;
const livePhoto = () => ["jpg", "jpeg", "png"].map((e) => path.join(ROOT, "demo", "gullick", "live", "workout." + e)).find(existsSync) || null;
async function putPhoto(file) {
  const { root } = await cdp.send("DOM.getDocument", {}), { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#photo-input" });
  await run(`document.querySelector("#photo-input").dataset.act = "photo-file"`);
  await cdp.send("DOM.setFileInputFiles", { files: [file], nodeId });
}
const NOTE = "Morning workout"; // the film's own caption (stage-player.js DEFAULTS.note)
const SUGGESTED = ["Go for a run", "Cook a balanced dinner", "Do a mobility or yoga session", "Get 8+ hours of sleep", "Stretch for 10 minutes", "Lift weights"]; // out of the app's built-in list for day1.json's description; the category "Steps & Cardio" doesn't fit its field
const parts = {
  async create() {
    phoneNow = "day1"; await open("day1", null);
    await tap(act("fb-mode", '[data-v="signup"]')); await at("sign-up");
    await card("sign-up", "Create an account: email and password", ".entry-card", { pad: 16 });
    await type("#fb-email", day1.account.email); await type("#fb-pass", password);
    await tap(act("fb-email-submit")); await tap(act("onb-mode", '[data-mode="create"]'));
    await type("#f-party", day1.party.name); await type("#f-name", day1.account.name);
    await tap(act("av-color", `[data-i="${day1.account.colorIdx}"]`)); await at("name-the-group");
    await tap(act("onb-continue-basics")); await tap(act("onb-pick-mode", '[data-mode="themed"]'));
    await type("#f-theme", day1.tasks.description); await at("describe-the-group");
    await card("describe-group", "The sentence that describes the group, typed in", { sel: "#f-theme", closest: "label" }, { pad: 14 });
    await run(`window.__random = Math.random, Math.random = () => 0.5 + __random() / 2`); // the built-in list in its own order, as on the stage (demo-bridge.js)
    await tap(act("onb-theme-generate")); await wait(".ai-row", "", 30000); await run(`Math.random = __random`); await noToast(); await at("suggested-tasks");
    for (const [i, name] of SUGGESTED.entries()) {
      const nth = await call((n) => [...document.querySelectorAll(".ai-row")].findIndex((r) => r.querySelector(".ai-name").value === n), name);
      if (nth < 0) { missing.push(`suggested-task-${i + 1}: "${name}" is not in the list`); continue; }
      await card(`suggested-task-${i + 1}`, `A suggested task: name, category, points and limit, all editable (${name})`, { sel: ".ai-row", nth }, { pad: 8, radius: 16 });
    }
    await tap(act("onb-confirm-review")); await wait(`${act("tut-skip")}, .app-shell`, "", 45000);
    if (await has(act("tut-skip"))) await tap(act("tut-skip"));
    await wait(".app-shell"); await sleep(500); await at("new-group");
    await tap(act("share-invite")); await wait(".sheet", "Invite");
    await run(`document.querySelectorAll(".inv-link").forEach((e) => { e.textContent = e.textContent.replace(/^(127\\.0\\.0\\.1|localhost):\\d+/, "receipts-crew.web.app"); })`); // the host the deployed app shows there (demo-bridge.js does the same on the stage)
    await at("invite");
    await card("invite-sheet", "The invite: the link and the code", ".sheet-card", { bare: true, radius: 26 });
  },
  async home() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await at("home");
    await card("rank-card", "Home: third place, 16 points, time left, streak", ".board-card", { bare: true });
    await card("people-strip", "Everyone in the group in order of rank, with a ring for a new post", ".strip", { pad: 0, padY: 6 });
    const posts = [["post-read", "maddy"], ["post-yoga", "mom"], ["post-walk", "grandma"], ["post-dishes", "nick"]];
    for (const [name, member] of posts) {
      const id = family.thisWeek.posts.find((p) => p.member === member).id;
      await call((i) => document.querySelector(`[data-act="react"][data-id="${i}"]`)?.scrollIntoView({ block: "center", behavior: "instant" }), id); await sleep(400);
      await card(name, "A post: photo, task, points, reactions, caption", { sel: act("react", `[data-id="${id}"][data-emoji="❤️"]`), closest: "article" }, { pad: 0, radius: 22 });
    }
    for (const [name, member] of [["story", "gk_keilah"], ["story-2", "gk_maddy"], ["story-3", "gk_mom"]]) { // their small pictures fill the width
      await tap(act("story-open", `[data-id="${member}"]`)); await wait(".lightbox"); await sleep(600); await at(name);
      await card(name, "Today's post of one person, full screen", ".lightbox", { pad: 0, radius: 34, phone: true });
      await tap(".lightbox");
    }
    await tap(act("open-create")); await wait(act("pick-task")); await at("composer-tasks");
    await card("composer-tasks", "The task list in the composer, with points", ".sheet-card", { bare: true, radius: 26, phone: true });
    for (let i = 0; i < 4; i++) await card(`composer-task-${i + 1}`, "A task with its points, in the composer", { sel: act("pick-task"), nth: i + 3 }, { pad: 8, padY: 2, radius: 14 });
    await tap(act("close-modal"));
  },
  async board() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("standings"); await wait(".lb-row"); await at("standings");
    for (let i = 0; i < 5; i++) await card(`leaderboard-row-${i + 1}`, `The leaderboard, place ${i + 1}`, { sel: ".lb-row", nth: i }, { pad: 0, padY: 2, radius: 16 });
    await card("leaderboard-top-five", "The leaderboard, places 1 to 5", { sel: ".lb-row", count: 5 }, { pad: 0, padY: 6 });
    await call(() => document.querySelector(".kings")?.scrollIntoView({ block: "center", behavior: "instant" })); await at("standings-category-leaders");
    const n = await run(`document.querySelectorAll(".king").length`);
    for (let i = 0; i < Math.min(5, n); i++) {
      await call((k) => document.querySelectorAll(".king")[k].scrollIntoView({ inline: "center", block: "center", behavior: "instant" }), i);
      await card(`category-leader-${i + 1}`, "Who leads one category this week", { sel: ".king", nth: i }, { bare: true });
    }
    await type(act("period"), "overall"); await sleep(500); await at("standings-all-time");
    await card("leaderboard-all-time", "The leaderboard for all time, places 1 to 5", { sel: ".lb-row", count: 5 }, { pad: 0, padY: 6 });
    const last = await run(`[...document.querySelector('[data-act="period"]').options][2]?.value`);
    if (last) { await type(act("period"), last); await sleep(500); await at("standings-last-week"); await card("leaderboard-last-week", "The leaderboard of last week, places 1 to 5", { sel: ".lb-row", count: 5 }, { pad: 0, padY: 6 }); }
  },
  async compare() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("standings"); await wait(".matchup");
    for (const [name, other] of [["compare-2", "gk_grandma"], ["compare", "gk_matthew"]]) {
      await type(act("rival-a"), "gk_ollie"); await type(act("rival-b"), other);
      await call(() => document.querySelector(".matchup").scrollIntoView({ block: "center", behavior: "instant" })); await sleep(1200); await at(name);
      await card(name, "Two people side by side: points this week, weeks won, all-time points, streaks", ".matchup", { bare: true });
    }
  },
  async profile() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("you"); await at("profile");
    await card("profile-head", "The profile: name, title, rank, points, streak, posts", ".pf", { pad: 0, radius: 22 });
    await card("profile-photos", "Every post as a photo grid", { sel: ".grid3 button", count: 9 }, { pad: 0, radius: 18 });
    await tap(act("profile-tab", '[data-t="stats"]')); await sleep(900); await at("profile-stats");
    await card("activity-grid", "A dot for every active day in the last 26 weeks", ".heat-card", { bare: true });
    await card("weekly-bars", "Points per week, the best week marked", ".formguide", { pad: 14 });
    await card("stat-cells", "Best week, weeks won, longest streak, proof, badges", ".cells", { pad: 0, radius: 18 });
    for (let i = 0; i < 6; i++) await card(`stat-${i + 1}`, "One number of the profile", { sel: ".cells .cell", nth: i }, { pad: 0, radius: 16 });
    await call(() => document.querySelector(".challenges").scrollIntoView({ block: "center", behavior: "instant" })); await at("profile-challenges");
    for (let i = 0; i < 3; i++) await card(`challenge-${i + 1}`, "A weekly challenge and how far along it is", { sel: ".chal", nth: i }, { pad: 0, radius: 16 });
    await card("challenges", "The three weekly challenges", ".challenges", { pad: 0, radius: 16 });
    await call(() => document.querySelector(".badges").scrollIntoView({ block: "center", behavior: "instant" })); await at("profile-badges");
    const n = await run(`document.querySelectorAll(".badge:not(.locked)").length`);
    for (let i = 0; i < Math.min(8, n); i++) await card(`badge-${i + 1}`, "An earned badge", { sel: ".badge:not(.locked)", nth: i }, { pad: 0, radius: 16 });
  },
  async more() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("you");
    await tap(act("open-statement")); await wait(".stmt"); await at("weekly-summary");
    await card("weekly-summary", "The week's summary as a receipt: points per category, posts, total", ".sheet-card", { bare: true, radius: 26 });
    await card("weekly-summary-receipt", "The receipt of the weekly summary alone", ".stmt", { pad: 14 });
    await tap(act("close-modal"));
    await tap(act("profile-tab", '[data-t="more"]')); await at("profile-more");
    await tap(act("you-page", '[data-you="hallOfFame"]')); await wait(".awards"); await at("seasons");
    await card("season-awards", "The current season's awards", [{ sel: ".awards", closest: ".card" }], { bare: true });
    await card("season-awards-list", "The current season's awards, the list alone", ".awards", { pad: 14 });
    if (await has(".list .tag.gold")) await card("past-season", "A past season and its winner", { sel: ".list .tag.gold", closest: ".list" }, { pad: 12, padY: 4, radius: 16 });
    await tap(act("you-back")); await tap(act("you-page", '[data-you="party"]')); await wait("#ct-name");
    await type("#ct-name", "Practice Spanish"); await type("#ct-cat", "Mind"); await type("#ct-pts", "12"); await type("#ct-freq", "day:1"); await run("document.activeElement.blur()");
    await call(() => document.querySelector(".form-grid").scrollIntoView({ block: "center", behavior: "instant" })); await at("own-task");
    await card("custom-task", "A task of your own: name, category, points and limit", { sel: "#ct-name", closest: ".card" }, { bare: true });
    await tab("home"); await tap(act("open-parties")); await wait(".sheet", "Your parties"); await at("groups");
    await card("party-switcher", "All the groups you are in", ".sheet-card", { bare: true, radius: 26 });
    await tap(act("close-modal"));
    await tab("standings"); await tap(act("share-results")); await wait(".share-card", "", 30000).catch(async (e) => { await at("share-image-missing"); throw e; }); await sleep(400); await at("share-image");
    await card("share-image", "The standings as a picture the app draws", ".share-card", { pad: 0, radius: 18, inset: 1.34 });
  },
  async video() {
    phoneNow = "mom"; await open("mom", "mom");
    await wait("video.post-video", "", 20000);
    await call(() => document.querySelector("video.post-video").closest("article").scrollIntoView({ block: "center", behavior: "instant" })); await sleep(1500); await at("home-video-proof");
    await card("post-video", "A penalty done, proved with a video, pinned to the top of every feed", { sel: "video.post-video", closest: "article" }, { pad: 0, radius: 22 });
  },
  async void() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("standings"); await tap(act("board-view", '[data-v="feed"]'));
    const q = act("toggle-void", '[data-id="w0_matthew_fake"]');
    await wait(q); await call((x) => document.querySelector(x).closest("article").scrollIntoView({ block: "center", behavior: "instant" }), q); await sleep(700); await at("post-to-void");
    await card("post-fake", "The post with the wrong photo, and the Void button", { sel: q, closest: "article" }, { pad: 0, radius: 22 });
    await tap(q); await wait(q + ".on"); await sleep(900); await noToast(); await at("post-voided");
    await card("post-voided", "The same post after Void: no points", { sel: q, closest: "article" }, { pad: 0, radius: 22 });
    await tap(act("board-view", '[data-v="board"]')); await wait(".lb-row"); await at("standings-after-void");
  },
  async vote() {
    phoneNow = "ollie"; await open("ollie", "ollie"); await tab("vote"); await wait(act("approve-toggle")); await at("ballot");
    await card("ballot", "The penalty ballot: who is last, how many have voted, the options", ".ticket", { bare: true });
    await card("ballot-options", "The four penalties to vote on", ".ballot", { pad: 12 });
    for (let i = 0; i < 4; i++) await card(`ballot-option-${i + 1}`, "One penalty on the ballot", { sel: ".ballot .opt", nth: i }, { bare: true });
    await tap(act("approve-toggle"), family.currentVote.options[0].text); await at("ballot-picked");
    await card("ballot-picked", "The ballot with one penalty chosen", ".ticket", { bare: true });
    await tap(act("submit-ballot")); await wait(".verdict"); await sleep(4200); await at("result");
    await card("vote-result", "The result: the penalty, and the votes for every option", ".ticket", { bare: true });
    await card("vote-verdict", "The penalty that was chosen", ".verdict", { pad: 12 });
    await card("vote-counts", "The votes for every option", ".results", { pad: 14 });
  },
  async post() {
    phoneNow = "ollie"; await open("ollie", "ollie");
    await tap(act("open-create")); await tap(act("pick-task", '[data-id="t_workout"]'));
    const file = livePhoto(); if (!file) throw new Error("no demo/gullick/live/workout photo");
    await putPhoto(file); await wait(act("confirm-log", ":not([disabled])"), "", 20000); await type("#log-note", NOTE); await sleep(400); await noToast(); await at("composer");
    await card("composer", "A new post: the photo, the task, the caption, Post", ".sheet-card", { bare: true, radius: 26, phone: true });
    await tap(act("confirm-log")); await until(async () => !(await has(act("confirm-log"))), 15000, "the post"); await sleep(1600); await at("home-after-post");
    await card("rank-card-first", "Home after the post: first place, 31 points", ".board-card", { bare: true });
    say("  (waiting for the group's reactions)");
    await sleep(15500);
    await run(`scrollTo({ top: 0, behavior: "instant" })`);
    const mine = await run(`[...document.querySelectorAll(".post")].find((p) => p.textContent.includes("Workout") && p.textContent.includes(${JSON.stringify(NOTE)}))?.querySelector('[data-act="react"]').dataset.id`);
    const q = act("react", `[data-id="${mine}"][data-emoji="❤️"]`);
    await call((s) => document.querySelector(s).closest("article").scrollIntoView({ block: "center", behavior: "instant" }), q); await sleep(500); await at("post-reactions");
    await card("post-workout", "The new post with everyone's reactions", { sel: q, closest: "article" }, { pad: 0, radius: 22 });
    await card("reactions-row", "The reactions on it", [{ sel: act("react-picker", `[data-id="${mine}"]`), closest: ".post-actions" }, { sel: act("react", `[data-id="${mine}"].rx-chip`), closest: ".rx-row" }], { pad: 0, padY: 10 });
    await tap(act("comments-open", `[data-id="${mine}"]`)); await wait(".cm-item"); await at("comments");
    await card("comments-sheet", "The comments on it", ".sheet-card", { bare: true, radius: 26, phone: true });
    const n = await run(`document.querySelectorAll(".cm-item").length`);
    for (let i = 0; i < Math.min(2, n); i++) await card(`comment-${i + 1}`, "A comment", { sel: ".cm-item", nth: i }, { pad: 12 });
    await tap(act("close-modal"));
    await tap(act("open-activity")); await wait(".act-row"); await at("activity");
    await card("activity-sheet", "Activity: who reacted and commented", ".sheet-card", { bare: true, radius: 26, phone: true });
  },
  async dark() {
    phoneNow = "ollie"; await open("ollie", "ollie");
    await run(`localStorage.setItem("rcpt:theme", "dark"); location.reload()`); await sleep(800); await wait(".board-card", "", 45000); await sleep(900); await at("home-dark");
    await card("rank-card-dark", "The same card in dark mode", ".board-card", { bare: true });
    await card("home-dark", "Home in dark mode", { sel: ".app-shell" }, { pad: 0, radius: 34, phone: true });
    await tab("standings"); await wait(".lb-row"); await at("standings-dark");
    await card("leaderboard-dark", "The leaderboard in dark mode, places 1 to 5", { sel: ".lb-row", count: 5 }, { pad: 0, padY: 6 });
    await run(`localStorage.removeItem("rcpt:theme")`);
  },
};

try {
  mkdirSync(OUT, { recursive: true });
  await ensureDemo();
  await startChrome();
  for (const name of PARTS) {
    if (!opt.only.includes(name)) continue;
    say(`\n${name}`);
    try { await parts[name](); } catch (e) { missing.push(`${name}: ${e.message}`); say(`  stopped here: ${e.message}`); }
    if (name === "dark") await run(`localStorage.removeItem("rcpt:theme")`).catch(() => {});
  }
  if (!alive(demo) && opt.join && opt.reset) { say("\nResetting the demo again"); await reset(); }
  say(`\n${Object.keys(cards).length} cards in ${path.relative(ROOT, OUT)}`);
  if (missing.length) say("Missing:\n  " + missing.join("\n  "));
} catch (e) { console.error(e.message); process.exitCode = 1; }
await stopAll();
process.exit(missing.length ? 1 : process.exitCode || 0);
