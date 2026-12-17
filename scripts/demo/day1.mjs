#!/usr/bin/env node
// "Day 1" of the stage show: a brand-new account signs up on stage, starts a party and invites the family
// (demo/gullick/day1.json). This module makes that scene repeatable and lets the other demo tools see how far it got.
//
//   node scripts/demo/day1.mjs --reset            delete the Day-1 account and everything it created, so it can sign up again
//   node scripts/demo/day1.mjs --status [--json]  the Day-1 party as it is right now (code, members in join order, tasks)
//   options: --ports <0-9> (default DEMO_PORT_SET or 0), --quiet
//
// Library (no side effects at import time):
//   prepareDay1({ authHost, firestoreHost, projectId, day1, family, env, log })  -> what it removed
//   day1Status({ env, day1, authHost, firestoreHost, projectId })                -> { uid, code, name, members, ... }
//   readDay1(), readFamily(), findAccount(), dayOneHosts()
//
// What --reset removes, and only that:
//   - the Auth emulator account with day1.account.email (Auth emulator REST, "Bearer owner")
//   - every party that account owns (also a "Try a demo team" party it made), with all documents under it, found through
//     the Firestore emulator REST API (listCollectionIds) so subcollections the app adds later are covered too
//   - users/{uid}/parties/{code} of everyone who joined those parties, and the account's own users/{uid},
//     blocks/{uid} and telemetry_state/{uid} documents
//   - parties left behind by an earlier Day-1 account whose login is already gone (owner not in Auth, not a family uid)
//   - users/{x}/parties/{code} pointers to parties that no longer exist (a phone that still listed a deleted Day-1 party
//     writes its pointer back when the app opens; the party switcher would show it again)
// It never deletes anything under the family party (family.json party.code, GLKFM), any users/{x}/parties/GLKFM entry, or
// any family Auth account (uids of family.json members, emails @family.login.emailDomain). If the Day-1 account ever
// joined the family party it says so and leaves it: npm run demo:reset reseeds the family party cleanly.
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { portSet, portSetIndex, ROOT } from "./ports.mjs";

export const DAY1_PATH = path.join(ROOT, "demo", "gullick", "day1.json");
export const FAMILY_PATH = path.join(ROOT, "demo", "gullick", "family.json");

export const readDay1 = (file = DAY1_PATH) => JSON.parse(readFileSync(file, "utf8"));
export const readFamily = (file = FAMILY_PATH) => JSON.parse(readFileSync(file, "utf8"));

/** The emulator addresses of a port set (scripts/demo/ports.mjs). */
export function dayOneHosts(k = portSetIndex()) {
  const p = portSet(k);
  return { authHost: "127.0.0.1:" + p.auth, firestoreHost: "127.0.0.1:" + p.firestore, set: k };
}

/* ------------------------------------------------------------------ Auth emulator (REST, as the project owner) */
async function authCall(authHost, projectId, op, body, { method = "POST", query = "" } = {}) {
  const url = `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${projectId}/${op}${query}`;
  let res;
  try {
    res = await fetch(url, {
      method, headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body || {}), signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new Error(`Can't reach the Auth emulator at ${authHost} (${e.cause && e.cause.code || e.message}). Is the demo running?`); }
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch {}
  if (!res.ok) throw new Error(`Auth emulator ${op}: HTTP ${res.status} ${(json.error && json.error.message) || text.slice(0, 160)}`);
  return json;
}
/** The Auth emulator account with this email: { uid, email, createdAt } or null. (Never returns the password hash.) */
export async function findAccount({ authHost, projectId = "demo-receipts", email }) {
  const j = await authCall(authHost, projectId, "accounts:lookup", { email: [email] });
  const u = (j.users || [])[0];
  return u ? { uid: u.localId, email: u.email, createdAt: Number(u.createdAt) || null } : null;
}
async function allAccountUids({ authHost, projectId }) {
  const uids = new Set();
  let token = "";
  for (let i = 0; i < 50; i++) {
    const j = await authCall(authHost, projectId, "accounts:batchGet", null, { method: "GET", query: `?maxResults=1000${token ? "&nextPageToken=" + encodeURIComponent(token) : ""}` });
    (j.users || []).forEach((u) => uids.add(u.localId));
    token = j.nextPageToken || "";
    if (!token) break;
  }
  return uids;
}

/* ------------------------------------------------------------------ Firestore emulator (REST for listing, rules-disabled SDK for the rest) */
const docsBase = (fsHost, projectId) => `http://${fsHost}/v1/projects/${projectId}/databases/(default)/documents`;
async function fsRest(url, init = {}) {
  let res;
  try { res = await fetch(url, { ...init, headers: { Authorization: "Bearer owner", "Content-Type": "application/json", ...(init.headers || {}) }, signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new Error(`Can't reach the Firestore emulator (${e.cause && e.cause.code || e.message}). Is the demo running?`); }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore emulator: HTTP ${res.status} for ${url.split("/documents")[1] || url}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
  return res.json();
}
/* These two list what lies below a document and in a collection, page by page (300 at a time). */
async function listCollectionIds(fsHost, projectId, docPath) {
  const out = [];
  let pageToken = "";
  for (let i = 0; i < 50; i++) {
    const j = await fsRest(`${docsBase(fsHost, projectId)}/${docPath}:listCollectionIds`, { method: "POST", body: JSON.stringify({ pageSize: 300, ...(pageToken ? { pageToken } : {}) }) });
    if (!j) break;
    out.push(...(j.collectionIds || []));
    pageToken = j.nextPageToken || "";
    if (!pageToken) break;
  }
  return out;
}
async function listDocPaths(fsHost, projectId, collPath) {
  const out = [];
  let pageToken = "";
  for (let i = 0; i < 200; i++) {
    const j = await fsRest(`${docsBase(fsHost, projectId)}/${collPath}?pageSize=300&showMissing=true&mask.fieldPaths=__name__${pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""}`);
    if (!j) break;
    for (const d of j.documents || []) { const p = d.name.split("/documents/")[1]; if (p) out.push(p); }
    pageToken = j.nextPageToken || "";
    if (!pageToken) break;
  }
  return out;
}
/** Every document path under docPath and docPath itself, level by level (16 requests at a time). Includes "missing"
 *  parents that only hold subcollections. Order doesn't matter: deleting a parent never deletes its children. */
async function subtreePaths(fsHost, projectId, docPath) {
  const all = [];
  let level = [docPath];
  for (let depth = 0; level.length && depth < 8; depth++) {
    all.push(...level);
    const next = [];
    let i = 0;
    const worker = async () => {
      while (i < level.length) {
        const doc = level[i++];
        for (const sub of await listCollectionIds(fsHost, projectId, doc)) next.push(...(await listDocPaths(fsHost, projectId, doc + "/" + sub)));
      }
    };
    await Promise.all(Array.from({ length: Math.min(16, level.length) }, worker));
    level = next;
  }
  return all;
}

async function openEnv({ env, firestoreHost, projectId }) {
  if (env) return { env, close: async () => {} };
  const { initializeTestEnvironment } = await import("@firebase/rules-unit-testing");
  const [host, port] = firestoreHost.split(":");
  // no rules given: the emulator keeps the rules it has; every read and write below runs with rules disabled
  const own = await initializeTestEnvironment({ projectId, firestore: { host, port: Number(port) } });
  return { env: own, close: () => own.cleanup().catch(() => {}) };
}
const asData = (snap) => (snap && snap.exists ? snap.data() : null);

/* ------------------------------------------------------------------ the two things the show needs */

/**
 * Removes the Day-1 account and everything it created, so the same email can sign up on stage again. Safe to run any
 * number of times, with or without a Day-1 party, and while the family party is in use (it is never touched).
 * @returns {{ email, uid, accountDeleted, parties: string[], orphans: string[], docsDeleted: number, userEntries: string[], stalePointers: string[], warnings: string[], familyPartyOk: boolean }}
 */
export async function prepareDay1({ authHost, firestoreHost, projectId = "demo-receipts", day1, family, env, log = () => {} } = {}) {
  const hosts = dayOneHosts();
  authHost = authHost || hosts.authHost;
  firestoreHost = firestoreHost || (env && env.emulators && env.emulators.firestore ? `${env.emulators.firestore.host}:${env.emulators.firestore.port}` : hosts.firestoreHost);
  day1 = day1 || readDay1();
  family = family || readFamily();
  const email = String(day1.account && day1.account.email || "").trim().toLowerCase();
  const familyCode = family.party.code;
  const familyDomain = "@" + String(family.login.emailDomain || "").toLowerCase();
  const familyUids = new Set(family.members.map((m) => m.uid));
  const isFamilyUid = (uid) => familyUids.has(uid) || /^gk_/.test(uid);
  if (!email || !email.includes("@")) throw new Error("day1.json account.email is missing");
  if (email.endsWith(familyDomain) || family.members.some((m) => `${m.key}${familyDomain}` === email))
    throw new Error(`day1.json account.email (${email}) is a family account; the Day-1 account must be a separate one`);

  const out = { email, uid: null, accountDeleted: false, parties: [], orphans: [], docsDeleted: 0, userEntries: [], stalePointers: [], warnings: [], familyPartyOk: false };
  const acct = await findAccount({ authHost, projectId, email });
  if (acct && isFamilyUid(acct.uid)) throw new Error(`The account ${email} has a family uid (${acct.uid}); refusing to touch it`);
  out.uid = acct ? acct.uid : null;
  const authUids = await allAccountUids({ authHost, projectId });

  const { env: e, close } = await openEnv({ env, firestoreHost, projectId });
  try {
    // 1. which parties go: the ones this account owns, and ones whose owner no longer exists (an earlier Day-1 account)
    const doomed = new Map(); // code -> why
    const existing = new Set(); // every party code there is
    let joined = [];
    await e.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      if (acct) {
        (await db.collection("parties").where("ownerId", "==", acct.uid).get()).docs.forEach((d) => doomed.set(d.id, "owned"));
        joined = (await db.collection(`users/${acct.uid}/parties`).get()).docs.map((d) => d.id);
        if (asData(await db.doc(`parties/${familyCode}/members/${acct.uid}`).get()))
          out.warnings.push(`${email} is a member of the family party ${familyCode}. Left as it is; npm run demo:reset reseeds the family party without it.`);
      }
      for (const d of (await db.collection("parties").get()).docs) {
        existing.add(d.id);
        const owner = (d.data() || {}).ownerId || "";
        if (doomed.has(d.id) || d.id === familyCode || !owner || isFamilyUid(owner) || authUids.has(owner)) continue;
        doomed.set(d.id, "orphan");
      }
    });
    doomed.delete(familyCode); // belt and braces
    for (const code of joined) if (!doomed.has(code) && code !== familyCode) out.warnings.push(`${email} had also joined party ${code} (not its own); left as it is.`);

    // 2. every document under those parties, and everyone's users/{uid}/parties/{code} pointer to them
    const paths = new Set();
    for (const [code, why] of doomed) {
      (why === "owned" ? out.parties : out.orphans).push(code);
      for (const p of await subtreePaths(firestoreHost, projectId, `parties/${code}`)) paths.add(p);
    }
    await e.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const code of doomed.keys()) {
        const members = (await db.collection(`parties/${code}/members`).get()).docs.map((d) => d.id);
        const pointers = (await db.collectionGroup("parties").where("code", "==", code).get()).docs.map((d) => d.ref.path).filter((p) => p.startsWith("users/"));
        for (const uid of members) pointers.push(`users/${uid}/parties/${code}`);
        for (const p of new Set(pointers)) { paths.add(p); out.userEntries.push(p); }
      }
      // pointers to parties that are already gone: a phone that still had a deleted Day-1 party in its local list writes
      // users/{uid}/parties/{code} back when it opens, and the party switcher would then show it again
      for (const d of (await db.collectionGroup("parties").get()).docs) {
        const parts = d.ref.path.split("/");
        if (parts[0] !== "users" || parts.length !== 4 || parts[3] === familyCode || existing.has(parts[3])) continue;
        paths.add(d.ref.path); out.userEntries.push(d.ref.path); out.stalePointers.push(d.ref.path);
      }
    });
    out.userEntries = [...new Set(out.userEntries)].sort();
    // 3. the account's own documents
    if (acct) {
      for (const p of await subtreePaths(firestoreHost, projectId, `users/${acct.uid}`)) paths.add(p);
      paths.add(`blocks/${acct.uid}`);
      paths.add(`telemetry_state/${acct.uid}`);
    }
    // never the family party, never a pointer to it
    const safe = [...paths].filter((p) => {
      const parts = p.split("/");
      const bad = (parts[0] === "parties" && parts[1] === familyCode) || (parts[0] === "users" && parts[2] === "parties" && parts[3] === familyCode);
      if (bad) out.warnings.push(`Skipped ${p} (family party)`);
      return !bad;
    });
    await e.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (let i = 0; i < safe.length; i += 400) {
        const batch = db.batch();
        safe.slice(i, i + 400).forEach((p) => batch.delete(db.doc(p)));
        await batch.commit();
      }
      // what is left: nothing of those parties, and the family party still there
      for (const code of doomed.keys()) if (asData(await db.doc(`parties/${code}`).get())) out.warnings.push(`parties/${code} is still there after the delete`);
      out.familyPartyOk = !!asData(await db.doc(`parties/${familyCode}`).get());
    });
    out.docsDeleted = safe.length;
  } finally {
    await close();
  }

  // 4. the login itself, last, so a failure above can be retried with the same uid
  if (acct) { await authCall(authHost, projectId, "accounts:delete", { localId: acct.uid }); out.accountDeleted = true; }
  log(`Day 1: ${acct ? `deleted ${email} (${acct.uid})` : `no account ${email}`}; ` +
    `${out.parties.length ? "parties " + out.parties.join(", ") : "no parties"}${out.orphans.length ? ", left-over " + out.orphans.join(", ") : ""}; ` +
    `${out.docsDeleted} documents, ${out.userEntries.length} membership pointers${out.stalePointers.length ? ` (${out.stalePointers.length} to parties already gone)` : ""}`);
  out.warnings.forEach((w) => log("  ! " + w));
  return out;
}

/**
 * The Day-1 party as it is now: the newest party owned by day1.account.email.
 * @returns {{ uid: string|null, code: string|null, name: string|null, members: Array<{uid,name,key,joinedAt,avatarColor}>, createdAt: number|null, mode: string|null, tasks: Array<{id,name,points,cat}>, posts: number, parties: string[] }}
 */
export async function day1Status({ env, day1, authHost, firestoreHost, projectId = "demo-receipts", family } = {}) {
  const hosts = dayOneHosts();
  authHost = authHost || hosts.authHost;
  firestoreHost = firestoreHost || (env && env.emulators && env.emulators.firestore ? `${env.emulators.firestore.host}:${env.emulators.firestore.port}` : hosts.firestoreHost);
  day1 = day1 || readDay1();
  try { family = family || readFamily(); } catch { family = { members: [] }; }
  const keyOf = Object.fromEntries((family.members || []).map((m) => [m.uid, m.key]));
  const out = { uid: null, code: null, name: null, members: [], createdAt: null, mode: null, tasks: [], posts: 0, parties: [] };
  const acct = await findAccount({ authHost, projectId, email: String(day1.account.email).trim().toLowerCase() });
  if (!acct) return out;
  out.uid = acct.uid;
  const { env: e, close } = await openEnv({ env, firestoreHost, projectId });
  try {
    await e.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const owned = (await db.collection("parties").where("ownerId", "==", acct.uid).get()).docs
        .map((d) => ({ code: d.id, ...d.data() })).filter((p) => !p.deleted)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      out.parties = owned.map((p) => p.code);
      const p = owned[0];
      if (!p) return;
      Object.assign(out, { code: p.code, name: p.name || null, createdAt: p.createdAt || null, mode: p.mode || null });
      out.tasks = (p.customTasks || []).map((t) => ({ id: t.id, name: t.name, points: t.points, cat: t.cat }));
      out.members = (await db.collection(`parties/${p.code}/members`).get()).docs
        .map((d) => { const m = d.data() || {}; return { uid: d.id, name: m.name || "", key: keyOf[d.id] || (d.id === acct.uid ? "day1" : null), joinedAt: m.joinedAt || 0, avatarColor: m.avatarColor ?? null }; })
        .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.uid.localeCompare(b.uid));
      out.posts = (await db.collection(`parties/${p.code}/log`).get()).size;
    });
  } finally {
    await close();
  }
  return out;
}

/* ------------------------------------------------------------------ CLI */
async function reachable(hostPort) {
  const net = await import("node:net");
  const [host, port] = hostPort.split(":");
  return new Promise((res) => {
    const s = net.connect({ host, port: Number(port) });
    const done = (v) => { s.destroy(); res(v); };
    s.setTimeout(1500, () => done(false)); s.once("connect", () => done(true)); s.once("error", () => done(false));
  });
}
async function main(argv) {
  const o = { mode: null, json: false, quiet: false, ports: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--reset") o.mode = "reset";
    else if (a === "--status") o.mode = "status";
    else if (a === "--json") o.json = true;
    else if (a === "--quiet") o.quiet = true;
    else if (a === "--ports") o.ports = argv[++i];
    else if (a.startsWith("--ports=")) o.ports = a.slice(8);
    else if (a === "-h" || a === "--help") { o.mode = "help"; }
    else throw new Error("Unknown option " + a + " (try --help)");
  }
  if (!o.mode || o.mode === "help") {
    console.log("node scripts/demo/day1.mjs --reset | --status [--json]   [--ports <0-9>] [--quiet]\n" +
      "  --reset   delete the Day-1 account (demo/gullick/day1.json account.email) and every party it made, so it can sign up again\n" +
      "  --status  the Day-1 party right now: code, members in the order they joined, tasks");
    return o.mode ? 0 : 2;
  }
  const k = portSetIndex(o.ports === undefined ? process.env.DEMO_PORT_SET : o.ports);
  const { authHost, firestoreHost } = dayOneHosts(k);
  const [authUp, fsUp] = await Promise.all([reachable(authHost), reachable(firestoreHost)]);
  if (!authUp || !fsUp) {
    console.error(`The demo emulators of port set ${k} aren't running (auth ${authHost} ${authUp ? "up" : "down"}, firestore ${firestoreHost} ${fsUp ? "up" : "down"}).` +
      `\nStart the demo first (npm run demo${k ? ` -- --ports ${k}` : ""}).`);
    return 1;
  }
  const say = (...x) => { if (!o.quiet && !o.json) console.log(...x); };
  if (o.mode === "reset") {
    const r = await prepareDay1({ authHost, firestoreHost, log: say });
    if (o.json) console.log(JSON.stringify(r, null, 2));
    else say(r.familyPartyOk ? "  Family party untouched. Ready for Day 1: open the Day-1 phone at /__start?fresh=1" : "  ! The family party isn't there: run npm run demo:reset");
    return 0;
  }
  const s = await day1Status({ authHost, firestoreHost });
  if (o.json) { console.log(JSON.stringify(s, null, 2)); return 0; }
  const day1 = readDay1();
  if (!s.uid) say(`No Day-1 account (${day1.account.email}) yet: nobody has signed up.`);
  else if (!s.code) say(`${day1.account.email} (${s.uid}) has signed up but hasn't created a party yet.`);
  else {
    say(`${s.name} (${s.code}), created ${new Date(s.createdAt).toLocaleTimeString()} by ${day1.account.email}, ${s.mode} tasks: ${s.tasks.length}, posts: ${s.posts}`);
    say(`  ${s.members.length} member${s.members.length === 1 ? "" : "s"}: ${s.members.map((m) => m.name + (m.key && m.key !== "day1" ? ` (${m.key})` : "")).join(", ")}`);
    if (s.parties.length > 1) say(`  (also owns ${s.parties.slice(1).join(", ")})`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error("day1: " + (e && e.message || e)); process.exit(1); });
}
