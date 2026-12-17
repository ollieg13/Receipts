// How far people get and what they do, worked out from the usage reports. Pure functions over the parsed events
// ({ t, k, d, p, uid, sid, v }), so they can be tested without a database.
import { DAY, dayKey } from "./admin-lib.mjs";

const count = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (k != null && k !== "") m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const median = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** screens that are a sheet or a pop-up read as part of the screen under them for path purposes */
const isSheet = (v) => /^sheet:/.test(v || "");

/** the stages someone passes through, in order; each is a test on what one person did */
export const STAGES = [
  ["Opened the app", (u) => u.sessions > 0],
  ["Signed up", (u) => u.has("signup")],
  ["In a party", (u) => u.has("party_new") || u.has("party_join")],
  ["Opened the post sheet", (u) => u.views.some((v) => v === "sheet:log" || v === "sheet:create") || u.has("post")],
  ["Made a first post", (u) => u.posts >= 1],
  ["Posted a second time", (u) => u.posts >= 2],
  ["Posted on two different days", (u) => u.postDays.size >= 2],
  ["Reacted or commented", (u) => u.acts.has("react") || u.acts.has("comment-send")],
  ["Voted on a penalty", (u) => u.acts.has("submit-ballot") || u.acts.has("approve-toggle")],
  ["Invited someone", (u) => u.has("invite_send")],
];

/**
 * The numbers behind the dashboard's behaviour sections: visits and their depth, paths between screens, time per screen, the
 * stages people reach and who comes back. A visit is one page load (sid). Visits without a screen or a button don't count.
 * `users` (accounts) is only used for the time from making an account to the first post.
 */
export function behavior(events, { now = Date.now(), users = [] } = {}) {
  const ev = events.filter((e) => e.uid || e.sid);
  // ---- sessions in order
  const bySid = new Map();
  for (const e of ev) { let s = bySid.get(e.sid); if (!s) bySid.set(e.sid, s = { sid: e.sid, uid: e.uid, start: e.t, end: e.t, events: [], views: [], acts: [], posts: 0 }); s.events.push(e); s.start = Math.min(s.start, e.t); s.end = Math.max(s.end, e.t); }
  const sessions = [...bySid.values()];
  for (const s of sessions) {
    s.events.sort((a, b) => a.t - b.t);
    for (const e of s.events) {
      if (e.k === "view") s.views.push({ v: e.d.v, f: e.d.f || "", ms: e.d.ms, sc: e.d.sc, t: e.t });
      if (e.k === "act") s.acts.push(e.d.a);
      if (e.k === "post") s.posts++;
    }
    s.screens = [...new Set(s.views.map((x) => x.v).filter((v) => v && !isSheet(v)))];
    s.depth = s.screens.length;
    s.exit = ([...s.views].reverse().find((x) => x.v && !isSheet(x.v)) || {}).v || "";
    s.entry = (s.views.find((x) => x.v && !isSheet(x.v)) || {}).v || "";
    s.bounced = s.views.length <= 1 && s.acts.length === 0;
  }
  const real = sessions.filter((s) => s.views.length || s.acts.length);
  // ---- depth
  const depthBuckets = [["1 screen", (n) => n <= 1], ["2 to 3", (n) => n >= 2 && n <= 3], ["4 to 6", (n) => n >= 4 && n <= 6], ["7 or more", (n) => n >= 7]];
  const depth = depthBuckets.map(([label, f]) => ({ label, sessions: real.filter((s) => f(s.depth)).length }));
  // ---- paths
  const transitions = [];
  for (const s of real) { let prev = ""; for (const x of s.views) { if (!x.v || isSheet(x.v)) continue; if (prev && prev !== x.v) transitions.push(prev + " → " + x.v); prev = x.v; } }
  // ---- dwell and scroll, credited to the screen that was left
  const dwell = new Map();
  for (const s of real) for (const x of s.views) if (x.f && Number.isFinite(x.ms)) { const d = dwell.get(x.f) || { ms: [], sc: [] }; d.ms.push(x.ms); if (Number.isFinite(x.sc)) d.sc.push(x.sc); dwell.set(x.f, d); }
  const screens = [...dwell.entries()].map(([v, d]) => ({ v, visits: d.ms.length, medianMs: median(d.ms), avgScroll: avg(d.sc) })).sort((a, b) => b.visits - a.visits);
  // ---- one record per person
  const people = new Map();
  const person = (uid) => { let u = people.get(uid); if (!u) people.set(uid, u = { uid, kinds: new Set(), acts: new Set(), views: [], posts: 0, postDays: new Set(), days: new Set(), sessions: 0, first: Infinity, firstPost: 0, last: 0 }); return u; };
  for (const e of ev) {
    if (!e.uid) continue;
    const u = person(e.uid);
    u.kinds.add(e.k); u.days.add(dayKey(e.t)); u.first = Math.min(u.first, e.t); u.last = Math.max(u.last, e.t);
    if (e.k === "session") u.sessions++;
    if (e.k === "act") u.acts.add(e.d.a);
    if (e.k === "view") u.views.push(e.d.v);
    if (e.k === "post") { u.posts++; u.postDays.add(dayKey(e.t)); if (!u.firstPost) u.firstPost = e.t; }
  }
  for (const u of people.values()) u.has = (k) => u.kinds.has(k);
  const accountMade = new Map(users.map((x) => [x.uid, x.created]));
  const list = [...people.values()];
  const stages = STAGES.map(([label, test], i) => { const n = list.filter(test).length; return { label, people: n }; });
  stages.forEach((s, i) => { s.ofFirst = stages[0].people ? s.people / stages[0].people : 0; s.ofPrev = i && stages[i - 1].people ? s.people / stages[i - 1].people : 1; });
  // the last stage in the list that a person reached, even if they skipped earlier ones
  const furthest = list.map((u) => { let at = 0; STAGES.forEach(([, t], i) => { if (t(u)) at = i; }); return STAGES[at][0]; });
  // ---- adoption: what share of active people used each feature
  const adoption = count(list.flatMap((u) => [...u.acts]), (a) => a).map(([a, n]) => ({ a, people: n, share: list.length ? n / list.length : 0 }));
  // ---- coming back
  const spread = [1, 2, 3, 4].map((n) => ({ label: n < 4 ? n + (n === 1 ? " day" : " days") : "4 or more days", people: list.filter((u) => (n < 4 ? u.days.size === n : u.days.size >= 4)).length }));
  const eligible = list.filter((u) => now - u.first >= DAY);
  const backNextDay = eligible.filter((u) => { const d0 = new Date(u.first); d0.setHours(0, 0, 0, 0); const k = dayKey(+d0 + DAY + 3600000); return u.days.has(k); }).length;
  const week = list.filter((u) => now - u.first >= 7 * DAY);
  const backInWeek = week.filter((u) => [...u.days].some((k) => k !== dayKey(u.first) && new Date(k + "T12:00").getTime() - u.first <= 8 * DAY)).length;
  // ---- time to first post, from the first thing the person did in the app (or their account being made)
  const toFirstPost = list.filter((u) => u.firstPost).map((u) => u.firstPost - Math.min(u.first, accountMade.get(u.uid) || Infinity));
  // ---- when people are around
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, sessions: real.filter((s) => new Date(s.start).getHours() === h).length }));
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => ({ d, sessions: real.filter((s) => new Date(s.start).getDay() === i).length }));
  return {
    sessions: real.length, bounced: real.filter((s) => s.bounced).length,
    avgScreens: avg(real.map((s) => s.depth)), avgActs: avg(real.map((s) => s.acts.length)), avgViews: avg(real.map((s) => s.views.length)),
    depth, entries: count(real, (s) => s.entry), exits: count(real, (s) => s.exit), transitions: count(transitions, (t) => t),
    screens, stages, furthest: count(furthest, (f) => f), adoption, spread, backNextDay, eligibleNextDay: eligible.length, backInWeek, eligibleWeek: week.length,
    medianToFirstPost: median(toFirstPost), peopleWhoPosted: toFirstPost.length, hours, weekdays, people: list.length,
  };
}

/** every session of one person as a timeline of exactly what they did */
export function journey(events, uid) {
  const mine = events.filter((e) => e.uid === uid).sort((a, b) => a.t - b.t);
  const sessions = new Map();
  for (const e of mine) (sessions.get(e.sid) || sessions.set(e.sid, []).get(e.sid)).push(e);
  return [...sessions.values()].map((list) => ({
    start: list[0].t, version: list[0].v,
    steps: list.map((e, i) => ({ t: e.t, after: i ? e.t - list[i - 1].t : 0, text: describe(e) })).filter((s) => s.text),
  }));
}
/** One event as a short phrase for the journey command. A kind that isn't listed is printed with its raw details. */
function describe(e) {
  const d = e.d || {};
  switch (e.k) {
    case "session": return "opened the app" + (d.pwa ? " (installed)" : "") + (d.ua ? "" : "");
    case "view": return "saw " + d.v + (d.f ? ` (left ${d.f} after ${Math.round((d.ms || 0) / 1000)}s${Number.isFinite(d.sc) ? `, scrolled ${d.sc}%` : ""})` : "");
    case "act": return "pressed " + d.a + (d.v ? ` on ${d.v}` : "");
    case "post": return `posted a ${d.media || "photo"} for ${d.pts} points${d.note ? " with a caption" : ""}`;
    case "hide": return `left the app after ${d.dur}s on screen${d.views ? ` (${d.views} screens, ${d.acts} buttons${Number.isFinite(d.sc) ? `, scrolled ${d.sc}%` : ""})` : ""}`;
    case "err": return "hit an error: " + String(d.m || d.c || "").slice(0, 80);
    case "feedback": return "sent feedback";
    case "report": return `reported a ${d.kind} (${d.reason})`;
    case "block": return "blocked someone";
    case "unblock": return "unblocked someone";
    case "avatar_photo": return d.a + " a profile photo";
    case "invite_open": return "opened the invite sheet";
    case "invite_send": return `invited ${d.n} by ${d.via}`;
    case "net": return d.on ? "came back online" : "went offline";
    default: return e.k + (Object.keys(d).length ? " " + JSON.stringify(d).slice(0, 80) : "");
  }
}
