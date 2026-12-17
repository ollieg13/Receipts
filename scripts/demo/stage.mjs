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
//                           clockOffset        ms the app's clock runs ahead of this Mac (negative: behind; run.mjs "the Monday clock")
//                           beat               the last {scene, beat, at} the page reported
//                           phone              {audienceUrl: string|null, audience: n}  the phone gateway's AUDIENCE link (the
//                                              lobby's "Scan to follow along live" QR) and how many audience devices are in;
//                                              audienceUrl is null when the gateway is off; room {following, reactions,
//                                              comments} (the audience following the film: open streams, and the reactions
//                                              and comments their phones made this run) when the gateway gives one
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
//                                              {kind:"vote", member:"ollie"|null, text:"Joe: Rake the leaves"},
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
//   GET  /__stage/qr.svg       QR code (SVG) of phone.audienceUrl; 404 when there is none. ?px=<n> (the size it is shown at, 100-2000)
//                              makes every module a whole number of pixels: no soft edges at that size
//   GET  /__stage/live-photo   the workout photo for the live post (demo/gullick/live/workout.*, else the copy on the Desktop),
//                              with its Content-Type; 404 when there is none
//   GET  /__stage/player.js    scripts/demo/stage-player.js  (these three: read on every request, no-store, 404 until the
//   GET  /__stage/fx.js        scripts/demo/stage-fx.js       file exists)
//   GET  /__stage/fx.css       scripts/demo/stage-fx.css
//   GET  /__stage/ad.js        scripts/demo/stage-ad.js (the ad layer: music, voiceover, taglines; read on every request)
//   GET  /__stage/world.js     scripts/demo/stage-world.js (the ad's 3D world: backdrop, 3D phones, photo flight, giant type)
//   GET  /__stage/room.js      scripts/demo/stage-room.js (the room on the big screen: the questions, the score, the receipt)
//   GET  /__stage/ad/<file>    demo/.ad/<file>: ad.json and the .m4a audio npm run demo:ad rendered; 404 until then
//   GET  /__stage/cards/<file> demo/.ad/cards/<file>: cards.json and the PNGs scripts/demo/cards.mjs captured (single elements of
//                           the app, for the film); 404 until then
//   GET  /__stage/ad/copy.json scripts/demo/ad-copy.json, the film's script, read on every request (stage-ad.js: the cues as
//                              they are now, and everything but the sound when nothing has been rendered)
//   THE ROOM (the interactive ad; its rules are scripts/demo/room.mjs, run.mjs's phone gateway plays in the same room):
//   GET  /__stage/room/stream  text/event-stream: "event: room" (RoomView) at once and after every change, at most 12 a second
//                              (the latest wins), "event: me" (the laptop's own MeView: its receipt when no phone plays)
//                              and ": ping" every 15 s; at most 8 at a time (then 503)
//   GET  /__stage/room         the RoomView as it is now
//   POST /__stage/room         JSON {do: "open", id, ms, lead?} | {do: "ready", id} | {do: "close", id} | {do: "hold", id} |
//                              {do: "resume", id} | {do: "last", stage: "dark" | "lit" | "reset" | null} | {do: "answer", id, key} |
//                              {do: "tap", n} | {do: "run"} | {do: "lobby", fresh?} | {do: "over"}
//                              -> RoomView (400 for anything else). answer and tap are the laptop's own ("stage": a vote that
//                              is never ranked). "lobby" re-reads the questions (ad-copy.json, family.json); in the lobby
//                              already, it keeps the answers unless fresh is true
//   GET  /__stage/wall.json    {photos: [{id, url, w, h, who, text}]}: the family's REAL photos of the manifest npm run demo:photos
//                              writes (source "photo"; never WALL_LEFT_OUT); [] when there is none. who, text: the member and
//                              the caption of the post that shows it ("Grandma", "Out the door at 6:15..."), or null
//   GET  /__stage/wall/<id>.jpg   one of them
//   GET  /__stage/photo/S27       a photo on the wall for the whole screen: its big still when there is one, else the wall's copy
//   GET  /__stage/photo/fake      Matthew's fake post's photo (the question "Real or fake?"), and the proof that last week's
//   GET  /__stage/photo/penalty   loser did his penalty (Nick, Grandma's car): for the whole screen, so from the big stills
//                              npm run demo:photos keeps (demo/gullick/.build/film/<shot>.jpg), else the app's own size; 404
//                              without a manifest, and when the slot only has a drawn stand-in
//   POST /__stage/reload  bumps the generation (run.mjs --reset calls it): every phone on the stage restarts
//   POST /__stage/beat    the page says which beat is showing ({scene, beat}); handed to onBeat() if one was given
//   POST /__stage/day1-reset  Shift+R in a scene with the Day-1 phone: onDay1Reset() frees the Day-1 email (run.mjs)
//   POST /__stage/play    (npm run demo:autoplay) bumps play.requested: the open stage page starts its player. Optional JSON
//                         body {fast, reset} (autoplay --fast / --no-reset), passed on as play.fast / play.reset
//   POST /__stage/player  (the stage page) JSON {state: "idle"|"resetting"|"playing"|"paused"|"done"|"error", step, total,
//                         scene, beat, say, label, elapsedMs, error, page} -> stored as state.player (plus at: server ms);
//                         page: the reporting page's id. A report of a page with nothing on doesn't replace another
//                         page's run that reported in the last 15 s (keepReport). The room follows it as a safety net: "playing"
//                         outside a run starts one, "done" ends it
//   POST /__stage/reset   (the stage page, before Play) the same full reset as "npm run demo:reset": onReset() (run.mjs runs
//                         exactly that command); answers when it is done: {ok, generation, ms} or {ok: false, error}
//                         (the POSTs: only from the stage page itself or a script on this Mac, never another web page)
//   GET  /__health        {app: "receipts-stage", ok: true}
// Every route answers only this Mac's own names (127.0.0.1, localhost, [::1]): a rebound host name gets 421.
//
// Usage (run.mjs does this):
//   import { createStageServer } from "./stage.mjs";
//   const s = createStageServer({ ports, familyFile, stageFile, day1File, getState, getPhone, getEvents, getFresh, livePhoto, onReset });
//   s.room (the room, for the phone gateway: works without it too), s.photos (createPhotoBook: the wall and the film's two)
//   s.listen(ports.stage, "127.0.0.1");
// getState() (may be async) returns {generation, day1Code, clockOffset}; without one the state is {0, null, 0}.
// getPhone() -> {audienceUrl, audience, room?}; getEvents() -> the feed's list; getFresh() -> boolean or null; livePhoto() -> a file path or
// null; onReset() -> {ok, ...}. Each may be async; each is optional (no phone, no events, not fresh, no photo, 501).
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRoom, roomSetup, STAGE_DEVICE } from "./room.mjs";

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
  world: path.join(HERE, "stage-world.js"),
  room: path.join(HERE, "stage-room.js"),
  adDir: path.join(ROOT, "demo", ".ad"),        // what npm run demo:ad wrote: ad.json and the .m4a files
  cardsDir: path.join(ROOT, "demo", ".ad", "cards"), // what scripts/demo/cards.mjs captured: cards.json and the .png files
  adCopy: path.join(HERE, "ad-copy.json"),      // the film's script; the room's questions and points are its "room"
  filmCopy: path.join(HERE, "film-copy.json"),  // the film's pictures and words (the stage page with ?film=1; npm run demo:record)
  photos: path.join(ROOT, "demo", "gullick", ".build", "photos.json"), // the photo manifest (npm run demo:photos)
};
/* GET /__stage/<name> -> [file key, Content-Type] */
const STATIC = {
  "/__stage/player.js": ["player", "text/javascript; charset=utf-8"],
  "/__stage/fx.js": ["fx", "text/javascript; charset=utf-8"],
  "/__stage/fx.css": ["fxCss", "text/css; charset=utf-8"],
  "/__stage/ad.js": ["ad", "text/javascript; charset=utf-8"],
  "/__stage/world.js": ["world", "text/javascript; charset=utf-8"],
  "/__stage/room.js": ["room", "text/javascript; charset=utf-8"],
};
const CARD_TYPES = { ".png": "image/png", ".json": "application/json; charset=utf-8" };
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
/* fn() soon after the first call, then at most once every gapMs however often it is asked; the last call is never lost
   (whatever fn sends is the latest). Never keeps the process up. */
export function paced(fn, gapMs) {
  let last = -Infinity, timer = null, stopped = false;
  const go = () => {
    if (timer || stopped) return;
    timer = setTimeout(() => { timer = null; last = performance.now(); fn(); }, Math.max(0, last + gapMs - performance.now()));
    timer.unref();
  };
  go.stop = () => { stopped = true; clearTimeout(timer); timer = null; };
  return go;
}
/* a question nobody closed (the stage page went away in the middle of one) closes by itself this long after its time */
const ROOM_STRAY_MS = 6000;
/* The room with its questions, "promise" open. Every stage has one, with or without phones. */
export function openRoom({ copyFile = STAGE_FILES.adCopy, familyFile = STAGE_FILES.family } = {}) {
  let setup = {};
  try { setup = roomSetup(readJson(copyFile, "ad-copy.json"), readJson(familyFile, "family.json")); } catch {} // no script: a room without questions
  const room = createRoom(setup);
  room.toLobby();
  return room;
}
/* width and height of a JPEG (its SOF marker), or null when it isn't one */
export function jpegSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buf.length;) {
    if (buf[i] !== 0xff) return null;
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
/* The photos that never go up on the wall: S28 is a page of a book with racist language, S29 medicine, S19 and S11 private. */
export const WALL_LEFT_OUT = ["S28", "S29", "S19", "S11"];
/* The seed's photos for the film, from the manifest of npm run demo:photos (read again when the file changes; some 9 MB, so only
   the pictures are kept): wall() -> [{id, url, w, h, who, text}], photo(id) -> the JPEG of a photo ON the wall, else null,
   fake() -> the JPEG of Matthew's fake post (what the app shows under it), penalty() -> the proof of last week's penalty, else
   null; fake(true) and penalty(true): the big still of it, when there is one (photos.py: film/<shot>.jpg beside the manifest). */
export function createPhotoBook({ photosFile = STAGE_FILES.photos, familyFile = STAGE_FILES.family } = {}) {
  let book = { key: null, wall: [], jpegs: new Map(), fake: null, penalty: null };
  const jpegOf = (s) => { const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String((s && s.photo) || "")); const b = m ? Buffer.from(m[1], "base64") : null; return b && jpegSize(b) ? b : null; };
  function load() {
    let key = null;
    try { const st = statSync(photosFile); key = st.mtimeMs + ":" + st.size; } catch {}
    if (key === book.key) return book;
    const next = { key, wall: [], jpegs: new Map(), fake: null, penalty: null }; // fake, penalty: {id, jpeg}
    try {
      const shots = key ? readJson(photosFile, "the photo manifest").shots || {} : {};
      let fam = {};
      try { fam = readJson(familyFile, "family.json"); } catch {}
      const posts = [fam.thisWeek, fam.lastWeekend].flatMap((w) => (w && Array.isArray(w.posts) ? w.posts : []));
      const proofs = (Array.isArray(fam.penaltyHistory) ? fam.penaltyHistory : []).map((h) => ({ member: h.target, shot: h.proof && h.proof.shot, caption: h.proof && h.proof.note }));
      const names = new Map((fam.members || []).map((m) => [m.key, m.name]));
      for (const id of Object.keys(shots).sort()) {
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !shots[id] || shots[id].source !== "photo" || WALL_LEFT_OUT.includes(id)) continue;
        const jpeg = jpegOf(shots[id]);
        if (!jpeg) continue;
        const p = [...posts, ...proofs].find((x) => x && x.shot === id);
        next.jpegs.set(id, jpeg);
        next.wall.push({ id, url: `/__stage/wall/${id}.jpg`, ...jpegSize(jpeg), who: (p && names.get(p.member)) || null, text: (p && p.caption) || null });
      }
      const film = (id) => { const s = id && shots[id], jpeg = s && s.source !== "art" ? jpegOf(s) : null; return jpeg ? { id, jpeg } : null; };
      next.fake = film((posts.find((p) => p && p.fake) || {}).shot);
      next.penalty = film((proofs[proofs.length - 1] || {}).shot); // penaltyHistory's last = last week's
    } catch {} // half written: as if there were none, until it changes again
    return (book = next);
  }
  const still = (p, big) => {
    if (p && big) { try { const b = readFileSync(path.join(path.dirname(photosFile), "film", `${p.id}.jpg`)); if (jpegSize(b)) return b; } catch {} }
    return p ? p.jpeg : null;
  };
  return { wall: () => load().wall, photo: (id, big = false) => { const jpeg = load().jpegs.get(String(id)) || null; return jpeg && big ? still({ id: String(id), jpeg }, true) : jpeg; }, fake: (big = false) => still(load().fake, big), penalty: (big = false) => still(load().penalty, big) };
}
/* A family member's colour in the app (podium-or-penalty.html: the avatar colours, by avatarColor). */
export const AV_COLORS = ["#4bc8ff", "#33e6a0", "#ff5d6c", "#ffd36b", "#a78bd8", "#ff9f57", "#5b9bff", "#3ee0c8", "#ff6ec7", "#7cff6e", "#ffae42", "#6e8bff"];
export const avatarColor = (m) => AV_COLORS[Math.abs(Number(m && m.avatarColor) || 0) % AV_COLORS.length];
/* qrSvg()'s picture for being shown at px x px: its modules a whole number of pixels each, the rest is white margin, so no edge
   falls between two pixels of a projector. (Its own quiet zone of 4 modules stays, and grows by the margin.) */
export function crispQr(svg, px) {
  const n = Number((/viewBox="0 0 (\d+) \1"/.exec(svg) || [])[1]), k = Math.floor(px / n);
  if (!n || k < 1) return svg;
  const off = Math.floor((px - k * n) / 2);
  return svg.replace(/viewBox="[^"]*"/, `viewBox="0 0 ${px} ${px}"`).replace(/<rect [^>]*\/>/, `<rect width="${px}" height="${px}" fill="#fff"/>`).replace("<path ", `<path transform="translate(${off} ${off}) scale(${k})" `);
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
  getPhone = null, getEvents = null, getFresh = null, livePhoto = null, onReset = null, files = {}, room = null, photos = null,
  roomGapMs = 84, roomPingMs = 15000, roomStreams = 8,
} = {}) {
  if (!ports || !Number.isInteger(ports.app) || !Array.isArray(ports.phones)) throw new Error("createStageServer needs the port set (scripts/demo/ports.mjs portSet())");
  let bumps = 0, lastBeat = null, play = { requested: 0, fast: false, reset: null }, player = null, resetting = null;
  const fileOf = (key) => files[key] || STAGE_FILES[key];
  room = room || openRoom({ copyFile: fileOf("adCopy"), familyFile });
  photos = photos || createPhotoBook({ photosFile: fileOf("photos"), familyFile });
  const qrCache = { key: null, svg: null };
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
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : 0), r = p.room && typeof p.room === "object" ? p.room : null;
    return { audienceUrl: url, audience: n(p.audience), ...(r ? { room: { following: n(r.following), reactions: n(r.reactions), comments: n(r.comments) } } : {}) };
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
  const POSTS = ["/__stage/reload", "/__stage/beat", "/__stage/day1-reset", "/__stage/play", "/__stage/player", "/__stage/reset", "/__stage/room"];

  /* ---- the room: its stream to the stage page (the latest view, at most 12 a second), and what the stage page does in it */
  const watching = new Set(); // open /__stage/room/stream answers
  const frames = () => `event: room\ndata: ${JSON.stringify(room.view())}\n\nevent: me\ndata: ${JSON.stringify(room.me(STAGE_DEVICE))}\n\n`;
  const push = (chunk) => {
    for (const res of [...watching]) {
      if (res.destroyed || res.writableEnded || res.writableLength > 256 * 1024) { watching.delete(res); res.destroy(); continue; } // gone, or stopped reading
      try { res.write(chunk); } catch { watching.delete(res); res.destroy(); }
    }
  };
  const tellStage = paced(() => { if (watching.size) push(frames()); }, roomGapMs);
  let stray = null, dawn = null; // the two things only a clock can tell: the question goes live; nobody closed it
  const offRoom = room.on(() => {
    tellStage();
    clearTimeout(stray); clearTimeout(dawn); stray = dawn = null;
    const ask = room.asking ? room.view().ask : null;
    if (!ask || ask.held) return;
    if (ask.lead > 0) { dawn = setTimeout(() => room.wake(), ask.lead + 2); dawn.unref(); }
    if (ask.left !== null) { stray = setTimeout(() => { const a = room.view().ask; if (a && a.id === ask.id && a.left === 0) room.close(a.id); }, ask.lead + ask.left + ROOM_STRAY_MS); stray.unref(); }
  });
  const pinger = setInterval(() => push(": ping\n\n"), roomPingMs);
  pinger.unref();
  function roomStream(req, res) {
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return json(req, res, 403, { error: "Only the stage page can do this." });
    const head = { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (req.method === "HEAD") { res.writeHead(200, head); return res.end(); }
    if (watching.size >= roomStreams) return send(req, res, 503, "text/plain; charset=utf-8", "Too many live connections\n", { "Retry-After": "2" });
    res.on("close", () => watching.delete(res)); res.on("error", () => watching.delete(res));
    try { req.socket.setNoDelay(true); } catch {}
    res.writeHead(200, head);
    res.write("retry: 1000\n" + frames());
    watching.add(res);
  }
  function roomDo(b) { // -> true, or null when it isn't one of the stage's verbs
    const id = typeof b.id === "string" ? b.id : undefined;
    switch (b.do) {
      case "open": return id !== undefined && room.open(id, typeof b.ms === "number" ? b.ms : null, typeof b.lead === "number" ? b.lead : 0) ? true : null;
      case "ready": return id !== undefined ? (room.ready(id), true) : null;
      case "last": return b.stage === null || typeof b.stage === "string" ? room.last(b.stage) || null : null;
      case "close": room.close(id); return true;
      case "hold": room.hold(id); return true;
      case "resume": room.resume(id); return true;
      case "answer": room.answer(STAGE_DEVICE, id, b.key); return true;
      case "tap": room.tap(STAGE_DEVICE, b.n === undefined ? 1 : b.n); return true;
      case "run": room.startRun(); return true;
      case "over": room.finish(); return true;
      case "lobby":
        try { room.configure(roomSetup(readJson(fileOf("adCopy"), "ad-copy.json"), readJson(familyFile, "family.json"))); } catch {} // an edit to the script shows with the next lobby
        room.toLobby({ fresh: b.fresh === true });
        return true;
      default: return null;
    }
  }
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
          const was = player && player.state;
          player = keepReport(player, playerReport(b));
          // the stage page runs the room (POST /__stage/room); if it didn't, the film's own state does
          if (player.state !== was) { if (player.state === "playing" && room.phase !== "run") room.startRun(); else if (player.state === "done" && room.phase === "run") room.finish(); }
          return json(req, res, 200, { ok: true });
        }
        if (p === "/__stage/room") {
          let b = null;
          try { b = JSON.parse((await readBody(req, 1024)) || "null"); } catch {}
          if (!b || typeof b !== "object" || Array.isArray(b) || !roomDo(b)) return json(req, res, 400, { ok: false, error: "Send {do: open | ready | close | hold | resume | last | answer | tap | run | lobby | over, ...}, a question by its id." });
          return json(req, res, 200, room.view());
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
        try { body = readFileSync(name === "copy.json" ? fileOf("adCopy") : name === "film-copy.json" ? fileOf("filmCopy") : path.join(fileOf("adDir"), name)); } catch { return notFound(req, res); }
        return send(req, res, 200, type, body);
      }
      if (p.startsWith("/__stage/cards/")) { // the film's cards: a plain file name only, so nothing outside the folder
        const name = p.slice("/__stage/cards/".length);
        const type = /^[a-z0-9-]+\.(png|json)$/.test(name) ? CARD_TYPES[path.extname(name)] : null;
        if (!type) return notFound(req, res);
        let body;
        try { body = readFileSync(path.join(fileOf("cardsDir"), name)); } catch { return notFound(req, res); }
        return send(req, res, 200, type, body);
      }
      if (p === "/__stage/qr.svg") {
        const { audienceUrl } = await phoneState();
        if (!audienceUrl) return notFound(req, res);
        const px = Math.round(Number(url.searchParams.get("px"))) || 0, key = px + " " + audienceUrl;
        if (qrCache.key !== key) {
          const { qrSvg } = await import("./intake.mjs");
          qrCache.svg = px >= 100 && px <= 2000 ? crispQr(qrSvg(audienceUrl), px) : qrSvg(audienceUrl); qrCache.key = key;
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
      if (p === "/__stage/room/stream") return roomStream(req, res);
      if (p === "/__stage/room") return json(req, res, 200, room.view());
      if (p === "/__stage/wall.json") return json(req, res, 200, { photos: photos.wall() });
      if (p.startsWith("/__stage/photo/") || p.startsWith("/__stage/wall/")) { // only what is on the wall, and the film's two
        const id = (/^\/__stage\/wall\/([A-Za-z0-9_-]{1,40})\.jpg$/.exec(p) || [])[1], large = (/^\/__stage\/photo\/(S\d{2})$/.exec(p) || [])[1];
        const jpeg = p === "/__stage/photo/fake" ? photos.fake(true) : p === "/__stage/photo/penalty" ? photos.penalty(true) : large ? photos.photo(large, true) : id ? photos.photo(id) : null;
        return jpeg ? send(req, res, 200, "image/jpeg", jpeg) : notFound(req, res);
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
  server.on("close", () => { offRoom(); tellStage.stop(); clearInterval(pinger); clearTimeout(stray); clearTimeout(dawn); });
  const closeAll = server.close.bind(server); // an open stream must not hold a closing server up
  server.close = (cb) => { const r = closeAll(cb); for (const res of [...watching]) { watching.delete(res); res.destroy(); } return r; };
  server.room = room;
  server.photos = photos;
  server.bumpGeneration = () => ++bumps;
  server.stageState = state;
  server.lastPollAt = 0; // when a stage page last asked for /__stage/state (run.mjs: don't open a second stage window)
  return server;
}
