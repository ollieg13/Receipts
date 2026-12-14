// The stage's lobby and show effects, without a browser and without ports: scripts/demo/stage-fx.js (contract [D]),
// scripts/demo/stage-fx.css and the lobby/keys parts of scripts/demo/stage.html.
//
//   node tests/demo-fx.test.mjs
//
// What it checks: the files are where the stage server serves them from and work offline (no CDN, no remote font or
// image); the lobby markup has every element the script reads; the keys (P, L, S, Esc, Enter) and the help; the script
// boots in a bare page without throwing, starts no animation frame of its own, and exposes window.StageFX; its pure
// helpers: subtitles in short lines that keep every word of every SAY line of the show, the live feed's "only new
// events" rule, and the moments' text read from scripts/demo/live.mjs's event lines. The look itself is checked by eye
// (demo/.logs/v3/fx-harness: headless Chrome screenshots), not here.
import path from "node:path";
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";
import { ROOT } from "../scripts/demo/ports.mjs";
import { STAGE_FILES } from "../scripts/demo/stage.mjs";

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 6).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const FX = path.join(ROOT, "scripts/demo/stage-fx.js"), CSS = path.join(ROOT, "scripts/demo/stage-fx.css");
const HTML = path.join(ROOT, "scripts/demo/stage.html"), PLAYER = path.join(ROOT, "scripts/demo/stage-player.js");
const fxSrc = readFileSync(FX, "utf8"), cssSrc = readFileSync(CSS, "utf8"), html = readFileSync(HTML, "utf8");

/* a bare page: enough DOM for the script to load (document.body is null, so its start() waits for DOMContentLoaded) */
function bareWindow({ reduced = false } = {}) {
  const counts = { raf: 0, listeners: [] };
  const el = (tag) => {
    const e = {
      tagName: String(tag).toUpperCase(), className: "", id: "", hidden: false, textContent: "", innerHTML: "", children: [], dataset: {},
      style: { setProperty() {}, getPropertyValue() { return ""; }, removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      appendChild(c) { this.children.push(c); return c; }, append() {}, remove() {}, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
      addEventListener() {}, removeEventListener() {}, querySelector() { return el("div"); }, querySelectorAll() { return []; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
      animate() { return { finished: Promise.resolve(), cancel() {}, pause() {}, play() {} }; }, getContext() { return null; },
      offsetWidth: 0, offsetHeight: 0, firstElementChild: null, firstChild: null,
    };
    return e;
  };
  const document = {
    body: null, hidden: false, readyState: "loading", documentElement: el("html"),
    createElement: el, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type) { counts.listeners.push("document:" + type); }, removeEventListener() {}, getAnimations() { return []; },
  };
  const store = new Map();
  const win = {
    document, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, console,
    performance: { now: () => Date.now() }, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Math, JSON, Date, Map, Set, WeakMap,
    sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    matchMedia: (q) => ({ matches: reduced && /reduce/.test(q), addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => { counts.raf++; return counts.raf; }, cancelAnimationFrame() {},
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener(type) { counts.listeners.push("window:" + type); }, removeEventListener() {}, dispatchEvent() { return true; },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    fetch: () => Promise.reject(new Error("no network in this test")),
  };
  win.window = win; win.self = win; win.globalThis = win;
  return { win, counts };
}
function loadFx(opts) {
  const { win, counts } = bareWindow(opts);
  vm.runInNewContext(fxSrc, win, { filename: FX });
  return { fx: win.StageFX, win, counts };
}

/* the show's SAY lines: the player's script (StagePlayer.script), loaded the same way */
function showLines() {
  const { win } = bareWindow();
  win.Stage = null;
  vm.runInNewContext(readFileSync(PLAYER, "utf8"), win, { filename: PLAYER });
  const script = (win.StagePlayer && win.StagePlayer.script) || [];
  return script.map((s) => String(s.say || "")).filter(Boolean);
}

console.log("scripts/demo/stage-fx.js, stage-fx.css and the lobby in stage.html");

await check("the stage server serves the effects from scripts/demo/stage-fx.js and stage-fx.css; stage.html loads both before the player", () => {
  assert(STAGE_FILES.fx && path.resolve(STAGE_FILES.fx) === FX, "STAGE_FILES.fx = " + STAGE_FILES.fx);
  assert(STAGE_FILES.fxCss && path.resolve(STAGE_FILES.fxCss) === CSS, "STAGE_FILES.fxCss = " + STAGE_FILES.fxCss);
  assert(existsSync(FX) && existsSync(CSS), "the files exist");
  const css = html.indexOf('href="/__stage/fx.css"'), js = html.indexOf('src="/__stage/fx.js"'), pl = html.indexOf('src="/__stage/player.js"');
  assert(css > 0 && js > 0 && pl > 0, "stage.html links /__stage/fx.css, /__stage/fx.js and /__stage/player.js");
  assert(js < pl, "fx.js before player.js (the lobby is there when the player starts)");
});

await check("offline: no CDN, remote font, image or import in the effects (the demo runs without the internet)", () => {
  const remote = (src) => (src.match(/https?:\/\/[^\s"')]+/g) || []).filter((u) => !/^http:\/\/www\.w3\.org\//.test(u));
  eq(remote(fxSrc), [], "URLs in stage-fx.js");
  eq(remote(cssSrc), [], "URLs in stage-fx.css");
  assert(!/@import/.test(cssSrc), "no @import in stage-fx.css");
  assert(!/\bimport\s*\(|\brequire\s*\(/.test(fxSrc), "no module loading in stage-fx.js");
});

await check("the overlays never take a click, motion respects prefers-reduced-motion, and fx.js can tell its CSS loaded", () => {
  assert(/\.fx-layer,\s*\.fx-top,\s*\.fx-under\s*\{[^}]*pointer-events:\s*none/.test(cssSrc), "the effect layers have pointer-events: none");
  assert(/\.fx-confetti\s*\{[^}]*pointer-events:\s*none/.test(cssSrc), "the confetti canvas has pointer-events: none");
  assert(/@media \(prefers-reduced-motion: reduce\)/.test(cssSrc), "a prefers-reduced-motion block");
  for (const sel of [".lb-blob", ".lb-floaters span", ".lb-play .lb-ring", ".lb-live i", "#fx-subs .wave i"]) assert(cssSrc.split("prefers-reduced-motion: reduce")[1].includes(sel), "reduced motion stops " + sel);
  assert(/--fx-loaded:\s*1/.test(cssSrc) && /--fx-loaded/.test(fxSrc), "the --fx-loaded marker");
  assert(/#fx-subs\s*\{[^}]*\}/.test(cssSrc) && /#fx-prog\s*\{[^}]*pointer-events:\s*none/.test(cssSrc), "the subtitle and progress bars");
  const line = /#fx-subs \.line \{ font: 600 calc\(var\(--u\) \* (\d+)px\)[^;]*;[^}]*color: rgb\(244 246 249 \/ ([\d.]+)\)/.exec(cssSrc);
  assert(line && Number(line[1]) >= 38 && Number(line[2]) >= 0.65, "subtitles big and bright enough for the back of a room: " + (line && line.slice(1)));
  const qr = /\.lb-qr-card img \{ display: block; width: calc\(var\(--u\) \* (\d+)px\)/.exec(cssSrc);
  assert(qr && Number(qr[1]) >= 400, "the lobby's QR code is at least 400u");
});

await check("the lobby markup has every element stage-fx.js reads (ids unique, the QR card hidden until its image loads)", () => {
  assert(/<div id="lobby" hidden/.test(html), "#lobby starts hidden (fx.js shows it once its CSS is there)");
  const ids = [...new Set((fxSrc.match(/\$\("(lb-[a-z-]+)"\)/g) || []).map((m) => m.slice(3, -2)))];
  assert(ids.length >= 12, "fx.js reads the lobby's elements by id (" + ids.length + ")");
  for (const id of ids) {
    const n = (html.match(new RegExp('id="' + id + '"', "g")) || []).length;
    assert(n === 1, "#" + id + " is in stage.html once (found " + n + ")");
  }
  assert(/<aside[^>]*id="lb-qr"[^>]*hidden/.test(html), "#lb-qr (the QR card) starts hidden");
  assert(/Scan to follow along live/.test(html), "the QR card's title");
  assert(/<button[^>]*id="lb-play"/.test(html) && /<button[^>]*id="lb-self"/.test(html) && /id="lb-reset"/.test(html), "Play, Present it yourself, Reset demo");
  assert(/\/__stage\/qr\.svg/.test(fxSrc) && /\/__stage\/reset/.test(fxSrc), "the QR image and the reset come from the stage server");
});

await check("keys: P play/pause, L lobby, S subtitles, Esc stops the autoplay (help and zoom first), Enter plays from the lobby; the help lists them", () => {
  const hk = html.slice(html.indexOf("function hotkey("), html.indexOf("function hotkey(") + 4000);
  assert(/case "p": case "P":[^\n]*playPause\(\)/.test(hk), "P = playPause()");
  assert(/case "l": case "L":[^\n]*lobby\.toggle\(\)/.test(hk), "L = the lobby");
  assert(/case "s": case "S":[^\n]*subtitles\.toggle\(\)/.test(hk), "S = subtitles");
  const esc = hk.slice(hk.indexOf('k === "Escape"'), hk.indexOf('k === "Escape"') + 600);
  assert(esc.indexOf("setHelp(false)") < esc.indexOf("toggleZoom") && esc.indexOf("toggleZoom") < esc.indexOf(".stop()"), "Esc: help, then zoom, then the autoplay");
  assert(/"error"\]\.includes\(playerState\(\)\)/.test(esc), "Esc also ends a stuck autoplay");
  assert(/k === "Enter" && lobbyUp\(\)/.test(hk), "Enter in the lobby plays");
  assert(/playerState\(\) === "playing"[^\n]*\n[\s\S]{0,200}pause\(\)/.test(hk), "a navigation key while the autoplay plays pauses it");
  const help = html.slice(html.indexOf("function helpHtml("), html.indexOf("function helpHtml(") + 6000);
  const table = help.slice(help.indexOf("Lobby and autoplay"), help.indexOf("Lobby and autoplay") + 1500);
  assert(help.includes("Lobby and autoplay"), "the help's Lobby and autoplay table");
  for (const key of ["P", "Esc", "L", "S", "Enter"]) assert(table.includes('k("' + key + '")'), "the help lists " + key);
});

await check("the keys and the lobby after the reviews: P asks before a reset outside the lobby, → carries a stuck autoplay on, the lobby only presents from the start", () => {
  const pp = html.slice(html.indexOf("function playPause("), html.indexOf("function playPause(") + 1600);
  assert(/!lobbyUp\(\) && !playerBusy\(\)/.test(pp) && /PLAY_CONFIRM_MS/.test(pp) && /lastServer && lastServer\.fresh === true/.test(pp), "a first P outside the lobby only asks (the reset)");
  const hk = html.slice(html.indexOf("function hotkey("), html.indexOf("function hotkey(") + 4000);
  assert(/fwd && playerState\(\) === "error" && playerBusy\(\)[\s\S]{0,240}resume\(\)/.test(hk), "→ / PageDown while stuck: resume");
  assert(hk.indexOf('playerState() === "error" && playerBusy()') < hk.indexOf('(playerState() === "playing" || playerState() === "resetting")'), "before the pause branch");
  assert(/if \(digit\) \{[^\n]*\n\s*fxApi\(\)\.lobby\.hide\(\{\}\)/.test(hk), "a digit in the lobby: that scene, the lobby just closes");
  assert(/if \(opts\.present && lobby\.atStart\)/.test(fxSrc), "hide({present}) goes to the title only from the opening lobby");
  assert(/click\("b-prev", \(\) => hotkey\("ArrowLeft", null\)\); click\("b-next", \(\) => hotkey\("ArrowRight", null\)\)/.test(html), "the bar's Back / Next act as the keys");
  assert(/c === "play"\) hotkey\("P", null\)/.test(html), "Ctrl+Shift+P from a phone (the bridge's \"play\") is P");
  assert(/emit\("stage:day1-reset"/.test(html) && /"stage:day1-reset", \(\) => \{ trayReset\(\)/.test(fxSrc), "Shift+R in Day 1 empties the tray");
  assert(/feed\.queue\.length = 0/.test(fxSrc), "a reset drops queued moments");
  assert(/AbortSignal\.timeout\(150000\)/.test(fxSrc.slice(fxSrc.indexOf("async function resetDemo("))), "the lobby's reset waits longer than the server's 120 s child");
  assert(/<div class="lb-qr-wait" id="lb-qr-wait"/.test(html) && /\.lb-qr\.stale \.lb-qr-card/.test(cssSrc) && /lobby\.fresh === false && lobby\.atStart/.test(fxSrc), "not fresh in the opening lobby: Reset first instead of the code");
  assert(/body\.fx-lobby #toast/.test(html) && /#toast \{ position: fixed; left: calc\(var\(--u\) \* 44px\); bottom:/.test(html), "toasts bottom left (top in the lobby), off the scene title");
  assert(/#help \.cols \{ display: grid; grid-template-columns: 1fr 1fr/.test(html) && /@media \(max-height: 820px\)/.test(html), "the help in two columns, compact on a 768 px screen");
});
await check("stage-fx.js boots in a bare page: window.StageFX with lobby, subtitles, moment and util; no animation frame until something moves", () => {
  const { fx, counts } = loadFx();
  assert(fx && typeof fx === "object", "window.StageFX");
  for (const f of ["show", "hide", "toggle"]) assert(typeof fx.lobby[f] === "function", "StageFX.lobby." + f);
  assert(typeof fx.subtitles.toggle === "function" && typeof fx.moment === "function", "subtitles.toggle and moment");
  assert(fx.lobby.visible === false, "the lobby isn't up before the page is");
  eq(counts.raf, 0, "requestAnimationFrame calls at load");
  assert(counts.listeners.includes("document:DOMContentLoaded"), "it waits for the page");
  const again = loadFx({ reduced: true });
  assert(again.fx && again.counts.raf === 0, "the same with prefers-reduced-motion");
});

const { fx } = loadFx();
const U = fx.util;

await check("subtitles: every SAY line of the show in lines of at most ~66 characters, every word kept in order, split at sentences first", () => {
  const lines = showLines();
  assert(lines.length >= 10, "the player's script has the show's SAY lines (" + lines.length + ")");
  let n = 0, longest = 0;
  for (const say of lines) {
    const chunks = U.chunkify(say);
    eq(chunks.flat().join(" "), say.trim().split(/\s+/).join(" "), "words of " + JSON.stringify(say.slice(0, 40)));
    for (const c of chunks) {
      const t = c.join(" ");
      longest = Math.max(longest, t.length);
      assert(t.length <= 66, "a subtitle line is short enough: " + JSON.stringify(t));
    }
    // a sentence end inside a line only when that line is short (two short sentences may share one)
    for (const c of chunks) for (let i = 0; i < c.length - 1; i++) if (/[.!?]["”’)]*$/.test(c[i])) assert(c.join(" ").length <= 66, "sentence end inside " + JSON.stringify(c.join(" ")));
    n += chunks.length;
  }
  console.log("       " + lines.length + " SAY lines -> " + n + " subtitle lines, the longest " + longest + " characters");
  eq(U.chunkify(""), [], "nothing for an empty line");
  eq(U.chunkify("Thank you.").map((c) => c.join(" ")), ["Thank you."], "one short line stays one");
});

await check("the live feed: what is there on the first look is history, newer ids play once and in order, a new server boot starts over", () => {
  const f = { seen: -1, boot: null };
  const st = (ids, boot = 1) => ({ boot, events: ids.map((id) => ({ id, kind: "react" })) });
  eq(U.feedPick(f, st([1, 2, 3])), [], "first look: history");
  eq(f.seen, 3);
  eq(U.feedPick(f, st([1, 2, 3])).map((e) => e.id), [], "nothing new");
  eq(U.feedPick(f, st([5, 4, 3, 2])).map((e) => e.id), [4, 5], "newer ids, in order");
  eq(U.feedPick(f, st([4, 5])).map((e) => e.id), [], "each plays once");
  eq(U.feedPick(f, st([1, 2], 2)), [], "a restarted server (new boot): what it has is history");
  eq(U.feedPick(f, st([1, 2, 3], 2)).map((e) => e.id), [3], "then its new ones play");
  const old = { seen: -1, boot: null };
  U.feedPick(old, { events: [{ id: 7 }] });
  eq(U.feedPick(old, { events: [{ id: 1 }, { id: 2 }] }).map((e) => e.id), [1, 2], "no boot and ids went backwards: the feed started over");
  eq(U.feedPick({ seen: 0, boot: null }, { events: [{ id: "x" }, null, { id: 2 }] }).map((e) => e.id), [2], "events without an id are skipped");
  eq(U.feedPick({ seen: 0, boot: null }, {}), [], "a state without events");
});

await check("the moments read scripts/demo/live.mjs's event lines (and fall back to the script's values)", () => {
  const live = readFileSync(path.join(ROOT, "scripts/demo/live.mjs"), "utf8");
  assert(/posted \$\{task\.name\} \(\+\$\{pts\}\)/.test(live), "live.mjs still writes \"<who> posted <task> (+<pts>)\"");
  assert(/voided \$\{fake \? `\$\{firstName\(nameIn\(G\.code, fake\.memberId\)\)\}'s fake post`/.test(live), "live.mjs still writes \"<who> voided <name>'s fake post\"");
  assert(/text: `\$\{firstName\(v\.targetName[^`]*\}: \$\{v\.winner \? v\.winner\.text : "decided"\}`/.test(live), "live.mjs still writes \"<loser>: <penalty>\"");
  eq(U.parseMoment("post", { text: "Ollie posted Workout (+15)" }), { pts: "15", rank: null }, "no rank in the text: scoreMoment adds #1 for the first +15 only");
  eq(U.parseMoment("post", { text: "Ollie posted Run (+20)", rank: "#2" }), { pts: "20", rank: "2" });
  eq(U.parseMoment("void", { text: "Ollie voided Matthew's fake post" }), { name: "Matthew", pts: "15" });
  eq(U.parseMoment("void", { text: "Ollie voided Nick's fake post" }), { name: "Nick", pts: "" }, "another name: no made-up points");
  eq(U.parseMoment("void", { text: "Ollie voided the fake post" }), { name: "", pts: "" }, "nothing to say: the stamp says VOID alone");
  assert(/scoreMoment\(e, !feed\.scored\); feed\.scored = true/.test(fxSrc) && /feed\.scored = false/.test(fxSrc), "the #1 badge only for Ollie's first post since the reset");
  eq(U.parseMoment("vote", { text: "Joe: Rake the leaves at Grandma's" }), { name: "Joe", penalty: "Rake the leaves at Grandma's" });
  eq(U.parseMoment("vote", {}), { name: "Joe", penalty: "Rake the leaves at Grandma's" });
  eq(U.parseMoment("vote", { text: "Wash the car" }), { name: "", penalty: "Wash the car" });
});

await check("people: the family's names and the app's avatar colours; anyone else gets a steady colour and an initial", () => {
  const members = JSON.parse(readFileSync(STAGE_FILES.family, "utf8")).members;
  const app = readFileSync(path.join(ROOT, "podium-or-penalty.html"), "utf8");
  const AV = JSON.parse(/const AV_COLORS = (\[[^\]]*\])/.exec(app)[1]);
  assert(Array.isArray(members) && members.length === 13, "family.json has the 13 members");
  for (const m of members) {
    const p = U.person(m.key);
    eq([p.name, p.initial, p.color], [m.name, m.name[0].toUpperCase(), AV[((m.avatarColor % AV.length) + AV.length) % AV.length]], m.key);
  }
  const a = U.person(null, "Auntie Jo"), b = U.person(null, "Auntie Jo");
  eq([a.name, a.initial, a.color === b.color], ["Auntie Jo", "A", true]);
  eq(U.fmt(280000), "4:40");
  eq(U.fmt(-5), "0:00");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
