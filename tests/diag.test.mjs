// The usage and error reports the hosted app sends to the site's owner: what is recorded, what is left out, how it is sent,
// and that it can never get in the way. The app's real script, the Firestore emulator, the real rules.
// Run with: npm run test:diag   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { readFileSync } from "node:fs";
import { createClient, until, sleep, renderEverything, markupProblems } from "./harness.mjs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});
const TS = firebase.firestore.Timestamp;

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";
const clients = [];
const person = async (uid, opts = {}) => {
  const c = createClient({ uid, fs: (opts.anonymous ? env.unauthenticatedContext() : env.authenticatedContext(uid)).firestore(), config: { diag: true, ...(opts.config || {}) }, ...opts });
  c.signIn({ displayName: opts.displayName || "" });
  c.ev("DX.timer = -1"); // no automatic send timer: each test decides when a report goes out
  clients.push(c);
  return c;
};
/** the reports the server holds for one person, newest last, and every event inside them */
async function reportsOf(uid) {
  const docs = [];
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await ctx.firestore().collection("telemetry").where("uid", "==", uid).get();
    snap.docs.forEach((d) => docs.push({ id: d.id, ...d.data() }));
  });
  docs.sort((a, b) => a.at.toMillis() - b.at.toMillis());
  return docs;
}
const eventsOf = (docs) => docs.flatMap((d) => JSON.parse(d.data).e);
/** pretend the person's last report was two minutes ago, so the server's one-a-minute limit has passed */
async function rewind(uid) {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/" + uid).set({ last: TS.fromMillis(Date.now() - 120000) }); });
}
const flush = async (c) => { c.ev("DX.nextTry = 0"); await c.ev("dxFlush()"); };
async function startParty(owner, name = "Study Group", yourName = "Ada") {
  owner.S.onbDraft = { partyName: name, yourName, theme: "", taskCount: 15 };
  owner.ev(`S.onbPartyMode = "personal"; S.draftAv = { seed: 11, color: 2 };`);
  await owner.ev("finishCreate()");
  await until(() => owner.S.party && owner.S.members[owner.uid], "owner to enter the party");
  return owner.S.party.code;
}

await env.clearFirestore();

console.log("when reports are on and off");
await check("reports are off in claude.ai mode and when the site's config turns them off", async () => {
  const off = createClient({ uid: "x1", fs: env.authenticatedContext("x1").firestore() }); // the test harness default: diag false
  off.signIn();
  off.ev(`dx("act", { a: "x" }); dxCaptureError("window", new Error("boom"))`);
  eq(off.ev("DX.q.length"), 0);
  const artifact = createClient({ uid: "x2", fs: null, hosted: false });
  eq(artifact.ev("DX_ON"), false);
  artifact.ev(`dx("act", { a: "x" })`);
  eq(artifact.ev("DX.q.length"), 0);
});
await check("the build id placeholder is there for build.mjs to fill in", async () => {
  const c = await person("x3");
  eq(c.ev("BUILD_ID"), "__BUILD__");
});

console.log("what is recorded");
const ada = await person("ada");
await check("arriving records the session: which device, how fast, how they signed in", async () => {
  ada.ev(`DX.how = "password"; DX.fbMs = 420;`);
  await ada.ev(`onAuth({ uid: "ada", email: "ada@example.test", displayName: "" })`);
  const q = ada.ev("DX.q.map((e) => e.k)");
  assert(q.includes("session") && q.includes("login"), "got " + q);
  const s = ada.ev(`DX.q.find((e) => e.k === "session").d`);
  assert(s.ua === "node-test" && s.fb === 420 && s.dev && s.theme === "system", JSON.stringify(s));
  eq(ada.ev("DX.how"), "");
});
let code;
await check("creating a party, opening screens and pressing buttons are recorded without names or ids", async () => {
  code = await startParty(ada);
  await ada.click("dismiss-welcome"); // a new party opens with the how-it-works sheet, which is its own screen
  await ada.click("tab", { tab: "standings" });
  await ada.click("tab", { tab: "vote" });
  await ada.click("tab", { tab: "you" });
  await ada.click("open-create");
  const evs = ada.ev("DX.q");
  const views = evs.filter((e) => e.k === "view").map((e) => e.d.v);
  for (const v of ["standings:board", "vote", "you:posts", "sheet:create"]) assert(views.includes(v), "no view " + v + " in " + views);
  const acts = evs.filter((e) => e.k === "act").map((e) => e.d.a);
  assert(acts.includes("tab") && acts.includes("open-create"), "acts: " + acts);
  assert(evs.some((e) => e.k === "party_new" && e.d.mode === "personal"), "no party_new");
  assert(evs.filter((e) => e.k === "view").every((e, i, all) => i === 0 || e.d.v !== all[i - 1].d.v), "the same screen was recorded twice in a row");
});
await check("a post is recorded as a result, with no caption, task name or photo", async () => {
  ada.ev(`S.modal = null; render();`);
  ada.set("#ct-name", "Read secret chapter").set("#ct-cat", "Private shelf").set("#ct-pts", "10").set("#ct-freq", "");
  await ada.click("add-custom");
  await until(() => (ada.S.party.customTasks || []).length, "task");
  const t = ada.S.party.customTasks[0];
  await ada.ev(`commitEntry(${JSON.stringify(t)}, "my secret caption", ${JSON.stringify(PHOTO)}, null)`);
  const p = ada.ev(`DX.q.find((e) => e.k === "post")`);
  assert(p && p.d.pts === 10 && p.d.media === "photo" && p.d.note === true, JSON.stringify(p));
  assert(p.p === code, "the post should carry the party code");
});

console.log("what is sent");
await check("a flush writes one report the server accepts, with the right shape and expiry", async () => {
  await flush(ada);
  const docs = await reportsOf("ada");
  eq(docs.length, 1);
  const d = docs[0];
  assert(d.sid === ada.ev("DX.sid") && d.v === "__BUILD__" && d.n === JSON.parse(d.data).e.length && d.n >= 8, JSON.stringify({ sid: d.sid, v: d.v, n: d.n }));
  const days = (d.exp.toMillis() - d.at.toMillis()) / 86400000;
  assert(days > 89 && days < 91, "expires in " + days + " days");
  assert(JSON.parse(d.data).ct > 0, "no client time");
  eq(ada.ev("DX.q.length"), 0, "sent events should leave the queue");
});
await check("nothing a person wrote, and no photo, name, email or party name, is in what was sent", async () => {
  const raw = JSON.stringify((await reportsOf("ada")).map((d) => d.data));
  for (const secret of ["my secret caption", "Read secret chapter", "Private shelf", "Study Group", "ada@example.test", "data:image", "/9j/4AAQ"]) assert(!raw.includes(secret), "found " + JSON.stringify(secret) + " in a report");
  assert(!/"u":/.test(raw), "the internal person marker leaked into a report");
});
await check("two reports in a minute: the second waits for the server's limit and is then sent once, in full", async () => {
  ada.ev(`dx("probe", { i: 1 }); dx("probe", { i: 2 });`);
  await flush(ada); // the server says no: the last one was a moment ago
  eq(ada.ev("DX.fails"), 1);
  assert(ada.ev("DX.nextTry") > Date.now() + 50000, "no back-off");
  eq(ada.ev(`DX.q.filter((e) => e.k === "probe").length`), 2, "events must stay queued after a refusal");
  await rewind("ada");
  await flush(ada);
  eq(ada.ev("DX.fails"), 0);
  const probes = eventsOf(await reportsOf("ada")).filter((e) => e.k === "probe").map((e) => e.d.i);
  eq(probes, [1, 2], "each event should arrive exactly once");
});
await check("events written by someone else on the same device are not sent under this person's name", async () => {
  const bo = await person("bo");
  bo.ev(`DX.q.push({ t: Date.now(), k: "theirs", u: "ada" }, { t: Date.now(), k: "before-login", u: "" }, { t: Date.now(), k: "mine", u: "bo" })`);
  await flush(bo);
  const kinds = eventsOf(await reportsOf("bo")).map((e) => e.k);
  eq(kinds.sort(), ["before-login", "mine"]);
  eq(bo.ev(`DX.q.map((e) => e.k)`), ["theirs"], "the other person's event should be kept for them, not thrown away");
});

console.log("errors");
await check("an error is recorded with where it came from, deduplicated, and sent without delay", async () => {
  const cy = await person("cy");
  for (let i = 0; i < 10; i++) cy.ev(`dxCaptureError("window", new Error("boom ${"x".repeat(0)}"), { l: 12 })`);
  const errs = cy.ev(`DX.q.filter((e) => e.k === "err")`);
  eq(errs.map((e) => e.d.n), [1, 2, 3, 4, 8], "recorded the 1st, 2nd, 3rd, 4th and 8th time");
  assert(errs[0].d.src === "window" && errs[0].d.m === "boom " && errs[0].d.s.includes("Error") && errs[0].d.l === 12, JSON.stringify(errs[0].d));
  await until(async () => (await reportsOf("cy")).length === 1, "the first error to be sent without waiting for the timer");
});
await check("an error message can't carry a photo", async () => {
  const dz = await person("dz");
  dz.ev(`dxCaptureError("window", new Error("bad image data:image/jpeg;base64," + "A".repeat(5000)))`);
  const m = dz.ev(`DX.q.find((e) => e.k === "err").d.m`);
  assert(m.length < 100 && m.includes("data:…") && !m.includes("AAAA"), m);
});
await check("a failed save is recorded with the error code and the words the person saw", async () => {
  const ed = await person("ed");
  await ed.ev(`saved(() => Promise.reject(Object.assign(new Error("denied"), { code: "permission-denied" })), null, "Couldn't post that. Try again.")`);
  const e = ed.ev(`DX.q.find((e) => e.k === "err").d`);
  assert(e.src === "save" && e.c === "permission-denied" && e.ui === "Couldn't post that. Try again.", JSON.stringify(e));
});
await check("a screen that can't be drawn is recorded as a render error", async () => {
  const fi = await person("fi");
  await startParty(fi, "Fi's Team", "Fi");
  fi.ev(`S.tab = "home"; S.log = null;`); // something the screen can't cope with
  fi.ev(`render()`);
  const e = fi.ev(`DX.q.find((e) => e.k === "err" && e.d.src === "render")`);
  assert(e && e.d.m, "no render error recorded: " + JSON.stringify(fi.ev("DX.q.map((e) => e.k)")));
});

console.log("it never gets in the way");
await check("a refused send is quiet: no toast, no crash, events kept, and it gives up after repeated refusals", async () => {
  const gi = await person("gi", { anonymous: true }); // writes will be refused
  gi.ev(`dx("act", { a: "x" })`);
  await flush(gi);
  eq(gi.ev("DX.fails"), 1);
  assert(gi.toasts.length === 0, "a toast appeared: " + gi.toasts);
  eq(gi.ev("DX.q.length"), 1);
  for (let i = 0; i < 8; i++) await flush(gi);
  eq(gi.ev("DX.off"), true, "should stop trying");
  gi.ev(`dx("act", { a: "after" })`);
  eq(gi.ev("DX.q.length"), 1, "nothing is recorded once it has given up");
});
await check("the queue is capped, but errors still get in", async () => {
  const hu = await person("hu");
  hu.ev(`for (let i = 0; i < 2000; i++) dx("view", { v: "v" + i })`);
  assert(hu.ev("DX.q.length") <= 400, "queue is " + hu.ev("DX.q.length"));
  hu.ev(`dxCaptureError("window", new Error("late"))`);
  assert(hu.ev(`DX.q.some((e) => e.k === "err")`), "the error was dropped");
  await sleep(300); // let the error's own report settle
  hu.ev(`DX.q = []; DX.acts = 0; for (let i = 0; i < 2000; i++) dx("act", { a: "x" })`);
  assert(hu.ev("DX.q.length") <= 400, "acts are not capped");
});
await check("a report is never bigger than the server allows, however many events are waiting", async () => {
  const jo = await person("jo");
  jo.ev(`DX.q = []; for (let i = 0; i < 390; i++) DX.q.push({ t: Date.now(), k: "act", u: "jo", d: { a: "an-action-with-a-long-name-" + i }, p: "ABCDE" })`);
  await flush(jo);
  const docs = await reportsOf("jo");
  eq(docs.length, 1);
  assert(docs[0].data.length <= 20000 && docs[0].n < 390 && docs[0].n > 100, "n=" + docs[0].n + " chars=" + docs[0].data.length);
  assert(jo.ev("DX.q.length") === 390 - docs[0].n, "the rest should wait for the next report");
});
await check("what is waiting survives a closed tab and is sent next time", async () => {
  const ka = await person("ka");
  ka.ev(`dx("act", { a: "before-close" }); dxSave()`);
  const saved = ka.storage.get("rcpt:dx");
  assert(saved && saved.includes("before-close"), "nothing saved");
  const kb = await person("ka"); // the same person opening the app again, with the saved events handed over
  kb.storage.set("rcpt:dx", saved);
  kb.ev("dxRestore()");
  assert(kb.ev(`DX.q.some((e) => e.d && e.d.a === "before-close")`), "not restored");
  assert(!kb.storage.has("rcpt:dx"), "the saved copy should be taken over by the tab that restored it");
});
await check("signing out sends what is waiting first, and doesn't hang if it can't", async () => {
  const lu = await person("lu");
  await startParty(lu, "Lu's Team", "Lu");
  lu.ev("DX.nextTry = 0");
  await lu.click("confirm-logout");
  await until(async () => (await reportsOf("lu")).length === 1, "the leaving report");
  assert(eventsOf(await reportsOf("lu")).some((e) => e.k === "logout"), "no logout event");
});

console.log("feedback");
await check("Settings offers feedback, and what is typed is sent to the owner with the screen it was sent from", async () => {
  const mo = await person("mo");
  await startParty(mo, "Mo's Team", "Mo");
  await mo.click("dismiss-welcome"); // a new party opens with the how-it-works sheet
  mo.ev(`S.tab = "you"; S.youPage = "settings"; render();`);
  assert(mo.html.includes("Send feedback") && mo.html.includes("usage and error reports"), "the row or the note is missing");
  await mo.click("open-feedback");
  eq(mo.S.modal.type, "feedback");
  assert(mo.html.includes("feedback-text"), "no box to type in");
  mo.set("#feedback-text", "The vote button is stuck");
  mo.ev("DX.nextTry = 0");
  await mo.click("send-feedback");
  eq(mo.S.modal, null);
  assert(/got it/i.test(mo.lastToast()), "toast: " + mo.lastToast());
  await until(async () => eventsOf(await reportsOf("mo")).some((e) => e.k === "feedback"), "the feedback to arrive");
  const f = eventsOf(await reportsOf("mo")).find((e) => e.k === "feedback");
  assert(f.d.text === "The vote button is stuck" && f.d.from === "you:settings", JSON.stringify(f));
});
await check("an empty note isn't sent", async () => {
  const mo = clients.find((c) => c.uid === "mo");
  await mo.click("open-feedback");
  mo.set("#feedback-text", "   ");
  await mo.click("send-feedback");
  assert(/few words/i.test(mo.lastToast()) && mo.S.modal && mo.S.modal.type === "feedback", "toast: " + mo.lastToast());
});
await check("with reports off there is no feedback row and no note about them", async () => {
  const nu = createClient({ uid: "nu", fs: env.authenticatedContext("nu").firestore() });
  nu.signIn(); clients.push(nu);
  await startParty(nu, "Nu's Team", "Nu");
  nu.ev(`S.tab = "you"; S.youPage = "settings"; render();`);
  assert(!nu.html.includes("Send feedback") && !nu.html.includes("usage and error reports"), "shown although reports are off");
});

console.log("every screen");
await check("every screen still draws with reports on, including the feedback sheet", () => {
  const mo = clients.find((c) => c.uid === "mo");
  const shots = renderEverything(mo);
  const failed = shots.filter((s) => s.error);
  assert(!failed.length, failed.slice(0, 3).map((s) => s.label + ": " + s.error).join("; "));
  assert(shots.some((s) => s.label.includes("feedback")), "the feedback sheet wasn't drawn");
  const problems = shots.flatMap((s) => markupProblems(s.html).map((p) => s.label + ": " + p));
  assert(!problems.length, problems.slice(0, 3).join("; "));
});

for (const c of clients) c.stop();
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
