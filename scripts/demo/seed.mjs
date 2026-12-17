#!/usr/bin/env node
// Seeds the "Gullick Family" demo party into the local Firebase emulators (Auth + Firestore).
//
//   node scripts/demo/seed.mjs [--now <ISO>] [--no-auth] [--quiet]
//
// Everything comes from demo/gullick/family.json; photos come from demo/gullick/.build/photos.json (made by
// scripts/demo/photos.py) or, when that file is missing, a small built-in placeholder picture.
//
// Time model (all local time, the Mac's zone): "day" d is the local Monday 00:00 of the week that contains `now`, plus d
// calendar days. Week w (negative) is the ISO week that starts on day 7*w. The seed is deterministic for a given `now`.
//
// The library half (isoWeekKey, planFamily, seedFamily) has no side effects at import time.
import { portSet, setPaths } from "./ports.mjs";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_FAMILY_PATH = resolve(ROOT, "demo/gullick/family.json");
// DEMO_PHOTOS_BUILD (also read by scripts/demo/photos.py) points both at another build folder, e.g. for a test
export const DEFAULT_PHOTOS_PATH = process.env.DEMO_PHOTOS_BUILD ? resolve(process.env.DEMO_PHOTOS_BUILD, "photos.json") : resolve(ROOT, "demo/gullick/.build/photos.json");
export const SUMMARY_PATH = setPaths().summary; // demo/.logs/seed-summary.json for port set 0 (scripts/demo/ports.mjs)
const PORTS = portSet();

/** A 96x96 grey placeholder JPEG, used for every picture when there is no photo manifest (so tests run without python). */
export const FALLBACK_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA4KCw0LCQ4NDA0QDw4RFiQXFhQUFiwgIRokNC43NjMuMjI6QVNGOj1OPjIySGJJTlZYXV5dOEVmbWVabFNbXVn/2wBDAQ8QEBYTFioXFypZOzI7WVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVlZWVn/wAARCABgAGADASIAAhEBAxEB/8QAGQABAQEBAQEAAAAAAAAAAAAAAAMCAQQG/8QAJBABAAIBAgUFAQAAAAAAAAAAAAEDAhExEiEyUXEEIkFCsYH/xAAWAQEBAQAAAAAAAAAAAAAAAAAAAQL/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwD7oBpAAAAAAAAAAAAAAAGMrMMd8oBsYi3CftH9bAAAAAAABi2eGvKQRut19uO3zPdEFQVqt4OU9P4kCPdu6lROtfjkqjQAAAAxdGtWTYDwCttXBzjp/ElZAbqrmye2MbyC/p40r8yq5EaRERtDqNAAAAAAObp5UYT3jwqAlFGEd58ypEREaRGkOgAAAAAAAAAAAAAAAAP/2Q==";

/** exactly the app's REACTION_EMOJI (the heart carries U+FE0F) */
export const REACTION_EMOJI = ["❤️", "\u{1F525}", "\u{1F44F}", "\u{1F602}", "\u{1F4AA}"];

const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PARTY_KEYS = ["name", "code", "createdAt", "ownerId", "mode", "theme", "themeGenCount", "punishmentPool", "customTasks", "demo", "demoSeeded", "deleted", "deletedAt"];
const POST_KEYS = ["memberId", "memberName", "avatarSeed", "avatarColor", "taskId", "taskName", "points", "category", "note", "thumb", "weekKey", "ts"];
const LIMITS = { photo: 200000, thumb: 24000, avatar: 30000, video: 700000 }; // video: the rules' cap for footage.video
const AVATAR_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const JPEG_URI = "data:image/jpeg;base64,";
const VIDEO_RE = /^data:video\/(mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/;
/** a manifest picture the app and the rules accept: JPEG data URIs within the limits */
const goodPic = (e) => !!e && typeof e.photo === "string" && typeof e.thumb === "string" && e.photo.startsWith(JPEG_URI) && e.thumb.startsWith(JPEG_URI)
  && e.photo.length <= LIMITS.photo && e.thumb.length <= LIMITS.thumb;
/** a manifest clip (scripts/demo/photos.py "videos"): stored like the app stores penalty video proof, poster as the photo */
const goodClip = (v) => !!v && typeof v.video === "string" && v.video.length <= LIMITS.video && VIDEO_RE.test(v.video)
  && typeof v.poster === "string" && v.poster.startsWith(JPEG_URI) && v.poster.length <= LIMITS.photo;

/* ----------------------------------------------------------------------------------------------------------------
   The app's own week key (podium-or-penalty.html, isoWeekKey): the LOCAL calendar date, ISO-week maths in UTC.
   ---------------------------------------------------------------------------------------------------------------- */
export function isoWeekKey(dt) {
  const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((d - yStart) / 86400000 + 1) / 7);
  return d.getUTCFullYear() + "-W" + String(wk).padStart(2, "0");
}
const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() + "." + (d.getMonth() + 1) + "." + d.getDate(); };
const normNom = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();

/* ---------------------------------------------- deterministic randomness ---------------------------------------------- */
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Every random choice (who posts what and when, captions, reactions, votes) follows from this number and the label given to rngFor.
const SEED = 0x474c4b46; // "GLKF"
const rngFor = (label) => mulberry32((SEED ^ hashStr(label)) >>> 0);
const rint = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1)); // inclusive
const pick = (r, a) => a[Math.floor(r() * a.length)];
const chance = (r, p) => r() < p;
function shuffle(r, a) { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
function makeIds(r, taken) {
  return () => {
    for (;;) {
      let s = "";
      for (let i = 0; i < 9; i++) s += "0123456789abcdefghijklmnopqrstuvwxyz"[Math.floor(r() * 36)];
      if (!taken.has(s)) { taken.add(s); return s; }
    }
  };
}

/* ---------------------------------------------- local calendar ---------------------------------------------- */
function makeClock(now) {
  const ws = new Date(now); ws.setHours(0, 0, 0, 0);
  ws.setDate(ws.getDate() - ((ws.getDay() || 7) - 1)); // local Monday 00:00
  const weekStart = ws.getTime();
  const dayStart = (day) => { const d = new Date(weekStart); d.setDate(d.getDate() + day); return d.getTime(); };
  /** local wall-clock time on day `day`, minutes after midnight (setDate/setHours, so daylight saving is handled) */
  const atMin = (day, minutes) => { const d = new Date(weekStart); d.setDate(d.getDate() + day); d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0); return d.getTime(); };
  const at = (day, hhmm) => { const [h, m] = hhmm.split(":").map(Number); return atMin(day, h * 60 + m); };
  const dayOf = (ts) => { let d = Math.floor((ts - weekStart) / DAY); while (dayStart(d) > ts) d--; while (dayStart(d + 1) <= ts) d++; return d; };
  return { weekStart, dayStart, atMin, at, dayOf, todayIdx: dayOf(now), weekKeyOfDay: (day) => isoWeekKey(new Date(atMin(day, 720))) };
}

/* When a task is usually done (minutes after local midnight). The app does not care; this only makes the feed believable. */
const WINDOWS = {
  sleep: [[360, 540]], walk: [[360, 540], [1020, 1200]], workout: [[360, 510], [1020, 1170]], run: [[360, 540], [1020, 1140]],
  bike: [[420, 1110]], sport: [[900, 1200]], hike: [[480, 840]], yoga: [[360, 510], [1080, 1260]], phone: [[1260, 1290]],
  read: [[420, 510], [1170, 1290]], puzzle: [[480, 660]], music: [[900, 1260]], cook: [[1020, 1170]], dishes: [[1140, 1290], [480, 540]],
  clean: [[600, 1020]], laundry: [[600, 1140]], yard: [[600, 960]], garden: [[480, 720]], bake: [[660, 960]], mealprep: [[840, 1080]],
  call: [[720, 1200]], dinner: [[1080, 1200]], help: [[600, 1020]],
};
const WEEKEND_WINDOWS = { sport: [[540, 1020]] };
const DEFAULT_WINDOW = [[360, 1290]];

/* ======================================================================================================================
   planFamily: PURE. Works out every document and account; no I/O.
   ====================================================================================================================== */
export function planFamily({ family, now, photos }) {
  now = Math.floor(Number(now));
  if (!Number.isFinite(now)) throw new Error("planFamily: 'now' must be a time in milliseconds");
  const C = makeClock(now);
  const cutoff = now - 12 * MIN;           // newest a seeded post may be
  const latestTs = now - 5 * MIN;          // nothing seeded is newer than this
  const today = C.todayIdx;                // 0 = Monday of the demo week
  const curWeek = isoWeekKey(new Date(now));
  const P = family.party, code = P.code;
  const members = family.members;
  const M = Object.fromEntries(members.map((m) => [m.key, m]));
  const uidOf = (k) => M[k].uid;
  const owner = M[P.owner];
  const tasks = family.tasks;
  const T = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const createdAt = C.at(P.createdDay, P.createdTime);
  const firstDay = P.createdDay + 1;
  const cv = family.currentVote;
  const voteTarget = cv.target;
  const fakePosts = family.thisWeek.posts.filter((p) => p.fake);
  const fakeIds = new Set(fakePosts.map((p) => p.id));
  const fakeMember = fakePosts[0] ? fakePosts[0].member : null;
  const leader = "grandma"; // the one who posts every day and leads the week (family.json "about" texts)
  const liveTask = family.thisWeek.liveTask;
  const notes = [];

  /* ---------------- members joining ---------------- */
  const joinRng = rngFor("join");
  const joinedAt = {};
  members.forEach((m) => { joinedAt[m.key] = m.key === owner.key ? createdAt : createdAt + rint(joinRng, 4, 170) * MIN + rint(joinRng, 0, 59) * 1000; });

  /* ---------------- streak rules ----------------
     Members with streakDays N post on each of the last N days ending today (or ending yesterday when it is too early
     today to have posted); the day before that run is left empty so the streak reads exactly N. Grandma posts daily. */
  const todayFeasible = today === 0 || cutoff >= C.dayStart(today) + 6 * HOUR + 30 * MIN;
  const streakEnd = todayFeasible ? today : today - 1;
  const DAILY = new Set([leader]);
  const required = (k, day) => {
    if (day < firstDay || day > streakEnd) return false;
    if (DAILY.has(k)) return true;
    const n = M[k].streakDays || 0;
    return n > 0 && day > streakEnd - n;
  };
  const gapDay = (k) => (!DAILY.has(k) && M[k].streakDays ? streakEnd - M[k].streakDays : null);

  /* ---------------- the post book ---------------- */
  const posts = [];
  const idRng = rngFor("ids");
  const taken = new Set([...family.thisWeek.posts, ...family.lastWeekend.posts].map((p) => p.id));
  const newId = makeIds(idRng, taken);
  const addPost = (p) => { p.day = C.dayOf(p.ts); p.wk = isoWeekKey(new Date(p.ts)); posts.push(p); return p; };
  const removePost = (p) => { const i = posts.indexOf(p); if (i >= 0) posts.splice(i, 1); };
  const postsOf = (k, f) => posts.filter((p) => p.m === k && (!f || f(p)));
  const canPost = (k, tid, day, wk) => {
    const f = T[tid].freq;
    if (!f) return true;
    if (f.type === "day") return postsOf(k, (p) => p.t === tid && p.day === day).length < f.limit;
    if (f.type === "week") return postsOf(k, (p) => p.t === tid && p.wk === wk).length < f.limit;
    return true;
  };
  const windowsFor = (kind, day) => {
    const dow = new Date(C.dayStart(day)).getDay();
    return ((dow === 0 || dow === 6) && WEEKEND_WINDOWS[kind]) || WINDOWS[kind] || DEFAULT_WINDOW;
  };
  /** a time on `day` inside the task's usual hours, between minTs and maxTs; with `loose`, any time from 05:00 (or 00:01) */
  const slot = (r, day, kind, minTs, maxTs, loose) => {
    const ranges = [];
    for (const [a, b] of windowsFor(kind, day)) {
      const lo = Math.max(C.atMin(day, a), minTs), hi = Math.min(C.atMin(day, b), maxTs);
      if (hi > lo + MIN) ranges.push([lo, hi]);
    }
    if (!ranges.length && loose) {
      for (const startMin of [300, 1]) {
        const lo = Math.max(C.atMin(day, startMin), minTs), hi = Math.min(C.atMin(day, 1290), maxTs);
        if (hi > lo + MIN) { ranges.push([lo, hi]); break; }
      }
    }
    if (!ranges.length) return null;
    const [lo, hi] = pick(r, ranges);
    return Math.floor((lo + r() * (hi - lo)) / 1000) * 1000;
  };
  const dayBounds = (k, day) => ({
    minTs: Math.max(C.dayStart(day), joinedAt[k] + MIN, createdAt + MIN),
    maxTs: Math.min(C.dayStart(day + 1) - MIN, day === today ? cutoff : Infinity, cutoff),
  });

  /* ---------------- scripted posts ---------------- */
  const tw = family.thisWeek.posts.map((p) => ({ ...p, raw: C.at(0, p.time) }));
  if (tw.length) {
    const earliest = Math.min(...tw.map((p) => p.raw)), latest = Math.max(...tw.map((p) => p.raw));
    if (latest > cutoff) {
      // squeeze Monday morning into the time before the seed runs, keeping the order
      let lo = Math.max(C.weekStart + 5 * HOUR, earliest);
      if (lo >= cutoff - 2 * MIN) lo = C.weekStart + 5 * HOUR;
      if (lo >= cutoff - 2 * MIN) lo = C.weekStart + MIN;
      if (lo >= cutoff) throw new Error("It is too early on Monday to seed this week's posts (needs at least 15 minutes after midnight)");
      const span = Math.max(1, latest - earliest);
      tw.forEach((p) => { p.raw = Math.floor((lo + (cutoff - lo) * (latest === earliest ? 1 : (p.raw - earliest) / span)) / 1000) * 1000; });
      notes.push(`This week's scripted Monday posts were squeezed into ${fmtTime(lo)}-${fmtTime(cutoff)} because the seed ran at ${fmtTime(now)}.`);
    }
  }
  for (const p of tw) addPost({ id: p.id, m: p.member, t: p.task, ts: p.raw, src: "scripted", caption: p.caption ?? "", shot: p.shot || null, fake: !!p.fake, comments: p.comments || [] });
  for (const p of family.lastWeekend.posts) {
    const ts = C.at(p.day, p.time);
    if (ts > cutoff) { notes.push(`Dropped ${p.id}: it would be in the future.`); continue; }
    addPost({ id: p.id, m: p.member, t: p.task, ts, src: "scripted", caption: p.caption ?? "", shot: p.shot || null, fake: false, comments: p.comments || [] });
  }

  /* ---------------- random history ---------------- */
  const genRng = rngFor("history");
  const lastRandomDay = today > 0 ? today : -1;
  const randomTask = (r, k, day, { exclude = [], loose = false, minTs, maxTs } = {}) => {
    const fav = M[k].favorites;
    for (let i = 0; i < 30; i++) {
      const tid = chance(r, 0.8) ? pick(r, fav) : pick(r, tasks).id;
      if (exclude.includes(tid) || !canPost(k, tid, day, C.weekKeyOfDay(day))) continue;
      const ts = slot(r, day, T[tid].kind, minTs, maxTs, loose);
      if (ts == null) continue;
      return { tid, ts };
    }
    return null;
  };
  const excludeFor = (k, day) => (k === owner.key && day === today && liveTask ? [liveTask] : []);
  for (let day = firstDay; day <= lastRandomDay; day++) {
    for (const m of members) {
      const k = m.key;
      if (day >= 0 && k === voteTarget) continue; // the current vote's target has nothing this week
      if (gapDay(k) === day) continue;
      const { minTs, maxTs } = dayBounds(k, day);
      if (maxTs <= minTs) continue;
      const have = postsOf(k, (p) => p.day === day).length;
      let n = (chance(genRng, m.level * 0.6) ? 1 : 0) + (chance(genRng, m.level * 0.3) ? 1 : 0);
      if (required(k, day) && n === 0) n = 1;
      n = Math.max(0, n - have);
      if (required(k, day) && have === 0) n = Math.max(n, 1);
      for (let i = 0; i < n; i++) {
        const c = randomTask(genRng, k, day, { exclude: excludeFor(k, day), minTs, maxTs, loose: required(k, day) && i === 0 });
        if (c) addPost({ id: newId(), m: k, t: c.tid, ts: c.ts, src: "random" });
      }
    }
  }

  /* ---------------- tuning helpers (only ever touch generated posts) ---------------- */
  const tuneRng = rngFor("tune");
  const ptsOf = (k, wk, { noFake = false } = {}) => postsOf(k, (p) => p.wk === wk && !(noFake && fakeIds.has(p.id))).reduce((s, p) => s + T[p.t].points, 0);
  const daysOfWeek = (wk) => { const out = []; for (let d = firstDay; d <= today; d++) if (C.weekKeyOfDay(d) === wk) out.push(d); return out; };
  const recentFloor = now - DAY;
  const recentMembers = () => new Set(posts.filter((p) => p.ts >= recentFloor && p.ts <= now).map((p) => p.m));
  /* May this generated post be taken away again? Not when a streak depends on it, and not when it is somebody's only post of the
     last 24 hours while no more than 11 people have one. */
  const removable = (p) => {
    if (p.src === "scripted") return false;
    const sameDay = postsOf(p.m, (q) => q !== p && q.day === p.day).length;
    if (required(p.m, p.day) && sameDay === 0) return false;
    if (p.ts >= recentFloor && !posts.some((q) => q !== p && q.m === p.m && q.ts >= recentFloor)) {
      // keep at least 11 people with a photo post in the last 24 hours (story rings)
      if (recentMembers().size <= 11) return false;
    }
    return true;
  };
  /** remove one generated post of member k in week wk; `prefer(points)` ranks candidates (higher = better) */
  const removeOne = (k, wk, prefer = (pts) => pts) => {
    const c = postsOf(k, (p) => p.wk === wk && removable(p)).sort((a, b) => prefer(T[b.t].points) - prefer(T[a.t].points) || b.ts - a.ts);
    if (!c.length) return null;
    removePost(c[0]);
    return c[0];
  };
  /** add one post for member k in week wk; `score(task)` ranks tasks (lower = better, Infinity = not allowed) */
  const addOne = (k, wk, score = () => 0, { minTs: floor = 0 } = {}) => {
    const cands = [];
    for (const day of shuffle(tuneRng, daysOfWeek(wk))) {
      if (day >= 0 && k === voteTarget && wk === curWeek) continue;
      if (gapDay(k) === day) continue;
      const b = dayBounds(k, day);
      const minTs = Math.max(b.minTs, floor);
      if (b.maxTs <= minTs) continue;
      for (const t of tasks) {
        if (excludeFor(k, day).includes(t.id) || !canPost(k, t.id, day, wk)) continue;
        const natural = slot(tuneRng, day, t.kind, minTs, b.maxTs, false);
        const ts = natural ?? slot(tuneRng, day, t.kind, minTs, b.maxTs, true);
        if (ts == null) continue;
        const s = score(t) + (M[k].favorites.includes(t.id) ? 0 : 20) + (natural == null ? 3 : 0);
        if (Number.isFinite(s)) cands.push({ s, t, day, ts });
      }
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.s - b.s || a.ts - b.ts);
    const best = cands.filter((c) => c.s === cands[0].s);
    const c = pick(tuneRng, best);
    return addPost({ id: newId(), m: k, t: c.t.id, ts: c.ts, src: "tune" });
  };

  /* ---------------- past weeks: each penalty target is that week's only last place ---------------- */
  const history = family.penaltyHistory.map((h) => ({ ...h, wk: C.weekKeyOfDay(7 * h.week) }));
  for (const h of history) {
    const k = h.target, wk = h.wk;
    for (let guard = 0; guard < 200; guard++) {
      if (!postsOf(k, (p) => p.wk === wk).length) { if (!addOne(k, wk, (t) => t.points)) break; continue; }
      const mine = ptsOf(k, wk);
      const others = members.filter((m) => m.key !== k).map((m) => ({ k: m.key, pts: ptsOf(m.key, wk) })).sort((a, b) => a.pts - b.pts);
      if (mine < others[0].pts) break;
      // drop one of the target's own extra posts, else give the people at or under them another post
      const dropped = postsOf(k, (p) => p.wk === wk).length > 1 ? removeOne(k, wk) : null;
      if (dropped) continue;
      if (!addOne(others[0].k, wk, (t) => -t.points)) break;
    }
  }

  /* ---------------- this week: the live-demo invariants ---------------- */
  // (a) the vote target has no posts this week
  postsOf(voteTarget, (p) => p.wk === curWeek && p.src !== "scripted").forEach(removePost);
  // (f) enough people with a photo in the last 24 hours (only this week's days can get extra posts)
  for (const m of shuffle(tuneRng, members)) {
    if (recentMembers().size >= 11) break;
    if (m.key === voteTarget || recentMembers().has(m.key)) continue;
    addOne(m.key, curWeek, (t) => t.points, { minTs: recentFloor });
  }
  const ownerKey = owner.key;
  for (let guard = 0; guard < 400; guard++) {
    const G = ptsOf(leader, curWeek);
    // (b) the leader beats everyone except the owner (the faker is counted without his fake post, and must leave room for (c))
    const over = members.filter((m) => ![ownerKey, leader, voteTarget].includes(m.key))
      .map((m) => ({ k: m.key, pts: ptsOf(m.key, curWeek, { noFake: true }), cap: m.key === fakeMember ? G - 2 : G - 1 }))
      .filter((x) => x.pts > x.cap).sort((a, b) => b.pts - b.cap - (a.pts - a.cap));
    if (over.length) { if (!removeOne(over[0].k, curWeek) && !addOne(leader, curWeek, (t) => -t.points)) break; continue; }
    // (e) the faker keeps some real points
    if (fakeMember && ptsOf(fakeMember, curWeek, { noFake: true }) <= 0) { if (!addOne(fakeMember, curWeek, (t) => t.points)) break; continue; }
    // (c) owner below the leader, but one live post of the live task takes them past the leader and the faker (fake included)
    const live = liveTask ? T[liveTask].points : 0;
    const Pw = ptsOf(ownerKey, curWeek);
    const MWF = fakeMember ? ptsOf(fakeMember, curWeek) : 0;
    const lo = Math.max(G - live + 1, MWF - live + 1, 1), hi = G - 1;
    if (lo > hi) {
      if (fakeMember && MWF - live + 1 > G - live + 1 && removeOne(fakeMember, curWeek)) continue;
      if (!addOne(leader, curWeek, (t) => -t.points)) break;
      continue;
    }
    if (Pw > hi) {
      const fit = (pts) => (Pw - pts >= lo && Pw - pts <= hi ? 1000 - pts : -pts);
      if (!removeOne(ownerKey, curWeek, fit) && !addOne(leader, curWeek, (t) => -t.points)) break;
      continue;
    }
    if (Pw < lo) {
      const added = addOne(ownerKey, curWeek, (t) => (Pw + t.points >= lo && Pw + t.points <= hi ? t.points : Pw + t.points < lo ? 100 - t.points : Infinity));
      if (!added && !addOne(leader, curWeek, (t) => -t.points)) break;
      continue;
    }
    break;
  }

  /* ---------------- captions and pictures (in time order, after the set of posts is final) ---------------- */
  posts.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const capRng = rngFor("captions"), artRng = rngFor("art");
  const lastCaps = {};
  const lastVariant = {};
  const manifest = photos && typeof photos === "object" ? photos : null;
  // real photos of each kind (photos.py "pool"), taken in turn per person and kind, so neighbouring posts differ
  const poolOf = (kind) => (manifest && manifest.pool && Array.isArray(manifest.pool[kind]) ? manifest.pool[kind].filter(goodPic) : []);
  const poolTurn = {};
  /* The picture for a post without a photo of its own: a real photo of that kind, in turn for each person, else a drawn one, else
     the grey placeholder. */
  const artFor = (kind, memberKey) => {
    const pool = poolOf(kind);
    if (pool.length) {
      const lk = memberKey + "|" + kind;
      const turn = poolTurn[lk] = lk in poolTurn ? poolTurn[lk] + 1 : hashStr(lk) % pool.length;
      const v = turn % pool.length;
      return { photo: pool[v].photo, thumb: pool[v].thumb, art: false, src: "pool", variant: v };
    }
    const list = manifest && manifest.art && Array.isArray(manifest.art[kind]) && manifest.art[kind].length ? manifest.art[kind] : null;
    if (!list) return { photo: FALLBACK_JPEG, thumb: FALLBACK_JPEG, art: true, src: "placeholder", variant: -1 };
    const lk = memberKey + "|" + kind;
    let v = Math.floor(artRng() * list.length);
    if (list.length > 1 && v === lastVariant[lk]) v = (v + 1 + Math.floor(artRng() * (list.length - 1))) % list.length;
    lastVariant[lk] = v;
    return { photo: list[v].photo, thumb: list[v].thumb, art: true, src: "art", variant: v };
  };
  const shotKind = (shotId) => {
    const all = [...family.thisWeek.posts, ...family.lastWeekend.posts];
    const user = all.find((p) => p.shot === shotId);
    if (user) return user.fake ? "couch" : T[user.task].kind;
    const ph = family.penaltyHistory.find((h) => h.proof && h.proof.shot === shotId);
    return ph ? ph.proof.kind : "walk";
  };
  const shotPicture = (shotId, memberKey) => {
    const s = manifest && manifest.shots && manifest.shots[shotId];
    if (goodPic(s)) { const src = s.source === "photo" || s.source === "pool" ? s.source : "art"; return { photo: s.photo, thumb: s.thumb, art: src === "art", src }; }
    return artFor(shotKind(shotId), memberKey);
  };
  /** a penalty proof's clip from the manifest ("videos", linked by penaltyHistory[].proof.video), or null */
  const clipFor = (id) => { const v = id && manifest && manifest.videos && manifest.videos[id]; return goodClip(v) ? v : null; };
  for (const p of posts) {
    if (p.src === "scripted") p.note = p.caption || "";
    else {
      const list = (family.captions[p.t] || []);
      const recent = (lastCaps[p.m] || []).filter((c) => c.ts > p.ts - 7 * DAY).map((c) => c.text);
      const free = list.filter((c) => !recent.includes(c));
      p.note = chance(capRng, 0.7) && free.length ? pick(capRng, free) : "";
    }
    if (p.note) (lastCaps[p.m] ||= []).push({ text: p.note, ts: p.ts });
    p.pic = p.shot ? shotPicture(p.shot, p.m) : artFor(T[p.t].kind, p.m);
  }

  /* ---------------- reactions and comments ---------------- */
  const reactRng = rngFor("reactions"), comRng = rngFor("comments");
  const cIds = makeIds(rngFor("comment-ids"), new Set());
  const reactions = {}; // postId -> { uid: { emoji: ts } }
  const comments = {};  // postId -> items
  const emojiPick = (r, fake) => {
    if (fake) return chance(r, 0.75) ? REACTION_EMOJI[3] : pick(r, REACTION_EMOJI);
    const x = r();
    return x < 0.42 ? REACTION_EMOJI[0] : x < 0.62 ? REACTION_EMOJI[1] : x < 0.77 ? REACTION_EMOJI[2] : x < 0.92 ? REACTION_EMOJI[4] : REACTION_EMOJI[2]; // laughing only at the fake and at penalties
  };
  const reactionTs = (r, postTs, recentForOwner) => {
    const end = now - MIN;
    let lo = postTs + 30 * 1000;
    if (recentForOwner) lo = Math.max(lo, now - 12 * HOUR);
    if (end <= lo) return null;
    const span = Math.min(end - lo, recentForOwner ? end - lo : 30 * HOUR);
    return Math.floor((lo + Math.pow(r(), 1.6) * span) / 1000) * 1000;
  };
  const otherMembers = (k) => members.filter((m) => m.key !== k);
  // "Grandma is unstoppable" only under Grandma's own posts, and never from Grandma herself
  const commentOk = (text, author, postMember) => !/grandma/i.test(text) || (postMember === "grandma" && author !== "grandma");
  for (const p of posts) {
    const age = now - p.ts;
    const ownerRecent = p.m === ownerKey && age < 72 * HOUR;
    let n = age < 3 * DAY ? rint(reactRng, 0, 9) : rint(reactRng, 0, 6);
    if (p.shot) n = Math.max(n, rint(reactRng, 3, 8));
    if (ownerRecent) n = Math.max(n, rint(reactRng, 4, 8));
    if (p.fake) n = Math.max(n, 6);
    n = Math.min(n, age < 3 * DAY ? 9 : 6);
    const who = shuffle(reactRng, otherMembers(p.m)).slice(0, n);
    const map = {};
    who.forEach((m, i) => {
      const ts = reactionTs(reactRng, p.ts, ownerRecent && i < Math.ceil(n * 0.7));
      if (ts == null) return;
      const e = { [emojiPick(reactRng, p.fake)]: ts };
      if (chance(reactRng, 0.12)) { const e2 = emojiPick(reactRng, p.fake); if (!(e2 in e)) e[e2] = Math.min(ts + rint(reactRng, 2, 40) * 1000, now - MIN); }
      map[m.uid] = e;
    });
    if (Object.keys(map).length) reactions[p.id] = map;

    const items = [];
    const end = now - 2 * MIN;
    if (p.comments && p.comments.length) {
      const gaps = p.comments.map(() => rint(comRng, 10, 90) * MIN);
      const total = gaps.reduce((a, b) => a + b, 0);
      const room = end - p.ts;
      const scale = total > room ? room / (total + MIN) : 1;
      let t = p.ts;
      for (let i = 0; i < p.comments.length; i++) {
        t += Math.max(20 * 1000, Math.floor(gaps[i] * scale));
        if (t >= end) break;
        const [ak, text] = p.comments[i];
        items.push({ id: cIds(), authorId: uidOf(ak), authorName: M[ak].name, text, ts: Math.floor(t / 1000) * 1000 });
      }
    } else if (chance(comRng, 0.4) || (ownerRecent && chance(comRng, 0.8))) {
      const cnt = chance(comRng, 0.7) ? 1 : chance(comRng, 0.8) ? 2 : 3;
      let t = p.ts;
      const authors = shuffle(comRng, otherMembers(p.m));
      for (let i = 0; i < cnt; i++) {
        const lo = ownerRecent ? Math.max(t, now - 12 * HOUR) : t;
        if (end - lo < 2 * MIN) break;
        t = lo + Math.min(end - lo - MIN, rint(comRng, 5, 300) * MIN * (ownerRecent ? 0.3 : 1));
        const a = authors[i];
        let text = null;
        for (let j = 0; j < 12 && !text; j++) { const c = pick(comRng, family.comments); if (commentOk(c, a.key, p.m)) text = c; }
        if (!text) continue;
        items.push({ id: cIds(), authorId: a.uid, authorName: a.name, text, ts: Math.floor(t / 1000) * 1000 });
      }
    }
    if (items.length) comments[p.id] = items;
  }

  /* ---------------- penalty votes: finished weeks ---------------- */
  const punRng = rngFor("punishments");
  const pool = family.penaltyPool;
  const nomSource = (text) => (pool.includes(text) ? "pool" : "custom");
  const sortedUids = members.map((m) => m.uid).sort();
  const keyOfUid = Object.fromEntries(members.map((m) => [m.uid, m.key]));
  const punishments = {};
  let prevDecided = 0;
  for (const h of history) {
    const d0 = 7 * h.week;
    const tgt = M[h.target];
    const openedAt = C.atMin(d0 + 4, rint(punRng, 1110, 1230)) + rint(punRng, 0, 59) * 1000;
    const votingSince = C.atMin(d0 + 5, rint(punRng, 570, 690)) + rint(punRng, 0, 59) * 1000;
    let decidedAt = C.atMin(d0 + 6, rint(punRng, 810, 870)) + rint(punRng, 0, 59) * 1000;
    if (decidedAt <= prevDecided) decidedAt = prevDecided + HOUR;
    prevDecided = decidedAt;
    // nominations: the winner from 3-4 people, each other option from 2
    const nominators = shuffle(punRng, members.filter((m) => m.key !== h.target));
    const texts = [h.winner, ...h.others];
    const counts = [rint(punRng, 3, 4), ...h.others.map(() => 2)];
    const nomBy = {};
    let i = 0;
    texts.forEach((text, ti) => { for (let c = 0; c < counts[ti]; c++) nomBy[nominators[i++].uid] = text; });
    const nominations = {};
    const nomTimes = Object.keys(nomBy).map(() => openedAt + Math.floor(punRng() * (votingSince - openedAt - MIN))).sort((a, b) => a - b);
    shuffle(punRng, Object.keys(nomBy)).forEach((uid, j) => { nomBy[uid] = { text: nomBy[uid], ts: Math.floor(nomTimes[j] / 1000) * 1000 }; });
    for (const uid of sortedUids) if (nomBy[uid]) nominations[uid] = { text: nomBy[uid].text, source: nomSource(nomBy[uid].text), ts: nomBy[uid].ts };
    const options = voteOptionsLike(nominations).map((o, j) => ({ key: "o" + j, text: o.text, by: o.by }));
    const winKey = options.find((o) => normNom(o.text) === normNom(h.winner)).key;
    // approval ballots from all 13, with a clear winner
    const ballots = {};
    for (const uid of sortedUids) {
      const keys = options.filter((o) => (o.key === winKey ? chance(punRng, uid === tgt.uid ? 0.2 : 0.8) : chance(punRng, uid === tgt.uid ? 0.8 : 0.3))).map((o) => o.key);
      ballots[uid] = keys.length ? keys : [uid === tgt.uid ? options.find((o) => o.key !== winKey).key : winKey];
    }
    const tally = () => Object.fromEntries(options.map((o) => [o.key, Object.values(ballots).filter((b) => b.includes(o.key)).length]));
    for (let g = 0; g < 50; g++) {
      const t = tally();
      const best = Math.max(...options.filter((o) => o.key !== winKey).map((o) => t[o.key]));
      if (t[winKey] >= best + 2) break;
      const without = sortedUids.find((u) => u !== tgt.uid && !ballots[u].includes(winKey));
      if (without) ballots[without] = [...ballots[without], winKey].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      else { const u = sortedUids.find((x) => ballots[x].length > 1); if (!u) break; ballots[u] = [winKey]; }
    }
    const results = tally();
    const winOpt = options.find((o) => o.key === winKey);
    const decider = pick(punRng, members.filter((m) => m.key !== h.target));
    const proof = h.proof || {};
    const footageTs = proof.day != null && proof.time ? C.at(proof.day, proof.time) : C.atMin(d0 + 7 + rint(punRng, 1, 3), rint(punRng, 900, 1140)) + rint(punRng, 0, 59) * 1000;
    const clip = clipFor(proof.video); // a clip wins over the still; its poster is the photo, as when the app posts a video
    const pic = clip ? { photo: clip.poster, video: clip.video, src: "video" } : proof.shot ? shotPicture(proof.shot, h.target) : artFor(proof.kind || "clean", h.target);
    const doc = {
      phase: "final", targetId: tgt.uid, targetName: tgt.name, avatarSeed: tgt.avatarSeed ?? null, avatarColor: tgt.avatarColor ?? null,
      score: ptsOf(h.target, h.wk), round: 1, runoff: false,
      openedBy: M[h.openedBy].name, openedAt, decidedBy: decider.name, decidedAt, votingSince,
      nominations, ballots, results, options,
      winner: { key: winOpt.key, text: winOpt.text, count: results[winKey] },
      footage: footageTs <= latestTs ? { by: tgt.uid, name: tgt.name, note: proof.note || "", photo: pic.photo, ...(pic.video ? { video: pic.video } : {}), ts: footageTs } : null,
      appeal: h.appeal ? { text: h.appeal, by: tgt.name, ts: decidedAt + rint(punRng, 40, 200) * MIN } : null,
    };
    if (doc.appeal && doc.appeal.ts > latestTs) doc.appeal = null;
    punishments[h.wk] = doc;
    // a few reactions and comments on the penalty proof (feed id "pun-<week>")
    if (doc.footage) {
      const pid = "pun-" + h.wk;
      const who = shuffle(punRng, otherMembers(h.target)).slice(0, rint(punRng, 4, 9));
      const rmap = {};
      who.forEach((m) => { const ts = reactionTs(punRng, footageTs, false); if (ts != null) rmap[m.uid] = { [chance(punRng, 0.4) ? REACTION_EMOJI[3] : emojiPick(punRng, false)]: ts }; });
      if (Object.keys(rmap).length) reactions[pid] = rmap;
      const items = [];
      let t = footageTs;
      for (const a of shuffle(punRng, otherMembers(h.target)).slice(0, rint(punRng, 2, 3))) {
        t += rint(punRng, 8, 120) * MIN;
        if (t >= now - 2 * MIN) break;
        let text = null;
        for (let j = 0; j < 12 && !text; j++) { const c = pick(punRng, family.comments); if (!/grandma/i.test(c) || (/car|leaves/i.test(h.winner) && a.key !== "grandma")) text = c; }
        if (text) items.push({ id: cIds(), authorId: a.uid, authorName: a.name, text, ts: Math.floor(t / 1000) * 1000 });
      }
      if (items.length) comments[pid] = items;
    }
  }

  /* ---------------- penalty vote: this week, voting open, everyone but the owner has voted ---------------- */
  const vt = M[voteTarget];
  const openedAt = Math.floor(Math.max(now - cv.openedMinutesAgo * MIN, C.weekStart + MIN) / 1000) * 1000;
  let votingSince = Math.floor(Math.max(now - cv.votingMinutesAgo * MIN, openedAt + MIN) / 1000) * 1000;
  if (votingSince >= now) votingSince = openedAt + Math.floor((now - openedAt) / 2);
  const curNoms = {};
  const nomList = [];
  cv.options.forEach((o) => o.by.forEach((k) => nomList.push({ uid: uidOf(k), text: o.text })));
  const nomGap = Math.max(1000, Math.floor((votingSince - openedAt) / (nomList.length + 1)));
  const nomTs = {};
  nomList.forEach((n, j) => { nomTs[n.uid] = Math.floor((openedAt + nomGap * (j + 1) - rint(punRng, 0, Math.floor(nomGap / 3000)) * 1000) / 1000) * 1000; });
  for (const uid of sortedUids) { const n = nomList.find((x) => x.uid === uid); if (n) curNoms[uid] = { text: n.text, source: nomSource(n.text), ts: nomTs[uid] }; }
  const curOptions = cv.options.map((o, j) => ({ key: "o" + j, text: o.text, by: o.by.map(uidOf) }));
  const curBallots = {};
  for (const uid of sortedUids) {
    const k = keyOfUid[uid];
    if (cv.noVoteYet.includes(k)) continue;
    const keys = cv.options.map((o, j) => (o.approvedBy.includes(k) ? "o" + j : null)).filter(Boolean);
    if (keys.length) curBallots[uid] = keys;
  }
  punishments[curWeek] = {
    phase: "vote", targetId: vt.uid, targetName: vt.name, avatarSeed: vt.avatarSeed ?? null, avatarColor: vt.avatarColor ?? null,
    score: ptsOf(voteTarget, curWeek), round: 1, openedBy: M[cv.openedBy].name, openedAt, votingSince,
    nominations: curNoms, ballots: curBallots, options: curOptions,
  };

  /* ---------------- season ---------------- */
  const S1 = P.season;
  let season = null;
  if (S1) {
    const endedAt = C.at(7 * S1.endsAfterWeek + 6, "23:30");
    const inWin = (ts) => ts >= createdAt && ts <= endedAt;
    const totals = {}, counts = {}, bestWeek = {}, weekly = {}, punished = {}, streaks = {};
    for (const m of members) { totals[m.uid] = 0; counts[m.uid] = 0; bestWeek[m.uid] = 0; punished[m.uid] = 0; }
    for (const p of posts) {
      if (!inWin(p.ts)) continue;
      const u = uidOf(p.m), pts = T[p.t].points;
      totals[u] += pts; counts[u]++;
      weekly[u + "|" + p.wk] = (weekly[u + "|" + p.wk] || 0) + pts;
      bestWeek[u] = Math.max(bestWeek[u], weekly[u + "|" + p.wk]);
    }
    for (const v of Object.values(punishments)) if (v.phase === "final" && inWin(v.decidedAt)) punished[v.targetId]++;
    for (const m of members) {
      const days = new Set(posts.filter((p) => p.m === m.key && inWin(p.ts)).map((p) => dayKey(p.ts)));
      let best = 0, run = 0;
      const d = new Date(createdAt); d.setHours(12, 0, 0, 0);
      const last = dayKey(endedAt);
      for (;;) { const k = dayKey(d.getTime()); if (days.has(k)) { run++; best = Math.max(best, run); } else run = 0; if (k === last || d.getTime() > endedAt + 2 * DAY) break; d.setDate(d.getDate() + 1); }
      streaks[m.uid] = best;
    }
    const memberOrder = sortedUids; // the app lists members in document-id order
    const standings = memberOrder.map((u) => { const m = M[keyOfUid[u]]; return { memberId: u, name: m.name, avatarSeed: m.avatarSeed ?? null, avatarColor: m.avatarColor ?? null, pts: totals[u] }; })
      .sort((a, b) => b.pts - a.pts);
    standings.forEach((r, j) => { r.rank = j === 0 || standings[j - 1].pts !== r.pts ? j + 1 : standings[j - 1].rank; });
    const topOf = (o) => memberOrder.map((u) => [u, o[u]]).sort((a, b) => b[1] - a[1])[0] || [];
    const award = (o, key) => { const [u, n] = topOf(o); return u && n > 0 ? { memberId: u, name: M[keyOfUid[u]].name, [key]: n } : null; };
    season = {
      number: S1.number, name: S1.name, startedAt: createdAt, endedAt, endedBy: M[S1.endedBy].name, standings,
      awards: {
        champion: standings[0] && standings[0].pts > 0 ? { memberId: standings[0].memberId, name: standings[0].name, pts: standings[0].pts } : null,
        mostTasks: award(counts, "n"), mostPunished: award(punished, "n"), longestStreak: award(streaks, "n"), bestWeek: award(bestWeek, "pts"),
      },
    };
  }

  /* ---------------- documents ---------------- */
  const docs = [];
  const PP = "parties/" + code;
  const customTasks = tasks.map((t) => ({ id: t.id, name: t.name, points: t.points, cat: t.cat ?? null, addedBy: t.addedBy ? uidOf(t.addedBy) : null, freq: t.freq ? { type: t.freq.type, limit: t.freq.limit } : null }));
  const partyDoc = { name: P.name, code, createdAt, ownerId: owner.uid, mode: "personal", theme: "", themeGenCount: 0, punishmentPool: pool.slice(), customTasks, demoSeeded: true };
  docs.push({ path: PP, data: partyDoc });
  // profile photos (photos.py "avatars"): every member who has a valid one gets it; a bad one is skipped with a note
  const avatars = {};
  for (const [k, v] of Object.entries((manifest && manifest.avatars) || {})) {
    if (!M[k]) continue;
    if (typeof v === "string" && v.length <= LIMITS.avatar && AVATAR_RE.test(v)) avatars[k] = v;
    else notes.push(`The profile photo for ${k} in the photo manifest isn't a small JPEG; ${k} keeps the drawn avatar.`);
  }
  for (const m of members) {
    const md = { name: m.name, avatarSeed: m.avatarSeed ?? null, avatarColor: m.avatarColor ?? null, joinedAt: joinedAt[m.key], bio: m.bio || "" };
    if (m.title) md.equip = { title: m.title };
    if (avatars[m.key]) md.avatarPhoto = avatars[m.key];
    docs.push({ path: `${PP}/members/${m.uid}`, data: md });
    docs.push({ path: `users/${m.uid}/parties/${code}`, data: { code, name: P.name, mine: m.uid === owner.uid } });
  }
  // family.json otherParties: small groups one member is also in (the app's party switcher lists them). Real documents, so
  // Switch works; their own people have no accounts, and createdAt is the family party's, so the live bot doesn't take them for a Day-1 party
  const others = (family.otherParties || []).map((g) => {
    const own = (g.people || []).map((x, i) => ({ uid: `gk_${g.code.toLowerCase()}_${i + 1}`, name: x.name, avatarSeed: x.avatarSeed ?? i + 1, avatarColor: x.avatarColor ?? i }));
    const ins = [...own, ...members.filter((m) => (g.members || []).includes(m.key))];
    return { ...g, own, ins };
  });
  for (const g of others) {
    const data = { name: g.name, code: g.code, createdAt, ownerId: g.own[0].uid, mode: "personal", theme: "", themeGenCount: 0, punishmentPool: pool.slice(0, 4), customTasks: (g.tasks || []).map((t, i) => ({ id: `t_${g.code.toLowerCase()}_${i + 1}`, name: t.name, points: t.points, cat: t.cat, addedBy: g.own[0].uid, freq: { type: "day", limit: 1 } })), demoSeeded: true };
    docs.push({ path: "parties/" + g.code, data });
    for (const m of g.ins) docs.push({ path: `parties/${g.code}/members/${m.uid}`, data: { name: m.name, avatarSeed: m.avatarSeed, avatarColor: m.avatarColor, joinedAt: createdAt, bio: "" } });
    for (const m of g.ins) if (M[m.key]) docs.push({ path: `users/${m.uid}/parties/${g.code}`, data: { code: g.code, name: g.name, mine: false } });
  }
  for (const p of posts) {
    const m = M[p.m], t = T[p.t];
    const d = {
      memberId: m.uid, memberName: m.name, avatarSeed: m.avatarSeed ?? null, avatarColor: m.avatarColor ?? null,
      taskId: t.id, taskName: t.name, points: Math.max(0, Math.round(t.points)), category: t.cat || "Goals",
      note: (p.note || "").slice(0, 240), thumb: p.pic.thumb, weekKey: isoWeekKey(new Date(p.ts)), ts: p.ts,
    };
    docs.push({ path: `${PP}/log/${p.id}`, data: d });
    docs.push({ path: `${PP}/media/${p.id}`, data: { photo: p.pic.photo } });
  }
  for (const [id, map] of Object.entries(reactions)) docs.push({ path: `${PP}/reactions/${id}`, data: map });
  for (const [id, items] of Object.entries(comments)) docs.push({ path: `${PP}/comments/${id}`, data: { items } });
  for (const [wk, v] of Object.entries(punishments)) docs.push({ path: `${PP}/punishments/${wk}`, data: v });
  if (season) docs.push({ path: `${PP}/seasons/${S1.id}`, data: season });

  const accounts = members.map((m) => ({ uid: m.uid, email: `${m.key}@${family.login.emailDomain}`, password: family.login.password, displayName: m.name }));

  /* ---------------- checks ---------------- */
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: !!ok, detail: ok ? "" : String(detail) });
  const board = (wk, { noFake = false } = {}) => members.map((m) => ({ key: m.key, name: m.name, pts: ptsOf(m.key, wk, { noFake }), posts: postsOf(m.key, (p) => p.wk === wk && !(noFake && fakeIds.has(p.id))).length })).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
  const ptsMap = (wk, o) => Object.fromEntries(board(wk, o).map((r) => [r.key, r.pts]));

  check("party doc has only allowed keys", Object.keys(partyDoc).every((k) => PARTY_KEYS.includes(k)) && partyDoc.demoSeeded === true && !("demo" in partyDoc), Object.keys(partyDoc));
  check("party code is a valid code", /^[A-HJ-NP-Z2-9]{5}$/.test(code), code);
  check("the other groups have valid codes, people and members", others.every((g) => /^[A-HJ-NP-Z2-9]{5}$/.test(g.code) && g.code !== code && g.own.length && g.ins.length > g.own.length && (g.members || []).every((k) => M[k])) && new Set(others.map((g) => g.code)).size === others.length, others.map((g) => g.code));
  check("13 members, all uids safe and not demo_", members.length === 13 && members.every((m) => SAFE_ID.test(m.uid) && !m.uid.startsWith("demo_")), members.length);
  check("custom tasks are valid", customTasks.every((t) => SAFE_ID.test(t.id) && t.name.length <= 60 && t.points >= 1 && t.points <= 50 && (t.cat == null || t.cat.length <= 28) && (!t.freq || (["day", "week"].includes(t.freq.type) && t.freq.limit >= 1 && t.freq.limit <= (t.freq.type === "day" ? 5 : 7)))));
  const ids = posts.map((p) => p.id);
  check("post ids unique and safe", new Set(ids).size === ids.length && ids.every((i) => SAFE_ID.test(i)));
  const logDocs = docs.filter((d) => d.path.includes("/log/"));
  check("every post has exactly the hosted split-shape fields", logDocs.every((d) => Object.keys(d.data).length === POST_KEYS.length && POST_KEYS.every((k) => k in d.data)));
  check("every post is old enough (<= now - 5 min)", posts.every((p) => p.ts <= latestTs), posts.filter((p) => p.ts > latestTs).map((p) => p.id));
  check("posts start after the party and their member joined", posts.every((p) => p.ts > createdAt && p.ts > joinedAt[p.m]));
  check("weekKey matches each post's local date", logDocs.every((d) => d.data.weekKey === isoWeekKey(new Date(d.data.ts))));
  const tooBig = posts.filter((p) => p.pic.photo.length > LIMITS.photo || p.pic.thumb.length > LIMITS.thumb || !p.pic.photo.startsWith("data:image/jpeg;base64,") || !p.pic.thumb.startsWith("data:image/jpeg;base64,"));
  check("photos and thumbs are JPEG data URIs within limits", !tooBig.length, tooBig.map((p) => p.id).slice(0, 5));
  const avatarBad = Object.entries(avatars).filter(([, v]) => !(typeof v === "string" && v.length <= LIMITS.avatar && AVATAR_RE.test(v)));
  check("avatar photos are valid", !avatarBad.length, avatarBad.map(([k]) => k));
  const capBreaks = [];
  for (const p of posts) {
    const f = T[p.t].freq;
    if (!f) continue;
    const n = f.type === "day" ? postsOf(p.m, (q) => q.t === p.t && dayKey(q.ts) === dayKey(p.ts)).length : postsOf(p.m, (q) => q.t === p.t && q.wk === p.wk).length;
    if (n > f.limit) capBreaks.push(p.id);
  }
  check("task frequency limits are respected", !capBreaks.length, capBreaks.slice(0, 5));
  const streakBreaks = [];
  for (const m of members) for (let d = firstDay; d <= streakEnd; d++) if (required(m.key, d) && !postsOf(m.key, (p) => p.day === d).length) streakBreaks.push(m.key + "@" + d);
  check("streaks and Grandma's every-day posting hold", !streakBreaks.length, streakBreaks.slice(0, 6));
  for (const h of history) {
    const b = board(h.wk);
    const t = b.find((r) => r.key === h.target), others = b.filter((r) => r.key !== h.target);
    check(`${h.wk}: ${M[h.target].name} is the only last place, with points`, t.posts >= 1 && t.pts > 0 && others.every((r) => r.pts > t.pts), JSON.stringify(b.map((r) => r.key + ":" + r.pts)));
  }
  const cur = ptsMap(curWeek), curNF = ptsMap(curWeek, { noFake: true });
  const curPosts = board(curWeek);
  const vtPosts = curPosts.find((r) => r.key === voteTarget).posts;
  check(`(a) ${vt.name} has no posts this week and is the only last place`, vtPosts === 0 && members.every((m) => m.key === voteTarget || cur[m.key] > 0), JSON.stringify(cur));
  check(`(b) with the fake voided, ${M[leader].name} leads everyone but ${owner.name}`, members.every((m) => [leader, ownerKey].includes(m.key) || curNF[m.key] < curNF[leader]), JSON.stringify(curNF));
  const live = liveTask ? T[liveTask].points : 0;
  const Pw = cur[ownerKey], G = cur[leader], MWF = fakeMember ? cur[fakeMember] : 0;
  check(`(c) ${owner.name} ${Pw} < ${M[leader].name} ${G} < ${owner.name}+${live} and ${fakeMember ? M[fakeMember].name : "-"} with fake ${MWF} < ${owner.name}+${live}`, Pw < G && Pw + live > G && Pw + live > MWF, `${Pw}/${G}/${MWF}`);
  check(`(d) ${owner.name} has not posted ${liveTask} today`, !postsOf(ownerKey, (p) => p.t === liveTask && p.day === today).length);
  check(`(e) ${fakeMember ? M[fakeMember].name : "-"} still has points after the void`, !fakeMember || curNF[fakeMember] > 0, fakeMember && curNF[fakeMember]);
  const recent = recentMembers();
  check("(f) at least 10 people have a photo post in the last 24 hours", recent.size >= 10, recent.size);
  check("scripted posts present", [...family.thisWeek.posts, ...family.lastWeekend.posts].every((s) => posts.some((p) => p.id === s.id)), "missing scripted post");
  const reactBad = [];
  for (const [id, map] of Object.entries(reactions)) {
    const p = posts.find((x) => x.id === id);
    const baseTs = p ? p.ts : punishments[id.slice(4)].footage.ts;
    for (const [u, e] of Object.entries(map)) {
      if (p && uidOf(p.m) === u) reactBad.push(id + " self");
      if (!p && punishments[id.slice(4)].targetId === u) reactBad.push(id + " self");
      for (const [emo, ts] of Object.entries(e)) if (!REACTION_EMOJI.includes(emo) || !(ts > baseTs && ts < now) || !Number.isInteger(ts)) reactBad.push(id + " " + emo);
      if (Object.keys(e).length > 5) reactBad.push(id + " >5");
    }
  }
  check("reactions: allowed emoji, after the post, before now, never your own", !reactBad.length, reactBad.slice(0, 5));
  const comBad = [];
  for (const [id, items] of Object.entries(comments)) {
    const p = posts.find((x) => x.id === id);
    const baseTs = p ? p.ts : punishments[id.slice(4)].footage.ts;
    let last = baseTs;
    for (const c of items) {
      if (!(c.ts > baseTs && c.ts < now) || c.ts < last || !SAFE_ID.test(c.id) || !SAFE_ID.test(c.authorId) || c.text.length > 300) comBad.push(id);
      last = c.ts;
    }
  }
  check("comments: after the post, in order, before now", !comBad.length, comBad.slice(0, 5));
  const curVote = punishments[curWeek];
  const missingBallots = members.filter((m) => m.key !== ownerKey && !(curVote.ballots[m.uid] && curVote.ballots[m.uid].length)).map((m) => m.key);
  check("current vote: everyone but the owner has a non-empty ballot", !missingBallots.length && !curVote.ballots[owner.uid], missingBallots);
  check("current vote: at least 7 nominations and 2 options", Object.keys(curVote.nominations).length >= 7 && curVote.options.length >= 2);
  check("current vote: openedAt < votingSince < now", curVote.openedAt >= C.weekStart && curVote.openedAt < curVote.votingSince && curVote.votingSince < now);
  const curTally = Object.fromEntries(curOptions.map((o) => [o.key, Object.values(curBallots).filter((b) => b.includes(o.key)).length]));
  const sortedTally = Object.values(curTally).sort((a, b) => b - a);
  if (cv.deadHeat) check(`current vote: a dead heat (${sortedTally.join("-")}), so ${owner.name}'s one tick decides it`, sortedTally.length === 4 && sortedTally.every((n) => n === 6) && Object.keys(curBallots).length === 12, JSON.stringify(curTally));
  else check("current vote: the leader stays ahead whatever the owner ticks", sortedTally[0] >= sortedTally[1] + 2, JSON.stringify(curTally));
  const finals = history.map((h) => punishments[h.wk]);
  check("finished votes: increasing timeline, >= 7 nominations, 13 ballots, unique winner", finals.every((v, j) => v.openedAt < v.votingSince && v.votingSince < v.decidedAt && (j === 0 || v.decidedAt > finals[j - 1].decidedAt)
    && Object.keys(v.nominations).length >= 7 && Object.keys(v.ballots).length === 13 && Object.values(v.ballots).every((b) => b.length)
    && Object.entries(v.results).every(([k, n]) => k === v.winner.key || n < v.winner.count)));
  check("finished votes have proof photos (and valid clips)", finals.every((v) => v.footage && v.footage.photo.startsWith("data:image/") && v.footage.photo.length <= LIMITS.photo
    && (!("video" in v.footage) || (v.footage.video.length <= LIMITS.video && VIDEO_RE.test(v.footage.video)))));

  /* ---------------- summary ---------------- */
  const weekKeys = [...history.map((h) => h.wk), curWeek];
  const boards = Object.fromEntries(weekKeys.map((wk) => [wk, board(wk).map(({ name, pts, posts: n }) => ({ name, pts, posts: n }))]));
  const fakeP = fakePosts[0] && posts.find((p) => p.id === fakePosts[0].id);
  const winnerText = cv.deadHeat ? null : curOptions[0] && curOptions.reduce((a, o) => (curTally[o.key] > curTally[a.key] ? o : a)).text;
  const nextBest = sortedTally[1];
  // the sign-in helper (scripts/demo/start.html, run.mjs ACTSEEN_HOURS) marks the bell as seen up to 4 hours ago; the app
  // counts one item per person per post (all their emoji together, newest time) plus each comment (activityItems)
  const BELL_HOURS = 4, bellSince = now - BELL_HOURS * HOUR;
  let bell = 0;
  for (const p of posts.filter((x) => x.m === ownerKey)) {
    for (const [u, e] of Object.entries(reactions[p.id] || {})) if (u !== owner.uid && Math.max(...Object.values(e)) > bellSince) bell++;
    bell += (comments[p.id] || []).filter((c) => c.authorId !== owner.uid && c.ts > bellSince).length;
  }
  const pinned = finals.filter((v) => v.footage && v.footage.ts > now - 72 * HOUR).map((v) => v);
  const picturesNote = () => {
    if (!manifest) return "Pictures: no photo manifest (npm run demo:photos), so every post shows a grey placeholder.";
    const scripted = posts.filter((p) => p.src === "scripted"), older = posts.filter((p) => p.src !== "scripted");
    const own = scripted.filter((p) => p.pic.src === "photo").length, borrowed = scripted.filter((p) => p.pic.src === "pool").length;
    const clips = finals.filter((v) => v.footage && v.footage.video).map((v) => v.targetName);
    return `Pictures: ${own} of ${scripted.length} scripted posts have their own photo${borrowed ? ` (${borrowed} more borrow a pool photo)` : ""}, `
      + `${older.filter((p) => p.pic.src === "pool").length} of ${older.length} older posts use pool photos, ${Object.keys(avatars).length} of ${members.length} profile photos`
      + `${clips.length ? `; ${clips.join(" and ")}'s penalty proof${clips.length > 1 ? "s are clips" : " is a clip"}` : ""}.`;
  };
  const ownerTune = posts.filter((p) => p.m === ownerKey && p.wk === curWeek && p.src === "tune");
  const order = board(curWeek).filter((r) => r.pts > 0).map((r) => `${r.name} ${r.pts}`).join(", ");
  const liveNotes = [
    `Week ${curWeek} right now: ${order}; ${vt.name} 0 (only last place, the vote target).`,
    fakeP ? `Matthew's fake post "${fakeP.note}" (${T[fakeP.t].name}, ${T[fakeP.t].points} pts, id ${fakeP.id}) at ${fmtTime(fakeP.ts)}: void it and ${M[fakeMember].name} drops ${MWF} -> ${curNF[fakeMember]}; ${M[leader].name} (${G}) is then the leader.` : "",
    liveTask ? `Post ${T[liveTask].name} live (+${live}): ${owner.name} ${Pw} -> ${Pw + live} = #1, past ${M[leader].name} ${G} and ${fakeMember ? `${M[fakeMember].name} ${MWF} even if the fake is not voided` : ""}.` : "",
    ownerTune.length ? `The seeder gave ${owner.name} ${ownerTune.map((p) => `"${T[p.t].name}" (${T[p.t].points} pts, ${fmtDateTime(p.ts)})`).join(" and ")} on top of the scripted posts so that the live post beats ${fakeMember ? M[fakeMember].name + "'s total with the fake" : "everyone"} outright (scripted posts alone would give a tie).${today === 0 ? ` So it is ${Pw} -> ${Pw + live}, not the "6 -> 21" in family.json.` : ""}` : "",
    `Penalty vote for ${vt.name} (${curWeek}) is in voting: ${Object.keys(curBallots).length}/13 ballots in, only ${owner.name} missing. ${cv.deadHeat ? `It is a ${sortedTally.join("-")} tie: whatever ${owner.name} ticks wins (tick exactly one; two or more start a runoff).` : `${owner.name}'s ballot completes it and "${winnerText}" wins with ${curTally[curOptions.find((o) => o.text === winnerText).key]} (+1 if ticked) against ${nextBest}.`}`,
    pinned.length ? `${pinned.map((v) => `${v.targetName}'s proof for "${v.winner.text}"`).join(", ")} is pinned at the top of the feed until ${fmtDateTime(pinned[0].footage.ts + 72 * HOUR)}.` : "No penalty proof is pinned to the top of the feed right now (it stays pinned 72 h after it was posted).",
    `Bell: ${bell} reactions/comments on ${owner.name}'s posts in the last ${BELL_HOURS} hours (seed time; the badge shows 9+ above 9).`,
    `Story rings: ${recent.size} people posted a photo in the last 24 hours.`,
    picturesNote(),
    ...notes,
  ].filter(Boolean);
  const summary = {
    now, nowText: fmtDateTime(now), weekStart: C.weekStart, currentWeek: curWeek, signIn: accounts.find((a) => a.uid === owner.uid).email,
    weekKeys, boards,
    targets: Object.fromEntries(history.map((h) => [h.wk, { name: M[h.target].name, winner: h.winner, proofPinned: !!punishments[h.wk].footage && punishments[h.wk].footage.ts > now - 72 * HOUR }])),
    currentBoard: board(curWeek).map((r) => ({ name: r.name, pts: r.pts, ptsIfFakeVoided: curNF[r.key], posts: r.posts })),
    voteState: { weekKey: curWeek, phase: "vote", target: vt.name, ballots: Object.keys(curBallots).length, missing: members.filter((m) => !curBallots[m.uid]).map((m) => m.name), tally: Object.fromEntries(curOptions.map((o) => [o.text, curTally[o.key]])), winnerAfterOwnerVotes: winnerText },
    season: season ? { name: season.name, champion: season.awards.champion, endedAt: fmtDateTime(season.endedAt) } : null,
    liveNotes,
    bell: { since: bellSince, count: bell },
    counts: {
      posts: posts.length, scripted: posts.filter((p) => p.src === "scripted").length, tuned: posts.filter((p) => p.src === "tune").length,
      reactions: Object.values(reactions).reduce((s, m) => s + Object.values(m).reduce((a, e) => a + Object.keys(e).length, 0), 0),
      reactionDocs: Object.keys(reactions).length, comments: Object.values(comments).reduce((s, l) => s + l.length, 0), commentDocs: Object.keys(comments).length,
      punishments: Object.keys(punishments).length, members: members.length, docs: docs.length, accounts: accounts.length,
      photoPosts: posts.filter((p) => p.pic.src === "photo").length, poolPosts: posts.filter((p) => p.pic.src === "pool").length, artPosts: posts.filter((p) => p.pic.art).length,
      avatarPhotos: Object.keys(avatars).length, videoProofs: finals.filter((v) => v.footage && v.footage.video).length,
    },
    photoManifest: manifest ? "used" : "missing (placeholder pictures)",
    failedChecks: checks.filter((c) => !c.ok).map((c) => c.name),
  };
  return { docs, accounts, summary, checks };
}

/* the app's voteOptions(): distinct nominations (case and spacing ignored) in nomination order, each with its backers */
function voteOptionsLike(nominations) {
  const map = new Map();
  for (const [uid, nom] of Object.entries(nominations)) {
    const k = normNom(nom.text);
    if (!k) continue;
    if (!map.has(k)) map.set(k, { text: nom.text.trim(), by: [] });
    map.get(k).by.push(uid);
  }
  return [...map.values()];
}
function fmtTime(ts) { const d = new Date(ts); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
function fmtDateTime(ts) { const d = new Date(ts); return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " " + fmtTime(ts); }

/* ======================================================================================================================
   seedFamily: writes the plan into the emulators.
   ====================================================================================================================== */
export async function seedFamily({ env, now = Date.now(), familyPath = DEFAULT_FAMILY_PATH, photosPath = DEFAULT_PHOTOS_PATH, createAuth = true, authHost = "127.0.0.1:" + PORTS.auth, projectId = "demo-receipts", log = () => {}, prune = true } = {}) {
  const family = JSON.parse(readFileSync(familyPath, "utf8"));
  let photos = null;
  if (photosPath && existsSync(photosPath)) {
    try { photos = JSON.parse(readFileSync(photosPath, "utf8")); } catch (e) { log("Photo manifest unreadable, using placeholders: " + e.message); }
  } else log("No photo manifest at " + photosPath + ", using placeholder pictures (run npm run demo:photos)");
  const plan = planFamily({ family, now, photos });
  const code = family.party.code;
  const wanted = new Set(plan.docs.map((d) => d.path));

  // documents left over from an earlier seed (another day's random posts) or from a rehearsal are removed, party only
  let stale = [];
  if (prune && env.emulators && env.emulators.firestore) {
    const { host, port } = env.emulators.firestore;
    const base = `http://${host}:${port}/v1/projects/${projectId}/databases/(default)/documents/parties/${code}`;
    for (const sub of ["members", "log", "media", "reactions", "comments", "flags", "punishments", "seasons"]) {
      let pageToken = "";
      do {
        const url = `${base}/${sub}?pageSize=300&mask.fieldPaths=__name__${pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""}`;
        const res = await fetch(url, { headers: { Authorization: "Bearer owner" } });
        if (!res.ok) { log(`Could not list ${sub} (${res.status}); stale documents are not removed`); break; }
        const body = await res.json();
        for (const d of body.documents || []) {
          const path = d.name.split("/documents/")[1];
          if (path && !wanted.has(path)) stale.push(path);
        }
        pageToken = body.nextPageToken || "";
      } while (pageToken);
    }
  }

  let written = 0;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    let batch = db.batch(), ops = 0, bytes = 0;
    const flush = async () => { if (ops) await batch.commit(); batch = db.batch(); ops = 0; bytes = 0; };
    for (const path of stale) { if (ops >= 400) await flush(); batch.delete(db.doc(path)); ops++; }
    await flush();
    for (const d of plan.docs) {
      const size = JSON.stringify(d.data).length;
      if (ops >= 400 || (ops && bytes + size > 3500000)) await flush();
      batch.set(db.doc(d.path), d.data);
      ops++; bytes += size; written++;
    }
    await flush();
  });
  log(`Wrote ${written} documents${stale.length ? `, removed ${stale.length} left over from an earlier seed` : ""}`);

  const auth = { created: 0, existed: 0 };
  if (createAuth) {
    for (const a of plan.accounts) {
      const res = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
        body: JSON.stringify({ localId: a.uid, email: a.email, password: a.password, displayName: a.displayName, returnSecureToken: false }),
      });
      if (res.ok) { auth.created++; continue; }
      const body = await res.json().catch(() => ({}));
      const msg = (body.error && body.error.message) || String(res.status);
      if (/DUPLICATE_LOCAL_ID|EMAIL_EXISTS/.test(msg)) { auth.existed++; continue; }
      throw new Error(`Creating the account for ${a.email} failed: ${msg}`);
    }
    log(`Accounts: ${auth.created} created, ${auth.existed} already there`);
  }
  return { ...plan.summary, written, staleRemoved: stale.length, auth, checks: plan.checks };
}

/* ======================================================================================================================
   CLI
   ====================================================================================================================== */
async function main(argv) {
  const args = { now: Date.now(), auth: true, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--now") { const t = Date.parse(argv[++i]); if (!Number.isFinite(t)) throw new Error("--now needs a date, e.g. 2026-12-14T09:30:00-08:00"); args.now = t; }
    else if (a.startsWith("--now=")) { const t = Date.parse(a.slice(6)); if (!Number.isFinite(t)) throw new Error("bad --now"); args.now = t; }
    else if (a === "--no-auth") args.auth = false;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--help" || a === "-h") { console.log("node scripts/demo/seed.mjs [--now <ISO>] [--no-auth] [--quiet]"); return 0; }
    else throw new Error("Unknown option " + a);
  }
  const say = (...x) => { if (!args.quiet) console.log(...x); };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz !== "America/Los_Angeles") say(`Note: this machine's time zone is ${tz}; week keys and times follow it (the browser must use the same zone).`);
  const { initializeTestEnvironment } = await import("@firebase/rules-unit-testing");
  const env = await initializeTestEnvironment({ projectId: "demo-receipts", firestore: { host: "127.0.0.1", port: PORTS.firestore } });
  let s;
  try {
    s = await seedFamily({ env, now: args.now, createAuth: args.auth, log: say });
  } finally {
    await env.cleanup().catch(() => {});
  }
  const failed = s.checks.filter((c) => !c.ok);
  mkdirSync(dirname(SUMMARY_PATH), { recursive: true });
  writeFileSync(SUMMARY_PATH, JSON.stringify(s, null, 2) + "\n");
  if (!args.quiet) {
    say(`\nGullick Family seeded for ${s.nowText} (week ${s.currentWeek})`);
    say(`  ${s.counts.posts} posts (${s.counts.scripted} scripted), ${s.counts.reactions} reactions, ${s.counts.comments} comments, photos: ${s.photoManifest}`);
    say("  This week:");
    for (const r of s.currentBoard) say(`    ${r.name.padEnd(8)} ${String(r.pts).padStart(3)} pts${r.ptsIfFakeVoided !== r.pts ? ` (${r.ptsIfFakeVoided} after the void)` : ""}  ${r.posts} posts`);
    say("  Past penalties: " + Object.entries(s.targets).map(([wk, t]) => `${wk} ${t.name}`).join(", "));
    say("  Live notes:");
    for (const n of s.liveNotes) say("    - " + n);
    say(`  Sign in as ${s.signIn} (password in family.json "login"). Summary: ${SUMMARY_PATH}`);
  }
  if (failed.length) {
    console.error("\nCHECKS FAILED:");
    for (const c of failed) console.error(`  - ${c.name}${c.detail ? ": " + c.detail : ""}`);
    return 1;
  }
  say(`  All ${s.checks.length} checks passed.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error("Seeding failed: " + (e && e.message || e)); process.exit(1); });
}
