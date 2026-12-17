// What scripts/admin.mjs is built from: a connection to the project's data with admin rights (the person who runs the site, through
// the Firebase CLI's login, or the local emulators), plus the reading and counting of the usage reports the app sends.
// Nothing here is reachable from the app itself: the rules give the people using it no way to read any of this.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DAY = 86400000;

/* ------------------------------------------------------------------ connecting ------------------------------------------------------------------ */
export function defaultProject() {
  try { return JSON.parse(readFileSync(resolve(ROOT, ".firebaserc"), "utf8")).projects.default; } catch { return null; }
}
/** An access token for whoever is logged in to the Firebase CLI on this machine (`npx firebase login`). */
async function cliToken() {
  // These are internal modules of firebase-tools, not a public interface, so an update of that package can break this.
  const lib = resolve(ROOT, "node_modules/firebase-tools/lib");
  let auth, requireAuth, apiv2;
  try { auth = require(lib + "/auth"); requireAuth = require(lib + "/requireAuth").requireAuth; apiv2 = require(lib + "/apiv2"); }
  catch (e) { throw new Error("Can't use the Firebase CLI's login from here (" + e.message + "). Run `npm install`, or update this script for the installed firebase-tools."); }
  const account = auth.getProjectDefaultAccount(ROOT) || auth.getGlobalDefaultAccount();
  if (!account) throw new Error("You're not logged in to Firebase. Run `npx firebase login` first.");
  await requireAuth({ projectRoot: ROOT, user: account.user, tokens: account.tokens });
  return { email: account.user && account.user.email, get: () => apiv2.getAccessToken() };
}

/**
 * Opens the project's data over the REST API, with the rights of the Firebase login (or as the emulators' owner). The security
 * rules don't apply to it. Returns query, list, deleteDocs, authUsers and call, which throws an Error with `status` on failure.
 */
export async function connect({ emulator = false, project } = {}) {
  const pid = project || (emulator ? "demo-receipts" : defaultProject());
  if (!pid) throw new Error("Which project? Pass --project <id> (or run from the folder that has .firebaserc).");
  const fsBase = (emulator ? "http://127.0.0.1:8088" : "https://firestore.googleapis.com") + `/v1/projects/${pid}/databases/(default)`;
  let token = () => "owner", who = "the local emulator";
  if (!emulator) { const t = await cliToken(); token = t.get; who = t.email || "the Firebase CLI login"; }
  async function call(method, url, body) {
    const res = await fetch(url, { method, headers: { authorization: "Bearer " + (await token()), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) { const msg = (json && ((json.error && json.error.message) || (Array.isArray(json) && json[0] && json[0].error && json[0].error.message))) || text.slice(0, 200); const e = new Error(`${method} ${url.replace(/\?.*/, "")} → ${res.status}: ${msg}`); e.status = res.status; throw e; }
    return json;
  }
  const docs = fsBase + "/documents";
  return {
    project: pid, emulator, who, call, fsBase,
    /** run a structured query; `parent` is a document path ("" for the database root) */
    async query(parent, structuredQuery) {
      const rows = await call("POST", docs + (parent ? "/" + parent : "") + ":runQuery", { structuredQuery });
      return (rows || []).filter((r) => r.document).map((r) => r.document);
    },
    /** every document directly inside a collection, optionally only some fields */
    async list(collection, fields = []) {
      const out = []; let token2 = "";
      do {
        const q = new URLSearchParams({ pageSize: "300" }); if (token2) q.set("pageToken", token2);
        fields.forEach((f) => q.append("mask.fieldPaths", f));
        const r = await call("GET", `${docs}/${collection}?${q}`);
        out.push(...((r && r.documents) || [])); token2 = (r && r.nextPageToken) || "";
      } while (token2);
      return out;
    },
    async deleteDocs(names) { // by full document name, in batches
      for (let i = 0; i < names.length; i += 400) await call("POST", fsBase + "/documents:commit", { writes: names.slice(i, i + 400).map((name) => ({ delete: name })) });
    },
    async authUsers() {
      const base = emulator ? `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${pid}/accounts:batchGet` : `https://identitytoolkit.googleapis.com/v1/projects/${pid}/accounts:batchGet`;
      const out = []; let next = "";
      do {
        const r = await call("GET", `${base}?maxResults=1000${next ? "&nextPageToken=" + encodeURIComponent(next) : ""}`);
        out.push(...((r && r.users) || [])); next = (r && r.nextPageToken) || "";
      } while (next);
      return out.map((u) => ({ uid: u.localId, email: u.email || "", name: u.displayName || "", created: +u.createdAt || 0, lastLogin: +u.lastLoginAt || 0, provider: ((u.providerUserInfo || [])[0] || {}).providerId || "password", disabled: !!u.disabled }));
    },
  };
}

/* ------------------------------------------------------------------ reading ------------------------------------------------------------------ */
/** One value in the form of Firestore's REST API ({ stringValue: "..." }) as a plain value. Times become Date objects. */
export function decode(v) {
  if (v == null || "nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return new Date(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decode);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields);
  return null;
}
export const decodeFields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, decode(v)]));
export const decodeDoc = (d) => ({ _id: d.name.split("/").pop(), _name: d.name, ...decodeFields(d.fields) });

/** the reports received since a moment, oldest first (paged, so any number of them) */
export async function loadReports(c, since) {
  const out = []; let cursor = null;
  for (;;) {
    const q = {
      from: [{ collectionId: "telemetry" }],
      where: { fieldFilter: { field: { fieldPath: "at" }, op: "GREATER_THAN_OR_EQUAL", value: { timestampValue: new Date(since).toISOString() } } },
      orderBy: [{ field: { fieldPath: "at" }, direction: "ASCENDING" }, { field: { fieldPath: "__name__" }, direction: "ASCENDING" }],
      limit: 300,
    };
    if (cursor) q.startAt = { values: cursor, before: false };
    const docs = await c.query("", q);
    out.push(...docs.map(decodeDoc));
    if (docs.length < 300) return out;
    const last = docs[docs.length - 1]; cursor = [last.fields.at, { referenceValue: last.name }];
  }
}
/** the events inside the reports, on the server's clock, oldest first */
export function parseReports(docs) {
  const events = [];
  for (const d of docs) {
    let body; try { body = JSON.parse(d.data); } catch { continue; }
    const at = +d.at;
    const skew = typeof body.ct === "number" ? at - body.ct : 0;
    const fix = Math.abs(skew) > 120000 ? skew : 0; // a phone with a wrong clock: move its events onto the server's
    for (const e of body.e || []) if (e && typeof e.k === "string" && typeof e.t === "number") events.push({ t: e.t + fix, k: e.k, d: e.d || {}, p: e.p || "", uid: d.uid, sid: d.sid, v: d.v, at, skew });
  }
  return events.sort((a, b) => a.t - b.t);
}
/** Delete the reports whose 90 days are up. Firestore can do this by itself only on the paid plan, so the tool does it whenever it runs. */
export async function pruneExpired(c, now = Date.now()) {
  let n = 0;
  for (;;) {
    const docs = await c.query("", { from: [{ collectionId: "telemetry" }], where: { fieldFilter: { field: { fieldPath: "exp" }, op: "LESS_THAN", value: { timestampValue: new Date(now).toISOString() } } }, select: { fields: [{ fieldPath: "__name__" }] }, limit: 400 });
    if (!docs.length) return n;
    await c.deleteDocs(docs.map((d) => d.name)); n += docs.length;
  }
}
/** parties with their members and a light summary of their posts (never the photos) */
export async function loadParties(c) {
  const out = [];
  for (const p of await c.list("parties")) {
    const party = decodeDoc(p), code = party._id;
    const members = (await c.list(`parties/${code}/members`)).map(decodeDoc);
    const entries = (await c.query(`parties/${code}`, { from: [{ collectionId: "log" }], select: { fields: ["memberId", "ts", "points", "weekKey"].map((fieldPath) => ({ fieldPath })) } })).map(decodeDoc);
    out.push({ code, name: party.name || "", ownerId: party.ownerId || "", demo: !!party.demo, deleted: !!party.deleted, createdAt: party.createdAt || 0, members, entries });
  }
  return out;
}

/* ------------------------------------------------------------------ counting ------------------------------------------------------------------ */
export function deviceLabel(ua = "") {
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Other";
  const br = /Edg\//.test(ua) ? "Edge" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Other";
  return os + " " + br;
}
// [value, how often] pairs, most frequent first; empty values are left out
const count = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (k != null && k !== "") m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
const median = (xs) => { const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
export const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

/** who a person is: the name they use in their parties, and the email on their account */
export function peopleIndex(parties, users) {
  const idx = new Map();
  const get = (uid) => { let p = idx.get(uid); if (!p) idx.set(uid, p = { uid, names: new Set(), email: "", parties: [], created: 0, lastLogin: 0, provider: "", disabled: false, inAuth: false }); return p; };
  for (const u of users) Object.assign(get(u.uid), { email: u.email, created: u.created, lastLogin: u.lastLogin, provider: u.provider, disabled: u.disabled, inAuth: true });
  for (const p of parties) for (const m of p.members) { const x = get(m._id); if (m.name) x.names.add(m.name); x.parties.push({ code: p.code, name: p.name, demo: p.demo }); }
  const label = (uid) => { const p = idx.get(uid); if (!p) return (uid || "(not signed in)").slice(0, 8); const n = [...p.names][0]; return n ? (p.email ? `${n} <${p.email}>` : n) : (p.email || uid.slice(0, 8)); };
  const short = (uid) => { const p = idx.get(uid); return (p && [...p.names][0]) || (p && p.email) || (uid || "?").slice(0, 8); };
  return { idx, get, label, short };
}

/**
 * Errors with the same source, code, start of the message and first stack line are one problem. The app reports a repeated error
 * with a running count (n) for that visit, so the total is the highest n of each visit, added up.
 */
export function errorGroups(events) {
  const groups = new Map();
  for (const e of events) {
    if (e.k !== "err") continue;
    const d = e.d || {}, line = ((d.s || "").split("\n")[1] || "").trim();
    const key = [d.src, d.c || "", (d.m || "").slice(0, 80), line.slice(0, 80)].join("|");
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, src: d.src || "?", code: d.c || "", message: d.m || "", stack: d.s || "", first: e.t, last: e.t, reports: 0, bySession: new Map(), uids: new Set(), versions: new Set(), views: new Map(), extra: d.ui || d.what || d.a || "" });
    g.reports++; g.first = Math.min(g.first, e.t); g.last = Math.max(g.last, e.t);
    g.bySession.set(e.sid, Math.max(g.bySession.get(e.sid) || 0, d.n || 1));
    g.uids.add(e.uid); g.versions.add(e.v);
    if (d.v) g.views.set(d.v, (g.views.get(d.v) || 0) + 1);
  }
  return [...groups.values()].map((g) => ({ ...g, occurrences: [...g.bySession.values()].reduce((a, b) => a + b, 0), sessions: g.bySession.size, people: g.uids.size })).sort((a, b) => b.last - a.last);
}

/** everything the report shows, as plain data */
export function analyze({ events, users = [], parties = [], since, now = Date.now() }) {
  const ev = events.filter((e) => e.t >= since && e.t <= now + 3600000);
  const people = peopleIndex(parties, users);
  const sessions = new Map();
  for (const e of ev) {
    let s = sessions.get(e.sid);
    if (!s) sessions.set(e.sid, s = { sid: e.sid, uid: e.uid, v: e.v, start: e.t, end: e.t, events: 0, device: null, errors: 0 });
    s.start = Math.min(s.start, e.t); s.end = Math.max(s.end, e.t); s.events++;
    if (e.k === "session") s.device = e.d;
    if (e.k === "err") s.errors++;
  }
  const sess = [...sessions.values()];
  const durations = sess.map((s) => s.end - s.start).filter((d) => d > 0);
  const active = new Set(ev.map((e) => e.uid).filter(Boolean));
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const today = new Set(ev.filter((e) => e.t >= +midnight).map((e) => e.uid).filter(Boolean));
  const days = new Map();
  for (const s of sess) { const k = dayKey(s.start); const d = days.get(k) || { sessions: 0, people: new Set(), posts: 0, errors: 0 }; d.sessions++; d.people.add(s.uid); d.errors += s.errors; days.set(k, d); }
  for (const e of ev) if (e.k === "post") { const k = dayKey(e.t); const d = days.get(k) || { sessions: 0, people: new Set(), posts: 0, errors: 0 }; d.posts++; days.set(k, d); }
  const sessionEvents = ev.filter((e) => e.k === "session");
  const entries = parties.flatMap((p) => p.entries);
  const ai = {};
  for (const e of ev) if (e.k === "ai") { const a = ai[e.d.kind] || (ai[e.d.kind] = { ok: 0, failed: 0, basic: 0, ms: [], reasons: new Map() }); if (e.d.ok) { a.ok++; if (e.d.src === "basic") a.basic++; } else { a.failed++; a.reasons.set(e.d.reason || "?", (a.reasons.get(e.d.reason || "?") || 0) + 1); } if (e.d.ms != null) a.ms.push(e.d.ms); }
  const kinds = (k) => new Set(ev.filter((e) => e.k === k).map((e) => e.uid));
  return {
    since, now, people,
    accounts: users.length || people.idx.size,
    newAccounts: users.length ? users.filter((u) => u.created >= since).length : kinds("signup").size,
    activePeople: active.size, activeToday: today.size,
    sessions: sess.length, avgSessionMs: durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0,
    installedSessions: sessionEvents.filter((e) => e.d.pwa).length,
    posts: { window: entries.length ? entries.filter((e) => e.ts >= since).length : ev.filter((e) => e.k === "post").length, total: entries.length, parties: parties.filter((p) => !p.deleted).length },
    errorGroups: errorGroups(ev), feedback: ev.filter((e) => e.k === "feedback"),
    perDay: [...days.entries()].sort().map(([day, d]) => ({ day, sessions: d.sessions, people: d.people.size, posts: d.posts, errors: d.errors })),
    views: count(ev.filter((e) => e.k === "view"), (e) => e.d.v), acts: count(ev.filter((e) => e.k === "act"), (e) => e.d.a),
    devices: count(sessionEvents, (e) => deviceLabel(e.d.ua)), versions: count(sess, (s) => s.v),
    ai, funnel: { signups: kinds("signup").size, created: kinds("party_new").size, joined: kinds("party_join").size, posted: kinds("post").size },
    perf: { enterMs: median(ev.filter((e) => e.k === "perf").map((e) => e.d.entered)), firebaseMs: median(sessionEvents.map((e) => e.d.fb)) },
    authErrors: count(ev.filter((e) => e.k === "auth_err"), (e) => e.d.c || "?"),
    sessionList: sess,
  };
}
