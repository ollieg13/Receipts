// The "Day 1" scene of the stage show (demo/gullick/day1.json): a new account signs up, starts "Gullick Family" with the
// suggested task list, invites Mom (who is already signed in and in the family party), the family joins and Grandma posts.
// Checks scripts/demo/day1.mjs (prepareDay1 runs twice in a row with and without a Day-1 party, day1Status, the family
// party is never touched) and scripts/demo/start.html (?fresh=1, ?as=<member>) against the real app script and rules.
//
// Needs the Auth AND Firestore emulators of a port set other than 0 (it wipes both), e.g. set 4:
//   node -e 'import("./scripts/demo/ports.mjs").then(m=>console.log(JSON.stringify(m.emulatorConfig(4))))' > /tmp/fb4.json
//   DEMO_PORT_SET=4 npx firebase emulators:exec --only auth,firestore --project demo-receipts --config /tmp/fb4.json \
//     "node tests/demo-day1.test.mjs"
// (run it from demo/.logs/set-4 with ../../../tests/demo-day1.test.mjs to keep the emulator's debug log there).
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { createClient, until, sleep } from "./harness.mjs";
import { seedFamily } from "../scripts/demo/seed.mjs";
import { prepareDay1, day1Status, readDay1, readFamily, findAccount, dayOneHosts } from "../scripts/demo/day1.mjs";
import { portSetIndex } from "../scripts/demo/ports.mjs";

const K = portSetIndex();
if (K === 0 && process.env.DAY1_TEST_ALLOW_SET0 !== "1") {
  console.error("tests/demo-day1.test.mjs wipes the emulators, so it doesn't run on port set 0 (the real demo). Use DEMO_PORT_SET=1..9.");
  process.exit(1);
}
const PROJECT = "demo-receipts";
const { authHost, firestoreHost } = dayOneHosts(K);
const [fsHost, fsPort] = firestoreHost.split(":");
const day1 = readDay1(), family = readFamily();
const CODE = family.party.code;
const EMAIL = day1.account.email;
const PASSWORD = family.login.password;
const UID = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
const H = { Authorization: "Bearer owner", "Content-Type": "application/json" };
const DOCS = `http://${firestoreHost}/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = `http://${authHost}/identitytoolkit.googleapis.com/v1`;

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 4).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

try { await fetch(`http://${authHost}/`, { signal: AbortSignal.timeout(2000) }); }
catch { console.error(`No Auth emulator at ${authHost}. Run this under: firebase emulators:exec --only auth,firestore (port set ${K}).`); process.exit(1); }

const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: fsHost, port: Number(fsPort) } });
const clients = [];
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";

/* ------------------------------------------------------------------ helpers */
async function signUp(email, password) { // what the app's "Create account" does (createUserWithEmailAndPassword)
  const r = await fetch(`${AUTH}/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const j = await r.json();
  if (!r.ok) throw new Error("signUp " + email + ": " + JSON.stringify(j.error && j.error.message));
  return j.localId;
}
async function authUsers() {
  const j = await (await fetch(`${AUTH}/projects/${PROJECT}/accounts:batchGet?maxResults=1000`, { headers: H })).json();
  return j.users || [];
}
async function restDoc(path) { const r = await fetch(`${DOCS}/${path}`, { headers: H }); return r.ok ? r.json() : null; }
async function subcollections(path) {
  const r = await fetch(`${DOCS}/${path}:listCollectionIds`, { method: "POST", headers: H, body: "{}" });
  return r.ok ? ((await r.json()).collectionIds || []) : [];
}
/** a fingerprint of the family party: every document under parties/GLKFM with its update time, every
 *  users/{x}/parties/GLKFM pointer, and the family's Auth accounts */
async function familyFingerprint() {
  const h = createHash("sha256");
  let n = 0;
  async function walk(doc) {
    for (const c of (await subcollections(doc)).sort()) {
      let tok = "";
      do {
        const j = await (await fetch(`${DOCS}/${doc}/${c}?pageSize=300${tok ? "&pageToken=" + encodeURIComponent(tok) : ""}`, { headers: H })).json();
        for (const d of j.documents || []) { h.update(d.name + d.updateTime + JSON.stringify(d.fields)); n++; await walk(d.name.split("/documents/")[1]); }
        tok = j.nextPageToken || "";
      } while (tok);
    }
  }
  const top = await restDoc(`parties/${CODE}`);
  if (!top) return { docs: 0, pointers: 0, accounts: 0, hash: "missing" };
  h.update(top.updateTime + JSON.stringify(top.fields)); n++;
  await walk(`parties/${CODE}`);
  let pointers = 0;
  for (const m of family.members) { const d = await restDoc(`users/${m.uid}/parties/${CODE}`); if (d) { h.update(d.name + d.updateTime); pointers++; } }
  const accounts = (await authUsers()).filter((u) => /^gk_/.test(u.localId)).map((u) => u.localId + "|" + u.email + "|" + u.passwordUpdatedAt).sort();
  h.update(accounts.join());
  return { docs: n, pointers, accounts: accounts.length, hash: h.digest("hex").slice(0, 16) };
}
async function freshStart() {
  for (let i = 0; i < 5; i++) { try { await env.clearFirestore(); break; } catch { await sleep(500 * (i + 1)); } }
  await fetch(`http://${authHost}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
  await seedFamily({ env, now: Date.now(), createAuth: true, authHost, log: () => {} });
}
/** the presenter on the Day-1 phone, driving the real app script: sign up, Start a party, the suggested task list,
 *  Create party, skip the tour, open Invite. Returns the client and the party code. */
async function presenterCreatesParty() {
  const uid = await signUp(EMAIL, PASSWORD);
  const c = createClient({ uid, fs: env.authenticatedContext(uid, { email: EMAIL }).firestore() });
  c.signIn({ email: EMAIL });
  clients.push(c);
  await c.ev(`onAuth(${JSON.stringify({ uid, email: EMAIL, displayName: "" })})`);
  return { c, uid };
}
const memberRow = (m) => ({ name: m.name, avatarSeed: m.avatarSeed, avatarColor: m.avatarColor, joinedAt: Date.now() });
/** a family member joins the way the live bot does it (their own login, the real rules) */
async function botJoin(key, code, name) {
  const m = family.members.find((x) => x.key === key);
  const db = env.authenticatedContext(m.uid).firestore();
  await db.doc(`parties/${code}/members/${m.uid}`).set(memberRow(m));
  await db.doc(`users/${m.uid}/parties/${code}`).set({ code, name, mine: false });
  return db;
}

/* ------------------------------------------------------------------ Day 1 with the real app */
console.log(`\nDay 1 on port set ${K} (auth ${authHost}, firestore ${firestoreHost})`);
await freshStart();
const before = await familyFingerprint();
console.log(`       family party: ${before.docs} documents, ${before.pointers} pointers, ${before.accounts} accounts (${before.hash})`);

await check("prepareDay1 with no Day-1 account is a no-op, twice in a row, and the family party is untouched", async () => {
  for (let i = 0; i < 2; i++) {
    const r = await prepareDay1({ env, authHost, firestoreHost, day1, family });
    eq([r.uid, r.accountDeleted, r.parties, r.orphans, r.docsDeleted, r.familyPartyOk], [null, false, [], [], 0, true], "run " + (i + 1));
  }
  eq(await familyFingerprint(), before, "family party changed");
});
await check("day1Status before anyone signs up: all empty", async () => {
  const s = await day1Status({ env, day1, authHost, firestoreHost });
  eq([s.uid, s.code, s.name, s.members], [null, null, null, []]);
});

let owner, ownerUid, day1Code, tasks;
await check("sign up: a new account lands on \"Let's get started\" with the demo-team link", async () => {
  ({ c: owner, uid: ownerUid } = await presenterCreatesParty());
  eq(owner.S.onbMode, "choose", "screen");
  assert(/Let's get<br><span>started/.test(owner.html) && /Start a party/.test(owner.html) && /Join with a code/.test(owner.html), "choose screen");
  assert(/Just looking\? <b>Try a demo team<\/b>/.test(owner.html), "demo team link");
  const s = await day1Status({ env, day1, authHost, firestoreHost });
  eq([s.uid, s.code], [ownerUid, null], "status after sign-up");
});
await check("Start a party with the suggested list: the honest offline note, 15 tasks, a walk among them", async () => {
  await owner.click("onb-mode", { mode: "create" });
  owner.set("#f-party", day1.party.name).set("#f-name", day1.account.name);
  await owner.click("av-color", { i: String(day1.account.colorIdx) });
  eq(owner.S.draftAv.color, day1.account.colorIdx, "colour");
  await owner.click("onb-continue-basics");
  eq(owner.S.onbStep, "mode", "step after Continue");
  assert(/Suggested task list/.test(owner.html) && /Your own tasks/.test(owner.html), "both task paths offered");
  await owner.click("onb-pick-mode", { mode: day1.tasks.path === "own" ? "personal" : "themed" });
  eq(owner.S.onbStep, "theme", "describe step");
  owner.set("#f-theme", day1.tasks.description);
  await owner.click("onb-theme-generate");
  eq([owner.S.onbStep, owner.S.aiGen.status, owner.S.aiGen.source], ["review", "done", "basic"], "review step");
  assert(/The AI couldn't be reached, so these are basic suggestions/.test(owner.html), "fallback note not shown");
  tasks = owner.S.aiGen.tasks;
  eq(tasks.length, day1.tasks.count, "task count");
  for (const name of day1.tasks.always) assert(tasks.some((t) => t.name === name), "missing " + name + ": " + tasks.map((t) => t.name).join(", "));
  assert(tasks.some((t) => day1.firstPost.taskMatch.some((k) => t.name.toLowerCase().includes(k))), "no task for Grandma's first post");
});
await check("Create party (the real button handler), the tour, then Invite shows the join link", async () => {
  // the review rows as the page shows them, read back by the "Create party" handler
  owner.inputs[".ai-row"] = tasks.map((t) => {
    const v = { ".ai-name": t.name, ".ai-cat": t.cat, ".ai-pts": String(t.points), ".ai-freq-type": t.freq ? t.freq.type : "", ".ai-freq-n": String((t.freq && t.freq.limit) || 1), ".ai-freq-hrs": "2", ".ai-freq-unit": "24" };
    return { dataset: { id: t.id, source: "ai" }, querySelector: (sel) => (sel in v ? { value: v[sel] } : null) };
  });
  await owner.click("onb-confirm-review");
  await until(() => owner.S.party && owner.S.members[ownerUid], "the party to open");
  day1Code = owner.S.party.code;
  eq([owner.S.party.name, owner.S.party.mode, owner.S.party.customTasks.length], [day1.party.name, "themed", day1.tasks.count], "party");
  await until(() => owner.S.tut, "the tour");
  await owner.click("tut-skip");
  assert(!owner.S.tut, "tour still open");
  owner.ev("S.tab = 'home'; render()");
  assert(/Invite friends\./.test(owner.html), "Home has no Invite card");
  await owner.click("share-invite");
  eq(owner.S.modal && owner.S.modal.type, "invite", "invite sheet");
  const link = owner.ev("inviteLink()");
  assert(link.endsWith(day1.joinPath.replace("{code}", day1Code).replace("{name}", day1.account.name)), "link " + link);
  assert(/Copy invite/.test(owner.html), "Copy invite button");
});

let mom;
await check("Mom (signed in, in the family party) opens the invite link: \"You're invited\", Join the party, her last party switches", async () => {
  const path = day1.joinPath.replace("{code}", day1Code).replace("{name}", encodeURIComponent(day1.account.name));
  // the state /__start?as=mom leaves behind
  const saved = [["rcpt:welcomed:" + CODE, "1"], ["rcpt:lastParty:" + UID.mom, CODE], ["rcpt:lastParty", CODE]];
  mom = createClient({ uid: UID.mom, fs: env.authenticatedContext(UID.mom).firestore(), search: path.slice(1), saved });
  mom.signIn({ email: "mom@" + family.login.emailDomain, displayName: "Mom" });
  clients.push(mom);
  await mom.ev(`onAuth(${JSON.stringify({ uid: UID.mom, email: "mom@" + family.login.emailDomain, displayName: "Mom" })})`);
  eq([mom.S.onbMode, mom.S.invite && mom.S.invite.code, mom.S.joinCode], ["join", day1Code, day1Code], "join screen");
  assert(/You're invited/.test(mom.html) && /Ollie invited you to/.test(mom.html) && /Join the party/.test(mom.html), "invite copy");
  assert(!mom.S.party, "Mom was taken into a party before choosing");
  mom.set("#f-code", day1Code).set("#f-name", "Mom");
  await mom.click("do-join");
  await until(() => mom.S.party && mom.S.party.code === day1Code && mom.S.members[UID.mom], "Mom to join");
  eq([mom.storage.get("rcpt:lastParty:" + UID.mom), mom.storage.get("rcpt:invite") || null], [day1Code, null], "Mom's last party / invite");
  await until(() => owner.S.members[UID.mom], "the presenter's phone to show Mom", 8000);
});
await check("the family joins and Grandma posts first; day1Status lists them in join order with the tasks", async () => {
  for (const j of day1.joiners.slice(0, 3)) { await botJoin(j.member, day1Code, day1.party.name); await sleep(5); }
  const walk = owner.S.party.customTasks.find((t) => day1.firstPost.taskMatch.some((k) => t.name.toLowerCase().includes(k)));
  const g = env.authenticatedContext(UID.grandma).firestore();
  const gm = family.members.find((m) => m.key === "grandma");
  const id = "d1first";
  const now = Date.now();
  const batch = g.batch();
  batch.set(g.doc(`parties/${day1Code}/log/${id}`), { memberId: UID.grandma, memberName: gm.name, avatarSeed: gm.avatarSeed, avatarColor: gm.avatarColor, taskId: walk.id, taskName: walk.name, points: walk.points, category: walk.cat, note: day1.firstPost.caption, photo: PHOTO, weekKey: owner.ev("THIS_WEEK"), ts: now });
  await batch.commit();
  await env.authenticatedContext(UID.mom).firestore().doc(`parties/${day1Code}/reactions/${id}`).set({ [UID.mom]: { "❤️": now } });
  await until(() => owner.S.log.some((e) => e.id === id), "the presenter's phone to show Grandma's post", 8000);
  const s = await day1Status({ env, day1, authHost, firestoreHost });
  eq([s.uid, s.code, s.name, s.mode, s.posts], [ownerUid, day1Code, day1.party.name, "themed", 1], "status");
  eq(s.members.map((m) => m.key), ["day1", "mom", ...day1.joiners.slice(0, 3).map((j) => j.member)], "join order");
  assert(s.tasks.length === day1.tasks.count && s.tasks.some((t) => t.id === walk.id), "tasks");
});
await check("the family party didn't change during Day 1 (Mom's and the bots' writes went to the Day-1 party)", async () => {
  eq(await familyFingerprint(), before);
});

await check("prepareDay1 with a Day-1 party that Mom joined: account, party, everything under it and every pointer are gone", async () => {
  for (const c of clients) { c.stop(); await c.ev("onAuth(null)"); } // the phones are reloaded after a reset anyway
  const r = await prepareDay1({ env, authHost, firestoreHost, day1, family });
  eq([r.uid, r.accountDeleted, r.parties, r.orphans, r.familyPartyOk], [ownerUid, true, [day1Code], [], true], "result");
  for (const key of ["mom", ...day1.joiners.slice(0, 3).map((j) => j.member)]) assert(r.userEntries.includes(`users/${UID[key]}/parties/${day1Code}`), "pointer of " + key + " not removed");
  assert(r.docsDeleted >= 1 + 5 + 5 + 2, "only " + r.docsDeleted + " documents deleted");
  eq(await findAccount({ authHost, email: EMAIL }), null, "account still there");
  eq([await restDoc(`parties/${day1Code}`), await subcollections(`parties/${day1Code}`)], [null, []], "party left behind");
  for (const m of family.members) eq(await restDoc(`users/${m.uid}/parties/${day1Code}`), null, "pointer of " + m.key);
  eq(await subcollections(`users/${ownerUid}`), [], "the account's own documents");
  assert(await restDoc(`users/${UID.mom}/parties/${CODE}`), "Mom's family party pointer went too");
  const s = await day1Status({ env, day1, authHost, firestoreHost });
  eq([s.uid, s.code, s.name, s.members], [null, null, null, []], "status after reset");
  eq(await familyFingerprint(), before, "family party changed");
});
await check("prepareDay1 again right away: nothing left to do", async () => {
  const r = await prepareDay1({ env, authHost, firestoreHost, day1, family });
  eq([r.uid, r.accountDeleted, r.parties, r.orphans, r.docsDeleted, r.warnings], [null, false, [], [], 0, []]);
  eq(await familyFingerprint(), before);
});

/* ------------------------------------------------------------------ leftovers, safety */
let second;
await check("the same email signs up again after the reset; a party with nobody else is removed too", async () => {
  const { c, uid } = await presenterCreatesParty();
  c.S.onbDraft = { partyName: day1.party.name, yourName: day1.account.name, theme: "", taskCount: 15 };
  c.ev(`S.onbPartyMode = "personal"; S.draftAv = { seed: 7, color: ${day1.account.colorIdx} };`);
  await c.ev("finishCreate()");
  await until(() => c.S.party && c.S.members[uid], "the party to open");
  second = { uid, code: c.S.party.code };
  c.stop(); await c.ev("onAuth(null)");
  const s = await day1Status({ env, day1, authHost, firestoreHost });
  eq([s.uid, s.code, s.members.length, s.mode, s.tasks], [uid, second.code, 1, "personal", []], "status");
});
await check("prepareDay1 also removes a party whose owner is gone and pointers to parties that no longer exist", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("parties/ZQRTW").set({ name: day1.party.name, code: "ZQRTW", ownerId: "ghostOwner123", createdAt: Date.now() - 3600000, mode: "personal" });
    await db.doc("parties/ZQRTW/members/ghostOwner123").set({ name: "Ollie", joinedAt: 1 });
    await db.doc(`parties/ZQRTW/members/${UID.dad}`).set({ name: "Dad", joinedAt: 2 });
    await db.doc(`users/${UID.dad}/parties/ZQRTW`).set({ code: "ZQRTW", name: day1.party.name, mine: false });
    await db.doc(`users/${UID.grandma}/parties/GONE9`).set({ code: "GONE9", name: day1.party.name, mine: false }); // a phone wrote it back
  });
  const r = await prepareDay1({ env, authHost, firestoreHost, day1, family });
  eq([r.uid, r.accountDeleted, r.parties, r.orphans, r.familyPartyOk], [second.uid, true, [second.code], ["ZQRTW"], true], "result");
  assert(r.stalePointers.includes(`users/${UID.grandma}/parties/GONE9`), "stale pointer: " + JSON.stringify(r.stalePointers));
  for (const p of ["parties/ZQRTW", `parties/${second.code}`, `users/${UID.dad}/parties/ZQRTW`, `users/${UID.grandma}/parties/GONE9`]) eq(await restDoc(p), null, p);
  eq(await familyFingerprint(), before, "family party changed");
  const again = await prepareDay1({ env, authHost, firestoreHost, day1, family });
  eq([again.accountDeleted, again.parties, again.orphans, again.docsDeleted], [false, [], [], 0], "second run");
});
await check("a Day-1 account that joined the family party is reported, and the family party is left alone", async () => {
  const uid = await signUp(EMAIL, PASSWORD);
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(`parties/${CODE}/members/${uid}`).set({ name: "Ollie", joinedAt: Date.now() }); });
  const r = await prepareDay1({ env, authHost, firestoreHost, day1, family });
  assert(r.accountDeleted && r.warnings.some((w) => /member of the family party/.test(w)), JSON.stringify(r.warnings));
  assert(await restDoc(`parties/${CODE}/members/${uid}`), "the family party was changed");
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(`parties/${CODE}/members/${uid}`).delete(); }); // as demo:reset would
  eq(await familyFingerprint(), before, "family party changed");
});
await check("prepareDay1 refuses a family email or uid and deletes nothing", async () => {
  let threw = false;
  try { await prepareDay1({ env, authHost, firestoreHost, family, day1: { ...day1, account: { ...day1.account, email: "mom@" + family.login.emailDomain } } }); } catch { threw = true; }
  assert(threw, "it ran for a family email");
  assert(await findAccount({ authHost, email: "mom@" + family.login.emailDomain }), "Mom's account was deleted");
  eq(await familyFingerprint(), before, "family party changed");
});
await check("the CLI's --status and --reset work on this port set", async () => {
  const { spawnSync } = await import("node:child_process");
  const run = (...a) => spawnSync(process.execPath, [new URL("../scripts/demo/day1.mjs", import.meta.url).pathname, ...a], { encoding: "utf8", env: { ...process.env, DEMO_PORT_SET: String(K) } });
  const uid = await signUp(EMAIL, PASSWORD);
  let r = run("--status", "--json");
  eq([r.status, JSON.parse(r.stdout).uid], [0, uid], "status: " + r.stderr);
  r = run("--reset", "--json");
  eq([r.status, JSON.parse(r.stdout).accountDeleted, JSON.parse(r.stdout).familyPartyOk], [0, true, true], "reset: " + r.stderr);
  r = run("--status");
  assert(r.status === 0 && /nobody has signed up/.test(r.stdout), r.stdout + r.stderr);
  eq(await familyFingerprint(), before, "family party changed");
});

/* ------------------------------------------------------------------ start.html, on a stub browser */
console.log("\nscripts/demo/start.html");
const START = readFileSync(process.env.DAY1_START_HTML || new URL("../scripts/demo/start.html", import.meta.url), "utf8"); // DAY1_START_HTML: test another copy
const START_SCRIPT = [...START.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).pop();
const demoConfig = {
  code: CODE, defaultMember: family.party.owner, password: "pw-for-test", actseenHours: 4, clockOffset: 3600000,
  members: family.members.map((m) => ({ key: m.key, uid: m.uid, email: `${m.key}@${family.login.emailDomain}`, name: m.name })),
  firebase: { apiKey: "demo-key", projectId: PROJECT, emulator: { auth: 9999, firestore: 9998 } },
};
function startPage({ search, storage = [], signedInAs = null, hangDb = false }) {
  const store = new Map(storage), session = new Map([["x", "1"]]);
  const mkStorage = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } });
  const calls = { signIn: [], signOut: 0, deleted: [], unregistered: 0, cachesDeleted: [], appDeleted: 0, replaced: null };
  let current = signedInAs ? { uid: signedInAs } : null;
  const apps = [];
  const makeApp = () => {
    const auth = {
      useEmulator() {}, onAuthStateChanged(cb) { setTimeout(() => cb(current), 1); return () => {}; },
      async signOut() { calls.signOut++; current = null; },
      async signInWithEmailAndPassword(email, pw) { const m = demoConfig.members.find((x) => x.email === email); calls.signIn.push([email, pw]); current = { uid: m.uid }; return { user: current }; },
    };
    const app = { auth: () => auth, async delete() { calls.appDeleted++; apps.splice(apps.indexOf(app), 1); } };
    return app;
  };
  const el = () => ({ textContent: "", hidden: true, appendChild() {}, addEventListener() {} });
  const els = { "demo-config": { textContent: JSON.stringify(demoConfig) }, status: el(), error: el(), retry: el(), people: el() };
  const ctx = {
    document: { getElementById: (id) => els[id], createElement: () => el() },
    localStorage: mkStorage(store), sessionStorage: mkStorage(session), URLSearchParams, setTimeout, Promise, console, JSON, Date,
    location: { search, replace: (u) => { calls.replaced = u; } },
    indexedDB: {
      databases: async () => [{ name: "firebaseLocalStorageDb" }, { name: "firestore/[DEFAULT]/demo-receipts/main" }],
      deleteDatabase(name) { calls.deleted.push(name); const req = {}; if (!(hangDb && name === "firebaseLocalStorageDb")) setTimeout(() => req.onsuccess && req.onsuccess(), 1); return req; },
    },
    navigator: { serviceWorker: { getRegistrations: async () => [{ unregister: () => { calls.unregistered++; } }] } },
    caches: { keys: async () => ["receipts-v5"], delete: async (k) => { calls.cachesDeleted.push(k); return true; } },
    firebase: { get apps() { return apps; }, app: () => apps[0], initializeApp: () => { const a = makeApp(); apps.push(a); return a; }, auth: {} },
  };
  ctx.window = ctx; ctx.top = {}; // inside an iframe: window.top is another window
  vm.createContext(ctx);
  vm.runInContext(START_SCRIPT, ctx);
  return { ctx, store, session, calls, els, done: () => until(() => calls.replaced || !els.error.hidden || (els.status.textContent && /No family member/.test(els.status.textContent)), "the start page to finish", 8000) };
}
const famKeys = (store) => [...store.keys()].sort();

await check("?as=mom (in an iframe): signs in as Mom, lands on the family party, drops stale party lists, keeps settings", async () => {
  const p = startPage({
    search: "?as=mom",
    storage: [["rcpt:parties:" + UID.mom, JSON.stringify([{ code: "OLD11" }, { code: CODE }])], ["rcpt:lastParty:" + UID.mom, "OLD11"], ["rcpt:invite", "OLD11"], ["rcpt:invite-from", "Ollie"],
      ["rcpt:storyseen:" + CODE, "{}"], ["rcpt:draft:" + UID.mom + ":" + CODE, "{}"], ["rcpt:theme", "dark"], ["rcpt:name", "Mom"]],
  });
  await p.done();
  eq(p.calls.replaced, "/", "went to the app");
  eq(p.calls.signIn, [["mom@" + family.login.emailDomain, "pw-for-test"]], "sign-in");
  eq([p.store.get("rcpt:lastParty:" + UID.mom), p.store.get("rcpt:lastParty"), p.store.get("rcpt:welcomed:" + CODE)], [CODE, CODE, "1"], "lands on the family party");
  for (const k of ["rcpt:parties:" + UID.mom, "rcpt:invite", "rcpt:invite-from", "rcpt:storyseen:" + CODE, "rcpt:draft:" + UID.mom + ":" + CODE]) assert(!p.store.has(k), k + " kept");
  eq([p.store.get("rcpt:theme"), p.store.get("rcpt:name")], ["dark", "Mom"], "settings");
  const seen = Number(p.store.get("rcpt:actseen:" + CODE));
  assert(Math.abs(seen - (Date.now() + 3600000 - 4 * 3600000)) < 5000, "bell window " + seen);
  eq([p.calls.signOut, p.calls.deleted.length, p.calls.appDeleted], [0, 0, 0], "no wiping without ?fresh");
});
await check("?as=mom when someone else is signed in on that phone: signs them out first", async () => {
  const p = startPage({ search: "?as=mom", signedInAs: UID.ollie });
  await p.done();
  eq([p.calls.signOut, p.calls.signIn.length, p.calls.replaced], [1, 1, "/"]);
});
await check("?fresh=1: signed out, every app key, the session and the Firebase databases gone, then the app", async () => {
  const p = startPage({
    search: "?fresh=1", signedInAs: "someDay1Uid",
    storage: [["rcpt:lastParty:someDay1Uid", "ABCDE"], ["rcpt:lastParty", "ABCDE"], ["rcpt:name", "Captain"], ["rcpt:welcomed:ABCDE", "1"], ["rcpt:ftue", "{}"],
      ["firebase:authUser:demo-key:[DEFAULT]", "{}"], ["demo:stage", "keep me"]],
  });
  await p.done();
  eq(p.calls.replaced, "/", "went to the app");
  eq([p.calls.signOut, p.calls.signIn.length, p.calls.appDeleted], [1, 0, 1], "signed out, not in");
  eq(famKeys(p.store), ["demo:stage"], "localStorage left");
  eq(p.session.size, 0, "sessionStorage");
  for (const db of ["firebaseLocalStorageDb", "firestore/[DEFAULT]/demo-receipts/main"]) assert(p.calls.deleted.includes(db), db + " not deleted");
  eq([p.calls.unregistered, p.calls.cachesDeleted], [1, ["receipts-v5"]], "service worker and cache");
  assert(p.ctx.__demoFresh && p.ctx.__demoFresh.dropped === 6, "window.__demoFresh " + JSON.stringify(p.ctx.__demoFresh));
});
await check("?fresh=1 still finishes when a database can't be deleted (another tab holds it open)", async () => {
  const t0 = Date.now();
  const p = startPage({ search: "?fresh=1", hangDb: true, storage: [["rcpt:x", "1"]] });
  await p.done();
  eq([p.calls.replaced, famKeys(p.store)], ["/", []]);
  assert(Date.now() - t0 < 6000, "took " + (Date.now() - t0) + " ms");
});
await check("?fresh=1&as=mom: wipes first, then signs in as Mom on the family party", async () => {
  const p = startPage({ search: "?fresh=1&as=mom", storage: [["rcpt:parties:" + UID.mom, "[]"], ["rcpt:theme", "dark"], ["demo:x", "1"]] });
  await p.done();
  eq([p.calls.signIn.length, p.calls.replaced, p.store.get("rcpt:lastParty:" + UID.mom), p.store.has("rcpt:theme"), p.store.get("demo:x")], [1, "/", CODE, false, "1"]);
});
await check("?as=nobody: says so and lists the family instead of signing anyone in", async () => {
  const p = startPage({ search: "?as=nobody" });
  await p.done();
  assert(/No family member called "nobody"/.test(p.els.status.textContent), p.els.status.textContent);
  eq([p.calls.signIn.length, p.calls.replaced, p.els.people.hidden], [0, null, false]);
});

for (const c of clients) { try { c.stop(); await c.ev("onAuth(null)"); } catch {} }
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
