#!/usr/bin/env node
// The live family: scripted, believable activity by the other family members that answers what the presenter does on stage.
//
//   node scripts/demo/live.mjs [--offset <ms> | --from-health <url>] [--quiet]      (DEMO_PORT_SET=<k> picks the port set)
//
// What it reacts to (lines and timings: demo/gullick/live.json; the Day 1 contract: demo/gullick/day1.json):
//   - Ollie posts something new in the Gullick Family (GLKFM)  -> the family reacts and comments over ~15 s
//   - Ollie voids Matthew's fake run                           -> Matthew and Nick comment under it
//   - Ollie's ballot decides the penalty vote for Joe          -> Joe comments on the result, then one family member posts a
//                                                                 photo
//   - Day 1: a new party made by anyone outside the family     -> when the stage reaches "Everyone's in" (or day1.joinWaitMs after Mom
//     (day1.account.email expected; a typo still counts)          joined, or day1.momWaitMs after the party appeared), the family joins
//                                                                 one by one, Grandma posts first
//
// Every write is made AS that family member (an authenticated emulator context), so the real security rules check it, and every
// document has exactly the shape the app writes (podium-or-penalty.html: makeCloud + firestoreShim). Detection uses a rules-disabled
// context. All times follow the APP's clock, Date.now() + clockOffsetMs (run.mjs puts the app's clock on a Monday 09:30; --rehearse on another time):
// the bell only counts activity newer than when it was last opened, and "just now" must read "just now" on the phones.
// Everything is idempotent (deterministic ids, read-before-write) and every step re-checks the situation when its turn comes, so the
// bot never fights the presenter: a deleted post, a void that was taken back or a reaction someone already made is simply skipped.
//
// Events (for the stage's live feed, scripts/demo/stage.mjs GET /__stage/state "events"): every write the bot makes and every presenter
// action it notices is reported as one structured event, to opts.onEvent(event) and in status().events (the last 100):
//   { at, kind, member, who, emoji, text, party, target, scene, quote? }
//   kind     "join" | "post" | "react" | "comment" | "void" | "vote" | "party" | "other"
//   member   family key of who did it ("grandma"); who: their display name ("Grandma"); emoji: the reaction, else null
//   text     one human line: "Grandma ❤️ Ollie's Workout", 'Matthew: "Nice. I still have time this week."', "Ollie posted Workout (+15)"
//   party    the party code; target: the post id (reactions, comments, posts, the void) or null; scene: "later" for the family
//            party, "day1" for a Day-1 party; quote: a comment's own words (comments only); at: ms epoch (real clock)
//   The presenter's actions: {kind:"post", member:"ollie"} (his live post), {kind:"void", member:"ollie", target:<the fake>},
//   {kind:"vote", member:"ollie" when his ballot is in it (else null), text:"Joe: Rake the leaves"},
//   {kind:"party", member:"ollie", scene:"day1"} (the Day-1 party appears), {kind:"join", member:"mom", scene:"day1"} (Mom joins).
// status().touched lists what the presenter has changed since this bot started (the seed is untouched): "post" (a new post of
// Ollie's), "void" (the fake is voided), "ballot" (Ollie's ballot is in), "party" (a new party other than the family's, a demo team
// too), "day1" (a Day-1 party), "family" (the bot itself wrote something: it only does in answer to the above, or when triggered by
// hand). Empty = the data is still the fresh seed (run.mjs: the stage's "fresh").
import { readFileSync, statSync, existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { portSet, ROOT } from "./ports.mjs";

export const PATHS = {
  live: path.join(ROOT, "demo", "gullick", "live.json"),
  family: path.join(ROOT, "demo", "gullick", "family.json"),
  day1: path.join(ROOT, "demo", "gullick", "day1.json"),
  photos: path.join(ROOT, "demo", "gullick", ".build", "photos.json"),
};
/** exactly the app's REACTION_EMOJI (the heart carries U+FE0F) */
export const REACTION_EMOJI = ["❤️", "\u{1F525}", "\u{1F44F}", "\u{1F602}", "\u{1F4AA}"];
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TEXT = 240; // the app trims comments, captions and the penalty comment to 240 characters
const MIN = 60000;

/* ------------------------------------------------------------------------------------------------ small pure helpers */
/** the app's isoWeekKey: the LOCAL calendar date, ISO-week maths in UTC */
export function isoWeekKey(dt) {
  const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return d.getUTCFullYear() + "-W" + String(Math.ceil(((d - yStart) / 86400000 + 1) / 7)).padStart(2, "0");
}
/** the app's dayKey (local date) */
export const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + "." + (d.getMonth() + 1) + "." + d.getDate(); };
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** a 9-character id like the app's rid(), but the same every time for the same label (so a re-run never writes twice) */
export function stableId(label, len = 9) {
  let h = hashStr(String(label)) || 1, out = "";
  for (let i = 0; i < len; i++) { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; out += "0123456789abcdefghijklmnopqrstuvwxyz"[h % 36]; }
  return out;
}
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "?";
const clip = (s) => String(s || "").trim().slice(0, MAX_TEXT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtAhead = (ms) => (Math.abs(ms) >= 3600000 ? (ms / 3600000).toFixed(1) + " h" : Math.round(ms / 60000) + " min");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/* Which kind of generated art fits a task name (only used for a Day 1 party, whose tasks have no kind). */
const KIND_WORDS = [["walk", /walk|steps|stroll/], ["run", /\brun|jog/], ["workout", /workout|gym|lift|exercise|train/], ["yoga", /yoga|stretch/],
  ["read", /read|book/], ["cook", /cook|dinner|meal/], ["clean", /clean|tidy/], ["bike", /bike|cycl/], ["sleep", /sleep|bed/], ["garden", /garden|plant/],
  ["bake", /bake|cookie/], ["call", /call|phone/], ["dishes", /dish/], ["laundry", /laundry/], ["music", /music|piano|guitar|instrument/], ["puzzle", /puzzle|crossword/]];
export function kindOfTaskName(name) { const n = String(name || "").toLowerCase(); const hit = KIND_WORDS.find(([, re]) => re.test(n)); return hit ? hit[0] : "walk"; }

/** the first task whose name has one of the words (whole-word, any case), else null */
export function matchTask(tasks, words) {
  for (const w of words || []) {
    const re = new RegExp("\\b" + String(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const t = (tasks || []).find((x) => re.test(x.name || ""));
    if (t) return t;
  }
  return null;
}
/** the app's validTask, so a task the bot posts is one the phones show */
export function validTask(t) {
  return !!t && typeof t === "object" && SAFE_ID.test(t.id) && typeof t.name === "string" && t.name.trim() !== "" && t.name.length <= 60
    && typeof t.points === "number" && t.points >= 1 && t.points <= 50 && (t.cat == null || (typeof t.cat === "string" && t.cat.length <= 28));
}

/** standings for a week the way the app ranks them (ranked(): points, ties share a rank); voided posts (owner's flag) don't count */
export function weekBoard({ posts, flags, ownerUid, memberIds, weekKey }) {
  const pts = Object.fromEntries(memberIds.map((id) => [id, 0]));
  for (const p of posts) {
    if (p.weekKey !== weekKey || !(p.memberId in pts)) continue;
    if (flags[p.id] && flags[p.id][ownerUid]) continue;
    pts[p.memberId] += Number(p.points) || 0;
  }
  const rows = Object.entries(pts).map(([id, n]) => ({ id, pts: n })).sort((a, b) => b.pts - a.pts || a.id.localeCompare(b.id));
  rows.forEach((r, i) => { r.rank = i === 0 || rows[i - 1].pts !== r.pts ? i + 1 : rows[i - 1].rank; });
  return rows;
}
/** the people in the top three (with their ranks) and the sole last place, so a change can be compared */
function shape(board) {
  const top = board.filter((r) => r.rank <= 3).map((r) => r.id + "#" + r.rank).sort().join(",");
  const min = Math.min(...board.map((r) => r.pts));
  const last = board.filter((r) => r.pts === min).map((r) => r.id);
  return { top, last: last.length === 1 ? last[0] : null };
}
/**
 * The ambient post: the first candidate that leaves the top three and the sole last place exactly as they are, is within the task's
 * limit (per day / per week, voided posts don't count) and isn't the vote target. Returns { ok, cand, task, before, after } or { ok: false, why }.
 */
export function pickAmbient({ candidates, posts, flags, ownerUid, memberIds, uidOf, tasks, now, exclude = [] }) {
  const wk = isoWeekKey(new Date(now)), today = dayKey(now);
  const before = weekBoard({ posts, flags, ownerUid, memberIds, weekKey: wk });
  const b = shape(before);
  const why = [];
  for (const c of candidates || []) {
    const uid = uidOf(c.member), task = tasks.find((t) => t.id === c.task);
    if (!uid || !task) { why.push(`${c.member}/${c.task}: unknown`); continue; }
    if (exclude.includes(uid)) { why.push(`${c.member}: excluded`); continue; }
    const f = task.freq;
    if (f && (f.type === "day" || f.type === "week")) {
      const n = posts.filter((p) => p.memberId === uid && p.taskId === task.id && !(flags[p.id] && flags[p.id][ownerUid])
        && (f.type === "day" ? dayKey(p.ts) === today : p.weekKey === wk)).length;
      if (n >= (f.limit || 1)) { why.push(`${c.member}: already did ${task.name} ${f.type === "day" ? "today" : "this week"}`); continue; }
    }
    const after = weekBoard({ posts: [...posts, { id: "_new", memberId: uid, points: task.points, weekKey: wk, taskId: task.id, ts: now }], flags, ownerUid, memberIds, weekKey: wk });
    const a = shape(after);
    if (a.top !== b.top) { why.push(`${c.member}: would change the top three`); continue; }
    if (a.last !== b.last || !b.last) { why.push(`${c.member}: would change last place`); continue; }
    return { ok: true, cand: c, task, uid, before, after };
  }
  return { ok: false, why: why.join("; ") || "no candidates" };
}

/** a line that depends on the verdict: {"<the winning penalty's text>": line, "*": any other}; a plain text is said either way */
export const lineFor = (texts, winner) => (typeof texts === "string" ? texts : texts[winner] || texts["*"] || Object.values(texts)[0]);

/** Problems with live.json (and the Day 1 contract it relies on), as sentences. Empty when everything is usable. */
export function validateLive(live, family, day1 = null) {
  const out = [];
  const keys = new Set((family.members || []).map((m) => m.key));
  const taskIds = new Set((family.tasks || []).map((t) => t.id));
  const steps = (where, list) => {
    if (list == null) return;
    if (!Array.isArray(list)) { out.push(`${where}: steps must be a list`); return; }
    const usable = (v) => { const t = typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v) : [null]; return t.length > 0 && t.every((x) => typeof x === "string" && x.trim() && x.trim().length <= MAX_TEXT); };
    list.forEach((s, i) => {
      const at = `${where}[${i}]`;
      if (!s || typeof s !== "object") { out.push(`${at}: not an object`); return; }
      if (!keys.has(s.member)) out.push(`${at}: unknown member ${JSON.stringify(s.member)}`);
      if (!(Number.isFinite(s.afterMs) && s.afterMs >= 0 && s.afterMs <= 600000)) out.push(`${at}: afterMs must be 0..600000`);
      const kinds = ["react", "comment", "appeal"].filter((k) => s[k] != null);
      if (kinds.length !== 1) out.push(`${at}: needs exactly one of react, comment, appeal`);
      if (s.react != null && !REACTION_EMOJI.includes(s.react)) out.push(`${at}: ${JSON.stringify(s.react)} isn't one of the app's reactions ${REACTION_EMOJI.join(" ")}`);
      // {"<the penalty that won>": text, "*": text}: one line per verdict
      if (s.comment != null && !(usable(s.comment) && (typeof s.comment === "string" || where === "voteDecided.steps"))) out.push(`${at}: comment must be 1..${MAX_TEXT} characters (or, after the vote, one such text per verdict)`);
      if (s.appeal != null && !usable(s.appeal)) out.push(`${at}: appeal texts must be 1..${MAX_TEXT} characters`);
      if (s.on != null && !["post", "fake", "ollieLatest"].includes(s.on)) out.push(`${at}: on must be post, fake or ollieLatest`);
    });
  };
  if (!live || typeof live !== "object") return ["live.json is not an object"];
  if (live.party != null && !/^[A-HJ-NP-Z2-9]{5}$/.test(live.party)) out.push("party must be a party code");
  if (!keys.has((live.ollieLivePost || {}).member || "ollie")) out.push("ollieLivePost.member is not a family member");
  steps("ollieLivePost.steps", (live.ollieLivePost || {}).steps);
  steps("fakeVoided.steps", (live.fakeVoided || {}).steps);
  steps("voteDecided.steps", (live.voteDecided || {}).steps);
  steps("ambient.steps", (live.ambient || {}).steps);
  steps("day1.afterFirstPost", (live.day1 || {}).afterFirstPost);
  if (live.voteDecided && live.voteDecided.target && !keys.has(live.voteDecided.target)) out.push("voteDecided.target is not a family member");
  if (live.ambient && live.ambient.after != null && !["post", "vote"].includes(live.ambient.after)) out.push('ambient.after must be "post" or "vote"');
  for (const [i, c] of ((live.ambient || {}).candidates || []).entries()) {
    if (!keys.has(c.member)) out.push(`ambient.candidates[${i}]: unknown member`);
    if (!taskIds.has(c.task)) out.push(`ambient.candidates[${i}]: unknown task ${c.task}`);
    if (c.caption != null && String(c.caption).length > MAX_TEXT) out.push(`ambient.candidates[${i}]: caption too long`);
  }
  const ft = (live.day1 || {}).fallbackTask;
  if (ft && !(typeof ft.name === "string" && ft.name.trim() && ft.name.length <= 60 && Number.isFinite(ft.points) && ft.points >= 1 && ft.points <= 50 && (ft.cat == null || String(ft.cat).length <= 28))) out.push("day1.fallbackTask must be a valid task (name <= 60, points 1..50, cat <= 28)");
  if (day1) {
    if (!day1.account || typeof day1.account.email !== "string") out.push("day1.json: account.email is missing");
    if (day1.invitee && !keys.has(day1.invitee)) out.push("day1.json: invitee is not a family member");
    for (const j of day1.joiners || []) if (!keys.has(j.member) || !Number.isFinite(j.afterMs)) out.push(`day1.json: joiner ${JSON.stringify(j)} is not usable`);
    if (day1.firstPost && !keys.has(day1.firstPost.member)) out.push("day1.json: firstPost.member is not a family member");
    if (day1.firstPost && String(day1.firstPost.caption || "").length > MAX_TEXT) out.push("day1.json: firstPost.caption is too long");
  }
  return out;
}

/* ================================================================================================================================
   startLiveFamily
   ================================================================================================================================ */
/**
 * Starts the live family against running emulators. Resolves once the party's current state has been read.
 * @returns {Promise<{ stop(): Promise<void>, status(): object, trigger(name: "day1"|"ambient"): Promise<boolean> }>}
 */
export async function startLiveFamily(opts = {}) {
  const P = portSet();
  const {
    projectId = "demo-receipts", host = "127.0.0.1", firestorePort = P.firestore, authPort = P.auth,
    family = readJson(PATHS.family), live = readJson(PATHS.live), day1 = existsSync(PATHS.day1) ? readJson(PATHS.day1) : null,
    photosPath = PATHS.photos, clockOffsetMs = 0, log = (l) => console.log(l), timeScale = 1, env: givenEnv = null, learnClock = true,
    onEvent = null,
  } = opts;
  const problems = validateLive(live, family, day1);
  if (problems.length) throw new Error("demo/gullick/live.json can't be used:\n  - " + problems.join("\n  - "));

  const { initializeTestEnvironment } = await import("@firebase/rules-unit-testing");
  const firebase = (await import("firebase/compat/app")).default;
  await import("firebase/compat/firestore");
  const FV = firebase.firestore.FieldValue;
  let fallbackJpeg = null;
  try { fallbackJpeg = (await import("./seed.mjs")).FALLBACK_JPEG || null; } catch {}

  const env = givenEnv || await initializeTestEnvironment({ projectId, firestore: { host, port: firestorePort } });
  let offset = Math.round(Number(clockOffsetMs) || 0);
  const appNow = () => Date.now() + offset;
  const startedAt = Date.now();
  let stopped = false;

  /* ---------------- family ---------------- */
  const M = Object.fromEntries(family.members.map((m) => [m.key, m]));
  const keyOfUid = Object.fromEntries(family.members.map((m) => [m.uid, m.key]));
  const uidOf = (k) => (M[k] ? M[k].uid : null);
  const freshMs = Number(live.freshMs) || 3 * MIN;
  const G = {
    code: live.party || family.party.code,
    ownerUid: uidOf(family.party.owner),
    presenterUid: uidOf((live.ollieLivePost || {}).member || family.party.owner),
    fakeId: (live.fakeVoided || {}).postId || ((family.thisWeek && family.thisWeek.posts) || []).filter((p) => p.fake).map((p) => p.id)[0] || null,
    targetUid: uidOf((live.voteDecided || {}).target || (family.currentVote || {}).target),
    log: new Map(), flags: {}, puns: {}, phase: {}, members: {}, party: null,
    ready: { log: false, flags: false, puns: false, members: false, party: false, parties: !day1 },
    maxTs: 0, handled: new Set(),
  };

  /* ---------------- bookkeeping ---------------- */
  const fired = [], errors = [], events = [], touched = new Set();
  const ownerKey = family.party.owner;
  /* one structured event for the stage's live feed (see the header); never throws */
  const emit = (ev) => {
    const e = { at: Date.now(), kind: "other", member: null, who: null, emoji: null, text: "", party: G.code, target: null, scene: null, ...ev };
    if (!e.scene) e.scene = e.party === G.code ? "later" : "day1";
    events.push(e); if (events.length > 100) events.shift();
    if (typeof onEvent === "function") { try { onEvent(e); } catch {} }
    return e;
  };
  const timers = new Set();
  const record = (trigger, what, extra = {}) => { fired.push({ trigger, what, at: new Date().toISOString(), appAt: new Date(appNow()).toISOString(), ...extra }); if (fired.length > 500) fired.shift(); };
  const say = (line) => { try { log(line); } catch {} };
  const later = (ms, fn) => {
    if (stopped) return;
    const t = setTimeout(() => {
      timers.delete(t);
      if (stopped) return;
      Promise.resolve().then(fn).catch((e) => { if (stopped) return; errors.push({ at: new Date().toISOString(), error: String((e && e.stack) || e).slice(0, 400) }); say("live: ERROR " + ((e && e.message) || e)); });
    }, Math.max(0, Number(ms) || 0) * timeScale);
    timers.add(t);
  };
  const skip = (trigger, what, why) => { record(trigger, what, { ok: false, skipped: why }); say(`live: (skipped) ${what}: ${why}`); return false; };
  /* One write by the family bot. A busy emulator gets two more tries, so fn must be safe to run again. The outcome is recorded and
     printed; it never throws. -> true when it was written. */
  async function write(trigger, what, fn, extra = {}) {
    for (let i = 0; ; i++) {
      if (stopped) return false;
      try { await fn(); record(trigger, what, { ok: true, ...extra }); say("live: " + what); touched.add("family"); return true; }
      catch (e) {
        const code = (e && e.code) || "";
        if (code === "live/duplicate") return skip(trigger, what, e.message); // another bot (or the presenter) got there first
        // a busy emulator (the film is heavy on a laptop) can time out while a rule looks something up: that comes back as a
        // refusal too, an "evaluation error". Every write here is safe to try again (a fixed id, or a merge of the same value)
        const busy = /unavailable|deadline|aborted|internal|resource/.test(code) || (code === "permission-denied" && /evaluation error/i.test(String(e.message)));
        if (i < 2 && busy) { await sleep(700 * (i + 1)); if (stopped) return false; continue; }
        const why = code === "permission-denied" ? "refused by the security rules" : String((e && e.message) || e).slice(0, 200);
        record(trigger, what, { ok: false, error: why, ...extra });
        errors.push({ at: new Date().toISOString(), what, error: why });
        say(`live: FAILED ${what}: ${why}`);
        return false;
      }
    }
  }
  /* The bot learns the app's clock from the presenter's own fresh writes if it was started with the wrong offset: everything it then
     writes is stamped like the phones stamp theirs (or the bell would never count it). */
  function learnFrom(ts, why) {
    if (!learnClock || !Number.isFinite(ts)) return;
    const diff = ts - appNow();
    if (Math.abs(diff) < 2 * MIN) return;
    offset += diff;
    record("clock", `app clock learned from ${why}`, { ok: true, offset });
    say(`live: WARNING the app's clock is ${fmtAhead(Math.abs(diff))} ${diff > 0 ? "ahead of" : "behind"} this bot's (learned from ${why}); following the app from now on. Start the bot with the app's clock (--from-health) to avoid this.`);
  }

  /* ---------------- Firestore: one rules-disabled reader, one signed-in writer per family member ---------------- */
  let admin = null, releaseAdmin = null;
  let adminDone = Promise.resolve();
  await new Promise((resolve, reject) => {
    adminDone = env.withSecurityRulesDisabled(async (ctx) => { admin = ctx.firestore(); resolve(); await new Promise((r) => (releaseAdmin = r)); }).catch((e) => { reject(e); });
  });
  const writers = new Map();
  const dbAs = (uid) => {
    if (!writers.has(uid)) { const ctx = env.authenticatedContext(uid); writers.set(uid, { ctx, db: ctx.firestore() }); }
    return writers.get(uid).db;
  };
  const getDoc = async (p) => { const d = await admin.doc(p).get(); return d.exists ? d.data() : null; };

  /* ---------------- photos (demo/gullick/.build/photos.json, re-read when it changes) ---------------- */
  let manifestCache = { mtime: -1, data: null };
  function manifest() {
    try { const st = statSync(photosPath); if (st.mtimeMs !== manifestCache.mtime) manifestCache = { mtime: st.mtimeMs, data: JSON.parse(readFileSync(photosPath, "utf8")) }; }
    catch { /* keep what we had */ }
    return manifestCache.data;
  }
  const picOk = (p) => p && typeof p.photo === "string" && typeof p.thumb === "string" && p.photo.startsWith("data:image/") && p.thumb.startsWith("data:image/") && p.photo.length <= 250000 && p.thumb.length <= 30000;
  function pictureFor({ shot, kind, salt }) {
    const man = manifest();
    if (shot && man && man.shots && picOk(man.shots[shot])) return { photo: man.shots[shot].photo, thumb: man.shots[shot].thumb, source: "shot " + shot };
    const list = man && man.art && Array.isArray(man.art[kind]) ? man.art[kind].filter(picOk) : [];
    if (list.length) { const v = list[hashStr(String(salt)) % list.length]; return { photo: v.photo, thumb: v.thumb, source: "art " + kind }; }
    const any = man && man.art ? Object.values(man.art).flat().filter(picOk) : [];
    if (any.length) return { photo: any[0].photo, thumb: any[0].thumb, source: "art" };
    if (fallbackJpeg) return { photo: fallbackJpeg, thumb: fallbackJpeg, source: "placeholder" };
    return null;
  }

  /* ---------------- names and posts ---------------- */
  const day1Parties = new Map(); // code -> state
  const memberOf = (code, uid) => (code === G.code ? G.members[uid] : (day1Parties.get(code) || {}).members?.[uid]) || null;
  const nameIn = (code, uid) => { const m = memberOf(code, uid); return (m && m.name) || (M[keyOfUid[uid]] || {}).name || "?"; };
  const postLabel = (code, post) => (code === G.code && post.id === G.fakeId ? `${firstName(nameIn(code, post.memberId))}'s fake "${post.note || post.taskName}"` : `${firstName(nameIn(code, post.memberId))}'s ${post.taskName || "post"}`);
  // the GLKFM feed is mirrored live, so "is the post still there" needs no extra read there
  const postExists = async (code, id) => (code === G.code && G.ready.log ? G.log.has(id) : !!(await getDoc(`parties/${code}/log/${id}`)));
  const isVoided = (id) => !!(G.flags[id] && G.flags[id][G.ownerUid]);
  const hasBallot = (v, uid) => !!(v && v.ballots && Array.isArray(v.ballots[uid]) && v.ballots[uid].length);
  function ollieLatest() {
    const wk = isoWeekKey(new Date(appNow()));
    let best = null;
    for (const p of G.log.values()) if (p.memberId === G.presenterUid && p.weekKey === wk && !isVoided(p.id) && (!best || p.ts > best.ts)) best = p;
    if (!best) for (const p of G.log.values()) if (p.memberId === G.presenterUid && !isVoided(p.id) && (!best || p.ts > best.ts)) best = p; // wrong clock: still the newest one
    return best;
  }

  /* ---------------- the actions, each exactly what the app writes ---------------- */
  // toggleReaction -> setReaction -> firestoreShim.mergeSet: set({ [uid]: { [emoji]: ts } }, { merge: true })
  async function react({ trigger, code, post, key, emoji }) {
    const uid = uidOf(key), what = `${firstName(nameIn(code, uid))} ${emoji} ${postLabel(code, post)}`;
    if (!(await postExists(code, post.id))) return skip(trigger, what, "the post is gone");
    if (post.memberId === uid) return skip(trigger, what, "it's their own post");
    if (!memberOf(code, uid) && !(await getDoc(`parties/${code}/members/${uid}`))) return skip(trigger, what, "not in this party");
    const cur = (await getDoc(`parties/${code}/reactions/${post.id}`)) || {};
    if (cur[uid] && Object.keys(cur[uid]).length) return skip(trigger, what, "already reacted"); // one each: a phone in the audience may be them
    const ok = await write(trigger, what, () => dbAs(uid).doc(`parties/${code}/reactions/${post.id}`).set({ [uid]: { [emoji]: appNow() } }, { merge: true }), { as: uid, doc: `reactions/${post.id}` });
    if (ok) emit({ kind: "react", member: key, who: firstName(nameIn(code, uid)), emoji, text: what, party: code, target: post.id });
    return ok;
  }
  // addComment -> firestoreShim.arrayUnion: set({ items: arrayUnion({ id, authorId, authorName, text, ts }) }, { merge: true })
  async function comment({ trigger, code, post, key, text }) {
    const uid = uidOf(key), t = clip(text);
    const what = `${firstName(nameIn(code, uid))} on ${postLabel(code, post)}: "${t}"`;
    if (!(await postExists(code, post.id))) return skip(trigger, what, "the post is gone");
    if (!memberOf(code, uid) && !(await getDoc(`parties/${code}/members/${uid}`))) return skip(trigger, what, "not in this party");
    const id = stableId(`cm|${code}|${post.id}|${key}|${t}`);
    const cur = await getDoc(`parties/${code}/comments/${post.id}`);
    const items = cur && Array.isArray(cur.items) ? cur.items : [];
    if (items.some((c) => c && (c.id === id || (c.authorId === uid && c.text === t)))) return skip(trigger, what, "already said");
    if (items.length >= 200) return skip(trigger, what, "the post has enough comments");
    const item = { id, authorId: uid, authorName: nameIn(code, uid), text: t, ts: appNow() };
    // Read and append in ONE transaction: two bots at once (the demo's own plus `npm run demo:live`) both pass the check above,
    // and arrayUnion can't merge them (their ts differ). A transaction that lost the race is retried, sees the other comment, stops.
    const ok = await write(trigger, what, () => {
      const db = dbAs(uid), ref = db.doc(`parties/${code}/comments/${post.id}`);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref), now = snap.exists ? (snap.data() || {}).items : null;
        if (Array.isArray(now) && now.some((c) => c && (c.id === id || (c.authorId === uid && c.text === t)))) throw Object.assign(new Error("already said"), { code: "live/duplicate" });
        tx.set(ref, { items: FV.arrayUnion(item) }, { merge: true });
      });
    }, { as: uid, doc: `comments/${post.id}`, id });
    if (ok) { const who = firstName(nameIn(code, uid)); emit({ kind: "comment", member: key, who, text: `${who}: "${t}"`, quote: t, party: code, target: post.id }); }
    return ok;
  }
  // postAppeal -> patchPunishment -> update({ "appeal.text", "appeal.by", "appeal.ts" }) (firestoreShim flattens the patch)
  async function appeal({ trigger, code, wk, key, texts }) {
    const uid = uidOf(key), v = await getDoc(`parties/${code}/punishments/${wk}`);
    const winner = v && v.winner ? v.winner.text : "";
    const t = clip(lineFor(texts, winner));
    const what = `${firstName(nameIn(code, uid))} commented on the result${winner ? ` (${winner})` : ""}: "${t}"`;
    if (!v || v.phase !== "final") return skip(trigger, what, "the vote isn't decided");
    if (v.targetId !== uid) return skip(trigger, what, "it isn't their penalty");
    if (v.appeal && v.appeal.text) return skip(trigger, what, "there is already a comment");
    const ok = await write(trigger, what, () => dbAs(uid).doc(`parties/${code}/punishments/${wk}`).update({ "appeal.text": t, "appeal.by": nameIn(code, uid), "appeal.ts": appNow() }), { as: uid, doc: `punishments/${wk}` });
    if (ok) { const who = firstName(nameIn(code, uid)); emit({ kind: "comment", member: key, who, text: `${who}: "${t}"`, quote: t, party: code, target: null }); }
    return ok;
  }
  // commitEntry -> addEntry (hosted, split): one batch, log/{id} with the small picture + media/{id} with the full photo
  async function postAs({ trigger, code, key, task, caption, picture, id }) {
    const uid = uidOf(key), m = memberOf(code, uid) || (await getDoc(`parties/${code}/members/${uid}`));
    const pts = Math.max(0, Math.round(Number(task.points) || 0));
    const what = `${firstName(nameIn(code, uid))} posted ${task.name} (+${pts})`;
    if (!m) return skip(trigger, what, "not in this party");
    if (!picture) return skip(trigger, what, "no picture available (run npm run demo:photos)");
    if (await getDoc(`parties/${code}/log/${id}`)) return skip(trigger, what, "already posted");
    const ts = appNow();
    const post = {
      memberId: uid, memberName: m.name, avatarSeed: m.avatarSeed ?? null, avatarColor: m.avatarColor ?? null,
      taskId: task.id, taskName: task.name, points: pts, category: task.cat || "Goals",
      note: clip(caption), weekKey: isoWeekKey(new Date(ts)), ts, thumb: picture.thumb,
    };
    const ok = await write(trigger, what, async () => {
      const db = dbAs(uid), b = db.batch();
      b.set(db.doc(`parties/${code}/log/${id}`), post);
      b.set(db.doc(`parties/${code}/media/${id}`), { photo: picture.photo });
      await b.commit();
    }, { as: uid, doc: `log/${id}`, picture: picture.source });
    if (ok) emit({ kind: "post", member: key, who: firstName(nameIn(code, uid)), text: what, party: code, target: id });
    return ok ? { id, ...post } : null;
  }
  // do-join: saveMember(members/{uid}) then rememberParty(users/{uid}/parties/{code} = { code, name, mine: false })
  async function joinAs({ trigger, code, key }) {
    const uid = uidOf(key), fm = M[key];
    const party = await getDoc(`parties/${code}`);
    const what = `${fm.name} joined ${party ? `"${party.name}"` : "the party"} (${code})`;
    if (!party || party.deleted === true) return skip(trigger, what, "the party is gone");
    if (await getDoc(`parties/${code}/members/${uid}`)) return skip(trigger, what, "already a member");
    const data = { name: fm.name, avatarSeed: fm.avatarSeed ?? null, avatarColor: fm.avatarColor ?? null, joinedAt: appNow() };
    const avatar = ((manifest() || {}).avatars || {})[key];
    if (typeof avatar === "string" && /^data:image\/jpeg;base64,/.test(avatar) && avatar.length <= 40000) data.avatarPhoto = avatar;
    const ok = await write(trigger, what, async () => {
      const db = dbAs(uid);
      await db.doc(`parties/${code}/members/${uid}`).set(data);
      await db.doc(`users/${uid}/parties/${code}`).set({ code, name: party.name, mine: false });
    }, { as: uid, doc: `members/${uid}` });
    if (ok) emit({ kind: "join", member: key, who: fm.name, text: `${fm.name} joined "${party.name}"`, party: code });
    return ok;
  }
  // add-custom -> addToParty -> arrayAdd -> set({ customTasks: arrayUnion(task) }, { merge: true })
  async function addTask({ trigger, code, key, task }) {
    const uid = uidOf(key);
    const item = { id: "custom__" + stableId(`task|${code}|${task.name}`), name: task.name, points: task.points, cat: task.cat || "Goals", addedBy: uid, freq: task.freq || null };
    const ok = await write(trigger, `${firstName(nameIn(code, uid))} added the task ${task.name} to ${code}`, () => dbAs(uid).doc(`parties/${code}`).set({ customTasks: FV.arrayUnion(item) }, { merge: true }), { as: uid, doc: "party customTasks" });
    if (ok) emit({ kind: "other", member: key, who: firstName(nameIn(code, uid)), text: `${firstName(nameIn(code, uid))} added the task ${task.name}`, party: code });
    return ok ? item : null;
  }

  /* ---------------- scripts: a list of steps, each re-checked when its turn comes ---------------- */
  function runSteps(trigger, steps, ctx) {
    for (const s of steps || []) later(s.afterMs, async () => {
      if (ctx.still && !ctx.still()) return skip(trigger, `${M[s.member].name}'s ${s.react ? "reaction" : "comment"}`, ctx.stillWhy || "the situation changed");
      let post = ctx.post;
      if (s.on === "fake") post = G.log.get(G.fakeId) || null;
      else if (s.on === "ollieLatest") post = ollieLatest();
      if (s.appeal != null) return appeal({ trigger, code: ctx.code, wk: ctx.wk, key: s.member, texts: s.appeal });
      if (!post) return skip(trigger, `${M[s.member].name}'s ${s.react ? "reaction" : "comment"}`, s.on === "ollieLatest" ? "Ollie has no post this week" : "no post to answer");
      if (s.react) return react({ trigger, code: ctx.code, post, key: s.member, emoji: s.react });
      if (s.comment) return comment({ trigger, code: ctx.code, post, key: s.member, text: lineFor(s.comment, ctx.winner) });
    });
  }

  /* ---------------- GLKFM triggers ---------------- */
  function onOlliePost(p) {
    say(`live: Ollie posted ${p.taskName} (${p.id}); the family is on it`);
    record("ollieLivePost", `saw ${postLabel(G.code, p)} (${p.id})`, { ok: true, post: p.id });
    touched.add("post");
    const who = firstName(nameIn(G.code, p.memberId));
    emit({ kind: "post", member: keyOfUid[p.memberId] || ownerKey, who, text: `${who} posted ${p.taskName || "a post"}${Number.isFinite(Number(p.points)) ? ` (+${Number(p.points)})` : ""}`, target: p.id });
    runSteps("ollieLivePost", (live.ollieLivePost || {}).steps, { code: G.code, post: p });
    if (ambientOn("post")) later(live.ambient.afterMs || 24000, () => ambient(p.id, p.id));
  }
  /* ambient.after: "post" (afterMs after Ollie's live post) or "vote" (afterMs after Ollie's ballot decides the vote). On
     stage it is "vote": a whole new card at the top of Standings > Posts between the post and the void would move Matthew's
     fake under the presenter's finger, and the tap would void the wrong post. */
  const ambientOn = (when) => !!live.ambient && live.ambient.enabled !== false && (live.ambient.after || "post") === when;
  let lastAmbientAt = 0, lastAmbientId = null; // the gap counts only while that post still exists (a reset wipes it)
  /* One family member posts a photo, so that the phones keep moving. At most one per reason (why): the post's id is made from it,
     so a bot that was restarted finds the post and adds nothing. forPost = the live post it follows. */
  async function ambient(why, forPost = null) {
    const key = "ambient|" + why;
    if (G.handled.has(key)) return false;
    G.handled.add(key);
    if (G.log.has(stableId(`ambient|${G.code}|${why}`))) return skip("ambient", "a family member posts a photo", "already posted for this one");
    if (forPost && !G.log.has(forPost)) return skip("ambient", "a family member posts a photo", "Ollie's post is gone");
    const gap = Number(live.ambient.minGapMs ?? 600000);
    if (forPost && lastAmbientAt && G.log.has(lastAmbientId) && appNow() - lastAmbientAt < gap) return skip("ambient", "a family member posts a photo", `someone already posted ${Math.round((appNow() - lastAmbientAt) / 1000)} s ago`);
    const tasks = ((G.party && Array.isArray(G.party.customTasks) && G.party.customTasks.length ? G.party.customTasks : family.tasks) || [])
      .map((t) => ({ ...t, kind: t.kind || ((family.tasks || []).find((x) => x.id === t.id) || {}).kind || kindOfTaskName(t.name) }));
    const now = appNow();
    const res = pickAmbient({ candidates: live.ambient.candidates, posts: [...G.log.values()], flags: G.flags, ownerUid: G.ownerUid, memberIds: Object.keys(G.members).length ? Object.keys(G.members) : family.members.map((m) => m.uid), uidOf, tasks, now, exclude: [G.targetUid, G.presenterUid] });
    if (!res.ok) return skip("ambient", "a family member posts a photo", res.why);
    const { cand, task } = res;
    // one ambient post per live post of Ollie's, whoever it turns out to be (a restarted bot finds it and posts nothing more)
    const id = stableId(`ambient|${G.code}|${why}`);
    if (G.log.has(id) || (await getDoc(`${PP}/log/${id}`))) return skip("ambient", "a family member posts a photo", "already posted for this one");
    const picture = pictureFor({ shot: cand.shot, kind: task.kind, salt: id });
    const post = await postAs({ trigger: "ambient", code: G.code, key: cand.member, task, caption: cand.caption || "", picture, id });
    if (post) { lastAmbientAt = appNow(); lastAmbientId = post.id; runSteps("ambient", live.ambient.steps, { code: G.code, post }); }
    return !!post;
  }
  function onVoid(v) {
    say(`live: Ollie voided Matthew's fake post; Matthew has thoughts`);
    record("fakeVoided", `saw the void of ${G.fakeId}`, { ok: true });
    touched.add("void");
    const fake = G.log.get(G.fakeId), by = firstName(nameIn(G.code, G.ownerUid));
    emit({ kind: "void", member: keyOfUid[G.ownerUid] || ownerKey, who: by, text: `${by} voided ${fake ? `${firstName(nameIn(G.code, fake.memberId))}'s fake post` : "the fake post"}`, target: G.fakeId });
    runSteps("fakeVoided", (live.fakeVoided || {}).steps, { code: G.code, post: G.log.get(G.fakeId) || null, still: () => isVoided(G.fakeId), stillWhy: "the void was taken back" });
  }
  function onDecided(wk, v) {
    say(`live: the penalty vote for ${v.targetName} is decided: ${v.winner ? v.winner.text : "?"}`);
    record("voteDecided", `saw the result for ${v.targetName} (${wk}): ${v.winner ? v.winner.text : "?"}`, { ok: true, week: wk });
    const mine = hasBallot(v, G.presenterUid);
    if (mine) touched.add("ballot");
    emit({ kind: "vote", member: mine ? (keyOfUid[G.presenterUid] || ownerKey) : null, who: mine ? firstName(nameIn(G.code, G.presenterUid)) : null,
      text: `${firstName(v.targetName || nameIn(G.code, v.targetId))}: ${v.winner ? v.winner.text : "decided"}`, target: null, week: wk });
    runSteps("voteDecided", (live.voteDecided || {}).steps, { code: G.code, wk, winner: v.winner ? v.winner.text : "", still: () => !!G.puns[wk] && G.puns[wk].phase === "final", stillWhy: "the vote was re-opened" });
    if (ambientOn("vote")) {
      // one per live post of Ollie's (the same id as with "post", so a restarted bot never posts a second one); without a
      // post of his this week, one per result
      const o = ollieLatest(), fresh = o && o.weekKey === isoWeekKey(new Date(appNow()));
      later(live.ambient.afterMs || 12000, () => (fresh ? ambient(o.id, o.id) : ambient(`vote|${wk}|${v.decidedAt}`)));
    }
  }

  /* ---------------- listeners (re-subscribe after an error, e.g. while the emulator is being wiped) ---------------- */
  const unsubs = new Map();
  function watch(name, make, onSnap, onReset) {
    if (stopped) return;
    try {
      unsubs.set(name, make().onSnapshot((s) => { try { onSnap(s); } catch (e) { errors.push({ at: new Date().toISOString(), what: name, error: String(e && e.stack || e).slice(0, 400) }); say(`live: ERROR handling ${name}: ${e && e.message}`); } }, (e) => {
        say(`live: lost live updates for ${name} (${(e && e.code) || e}); trying again in 2 s`);
        if (onReset) onReset();
        unsubs.delete(name);
        later(2000 / timeScale, () => watch(name, make, onSnap, onReset));
      }));
    } catch (e) { say(`live: couldn't watch ${name}: ${e && e.message}`); later(2000 / timeScale, () => watch(name, make, onSnap, onReset)); }
  }
  const PP = `parties/${G.code}`;
  // A wipe or a reseed (run.mjs --reset) arrives as a burst of changes; nothing in a burst counts as the presenter's live action
  // unless it carries the app's current time.
  const burst = [];
  const busy = (n) => { const t = Date.now(); for (let i = 0; i < n; i++) burst.push(t); while (burst.length && t - burst[0] > 10000) burst.shift(); return burst.length > 8; };
  watch("party", () => admin.doc(PP), (d) => { G.party = d.exists ? d.data() : null; G.ready.party = true; });
  watch("members", () => admin.collection(PP + "/members"), (s) => { const o = {}; s.docs.forEach((d) => (o[d.id] = d.data())); G.members = o; G.ready.members = true; });
  watch("flags", () => admin.collection(PP + "/flags"), (s) => {
    const initial = !G.ready.flags; G.ready.flags = true;
    const o = {}; s.docs.forEach((d) => (o[d.id] = (d.data() || {}).voters || {})); G.flags = o;
    const v = G.fakeId && G.flags[G.fakeId] && G.flags[G.fakeId][G.ownerUid];
    if (!v) return;
    const key = "void|" + v;
    if (G.handled.has(key)) return;
    G.handled.add(key);
    const fresh = Math.abs(appNow() - v) <= freshMs;
    const brandNew = !busy(initial ? 0 : s.docChanges().length) && !initial && s.docChanges().length <= 3 && v > G.maxTs; // a void made after the bot started
    if (!fresh && !brandNew) return;
    if (!fresh) learnFrom(v, "the void");
    onVoid(v);
  }, () => { G.ready.flags = false; });
  watch("punishments", () => admin.collection(PP + "/punishments"), (s) => {
    const initial = !G.ready.puns; G.ready.puns = true;
    const changes = s.docChanges(), bulk = busy(initial ? 0 : changes.length);
    for (const ch of changes) {
      const wk = ch.doc.id;
      if (ch.type === "removed") { delete G.puns[wk]; delete G.phase[wk]; continue; }
      const v = ch.doc.data(), was = G.phase[wk];
      G.puns[wk] = v; G.phase[wk] = v.phase;
      if (v.phase !== "final" || v.targetId !== G.targetUid) continue;
      const key = "vote|" + wk + "|" + v.decidedAt;
      if (G.handled.has(key)) continue;
      const fresh = Math.abs(appNow() - (Number(v.decidedAt) || 0)) <= freshMs;
      const brandNew = !bulk && !initial && was !== "final" && changes.length <= 3 && Number(v.decidedAt) > G.maxTs; // decided after the bot started
      if (!fresh && !brandNew) continue;
      G.handled.add(key);
      if (!fresh) learnFrom(Number(v.decidedAt), "the vote result");
      onDecided(wk, v);
    }
  }, () => { G.ready.puns = false; });
  watch("log", () => admin.collection(PP + "/log"), (s) => {
    const initial = !G.ready.log; G.ready.log = true;
    const changes = s.docChanges(), added = changes.filter((c) => c.type === "added");
    const maxBefore = G.maxTs, bulk = busy(initial ? 0 : changes.length);
    for (const ch of changes) {
      if (ch.type === "removed") { G.log.delete(ch.doc.id); continue; }
      const p = { id: ch.doc.id, ...ch.doc.data() };
      G.log.set(p.id, p);
    }
    for (const ch of added) {
      const p = G.log.get(ch.doc.id);
      if (p && p.memberId === G.presenterUid && !initial && !bulk) touched.add("post"); // a new post of Ollie's: no longer the seed
      if (!p || p.memberId !== G.presenterUid || G.handled.has("post|" + p.id)) continue;
      G.handled.add("post|" + p.id);
      const fresh = Math.abs(appNow() - p.ts) <= freshMs;
      const brandNew = !bulk && !initial && added.length <= 3 && p.ts > maxBefore; // a single new post, newer than anything before it
      if (!fresh && !brandNew) continue;
      if (!fresh) learnFrom(p.ts, "Ollie's new post");
      onOlliePost(p);
    }
    for (const p of G.log.values()) if (p.ts > G.maxTs) G.maxTs = p.ts;
  }, () => { G.ready.log = false; });

  /* ---------------- Day 1 ---------------- */
  const D1 = { ...(live.day1 || {}) };
  let latestDay1 = null;
  const emailCache = new Map();
  async function ownerEmail(uid) {
    if (emailCache.has(uid)) return emailCache.get(uid);
    const r = await fetch(`http://${host}:${authPort}/identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer owner" }, body: JSON.stringify({ localId: [uid] }), signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) throw new Error("auth lookup " + r.status);
    const b = await r.json();
    const email = (b.users && b.users[0] && b.users[0].email) || null;
    if (email) emailCache.set(uid, email);
    return email;
  }
  /* Any new party that isn't a family member's own counts as the Day 1 party: on stage only the brand-new phone makes one.
     The email typed on stage is only compared to say so in the log; a typo ("ollie@exmaple.com") must not silently turn
     off the whole scene (no family, no first post). "Try a demo team" parties are skipped before this (p.demo). */
  async function isDay1Party(code, p) {
    if (keyOfUid[p.ownerId] || /^gk_/.test(String(p.ownerId))) return false; // a family member's own party
    const want = String(day1.account.email).toLowerCase();
    let email = null;
    try { email = await ownerEmail(p.ownerId); } catch {}
    if (email && email.toLowerCase() !== want) say(`live: party ${code} "${p.name}" was made by ${email}, not ${day1.account.email} (a typo?); it counts as the Day 1 party anyway`);
    return true;
  }
  const checking = new Set();
  async function considerParty(code, p, initial) {
    const created = Number(p.createdAt) || 0;
    const recent = Math.abs(appNow() - created) <= (Number(D1.recentPartyMs) || 30 * MIN);
    if (initial && !recent) return;
    if (!(await isDay1Party(code, p))) return;
    if (!recent) learnFrom(created, "the new Day 1 party");
    registerDay1(code, p);
  }
  /* Starts to follow a new Day 1 party. The family joins when the stage says so, else joinWaitMs after the invited person, else
     momWaitMs after the party appeared (live.json); startDay1 runs only once. */
  function registerDay1(code, p) {
    if (day1Parties.has(code) || stopped) return;
    const momUid = uidOf(day1.invitee);
    const st = { code, name: p.name, ownerId: p.ownerId, createdAt: p.createdAt, seenAt: appNow(), members: {}, momJoinedAt: null, startedAt: null, reason: null, firstPostId: null, gone: false };
    day1Parties.set(code, st);
    if (!latestDay1 || (Number(p.createdAt) || 0) >= (Number(day1Parties.get(latestDay1).createdAt) || 0)) latestDay1 = code;
    say(`live: Day 1 party ${code} "${p.name}" by ${day1.account.email}; waiting for ${M[day1.invitee] ? M[day1.invitee].name : "the invitee"} to join`);
    record("day1", `saw the new party ${code} "${p.name}"`, { ok: true, code });
    touched.add("day1");
    const by = (day1.account && day1.account.name) || firstName((M[ownerKey] || {}).name) || "Ollie";
    emit({ kind: "party", member: ownerKey, who: by, text: `${by} started "${p.name}"`, party: code, scene: "day1" });
    watch("day1 members " + code, () => admin.collection(`parties/${code}/members`), (s) => {
      const o = {}; s.docs.forEach((d) => (o[d.id] = d.data())); st.members = o;
      if (!st.momJoinedAt && momUid && o[momUid]) {
        st.momJoinedAt = appNow();
        say(`live: ${o[momUid].name || "Mom"} joined ${code}`);
        record("day1", `${o[momUid].name || "Mom"} joined ${code}`, { ok: true, code });
        emit({ kind: "join", member: day1.invitee, who: o[momUid].name || (M[day1.invitee] || {}).name || "Mom", text: `${o[momUid].name || "Mom"} joined "${st.name}"`, party: code, scene: "day1" });
        later(Number(D1.joinWaitMs) || 0, () => startDay1(st, `${M[day1.invitee].name} joined`)); // the stage's "Everyone's in" beat comes first (trigger "day1")
      }
    });
    later(Number(D1.momWaitMs) || 60000, () => {
      if (!st.startedAt && !st.gone && latestDay1 === code) startDay1(st, `${M[day1.invitee] ? M[day1.invitee].name : "the invitee"} hadn't joined after ${Math.round((Number(D1.momWaitMs) || 60000) / 1000)} s`);
    });
  }
  function startDay1(st, why) {
    if (st.startedAt || st.gone || stopped) return false;
    st.startedAt = appNow(); st.reason = why;
    say(`live: Day 1 (${why}): the family joins ${st.code}`);
    for (const j of day1.joiners || []) later(j.afterMs, () => (st.gone ? false : joinAs({ trigger: "day1", code: st.code, key: j.member })));
    if (day1.firstPost) later(day1.firstPost.afterMs, () => day1FirstPost(st));
    return true;
  }
  async function day1FirstPost(st) {
    const fp = day1.firstPost, key = fp.member, uid = uidOf(key);
    const id = stableId(`day1post|${st.code}|${key}`);
    const party = await getDoc(`parties/${st.code}`);
    if (!party || party.deleted === true) { st.gone = true; return skip("day1", `${M[key].name}'s first post`, "the party is gone"); }
    if (!(await getDoc(`parties/${st.code}/members/${uid}`))) await joinAs({ trigger: "day1", code: st.code, key });
    const tasks = (Array.isArray(party.customTasks) ? party.customTasks : []).filter(validTask);
    let task = matchTask(tasks, fp.taskMatch) || tasks[0] || null;
    if (!task && D1.fallbackTask) task = await addTask({ trigger: "day1", code: st.code, key, task: D1.fallbackTask });
    if (!task) return skip("day1", `${M[key].name}'s first post`, "the party has no task to post");
    const kind = (D1.fallbackTask && task.name === D1.fallbackTask.name && D1.fallbackTask.kind) || kindOfTaskName(task.name);
    const picture = pictureFor({ shot: fp.shot, kind, salt: id });
    const post = await postAs({ trigger: "day1", code: st.code, key, task, caption: fp.caption || "", picture, id });
    if (!post) return false;
    st.firstPostId = id;
    runSteps("day1", D1.afterFirstPost, { code: st.code, post, still: () => !st.gone, stillWhy: "the party is gone" });
    return true;
  }
  if (day1) {
    watch("parties", () => admin.collection("parties"), (s) => {
      const initial = !G.ready.parties; G.ready.parties = true;
      for (const ch of s.docChanges()) {
        const code = ch.doc.id, p = ch.doc.data();
        const st = day1Parties.get(code);
        if (ch.type === "removed" || (p && p.deleted === true)) { if (st) st.gone = true; continue; }
        if (!initial && ch.type === "added" && code !== G.code) touched.add("party"); // any new party (a demo team too): not the seed any more
        if (code === G.code || st || checking.has(code) || !p || !p.ownerId) continue;
        if (p.demo === true || p.demoSeeded === true) continue; // "Try a demo team" / "Fill with demo activity": not the Day 1 party
        checking.add(code);
        considerParty(code, p, initial).catch((e) => say(`live: couldn't check party ${code}: ${e && e.message}`)).finally(() => checking.delete(code));
      }
    }, () => { G.ready.parties = false; });
  }

  /* What the presenter has changed since the bot started (status().touched; the stage's "fresh" is this being empty). The void
     and Ollie's ballot are read off the live state too, so a change the bot didn't react to (an old timestamp) still counts. */
  function presenterTouched() {
    const t = new Set(touched);
    if (G.fakeId && isVoided(G.fakeId)) t.add("void");
    const cur = G.puns[isoWeekKey(new Date(appNow()))];
    if (hasBallot(cur, G.presenterUid)) t.add("ballot");
    return [...t];
  }

  /* ---------------- ready ---------------- */
  const t0 = Date.now();
  while (!Object.values(G.ready).every(Boolean) && Date.now() - t0 < 20000) await sleep(50);
  // Each member's signed-in connection is opened now, not on their first reaction: the first request on a new connection takes a
  // few hundred milliseconds (seconds on a busy machine), which would make the first wave of reactions late and bunched up.
  await Promise.all(family.members.map((m) => dbAs(m.uid).doc(PP).get().catch(() => null)));
  const newest = Math.max(0, ...[...G.log.values()].map((p) => p.ts || 0));
  say(`live: watching ${G.party ? `"${G.party.name}" (${G.code}, ${G.log.size} posts)` : `${G.code} (not there yet)`}${day1 ? ` and new Day 1 parties by ${day1.account.email}` : ""}; app clock ${new Date(appNow()).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}${offset ? ` (${fmtAhead(offset)} ${offset > 0 ? "ahead" : "behind"})` : ""}`);
  if (newest > appNow() + 2 * MIN) say(`live: WARNING the newest post is ${fmtAhead(newest - appNow())} in this bot's future: the app's clock is probably ahead (--rehearse). Start the bot with --from-health; until then it learns the clock from the presenter's first live action.`);

  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      timers.forEach(clearTimeout); timers.clear();
      for (const u of unsubs.values()) try { u(); } catch {}
      unsubs.clear();
      for (const { db } of writers.values()) await db.terminate().catch(() => {});
      if (releaseAdmin) releaseAdmin();
      await adminDone.catch(() => {});
      if (!givenEnv) await env.cleanup().catch(() => {});
    },
    status() {
      const n = (f) => fired.filter(f).length;
      return {
        running: !stopped, party: G.code, startedAt: new Date(startedAt).toISOString(), clockOffsetMs: offset, appNow: new Date(appNow()).toISOString(),
        watching: { ...G.ready }, posts: G.log.size, scheduled: timers.size,
        // done: writes the rules accepted (each has the uid it was made as); "saw ..." lines are detections, not counted
        counts: { done: n((f) => f.ok === true && !!f.as), skipped: n((f) => f.skipped), failed: n((f) => f.ok === false && !f.skipped) },
        fired: fired.slice(), errors: errors.slice(),
        events: events.slice(-60), touched: presenterTouched(),
        day1Code: latestDay1 && !day1Parties.get(latestDay1).gone ? latestDay1 : null, // the newest Day 1 party (for the stage's setStageState)
        day1: [...day1Parties.values()].map(({ members, ...st }) => ({ ...st, members: Object.keys(members || {}).length })),
      };
    },
    /** "day1": the family joins the newest Day 1 party now (with or without Mom). "ambient": someone posts now. */
    async trigger(name) {
      if (name === "day1") { const st = latestDay1 && day1Parties.get(latestDay1); return st ? startDay1(st, "started by hand") : false; }
      if (name === "ambient") return live.ambient ? ambient("manual|" + Date.now()) : false;
      throw new Error(`unknown trigger ${JSON.stringify(name)} (day1, ambient)`);
    },
  };
}

/* ================================================================================================================================
   CLI
   ================================================================================================================================ */
const HELP = `node scripts/demo/live.mjs [options]        (DEMO_PORT_SET=<k> picks the port set; default 0)

  --offset <ms>         the app's clock offset (what /__health calls clockOffset; negative when the app runs behind)
  --from-health <url>   read the offset from a running demo (default http://127.0.0.1:<app port>/__health)
  --quiet               only the live: lines
  -h, --help            this text

Starts the live family against the running demo's emulators and keeps going until Ctrl-C.`;
const canConnect = (port, host = "127.0.0.1") => new Promise((res) => {
  const s = net.connect({ host, port }); const done = (v) => { s.destroy(); res(v); };
  s.setTimeout(800, () => done(false)); s.once("connect", () => done(true)); s.once("error", () => done(false));
});
async function main(argv) {
  const a = { offset: null, health: null, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--offset") { a.offset = Number(argv[++i]); if (!Number.isFinite(a.offset)) throw new Error("--offset needs a number of milliseconds"); }
    else if (x === "--from-health") a.health = argv[++i];
    else if (x === "--quiet") a.quiet = true;
    else if (x === "-h" || x === "--help") { console.log(HELP); return 0; }
    else throw new Error(`Unknown option ${x}\n\n${HELP}`);
  }
  const P = portSet();
  const stamp = () => new Date().toTimeString().slice(0, 8);
  const say = (l) => console.log(`${stamp()} ${l}`);
  const info = (l) => { if (!a.quiet) say(l); };
  let offset = a.offset;
  if (offset == null) {
    const url = a.health || `http://127.0.0.1:${P.app}/__health`;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
      const h = await r.json();
      offset = Number(h.clockOffset) || 0;
      info(`App clock from ${url}: ${offset ? `${(Math.abs(offset) / 3600000).toFixed(2)} h ${offset > 0 ? "ahead of" : "behind"} this Mac` : "the real clock"}`);
    } catch {
      offset = 0;
      info(`Couldn't read ${url}; using the real clock. A running demo's phones are usually on another one: pass --offset or --from-health.`);
    }
  }
  info(`Port set ${P.set}: firestore ${P.firestore}, auth ${P.auth}`);
  for (let i = 0; !(await canConnect(P.firestore)); i++) {
    if (i === 0) info(`Waiting for the Firestore emulator on ${P.firestore}…`);
    if (i > 120) throw new Error(`No Firestore emulator on port ${P.firestore}. Start the demo first (npm run demo${P.set ? ` -- --ports ${P.set}` : ""}).`);
    await sleep(500);
  }
  const handle = await startLiveFamily({ firestorePort: P.firestore, authPort: P.auth, clockOffsetMs: offset, log: say });
  let stopping = false;
  const stop = async (sig) => {
    if (stopping) process.exit(130);
    stopping = true;
    const s = handle.status();
    await handle.stop();
    info(`${sig}: stopped. ${s.counts.done} done, ${s.counts.skipped} skipped, ${s.counts.failed} failed.`);
    process.exit(s.counts.failed ? 1 : 0);
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => stop(sig));
  return null; // keep running
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { if (code != null) process.exit(code); }, (e) => { console.error("live.mjs: " + ((e && e.message) || e)); process.exit(1); });
}
