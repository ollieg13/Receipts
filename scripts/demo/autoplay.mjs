#!/usr/bin/env node
// npm run demo:autoplay: plays the whole 5-minute show in the stage window by itself, the way the presenter would, and
// prints what to say at each step, like a teleprompter. For rehearsing: watch it once, then do it yourself.
//
//   npm run demo:autoplay                 the show at speaking pace (about 5 minutes)
//   npm run demo:autoplay -- --fast       no pauses for speaking (about 2 minutes)
//   options: --no-reset (play on the data as it is), --ports <k> (port set, default DEMO_PORT_SET or 0)
//
// Needs the demo running (npm run demo or npm run demo:rehearse) in another terminal. It:
//   1. resets the demo (npm run demo:reset), so Day 1 can sign up with the same email again;
//   2. reopens the stage window with Chrome's DevTools protocol on (127.0.0.1 only, for the demo's own Chrome profile
//      ~/.receipts-demo/chrome-stage; your own Chrome is not touched) so a script can drive it;
//   3. plays every scene: each tap is the app's own button (in the phone's page), the photo goes in through the real file
//      picker (the stand-in or your demo/gullick/live/workout.jpg), the stage moves on with its own Next button;
//   4. leaves the stage on "Coming next". Run npm run demo:reset (then press 1) to do it yourself.
// Ctrl-C stops the autoplay at once; the demo and the stage window keep running.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, portSet, portSetIndex } from "./ports.mjs";

const HELP = `Usage: npm run demo:autoplay [-- --fast] [-- --no-reset] [-- --ports <k>]
Plays the 5-minute show in the stage window and prints what to say. Needs npm run demo (or demo:rehearse) running.`;

/* ------------------------------------------------------------------ options, files */
let set = portSetIndex(), FAST = false, RESET = true;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--fast") FAST = true;
  else if (a === "--no-reset") RESET = false;
  else if (a === "--ports") set = portSetIndex(argv[++i]);
  else if (a === "-h" || a === "--help") { console.log(HELP); process.exit(0); }
  else { console.error(`Unknown option ${a}\n${HELP}`); process.exit(2); }
}
const P = portSet(set);
const STAGE = `http://127.0.0.1:${P.stage}/`;
const PHONE = { ollie: P.app, mom: P.phones[0], grandma: P.phones[1], day1: P.phones[2] };
const PROFILE = path.join(os.homedir(), ".receipts-demo", "chrome-stage");
const readJson = (f) => JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", f), "utf8"));
const family = readJson("family.json"), day1 = readJson("day1.json"), live = readJson("live.json");
const FAKE = (live.fakeVoided && live.fakeVoided.postId) || "w0_matthew_fake";
const LIVE_TASK = family.liveTask || (family.thisWeek && family.thisWeek.liveTask) || "t_workout";
const PHOTO = [path.join(ROOT, "demo", "gullick", "live", "workout.jpg"), path.join(os.homedir(), "Desktop", "receipts-workout.jpg")].find((f) => existsSync(f));

/* ------------------------------------------------------------------ printing */
const TTY = process.stdout.isTTY;
const paint = (c) => (s) => (TTY ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const bold = paint("1"), dim = paint("2"), green = paint("32"), yellow = paint("33"), cyan = paint("36"), red = paint("31");
const T0 = { at: 0 };
const clock = () => { const s = Math.max(0, Math.round((Date.now() - T0.at) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const log = (m) => console.log(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wrap = (s, w = 78) => s.split(" ").reduce((lines, word) => { const l = lines[lines.length - 1]; if ((l + " " + word).trim().length > w) lines.push(word); else lines[lines.length - 1] = (l + " " + word).trim(); return lines; }, [""]);
function scene(title) { log("\n" + bold(cyan(`━━ ${title} `.padEnd(80, "━")))); }
/* Say: print the words, do the taps while "speaking", and take as long as saying them would (about 2.6 words a second). */
async function say(words, act = async () => {}) {
  const started = Date.now();
  log(`\n  ${dim(clock())}  ${bold("SAY")}  ` + wrap(`"${words}"`).map((l, i) => (i ? "             " : "") + green(l)).join("\n"));
  await act();
  const need = FAST ? 0 : Math.max(2000, (words.split(/\s+/).length / 2.6) * 1000);
  const left = need - (Date.now() - started);
  if (left > 0) await sleep(left);
}
const doing = (m) => log(`         ${dim("→ " + m)}`);
/* The doc's timings (Title 0:00, Day 1 0:25, Five weeks later 1:40, Coming next 4:05, end 4:40): a step that is ready early
   waits for its time, so the run takes as long as the real thing. --fast skips this. */
async function at(sec) { if (FAST) return; const wait = T0.at + sec * 1000 - Date.now(); if (wait > 0) await sleep(wait); }

/* ------------------------------------------------------------------ a tiny DevTools protocol client */
class Cdp {
  static async connect(url) {
    const c = new Cdp();
    c.ws = new WebSocket(url);
    c.id = 0; c.pending = new Map(); c.handlers = new Map();
    await new Promise((res, rej) => { c.ws.addEventListener("open", res, { once: true }); c.ws.addEventListener("error", () => rej(new Error("couldn't connect to the stage window")), { once: true }); });
    c.ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && c.pending.has(m.id)) { const p = c.pending.get(m.id); c.pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); return; }
      for (const fn of c.handlers.get(m.method) || []) { try { fn(m.params || {}, m.sessionId); } catch {} }
    });
    c.ws.addEventListener("close", () => { for (const p of c.pending.values()) p.rej(new Error("the stage window closed")); c.pending.clear(); });
    return c;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error(method + " got no answer")); } }, 20000);
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}

/* ------------------------------------------------------------------ the stage window, drivable */
function devtoolsPort() {
  try { return Number(readFileSync(path.join(PROFILE, "DevToolsActivePort"), "utf8").split("\n")[0]) || null; } catch { return null; }
}
async function browserWs(port) {
  if (!port) return null;
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }); return r.ok ? (await r.json()).webSocketDebuggerUrl : null; } catch { return null; }
}
function stageChromePids() {
  const r = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  return String(r.stdout || "").split("\n").filter((l) => l.includes(`--user-data-dir=${PROFILE}`) && !l.includes("--type=")).map((l) => Number(l.trim().split(/\s+/)[0])).filter(Boolean);
}
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(300); }
}
async function drivableStage() {
  const ws = await browserWs(devtoolsPort());
  if (ws) return ws;
  const pids = stageChromePids();
  if (pids.length) {
    doing("reopening the stage window so it can be driven (the old one closes)");
    for (const pid of pids) { try { process.kill(pid, "SIGTERM"); } catch {} }
    await until(() => stageChromePids().length === 0, 15000, "the old stage window to close");
  }
  try { unlinkSync(path.join(PROFILE, "DevToolsActivePort")); } catch {}
  const r = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--app=${STAGE}`, "--window-position=0,0", "--window-size=1920,1080", "--start-maximized"], { stdio: "ignore" });
  if (r.status !== 0) throw new Error("couldn't open Google Chrome");
  return until(() => browserWs(devtoolsPort()), 20000, "Chrome to open the stage");
}

/* ------------------------------------------------------------------ inside the phones */
// Installed in an isolated world of each phone's page: same DOM as the app, its own globals. Every tap is el.click() on the
// app's own button (the app listens for clicks on [data-act]); typing sets the field a letter at a time with input events.
function installHelpers() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  window.__ap = {
    find(sel, text) { const all = [...document.querySelectorAll(sel)]; return (text ? all.find((e) => norm(e.textContent).includes(text)) : all[0]) || null; },
    has(sel, text) { return !!this.find(sel, text); },
    enabled(sel) { const e = this.find(sel); return !!e && !e.disabled; },
    async click(sel, text) {
      const e = this.find(sel, text);
      if (!e) return false;
      try { e.scrollIntoView({ block: "center", behavior: "smooth" }); } catch {}
      await sleep(400);
      (this.find(sel, text) || e).click();
      return true;
    },
    async type(sel, text, ms) {
      let e = document.querySelector(sel);
      if (!e) return false;
      try { e.focus(); } catch {}
      for (let i = 1; i <= text.length; i++) {
        e = document.querySelector(sel) || e; // the app may draw the form again while typing
        e.value = text.slice(0, i);
        e.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(ms);
      }
      e.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    text() { return document.body ? document.body.innerText : ""; },
    scroll(dy) { const m = document.querySelector(".main") || document.scrollingElement; if (m) m.scrollBy({ top: dy, behavior: "smooth" }); return true; },
  };
  return true;
}

let cdp = null, SID = null;
const worlds = new Map(); // frameId -> executionContextId of our isolated world
const S = (method, params) => cdp.send(method, params, SID);
async function frames() {
  const out = [];
  const walk = (n) => { out.push(n.frame); for (const c of n.childFrames || []) walk(c); };
  walk((await S("Page.getFrameTree")).frameTree);
  return out;
}
async function frameOf(port) {
  const f = (await frames()).find((x) => { try { const u = new URL(x.url); return u.hostname === "127.0.0.1" && Number(u.port) === port; } catch { return false; } });
  return f || null;
}
/* Run __ap.<fn>(...args) inside the page on that port (a phone, or the stage itself). undefined if it isn't there (yet). */
async function inPage(port, fn, ...args) {
  const f = await frameOf(port);
  if (!f) return undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let ctx = worlds.get(f.id);
    if (!ctx) {
      try { ctx = (await S("Page.createIsolatedWorld", { frameId: f.id, worldName: "autoplay" })).executionContextId; } catch { return undefined; }
      worlds.set(f.id, ctx);
      const r = await S("Runtime.evaluate", { expression: `(${installHelpers.toString()})()`, contextId: ctx, returnByValue: true }).catch(() => null);
      if (!r || r.exceptionDetails) { worlds.delete(f.id); return undefined; }
    }
    try {
      const r = await S("Runtime.evaluate", { expression: `window.__ap.${fn}(...${JSON.stringify(args)})`, contextId: ctx, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) { worlds.delete(f.id); continue; } // the page changed under us (navigated): try a fresh world once
      return r.result.value;
    } catch { worlds.delete(f.id); }
  }
  return undefined;
}
const waitIn = (port, what, ms, fn, ...args) => until(() => inPage(port, fn, ...args), ms, what);
async function tap(port, who, label, sel, text) {
  doing(`${who}: tap ${label}`);
  await waitIn(port, `${label} on ${who}'s phone`, 25000, "has", sel, text);
  if (!(await inPage(port, "click", sel, text))) throw new Error(`couldn't tap ${label} on ${who}'s phone`);
  await sleep(FAST ? 500 : 900);
}
async function type(port, who, sel, text) {
  doing(`${who}: type ${/pass/i.test(sel) ? "the password" : `"${text}"`}`);
  await waitIn(port, `the field ${sel} on ${who}'s phone`, 20000, "has", sel);
  await inPage(port, "type", sel, text, FAST ? 15 : 55);
  await sleep(300);
}
/* the stage: its own Next button, and a scene key (trusted key events, sent to the stage page itself) */
async function next(label) {
  doing(`stage: Next${label ? ` (${label})` : ""}`);
  await inPage(P.stage, "click", "#b-next");
  await sleep(FAST ? 600 : 1200);
}
async function key(k) {
  doing(`stage: key ${k}`);
  await S("Runtime.evaluate", { expression: "document.activeElement && document.activeElement !== document.body && document.activeElement.blur(), 1" });
  const code = /^\d$/.test(k) ? "Digit" + k : "Key" + k.toUpperCase();
  for (const type of ["keyDown", "keyUp"]) await S("Input.dispatchKeyEvent", { type, key: k, code, text: type === "keyDown" ? k : undefined, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
  await sleep(1200);
}

/* ------------------------------------------------------------------ the show */
async function show() {
  T0.at = Date.now();
  scene("1 · Title");
  await key("1");
  await say("This is Receipts, a weekly game for the things you keep meaning to do: work out, read, help around the house. When you do something, you post a photo as proof and get points. Everyone sees the standings, they reset every Monday, and whoever finishes last does a penalty the group votes on. It's for families and friend groups who want to keep each other honest. Plans fade by Wednesday; a scoreboard and an audience keep them going.");

  await at(25);
  scene("2 · Day 1");
  await next("Day 1");
  const D = PHONE.day1, M = PHONE.mom;
  await say("This is a brand-new phone.", async () => {
    await tap(D, "Day 1", "Create account", '[data-act="fb-mode"][data-v="signup"]');
    await type(D, "Day 1", "#fb-email", day1.account.email);
    await type(D, "Day 1", "#fb-pass", family.login.password);
    await tap(D, "Day 1", "Create account (the button)", '[data-act="fb-email-submit"]');
    await waitIn(D, "the new account to land on Let's get started", 20000, "has", '[data-act="onb-mode"][data-mode="create"]');
  });
  await at(40);
  await next("Start a party");
  await say("I start a party, name it, and describe the group. It suggests tasks with points. The AI version runs on the hosted site; offline like this it uses the built-in list.", async () => {
    await tap(D, "Day 1", "Start a party", '[data-act="onb-mode"][data-mode="create"]');
    await type(D, "Day 1", "#f-party", (day1.party && day1.party.name) || family.party.name);
    await type(D, "Day 1", "#f-name", day1.account.name);
    await tap(D, "Day 1", day1.account.colorButton || "the colour", `[data-act="av-color"][data-i="${day1.account.colorIdx}"]`);
    await tap(D, "Day 1", "Continue", '[data-act="onb-continue-basics"]');
    await tap(D, "Day 1", "Suggested task list", '[data-act="onb-pick-mode"][data-mode="themed"]');
    await type(D, "Day 1", "#f-theme", day1.tasks.description);
    await tap(D, "Day 1", "Suggest tasks", '[data-act="onb-theme-generate"]');
    await tap(D, "Day 1", "Create party", '[data-act="onb-confirm-review"]');
    await tap(D, "Day 1", "Skip (the tour)", '[data-act="tut-skip"]');
  });
  await at(65);
  await say("One link brings everyone in.", async () => {
    await tap(D, "Day 1", "Invite", '[data-act="share-invite"]');
    await next("Invite");
  });
  await at(75);
  await next("Mom joins: the link goes to Mom's phone");
  await say("Mom opens the link, and she's in.", async () => {
    await tap(M, "Mom", "Join the party", '[data-act="do-join"]');
    await inPage(D, "click", '[data-act="close-modal"]');
  });
  await at(85);
  await next("Everyone's in");
  await say("Within minutes the whole family is in, and of course Grandma posts first.", async () => {
    doing("the family joins; waiting for Grandma's first post");
    await until(() => inPage(D, "text").then((t) => t && t.includes((day1.firstPost && day1.firstPost.caption || "First one in").slice(0, 12))), 40000, "Grandma's first post").catch(() => doing("(no first post yet: moving on)"));
  });

  await at(100);
  scene("3 · Five weeks later");
  await next("Five weeks later");
  const O = PHONE.ollie;
  await waitIn(O, "Ollie's phone to load", 40000, "has", '[data-act="open-create"]');
  await say("Five weeks later. Three phones: my mom, me and my grandma. It's Monday morning, and I'm third, five points behind my cousin Matthew. Pinned at the top is last week's penalty: Nick had to wash Grandma's car, and that's his video proof.");
  await at(115);
  await next("Post");
  await say("I worked out this morning. Photo, post, plus 15: I'm first. Look at Mom's and Grandma's phones: they changed the moment I posted.", async () => {
    await tap(O, "Ollie", "+ (post)", '[data-act="open-create"]');
    await tap(O, "Ollie", "Workout", `[data-act="pick-task"][data-id="${LIVE_TASK}"]`);
    if (PHOTO) {
      await S("Page.setInterceptFileChooserDialog", { enabled: true });
      photoNext = PHOTO;
      await tap(O, "Ollie", `Photo (${path.basename(PHOTO)})`, '[data-act="pick-photo"]');
      await waitIn(O, "the photo to be ready", 20000, "enabled", '[data-act="confirm-log"]');
      await S("Page.setInterceptFileChooserDialog", { enabled: false });
    }
    await type(O, "Ollie", "#log-note", "Morning workout 💪");
    await tap(O, "Ollie", "Post", '[data-act="confirm-log"]');
  });
  await say("And the family reacts. Grandma's heart, Mom's fire, and Matthew isn't happy.", async () => {
    doing("waiting for the family's reactions (about 15 s)");
    await until(() => inPage(O, "has", ".badge-n"), 30000, "the bell").catch(() => doing("(no bell yet: moving on)"));
    await sleep(FAST ? 1000 : 4000);
  });
  await at(150);
  await next("Void");
  await say("Matthew says he ran 26 miles before breakfast. The photo is a couch. As the party owner I can void it, and his 15 points are gone.", async () => {
    await tap(O, "Ollie", "Standings", '[data-act="tab"][data-tab="standings"]');
    await tap(O, "Ollie", "Posts", '[data-act="board-view"][data-v="feed"]');
    await tap(O, "Ollie", "Void (under Matthew's post)", `[data-act="toggle-void"][data-id="${FAKE}"]`);
    await sleep(FAST ? 1500 : 4000);
  });
  await at(180);
  await next("Vote");
  await say("Joe is in last place. Everyone suggested a penalty and voted privately, and mine is the last ballot. The family picked raking the leaves at Grandma's, and Joe has to post a video of it.", async () => {
    await tap(O, "Ollie", "Penalty", '[data-act="tab"][data-tab="vote"]');
    await waitIn(O, "the ballot", 20000, "has", '[data-act="approve-toggle"]', "Rake the leaves");
    if (!(await inPage(O, "has", '[data-act="approve-toggle"].picked', "Rake the leaves"))) await tap(O, "Ollie", "Rake the leaves at Grandma's", '[data-act="approve-toggle"]', "Rake the leaves");
    await tap(O, "Ollie", "Submit ballot", '[data-act="submit-ballot"]');
    await sleep(FAST ? 1500 : 5000);
  });
  await at(210);
  await next("Standings");
  await say("Over time it keeps score: weeks won, streaks, badges and seasons.", async () => {
    await tap(O, "Ollie", "Standings", '[data-act="tab"][data-tab="standings"]');
    await inPage(O, "click", '[data-act="board-view"][data-v="board"]');
    await sleep(1200); await inPage(O, "scroll", 500); await sleep(FAST ? 800 : 2500);
    await tap(O, "Ollie", "Profile", '[data-act="tab"][data-tab="you"]');
  });

  await at(245);
  scene("4 · Coming next");
  await next("Coming next");
  await say("Next: an iPhone app on the App Store with push notifications, joining by scanning a QR code, Sign in with Apple, home-screen widgets with your rank, AI suggestions on the hosted site, and letting the whole group vote to void a post. Thank you.");
}

/* ------------------------------------------------------------------ run */
let photoNext = null;
async function main() {
  log(bold(`Receipts demo: autoplay${FAST ? " (fast)" : ""}`) + dim(`  stage ${STAGE}${set ? `, port set ${set}` : ""}`));
  const health = await fetch(`http://127.0.0.1:${P.app}/__health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
  if (!health || health.app !== "receipts-demo") { log(red(`The demo isn't running on port set ${set}. Start it first: npm run demo:rehearse (or npm run demo), then run this in another terminal.`)); process.exit(1); }
  if (!PHOTO) log(yellow("  No workout photo found (demo/gullick/live/workout.jpg or ~/Desktop/receipts-workout.jpg): the post goes without one, if the app allows it."));
  if (RESET) {
    doing("resetting the demo (npm run demo:reset)");
    const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "demo", "run.mjs"), "--reset", "--ports", String(set)], { cwd: ROOT, encoding: "utf8", timeout: 180000 });
    if (r.status !== 0) { log(red("The reset failed:\n") + String((r.stdout || "") + (r.stderr || "")).split("\n").slice(-12).join("\n")); process.exit(1); }
  }
  const ws = await drivableStage();
  cdp = await Cdp.connect(ws);
  const page = await until(async () => ((await cdp.send("Target.getTargets")).targetInfos || []).find((t) => t.type === "page" && t.url.startsWith(STAGE)), 15000, "the stage page");
  SID = (await cdp.send("Target.attachToTarget", { targetId: page.targetId, flatten: true })).sessionId;
  await S("Page.enable"); await S("Runtime.enable"); await S("DOM.enable");
  await S("Target.activateTarget", { targetId: page.targetId }).catch(() => {});
  cdp.on("Runtime.executionContextDestroyed", (p) => { for (const [f, c] of worlds) if (c === p.executionContextId) worlds.delete(f); });
  cdp.on("Runtime.executionContextsCleared", () => worlds.clear());
  cdp.on("Page.fileChooserOpened", (p) => {
    if (!photoNext) return;
    const files = [photoNext]; photoNext = null;
    S("DOM.setFileInputFiles", { files, backendNodeId: p.backendNodeId }).catch((e) => doing("couldn't hand over the photo: " + e.message));
  });
  await until(() => inPage(P.stage, "has", "#b-next"), 20000, "the stage to load");
  doing("waiting for the phones to load");
  await sleep(FAST ? 3000 : 6000);
  await show();
  log("\n" + green(bold(`  Done in ${clock()}.`)) + "  To do it yourself: " + cyan("npm run demo:reset") + " in a terminal, then press 1 on the stage.");
}
process.on("SIGINT", () => { log(dim("\n  Autoplay stopped. The demo and the stage keep running.")); if (cdp) cdp.close(); process.exit(130); });
main().then(() => { if (cdp) cdp.close(); process.exit(0); }, (e) => { log(red(`\n  Autoplay stopped: ${e.message}`)); if (cdp) cdp.close(); process.exit(1); });
