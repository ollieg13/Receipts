// The stage for the live demo: one page (scripts/demo/stage.html) that shows several live phones side by side.
//
// Each phone is an <iframe> of the real app on its OWN origin (another port of 127.0.0.1, served by run.mjs's
// createDemoServer from the same demo/.site), so every phone has its own Firebase sign-in and localStorage, and they all
// talk to the same local emulators. This server only serves the stage page and what it needs:
//
//   GET  /                the stage page (scripts/demo/stage.html, read on every request so edits show on Cmd-R)
//   GET  /__stage.json    the show: phones [{key, member, label, sub, origin, startUrl, port}], scenes and beats, title and
//                         coming-next copy (demo/gullick/stage.json), the Day-1 invite settings (demo/gullick/day1.json)
//   GET  /__stage/state   polled by the page every second (server.lastPollAt: when a page last asked, so run.mjs doesn't
//                         open a second stage window; server.lastCurrentPollAt: when a page of STAGE_PAGE_VERSION or newer
//                         asked, ?page=N):
//                           generation, boot   a change of either = the demo was reset: every phone reloads its start address
//                           day1               {code} of the Day-1 party, or null
//                           clockOffset        ms the app's clock runs ahead (--rehearse)
//                           beat               the last {scene, beat, at} the page reported
//                           phone              {audienceUrl: string|null, audience: n}  the phone gateway's AUDIENCE link (the
//                                              lobby's "Scan to follow along live" QR) and how many audience devices are in;
//                                              audienceUrl is null when the gateway is off
//                           events             the live event feed, last 60, ascending id (createEventFeed below):
//                                              [{id, at, kind, member, who, emoji, text, party, target, scene, quote?}]
//                                              id: integer, increasing for the life of the server process; at: ms epoch
//                                              (real clock); kind: "join" | "post" | "react" | "comment" | "void" | "vote" |
//                                              "party" | "other"; member: family key of who did it ("grandma"), or null;
//                                              who: display name ("Grandma"); emoji: the reaction emoji or null; text: one
//                                              human line ("Grandma ❤️ Ollie's Workout", "Mom: \"Strong start\""); party:
//                                              party code; target: post id or null; scene: "day1" (the Day-1 party) or
//                                              "later" (the family party); quote: a comment's own words (comments only).
//                                              The presenter's own actions seen by the family bot are events too:
//                                              {kind:"post", member:"ollie"}, {kind:"void", member:"ollie", target:<post>},
//                                              {kind:"vote", member:"ollie"|null, text:"Joe: Rake the leaves at Grandma's"},
//                                              {kind:"party", member:"ollie", scene:"day1"}, {kind:"join", member:"mom",
//                                              scene:"day1"}. Cleared on a reset (generation bump).
//                           fresh              true right after a seed/reset until the presenter changes something (a Day-1
//                                              account or party, an Ollie post, the void, Ollie's ballot); false while
//                                              resetting or once something changed; null when it can't tell (no family
//                                              bot: getFresh() said null). Play resets unless it is true; the lobby hides
//                                              its QR code only when it is false
//                           play               {requested: n, fast, reset}  requested: bumped by POST /__stage/play (npm run
//                                              demo:autoplay); fast (bool) and reset (true/false, or null: the player's own
//                                              choice, reset unless fresh) from that POST's optional JSON body
//                           player             the last report the page POSTed to /__stage/player, or null
//   GET  /__stage/qr.svg       QR code (SVG) of phone.audienceUrl; 404 when there is none
//   GET  /__stage/live-photo   the workout photo for the live post (demo/gullick/live/workout.*, else the copy on the Desktop),
//                              with its Content-Type; 404 when there is none
//   GET  /__stage/player.js    scripts/demo/stage-player.js  (these three: read on every request, no-store, 404 until the
//   GET  /__stage/fx.js        scripts/demo/stage-fx.js       file exists)
//   GET  /__stage/fx.css       scripts/demo/stage-fx.css
//   GET  /__stage/ad.js        scripts/demo/stage-ad.js (the ad layer: music, voiceover, taglines; read on every request)
//   GET  /__stage/ad/<file>    demo/.ad/<file>: ad.json and the .m4a audio npm run demo:ad rendered; 404 until then
//   POST /__stage/reload  bumps the generation (run.mjs --reset calls it): every phone on the stage restarts
//   POST /__stage/beat    the page says which beat is showing ({scene, beat}); handed to onBeat() if one was given
//   POST /__stage/day1-reset  Shift+R in a scene with the Day-1 phone: onDay1Reset() frees the Day-1 email (run.mjs)
//   POST /__stage/play    (npm run demo:autoplay) bumps play.requested: the open stage page starts its player. Optional JSON
//                         body {fast, reset} (autoplay --fast / --no-reset), passed on as play.fast / play.reset
//   POST /__stage/player  (the stage page) JSON {state: "idle"|"resetting"|"playing"|"paused"|"done"|"error", step, total,
//                         scene, beat, say, label, elapsedMs, error, page} -> stored as state.player (plus at: server ms);
//                         page: the reporting page's id. A report of a page with nothing on doesn't replace another
//                         page's run that reported in the last 15 s (keepReport)
//   POST /__stage/reset   (the stage page, before Play) the same full reset as "npm run demo:reset": onReset() (run.mjs runs
//                         exactly that command); answers when it is done: {ok, generation, ms} or {ok: false, error}
//                         (the POSTs: only from the stage page itself or a script on this Mac, never another web page)
//   GET  /__health        {app: "receipts-stage", ok: true}
// Every route answers only this Mac's own names (127.0.0.1, localhost, [::1]): a rebound host name gets 421.
//
// Usage (run.mjs does this):
//   import { createStageServer } from "./stage.mjs";
//   const s = createStageServer({ ports, familyFile, stageFile, day1File, getState, getPhone, getEvents, getFresh, livePhoto, onReset });
//   s.listen(ports.stage, "127.0.0.1");
// getState() (may be async) returns {generation, day1Code, clockOffset}; without one the state is {0, null, 0}.
// getPhone() -> {audienceUrl, audience}; getEvents() -> the feed's list; getFresh() -> boolean or null; livePhoto() -> a file path or
// null; onReset() -> {ok, ...}. Each may be async; each is optional (no phone, no events, not fresh, no photo, 501).
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
export const STAGE_FILES = {
  html: path.join(HERE, "stage.html"),
  start: path.join(HERE, "start.html"),
  stage: path.join(ROOT, "demo", "gullick", "stage.json"),
  family: path.join(ROOT, "demo", "gullick", "family.json"),
  day1: path.join(ROOT, "demo", "gullick", "day1.json"),
  // the self-playing show and its effects (other files of the stage page; served as they are, 404 until they exist)
  player: path.join(HERE, "stage-player.js"),
  fx: path.join(HERE, "stage-fx.js"),
  fxCss: path.join(HERE, "stage-fx.css"),
  ad: path.join(HERE, "stage-ad.js"),           // the ad layer: music, voiceover, taglines (npm run demo:ad renders its audio)
  adDir: path.join(ROOT, "demo", ".ad"),        // what npm run demo:ad wrote: ad.json and the .m4a files
};
/* GET /__stage/<name> -> [file key, Content-Type] */
const STATIC = {
  "/__stage/player.js": ["player", "text/javascript; charset=utf-8"],
  "/__stage/fx.js": ["fx", "text/javascript; charset=utf-8"],
  "/__stage/fx.css": ["fxCss", "text/css; charset=utf-8"],
  "/__stage/ad.js": ["ad", "text/javascript; charset=utf-8"],
};
const AD_TYPES = { ".m4a": "audio/mp4", ".json": "application/json; charset=utf-8" };
const PHOTO_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".heif": "image/heif" };
const PHOTO_MAX = 30 * 1024 * 1024;
export const EVENT_KINDS = ["join", "post", "react", "comment", "void", "vote", "party", "other"];
export const PLAYER_STATES = ["idle", "resetting", "playing", "paused", "done", "error"];
export const STAGE_HOST = "127.0.0.1";
/* stage.html's PAGE_VERSION: the page sends it with every poll (?page=N). run.mjs reuses an open stage window only when it
   is this version or newer (server.lastCurrentPollAt); an older page (no lobby, no Play) gets a new window next to it. */
export const STAGE_PAGE_VERSION = 3;
export const BRIDGE_SOURCE = "receipts-demo-bridge"; // what scripts/demo/demo-bridge.js puts in every message
const DEVICE = { width: 390, height: 844 };

const readJson = (file, what) => {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw new Error(`Can't read ${what} (${file}): ${e.code || e.message}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} (${file}) isn't valid JSON: ${e.message}`); }
};
const safeRead = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };

/* "app" -> ports.app, "phones.1" -> ports.phones[1]; a plain number is used as it is. */
export function resolvePort(ports, ref) {
  if (typeof ref === "number" && Number.isInteger(ref)) return ref;
  const m = /^(app|stage|upload)$|^phones\.(\d)$/.exec(String(ref || ""));
  if (!m) throw new Error(`stage.json: a phone's "port" must be "app" or "phones.0".."phones.2", not ${JSON.stringify(ref)}`);
  const port = m[1] ? ports[m[1]] : (ports.phones || [])[Number(m[2])];
  if (!Number.isInteger(port)) throw new Error(`stage.json: the port set has no ${ref}`);
  return port;
}

/* Does scripts/demo/start.html understand ?fresh=1 (sign out and wipe this origin, for the Day-1 phone)? */
export function freshSupported(startHtml) { return /\.get\(\s*["']fresh["']\s*\)/.test(String(startHtml || "")); }

/* Everything the stage page needs, from the three JSON files and the port set. Pure: no files, no network. */
export function stageConfig({ ports, family, stage, day1 = null, freshOk = true, host = STAGE_HOST }) {
  if (!stage || !Array.isArray(stage.scenes) || !Array.isArray(stage.phones)) throw new Error("stage.json needs \"phones\" and \"scenes\" lists");
  const members = new Map(((family && family.members) || []).map((m) => [m.key, m]));
  const origin = (port) => `http://${host}:${port}`;
  const phones = stage.phones.map((p) => {
    if (!p || !/^[a-z0-9_-]+$/i.test(p.key || "")) throw new Error(`stage.json: every phone needs a "key" (letters and digits), got ${JSON.stringify(p && p.key)}`);
    const port = resolvePort(ports, p.port);
    const m = p.member ? members.get(p.member) : null;
    if (p.member && !m) throw new Error(`stage.json: phone ${p.key} is member ${JSON.stringify(p.member)}, who isn't in family.json`);
    let start = String(p.start || (p.member ? "/__start?as={member}" : "/"));
    let fallback = false;
    if (/[?&]fresh=/.test(start) && !freshOk) { start = String(p.fallbackStart || "/"); fallback = true; }
    start = start.split("{member}").join(encodeURIComponent(p.member || ""));
    if (!start.startsWith("/")) throw new Error(`stage.json: phone ${p.key}'s "start" must begin with /, not ${JSON.stringify(start)}`);
    return {
      key: p.key, member: p.member || null, label: p.label || (m && m.name) || p.key, sub: p.sub || "",
      port, origin: origin(port), startUrl: origin(port) + start, freshFallback: fallback,
    };
  });
  const byKey = new Map(phones.map((p) => [p.key, p]));
  const scenes = stage.scenes.map((s, i) => {
    const beats = (Array.isArray(s.beats) && s.beats.length ? s.beats : [{ id: s.key || "scene" + i }]).map((b, j) => ({
      id: String(b.id || "beat" + j), label: String(b.label || b.id || ""), caption: String(b.caption || ""), action: b.action ? String(b.action) : null,
    }));
    const scenePhones = (s.phones || []).map((sp) => {
      const ph = byKey.get(sp.key);
      if (!ph) throw new Error(`stage.json: scene ${s.key} shows phone ${JSON.stringify(sp.key)}, which isn't in "phones"`);
      // hold: "invite" = the phone stays locked (a lock screen over the app) in this scene until the Day-1 invite is sent
      const hold = sp.hold === "invite" ? "invite" : null;
      return { key: sp.key, size: Number(sp.size) > 0 ? Math.min(1.5, Number(sp.size)) : 1, sub: sp.sub != null ? String(sp.sub) : null, hold, holdNote: hold && sp.holdNote ? String(sp.holdNote) : "" };
    });
    const kind = s.kind || (scenePhones.length ? "phones" : "title");
    if (kind === "phones" && !scenePhones.length) throw new Error(`stage.json: scene ${s.key} is a phones scene with no phones`);
    return {
      key: String(s.key || "scene" + i), name: String(s.name || s.key || "Scene " + (i + 1)), kind, budgetSec: Number(s.budgetSec) || 0,
      phones: scenePhones, restartOnEnter: (s.restartOnEnter || []).filter((k) => byKey.has(k)), beats,
    };
  });
  let invite = null;
  if (day1 && day1.joinPath) {
    const invitee = phones.find((p) => p.member && p.member === day1.invitee) || null;
    const from = phones.find((p) => !p.member) || null; // the brand-new phone that makes the party on stage
    const fromName = (day1.account && day1.account.name) || "";
    invite = {
      phone: invitee ? invitee.key : null,
      fromPhone: from ? from.key : null,
      inviteeName: invitee ? invitee.label : String(day1.invitee || ""),
      joinPath: String(day1.joinPath), fromName,
      partyName: (day1.party && day1.party.name) || "",
    };
  }
  return {
    version: 1,
    party: family && family.party ? { name: family.party.name, code: family.party.code } : null,
    device: DEVICE,
    statusBar: stage.statusBar !== false,
    title: stage.title || {},
    comingNext: stage.comingNext || {},
    phones, scenes, invite,
    freshSupported: !!freshOk,
    bridge: { source: BRIDGE_SOURCE },
    pollMs: 1000,
  };
}

/* The invite address for a code, from day1.json's joinPath ("/?join={code}&from={name}"). */
export function invitePath(joinPath, code, fromName) {
  return String(joinPath).split("{code}").join(encodeURIComponent(code)).split("{name}").join(encodeURIComponent(fromName || ""));
}

/* The live event feed (GET /__stage/state events): the last `max` events, each with an id that only ever grows (for the life
   of this feed, i.e. of the demo process; clear() keeps counting), normalized to the schema in the header above. run.mjs
   pushes what the family bot reports (live.mjs onEvent) and clears it on a reset. */
const str = (v, n = 200) => (v == null || v === "" ? null : String(v).slice(0, n));
export function normalizeEvent(ev, id, now = Date.now()) {
  const e = ev && typeof ev === "object" ? ev : {};
  const out = {
    id, at: Number.isFinite(Number(e.at)) && Number(e.at) > 0 ? Math.round(Number(e.at)) : now,
    kind: EVENT_KINDS.includes(e.kind) ? e.kind : "other",
    member: str(e.member, 40), who: str(e.who, 60), emoji: str(e.emoji, 16), text: String(e.text == null ? "" : e.text).slice(0, 300),
    party: str(e.party, 16), target: str(e.target, 80), scene: e.scene === "day1" || e.scene === "later" ? e.scene : null,
  };
  if (e.quote != null && e.quote !== "") out.quote = String(e.quote).slice(0, 300);
  return out;
}
export function createEventFeed(max = 60) {
  let next = 1, list = [];
  return {
    push(ev) { const e = normalizeEvent(ev, next++); list.push(e); if (list.length > max) list = list.slice(-max); return e; },
    list: () => list.slice(),
    /* everything, or only the events where keep(e) is false */
    clear(drop = null) { list = typeof drop === "function" ? list.filter((e) => !drop(e)) : []; },
    get lastId() { return next - 1; },
  };
}
/* POST /__stage/player: only the known fields, each of the right type and size. */
export function playerReport(body, now = Date.now()) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);
  return {
    state: PLAYER_STATES.includes(b.state) ? b.state : "idle",
    step: int(b.step), total: int(b.total), scene: str(b.scene, 40), beat: str(b.beat, 40),
    say: str(b.say, 1200), label: str(b.label, 200), elapsedMs: int(b.elapsedMs), error: str(b.error, 400),
    page: typeof b.page === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(b.page) ? b.page : null, at: now,
  };
}
/* Which report state.player keeps: the newest, except that a page with nothing on (idle, done, or a run that ended) never
   hides another page's run that reported in the last 15 s (a second stage page, an old tab): the terminal follows the
   page that plays. */
const RUN_ON = ["resetting", "playing", "paused", "error"];
export function keepReport(cur, next, now = Date.now()) {
  if (!cur || !next || !cur.page || !next.page || cur.page === next.page) return next;
  const on = (r) => RUN_ON.includes(r.state);
  return on(cur) && !on(next) && now - (cur.at || 0) < 15000 ? cur : next;
}
/* Host header names this machine (any port). */
export const localHostName = (host) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(host || ""));

const STAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src http://127.0.0.1:* http://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

export function createStageServer({
  ports, familyFile = STAGE_FILES.family, stageFile = STAGE_FILES.stage, day1File = STAGE_FILES.day1,
  getState = null, onBeat = null, onDay1Reset = null, htmlFile = STAGE_FILES.html, startFile = STAGE_FILES.start, host = STAGE_HOST,
  getPhone = null, getEvents = null, getFresh = null, livePhoto = null, onReset = null, files = {},
} = {}) {
  if (!ports || !Number.isInteger(ports.app) || !Array.isArray(ports.phones)) throw new Error("createStageServer needs the port set (scripts/demo/ports.mjs portSet())");
  let bumps = 0, lastBeat = null, play = { requested: 0, fast: false, reset: null }, player = null, resetting = null;
  const fileOf = (key) => files[key] || STAGE_FILES[key];
  const qrCache = { url: null, svg: null };
  const boot = Date.now(); // a new run of the demo = a reset, even for a stage page that stayed open
  const send = (req, res, status, type, body, extra = {}) => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body), ...extra });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const json = (req, res, status, obj) => send(req, res, status, "application/json; charset=utf-8", JSON.stringify(obj) + "\n");
  const notFound = (req, res) => send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
  const readBody = (req, limit = 4096) => new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > limit) { body = ""; req.destroy(); } });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(""));
    req.on("close", () => resolve(body)); // too big (destroyed above): the caller gets "" and its defaults
  });
  /* an optional hook: its value, or `fallback` when there is none or it fails (the state must always answer) */
  const ask = async (fn, fallback) => { if (typeof fn !== "function") return fallback; try { const v = await fn(); return v === undefined ? fallback : v; } catch { return fallback; } };
  async function phoneState() {
    const p = (await ask(getPhone, null)) || {};
    const url = typeof p.audienceUrl === "string" && /^https?:\/\//.test(p.audienceUrl) ? p.audienceUrl : null;
    return { audienceUrl: url, audience: Number.isInteger(p.audience) && p.audience >= 0 ? p.audience : 0 };
  }
  async function state() {
    let s = {};
    if (typeof getState === "function") {
      try { s = (await getState()) || {}; } catch (e) { s = { error: String(e && e.message || e) }; }
    }
    const code = typeof s.day1Code === "string" && /^[A-Z0-9]{5}$/.test(s.day1Code.trim().toUpperCase()) ? s.day1Code.trim().toUpperCase() : null;
    const [phone, events, fresh] = await Promise.all([phoneState(), ask(getEvents, []), ask(getFresh, false)]);
    return {
      generation: (Number(s.generation) || 0) + bumps,
      boot,
      day1: code ? { code } : null,
      clockOffset: Number(s.clockOffset) || 0,
      beat: lastBeat,
      phone,
      events: Array.isArray(events) ? events.slice(-60) : [],
      fresh: resetting ? false : fresh === true ? true : fresh === null ? null : false,
      play: { ...play },
      player,
      ...(s.error ? { error: s.error } : {}),
    };
  }
  /* A POST comes from the stage page itself (same origin) or from the demo's own scripts (no Origin, no Sec-Fetch-Site), on
     this machine's address. Never from another page open in the browser: a cross-site POST needs no preflight and would
     otherwise restart every phone on the stage. */
  const postAllowed = (req) => {
    const port = server.address() && server.address().port;
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(String(req.headers.host || "").toLowerCase())) return false;
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return false;
    const origin = req.headers.origin;
    return !origin || origin === `http://${String(req.headers.host).toLowerCase()}`;
  };
  const POSTS = ["/__stage/reload", "/__stage/beat", "/__stage/day1-reset", "/__stage/play", "/__stage/player", "/__stage/reset"];
  /* POST /__stage/reset: one at a time; a second press while one runs waits for the same one */
  function reset() {
    if (!resetting) {
      const t0 = Date.now();
      resetting = (async () => {
        let r;
        try { r = (await onReset()) || { ok: true }; } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
        return { ...r, ok: r.ok !== false, generation: (await state()).generation, ms: Date.now() - t0 };
      })().finally(() => { resetting = null; });
    }
    return resetting;
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const p = url.pathname;
      // only this Mac's own names: a page on another host name that resolves here (DNS rebinding) gets nothing
      if (!localHostName(req.headers.host)) { req.resume(); return send(req, res, 421, "text/plain; charset=utf-8", "The stage only answers 127.0.0.1, localhost or [::1]\n"); }
      if (req.method === "POST") {
        if (POSTS.includes(p) && !postAllowed(req)) { req.resume(); return json(req, res, 403, { error: "Only the stage page or the demo itself can do this." }); }
        if (p === "/__stage/reload") { req.resume(); bumps++; return json(req, res, 200, await state()); }
        if (p === "/__stage/day1-reset") { // Shift+R in a scene with the Day-1 phone: free the Day-1 email (run.mjs: prepareDay1)
          req.resume();
          if (typeof onDay1Reset !== "function") return json(req, res, 501, { ok: false, error: "This stage can't reset Day 1 (run npm run demo:day1-reset)." });
          let r;
          try { r = (await onDay1Reset()) || { ok: true }; } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
          return json(req, res, r.ok === false ? 500 : 200, r);
        }
        if (p === "/__stage/beat") {
          let b = {};
          try { b = JSON.parse((await readBody(req)) || "{}"); } catch {}
          lastBeat = { scene: String(b.scene || ""), beat: String(b.beat || ""), at: Date.now() };
          if (typeof onBeat === "function") { try { await onBeat(lastBeat); } catch {} }
          return json(req, res, 200, { ok: true });
        }
        if (p === "/__stage/play") {
          let b = {};
          try { b = JSON.parse((await readBody(req, 1024)) || "{}") || {}; } catch {}
          play = { requested: play.requested + 1, fast: b.fast === true, reset: typeof b.reset === "boolean" ? b.reset : null };
          return json(req, res, 200, { ok: true, play: { ...play } });
        }
        if (p === "/__stage/player") {
          let b = null;
          try { b = JSON.parse((await readBody(req, 8192)) || "null"); } catch {}
          if (!b || typeof b !== "object" || Array.isArray(b)) return json(req, res, 400, { ok: false, error: "Send the player's state as a JSON object." });
          player = keepReport(player, playerReport(b));
          return json(req, res, 200, { ok: true });
        }
        if (p === "/__stage/reset") {
          req.resume();
          if (typeof onReset !== "function") return json(req, res, 501, { ok: false, error: "This stage can't reset the demo (run npm run demo:reset)." });
          const r = await reset();
          return json(req, res, r.ok ? 200 : 500, r);
        }
        req.resume();
        res.setHeader("Allow", "GET, HEAD");
        return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n");
      }
      if (req.method !== "GET" && req.method !== "HEAD") { req.resume(); res.setHeader("Allow", "GET, HEAD, POST"); return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n"); }
      if (p === "/" || p === "/index.html") return send(req, res, 200, "text/html; charset=utf-8", readFileSync(htmlFile, "utf8"), { "Content-Security-Policy": STAGE_CSP });
      if (p === "/__stage.json") {
        const cfg = stageConfig({
          ports, host,
          family: readJson(familyFile, "family.json"),
          stage: readJson(stageFile, "stage.json"),
          day1: (() => { try { return readJson(day1File, "day1.json"); } catch { return null; } })(),
          freshOk: freshSupported(safeRead(startFile)),
        });
        cfg.stageOrigin = `http://${host}:${ports.stage}`;
        return json(req, res, 200, cfg);
      }
      if (p === "/__stage/state") { // a stage page is open (and, with ?page=N, which version of it)
        server.lastPollAt = Date.now();
        if (Number(url.searchParams.get("page")) >= STAGE_PAGE_VERSION) server.lastCurrentPollAt = server.lastPollAt;
        return json(req, res, 200, await state());
      }
      if (STATIC[p]) { // the player and the effects: read on every request, so an edit shows on Cmd-R
        const [key, type] = STATIC[p];
        let body;
        try { body = readFileSync(fileOf(key)); } catch { return notFound(req, res); }
        return send(req, res, 200, type, body);
      }
      if (p.startsWith("/__stage/ad/")) { // the ad's audio and ad.json (demo/.ad, npm run demo:ad); 404 until rendered
        const name = p.slice("/__stage/ad/".length);
        const type = /^[a-z0-9-]+\.(m4a|json)$/.test(name) ? AD_TYPES[path.extname(name)] : null;
        if (!type) return notFound(req, res);
        let body;
        try { body = readFileSync(path.join(fileOf("adDir"), name)); } catch { return notFound(req, res); }
        return send(req, res, 200, type, body);
      }
      if (p === "/__stage/qr.svg") {
        const { audienceUrl } = await phoneState();
        if (!audienceUrl) return notFound(req, res);
        if (qrCache.url !== audienceUrl) {
          const { qrSvg } = await import("./intake.mjs");
          qrCache.svg = qrSvg(audienceUrl); qrCache.url = audienceUrl;
        }
        return send(req, res, 200, "image/svg+xml; charset=utf-8", qrCache.svg);
      }
      if (p === "/__stage/live-photo") {
        const file = await ask(livePhoto, null);
        const type = file ? PHOTO_TYPES[path.extname(String(file)).toLowerCase()] : null;
        if (!type) return notFound(req, res);
        let body;
        try { if (statSync(file).size > PHOTO_MAX) return notFound(req, res); body = readFileSync(file); } catch { return notFound(req, res); }
        if (!body.length) return notFound(req, res);
        return send(req, res, 200, type, body, { "X-Photo-Name": encodeURIComponent(path.basename(String(file))) });
      }
      if (p === "/__health") return json(req, res, 200, { app: "receipts-stage", ok: true });
      if (p === "/favicon.ico") { res.writeHead(204, { "Cache-Control": "max-age=3600" }); return res.end(); }
      return notFound(req, res);
    } catch (e) {
      // a broken stage.json must say so on screen, not leave the page blank
      if (!res.headersSent) json(req, res, 500, { error: String(e && e.message || e) });
      else res.destroy();
    }
  });
  server.bumpGeneration = () => ++bumps;
  server.stageState = state;
  server.lastPollAt = 0; // when a stage page last asked for /__stage/state (run.mjs: don't open a second stage window)
  return server;
}
