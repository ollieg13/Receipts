#!/usr/bin/env node
// npm run demo:autoplay: the stage plays the whole 3-minute show by itself, and this terminal shows what to say at each
// step, like a teleprompter. For rehearsing: watch it once, then do it yourself.
//
//   npm run demo:autoplay                 the show at speaking pace (3 min 8 s, about 30 s less when nobody plays)
//   npm run demo:autoplay -- --fast       no pauses for speaking (about a minute; needs a stage server that passes it on)
//   options: --no-reset (play on the data as it is), --reset (reset even when the data is fresh; by default the stage
//            resets only when it isn't), --ports <k> (port set, default DEMO_PORT_SET or 0),
//            --stage <url> (another stage page's address), --error-wait <s> (how long to wait for the presenter when the
//            show gets stuck, default 120; 0 = give up at once)
//
// Needs the demo running (npm run demo or npm run demo:rehearse) and its stage window open. This is a thin client of
// the stage page's own player (scripts/demo/stage-player.js, contract [C]): it POSTs /__stage/play (the open stage page
// starts the show: it resets the demo first unless it is fresh, then plays every scene inside the page itself, with the
// app's own buttons), then follows GET /__stage/state's player report and prints the SAY lines as they come. Nothing
// here drives a browser: no DevTools protocol, no Chrome relaunch, the stage window stays as it is.
// It follows the page that started the show (its reports carry the page's id): another stage page's reports are ignored.
// Exit code: 0 when the show is done, 1 when it stopped or got stuck (or no stage page answered).
// Ctrl-C stops following; the show keeps playing on the stage (P pauses it there, Esc stops it).
import { portSet, portSetIndex } from "./ports.mjs";

const HELP = `Usage: npm run demo:autoplay [-- --fast] [-- --no-reset | --reset] [-- --ports <k>] [-- --stage <url>] [-- --error-wait <s>]
Plays the 5-minute show on the open stage page and prints what to say. Needs npm run demo (or demo:rehearse) running,
with its stage window open. On the stage: P pauses and carries on, Esc stops.`;

/* ------------------------------------------------------------------ options */
let set = null, FAST = false, RESET = null, STAGE = null, ERROR_WAIT = 120; // RESET null: the stage's own choice (reset unless fresh)
const argv = process.argv.slice(2);
try {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fast") FAST = true;
    else if (a === "--no-reset") RESET = false;
    else if (a === "--reset") RESET = true;
    else if (a === "--ports") set = portSetIndex(argv[++i]);
    else if (a === "--stage") STAGE = String(argv[++i] || "");
    else if (a === "--error-wait") { ERROR_WAIT = Number(argv[++i]); if (!Number.isFinite(ERROR_WAIT) || ERROR_WAIT < 0) throw new Error("--error-wait needs a number of seconds"); }
    else if (a === "-h" || a === "--help") { console.log(HELP); process.exit(0); }
    else throw new Error(`Unknown option ${a}`);
  }
} catch (e) { console.error(`${e.message}\n${HELP}`); process.exit(2); }
if (set === null) set = portSetIndex();
if (!STAGE) STAGE = `http://127.0.0.1:${portSet(set).stage}/`;
let BASE;
try { BASE = new URL(STAGE); } catch { console.error(`--stage: not an address: ${STAGE}`); process.exit(2); }
const url = (p) => new URL(p, BASE).href;

/* ------------------------------------------------------------------ printing (the same look as before) */
const TTY = process.stdout.isTTY;
const paint = (c) => (s) => (TTY ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const bold = paint("1"), dim = paint("2"), green = paint("32"), yellow = paint("33"), cyan = paint("36"), red = paint("31");
const log = (m) => console.log(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = (ms) => { const s = Math.max(0, Math.round((Number(ms) || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const wrap = (s, w = 78) => String(s).split(" ").reduce((lines, word) => { const l = lines[lines.length - 1]; if ((l + " " + word).trim().length > w) lines.push(word); else lines[lines.length - 1] = (l + " " + word).trim(); return lines; }, [""]);
function scene(title) { log("\n" + bold(cyan(`━━ ${title} `.padEnd(80, "━")))); }
function sayLine(ms, words) { log(`\n  ${dim(clock(ms))}  ${bold("SAY")}  ` + wrap(`"${words}"`).map((l, i) => (i ? "             " : "") + green(l)).join("\n")); }
const doing = (m) => log(`         ${dim("→ " + m)}`);

/* ------------------------------------------------------------------ the stage server */
async function getJson(p, ms = 4000) {
  const r = await fetch(url(p), { cache: "no-store", signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${p}`);
  return r.json();
}
async function postJson(p, body, ms = 5000) {
  const r = await fetch(url(p), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, json: j };
}

async function main() {
  log(bold(`Receipts demo: autoplay${FAST ? " (fast)" : ""}`) + dim(`  stage ${BASE.href}${set ? `, port set ${set}` : ""}`));
  const health = await getJson("/__health", 2500).catch(() => null);
  if (!health || health.app !== "receipts-stage") {
    log(red(`The demo's stage isn't answering at ${BASE.href}. Start the demo first: npm run demo:rehearse (or npm run demo), then run this in another terminal.`));
    return 1;
  }
  const player = await fetch(url("/__stage/player.js"), { method: "HEAD", signal: AbortSignal.timeout(2500) }).catch(() => null);
  let st = await getJson("/__stage/state").catch(() => null);
  if (!player || !player.ok || !st || !st.play) {
    log(red("This demo was started before the stage could play the show by itself. Stop it (Ctrl-C in its terminal) and run npm run demo again."));
    return 1;
  }
  let cfg = await getJson("/__stage.json").catch(() => null);
  const sceneName = (key) => {
    const list = (cfg && cfg.scenes) || [];
    const i = list.findIndex((s) => s.key === key);
    return i < 0 ? String(key || "") : `${i + 1} · ${list[i].name}`;
  };
  const before = st.player && st.player.at ? st.player.at : 0;
  if (!st.player || Date.now() - (st.player.at || 0) > 15000)
    doing(yellow("no stage page has reported for a while: is the stage window open? (" + BASE.href + ")"));

  // Play: the open stage page starts its player when it sees play.requested go up (its next poll, within a second)
  const opts = { fast: FAST, ...(RESET === null ? {} : { reset: RESET }) };
  let r = await postJson("/__stage/play", opts).catch((e) => ({ status: 0, json: { error: e.message } }));
  if (r.status !== 200) { log(red(`The stage refused to play: ${(r.json && r.json.error) || "HTTP " + r.status}`)); return 1; }
  if ((FAST || RESET !== null) && !(r.json && r.json.play && ("fast" in r.json.play || "reset" in r.json.play)))
    doing(dim(`(this stage server doesn't pass ${[FAST && "--fast", RESET === false && "--no-reset", RESET === true && "--reset"].filter(Boolean).join(" or ")} on: the show plays as usual)`));
  doing(RESET === false ? "the stage is starting the show on the data as it is" : RESET ? "the stage is resetting the demo, then starting the show" : "the stage is starting the show (it resets the demo first unless it is fresh)");

  let started = false, lastStep = null, lastScene = null, lastLabel = null, lastState = null, errorSince = 0, staleSince = 0, errors = 0;
  let page = null, otherSaid = false, mineAt = 0; // the page that plays (its id from its first report); another page's reports are skipped
  const t0 = Date.now();
  let replayed = false;
  for (;;) {
    await sleep(400);
    st = await getJson("/__stage/state").catch(() => null);
    if (!st) { if (!staleSince) { staleSince = Date.now(); doing(yellow("the demo server isn't answering…")); } if (Date.now() - staleSince > 60000) { log(red("\n  The demo server stopped answering.")); return 1; } continue; }
    const p = st.player || null;
    const fresh = p && p.at && p.at > before;
    if (!started) {
      if (fresh && ["resetting", "playing", "paused", "error"].includes(p.state)) { started = true; page = p.page || null; }
      else if (Date.now() - t0 > 8000 && !replayed) { replayed = true; await postJson("/__stage/play", opts).catch(() => null); }
      else if (Date.now() - t0 > 20000) { log(red(`\n  No stage page started the show. Is the stage window open (${BASE.href})? Then run this again.`)); return 1; }
      if (!started) continue;
    }
    if (page && p.page && p.page !== page) { // a second stage page (an old tab) reported last: not the one that plays
      if (!otherSaid) { otherSaid = true; doing(dim("(another stage page is open too; following the one that plays)")); }
      if (Date.now() - mineAt > 60000) { log(red("\n  The stage page that played stopped reporting.")); return 1; }
      continue;
    }
    mineAt = Date.now();
    // a page that stopped reporting (closed, or its tab went to sleep): it reports every 2 s while it plays
    if (p.at && Date.now() - p.at > 15000 && ["resetting", "playing"].includes(p.state)) {
      if (!staleSince) { staleSince = Date.now(); doing(yellow("the stage page stopped reporting (closed?)")); }
      if (Date.now() - staleSince > 60000) { log(red("\n  The stage page stopped reporting.")); return 1; }
    } else staleSince = 0;

    if (p.state !== lastState) {
      if (p.state === "resetting" && lastState !== "resetting") doing("resetting the demo and waiting for the phones");
      if (p.state === "paused") doing(yellow("paused on the stage (P carries on)"));
      if (p.state === "playing" && (lastState === "paused" || lastState === "error")) doing("playing again");
      if (p.state === "error" && p.label !== "autoplay stopped") {
        errors++; errorSince = Date.now();
        log("\n  " + red(bold("Stuck: ") + (p.error || "something went wrong")));
        log("  " + dim(`Do that step by hand on the stage, then press P there to carry on (Esc stops).${ERROR_WAIT ? ` Waiting up to ${ERROR_WAIT} s.` : ""}`));
      }
    }
    if (p.step != null && p.step !== lastStep && p.state !== "resetting") {
      if (p.scene !== lastScene) { scene(sceneName(p.scene)); lastScene = p.scene; }
      if (p.say) sayLine(p.elapsedMs, p.say);
      lastStep = p.step;
    }
    if (p.label && p.label !== lastLabel && p.state !== "error") { if (p.state !== "done" && p.state !== "idle") doing(p.label); lastLabel = p.label; }
    lastState = p.state;

    if (p.state === "done") {
      log("\n" + (errors ? yellow(bold(`  Done in ${clock(p.elapsedMs)}, with ${errors} step${errors === 1 ? "" : "s"} done by hand.`)) : green(bold(`  Done in ${clock(p.elapsedMs)}.`))) +
        "  To do it yourself: " + cyan("npm run demo:reset") + " in a terminal, then press 1 on the stage.");
      return errors ? 1 : 0;
    }
    if (p.state === "idle") { log("\n" + yellow("  The show was stopped on the stage.")); return 1; }
    if (p.state === "error") {
      // a run that can't go on (the reset failed, the demo was reset under it) says so in its label: P on the stage then
      // starts a new run, which this terminal doesn't follow
      if (p.label === "autoplay stopped") { log(red(`\n  Autoplay stopped: ${p.error || "it couldn't go on"}.`)); return 1; }
      if (Date.now() - errorSince > ERROR_WAIT * 1000) { log(red(`\n  Autoplay gave up waiting: ${p.error || "stuck"}.`)); return 1; }
    }
  }
}

process.on("SIGINT", () => { log(dim("\n  Stopped following. The show keeps playing on the stage (P pauses it, Esc stops it).")); process.exit(130); });
main().then((code) => process.exit(code), (e) => { log(red(`\n  Autoplay: ${(e && e.message) || e}`)); process.exit(1); });
