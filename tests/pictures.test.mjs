// How a party's posts are loaded: a small picture comes with each post and the full photo is fetched when it's needed, reactions and
// comments are watched only for the posts that can be on screen, and posts saved the old way (photo inside the post) still work.
// The app's real script, the Firestore emulator, the real rules.
// Run with: npm run test:pictures   (starts the emulator, runs this, shuts it down)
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
const THUMB = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMC";
const VIDEO = "data:video/webm;base64,GkXfowEAAAAAAAAfQoaBAUL3gQFC8oEEQvOBCEKCQAR3ZWJtQoeBAkKFgQIYU4BnQI0VSalmQCgq17FAAw9CQE2AQAZ3aGFtbXlXQUAGd2hhbW15RIlACECPQAAAAAAAFlSua0AxrkAu14EBY8WBAZyBACK1nEADdW5khkAFVl9WUDglhohAA1ZQOIOBAeBABrCBCLqBCB9DtnVAIueBAKNAHIEAAIAwAQCdASoIAAgAAUAmJaQAA3AA/vz0AAA=";
const clients = [];
const person = async (uid, opts = {}) => {
  const c = createClient({ uid, fs: env.authenticatedContext(uid).firestore(), ...opts });
  c.signIn({ displayName: "" });
  clients.push(c);
  return c;
};
const serverDoc = async (path) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(path).get(); }); return d.exists ? d.data() : null; };
const serverIds = async (path) => { let ids = []; await env.withSecurityRulesDisabled(async (ctx) => { ids = (await ctx.firestore().collection(path).get()).docs.map((d) => d.id); }); return ids; };
async function startParty(owner, name = "Study Group", yourName = "Ada") {
  owner.S.onbDraft = { partyName: name, yourName, theme: "", taskCount: 15 };
  owner.ev(`S.onbPartyMode = "personal"; S.draftAv = { seed: 11, color: 2 };`);
  await owner.ev("finishCreate()");
  await until(() => owner.S.party && owner.S.members[owner.uid], "owner to enter the party");
  await owner.click("dismiss-welcome");
  return owner.S.party.code;
}
async function joinParty(c, code, yourName) {
  c.ev(`S.draftAv = { seed: 21, color: 3 }; S.onbMode = "join";`);
  c.set("#f-code", code).set("#f-name", yourName);
  await c.click("do-join");
  await until(() => c.S.party && c.S.members[c.uid], yourName + " to enter the party");
  await c.click("dismiss-welcome");
}
async function addTask(c, name, points = 10) {
  c.set("#ct-name", name).set("#ct-cat", "Study").set("#ct-pts", String(points)).set("#ct-freq", "");
  await c.click("add-custom");
  await until(() => (c.S.party.customTasks || []).some((t) => t.name === name), "task " + name);
  return c.S.party.customTasks.find((t) => t.name === name);
}
const postAs = (c, task, note = "", video = null) => c.ev(`commitEntry(${JSON.stringify(task)}, ${JSON.stringify(note)}, ${JSON.stringify(PHOTO)}, ${JSON.stringify(video)})`);
const STUB_THUMB = `makeThumb = async () => ${JSON.stringify(THUMB)};`; // the harness has no canvas, so the small picture is stood in for

await env.clearFirestore();

console.log("a new post is a small post plus its full photo");
const ada = await person("ada"), bo = await person("bo");
ada.ev(STUB_THUMB); bo.ev(STUB_THUMB);
const code = await startParty(ada);
await joinParty(bo, code, "Bo");
const task = await addTask(ada, "Read a chapter");
let postId;
await check("the post and its full photo are saved as two documents, with the small picture in the post", async () => {
  await postAs(ada, task, "hello");
  await until(() => ada.S.log.length === 1, "the post");
  postId = ada.S.log[0].id;
  await until(async () => (await serverDoc(`parties/${code}/media/${postId}`)), "the full photo to be saved");
  const post = await serverDoc(`parties/${code}/log/${postId}`), media = await serverDoc(`parties/${code}/media/${postId}`);
  assert(post.thumb === THUMB && !("photo" in post) && !("video" in post), "post holds: " + Object.keys(post));
  eq(media, { photo: PHOTO });
});
await check("the person who posted keeps the full photo without fetching it again", async () => {
  await until(() => ada.S.log[0] && !ada.S.log[0].photo, "the post as saved to replace the one shown while saving");
  const e = ada.S.log[0];
  assert(e.thumb === THUMB, "the synced post should carry the small picture");
  const html = ada.ev(`postMedia(S.log[0])`);
  assert(html.includes(PHOTO) && !html.includes("data-pending"), "should show the full photo: " + html.slice(0, 200));
});
await check("a friend sees the small picture straight away and fetches the full photo when it's needed", async () => {
  await until(() => bo.S.log.length === 1, "bo to see the post");
  const e = bo.S.log[0];
  assert(!e.photo && e.thumb === THUMB && e.id === postId, "bo's post: " + JSON.stringify(Object.keys(e)));
  let html = bo.ev(`postMedia(S.log[0])`);
  assert(html.includes("data-pending") && html.includes("waiting") && html.includes(THUMB) && !html.includes(PHOTO), "should show the small picture, pending: " + html.slice(0, 220));
  bo.ev(`ensureMedia(${JSON.stringify(postId)})`);
  await until(() => bo.ev(`S.media[${JSON.stringify(postId)}] && S.media[${JSON.stringify(postId)}].photo`) === PHOTO, "the full photo");
  html = bo.ev(`postMedia(S.log[0])`);
  assert(html.includes(PHOTO) && !html.includes("data-pending"), "should now show the full photo");
});
await check("opening a post full screen fetches its photo too", async () => {
  const cy = await person("cy"); cy.ev(STUB_THUMB);
  await joinParty(cy, code, "Cy");
  await until(() => cy.S.log.length === 1, "cy to see the post");
  cy.ev(`S.lightbox = ${JSON.stringify(postId)}; render();`);
  await until(() => cy.ev(`!!(S.media[${JSON.stringify(postId)}] && S.media[${JSON.stringify(postId)}].photo)`), "the photo to be fetched for the viewer");
  cy.ev("render()");
  assert(cy.html.includes(PHOTO), "the viewer should show the full photo");
});
await check("a clip: the post knows it's a clip, and its video arrives with the full photo", async () => {
  await postAs(ada, task, "", VIDEO);
  await until(() => ada.S.log.length === 2 && ada.S.log[0].vid === true, "the clip post as saved");
  const clip = ada.S.log[0];
  assert(clip.vid === true && !clip.video, "the clip post should be marked but not carry the video: " + JSON.stringify(Object.keys(clip)));
  await until(async () => (await serverDoc(`parties/${code}/media/${clip.id}`)), "the clip's media");
  eq((await serverDoc(`parties/${code}/media/${clip.id}`)).video, VIDEO);
  await until(() => bo.S.log.length === 2, "bo to see the clip post");
  const id = bo.S.log[0].id;
  let html = bo.ev(`postMedia(S.log[0])`);
  assert(!html.includes("<video") && html.includes("vid-chip"), "a clip not yet fetched shows its picture and a clip marker, not a player: " + html.slice(0, 200));
  bo.ev(`ensureMedia(${JSON.stringify(id)})`);
  await until(() => bo.ev(`!!(S.media[${JSON.stringify(id)}] && S.media[${JSON.stringify(id)}].video)`), "the clip");
  assert(bo.ev(`postMedia(S.log[0])`).includes("<video"), "the player should appear once the clip is here");
});

console.log("old posts and safety");
await check("a post saved the old way, with the photo inside it, still shows and never fetches a second document", async () => {
  await ada.ev(`S.backend.addEntry(S.party.code, "legacy1", { memberId: "ada", memberName: "Ada", taskId: "t", taskName: "Old post", points: 5, category: "Study", note: "", photo: ${JSON.stringify(PHOTO)}, weekKey: THIS_WEEK, ts: Date.now() - 1000 })`);
  await until(() => bo.S.log.some((e) => e.id === "legacy1"), "bo to see the old-style post");
  bo.ev(`globalThis.__fetches = []; const g = S.backend.getMedia; S.backend.getMedia = (c, id) => { __fetches.push(id); return g(c, id); }; ensureMedia("legacy1")`);
  const e = bo.S.log.find((x) => x.id === "legacy1");
  assert(e.photo === PHOTO && !e.thumb, "an old-style post carries its photo");
  assert(!bo.ev(`postMedia(S.log.find((x) => x.id === "legacy1"))`).includes("data-pending"), "nothing to wait for");
  eq(bo.ev("__fetches"), [], "no second fetch for an old-style post");
});
await check("a hostile small picture is dropped instead of shown", () => {
  const base = { id: "h1", memberId: "ada", weekKey: "2026-W45", ts: Date.now(), taskName: "x", points: 1, category: "c", photo: PHOTO };
  const out = (x) => bo.ev(`cleanEntry(${JSON.stringify({ ...base, ...x })})`);
  assert(!("thumb" in out({ thumb: "javascript:alert(1)" })) && !("thumb" in out({ thumb: "data:text/html;base64,AAAA" })) && !("thumb" in out({ thumb: 5 })), "thumb should be dropped");
  eq(out({ thumb: THUMB }).thumb, THUMB);
  assert(!("vid" in out({ vid: "yes" })) && out({ vid: true }).vid === true, "vid only when it's exactly true");
});
await check("a failed fetch is not retried in a loop, and is retried after a pause", async () => {
  const dz = await person("dz"); dz.ev(STUB_THUMB);
  await joinParty(dz, code, "Dz");
  await until(() => dz.S.log.some((e) => e.id === postId), "dz to see the post");
  dz.ev(`globalThis.__n = 0; S.backend.getMedia = async () => { __n++; throw new Error("offline"); }; ensureMedia(${JSON.stringify(postId)});`);
  await until(() => dz.ev("__n") === 1 && dz.ev(`!!(S.media[${JSON.stringify(postId)}] && S.media[${JSON.stringify(postId)}].failed)`), "the failure to be noted");
  dz.ev(`ensureMedia(${JSON.stringify(postId)}); ensureMedia(${JSON.stringify(postId)});`);
  await sleep(100);
  eq(dz.ev("__n"), 1, "it must wait before trying again");
  dz.ev(`S.media[${JSON.stringify(postId)}].failed = Date.now() - 20000; ensureMedia(${JSON.stringify(postId)});`);
  await until(() => dz.ev("__n") === 2, "a retry after the pause");
});

console.log("deleting");
await check("deleting a post removes its full photo too", async () => {
  await ada.ev(`removeEntry(${JSON.stringify(postId)})`);
  await until(async () => !(await serverDoc(`parties/${code}/log/${postId}`)), "the post to go");
  assert(!(await serverDoc(`parties/${code}/media/${postId}`)), "the full photo should be gone with it");
});
await check("deleting the whole party removes every full photo too", async () => {
  assert((await serverIds(`parties/${code}/media`)).length >= 1, "there should still be the clip's media before the party goes");
  await ada.ev("deleteParty()");
  await until(async () => (await serverIds(`parties/${code}/media`)).length === 0 && !(await serverDoc(`parties/${code}`)), "the party and its pictures to go", 12000);
});

console.log("reactions and comments are watched only for the posts that can be on screen");
const dan = await person("dan"), eli = await person("eli");
dan.ev(STUB_THUMB);
const code2 = await startParty(dan, "Big Party", "Dan");
await joinParty(eli, code2, "Eli");
const NOW = Date.now(), DAY = 86400000;
const weekKeyOf = (t) => dan.ev(`isoWeekKey(new Date(${t}))`);
await env.withSecurityRulesDisabled(async (ctx) => {
  const f = ctx.firestore();
  // 30 recent posts by eli and 40 old ones, each with a reaction and a comment
  for (let i = 0; i < 70; i++) {
    const old = i >= 30, ts = old ? NOW - (60 + i) * DAY : NOW - (i + 1) * 3600000, id = (old ? "old" : "new") + i;
    await f.doc(`parties/${code2}/log/${id}`).set({ memberId: "eli", memberName: "Eli", taskId: "t", taskName: "Task " + i, points: 5, category: "Study", photo: PHOTO, weekKey: weekKeyOf(ts), ts });
    await f.doc(`parties/${code2}/reactions/${id}`).set({ dan: { "❤️": ts } });
    await f.doc(`parties/${code2}/comments/${id}`).set({ items: [{ id: "c" + i, authorId: "eli", authorName: "Eli", text: "hi " + i, ts }] });
  }
});
await check("a party opens with the reactions and comments for the newest posts, not every one ever made", async () => {
  const reopened = await person("dan");
  reopened.ev(`S.backend.loadParty(${JSON.stringify(code2)}).then((p) => { S.party = p; enterParty(${JSON.stringify(code2)}); })`);
  await until(() => reopened.S.log.length === 70 && Object.keys(reopened.S.reactions).length > 0, "the party to load", 10000);
  await sleep(500);
  const have = Object.keys(reopened.S.reactions), haveC = Object.keys(reopened.S.comments);
  eq(reopened.S.log.length, 70, "every post is still in the list, so scores and streaks are unchanged");
  assert(have.length === 60 && haveC.length === 60, `expected the newest 60 posts' reactions and comments, got ${have.length} and ${haveC.length}`);
  assert(have.includes("new0") && have.includes("new29") && have.includes("old30") && !have.includes("old69"), "the window should hold the newest and leave out the oldest");
  clients.push(reopened); reopened.ev("globalThis.__me = 1");
});
await check("Show more brings in the older posts' reactions and comments", async () => {
  const me = clients[clients.length - 1];
  await me.click("feed-more");
  await until(() => Object.keys(me.S.reactions).length === 70 && Object.keys(me.S.comments).length === 70, "the rest to arrive");
  assert(me.S.reactions.old69 && me.S.comments.old69[0].text === "hi 69", "the oldest post's reaction and comment");
});
await check("reacting to a post outside the window works and stays on screen", async () => {
  const x = await person("dan");
  x.ev(`S.backend.loadParty(${JSON.stringify(code2)}).then((p) => { S.party = p; enterParty(${JSON.stringify(code2)}); })`);
  await until(() => x.S.log.length === 70 && Object.keys(x.S.reactions).length === 60, "the window");
  assert(!x.S.reactions.old69, "old69 is outside the window");
  await x.ev(`toggleReaction("old69", "🔥")`);
  await sleep(700);
  assert(x.S.reactions.old69 && x.S.reactions.old69["🔥"] && x.S.reactions.old69["🔥"].dan, "the new reaction should be on screen, not wiped by the next update");
  const stored = await serverDoc(`parties/${code2}/reactions/old69`);
  assert(stored && JSON.stringify(stored).includes("🔥"), "and it must be saved: " + JSON.stringify(stored));
});

console.log("the watcher itself");
await check("posts are grouped thirty at a time, new ones are added, and a long visit starts over instead of piling up listeners", async () => {
  const w = await person("wx");
  w.ev(`globalThis.__calls = []; globalThis.__stops = 0; globalThis.__bk = { watchReactionsFor: (c, ids, cb) => { __calls.push(ids.length); cb({}); return () => { __stops++; }; }, watchCommentsFor: (c, ids, cb) => { cb({}); return () => { __stops++; }; } };
    S.pid = "nobody"; S.feedLimit = 20; globalThis.__w = makeWindow("ZZZZZ", __bk);
    const mk = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: "p" + (from + i), memberId: "x", ts: Date.now() - (from + i) * 1000, weekKey: "2000-W01" }));
    S.log = mk(75); __w.sync();`);
  eq(w.ev("__calls"), [30, 30], "the newest 60 of 75 old posts in groups of 30");
  w.ev(`S.log = mk(80); __w.sync();`);
  eq(w.ev("__calls.length"), 2, "the same 60 are already watched: nothing new for posts 61 to 80");
  w.ev(`S.log = [{ id: "fresh1", memberId: "x", ts: Date.now() + 1000, weekKey: "2000-W01" }, ...mk(80)]; __w.sync();`);
  eq(w.ev("__calls.slice(2)"), [1], "one new post: one small addition");
  for (let i = 2; i < 14; i++) w.ev(`S.log = [{ id: "fresh${i}", memberId: "x", ts: Date.now() + ${i * 1000}, weekKey: "2000-W01" }, ...S.log]; __w.sync();`);
  assert(w.ev("__stops") > 0, "after many small additions it should start over");
  w.ev("__w.stop()");
});

console.log("every screen");
await check("every screen draws with posts whose full photo hasn't arrived yet", () => {
  const dz = clients.find((c) => c.uid === "eli");
  dz.ev(`S.log = S.log.map((e) => ({ ...e, thumb: ${JSON.stringify(THUMB)}, photo: "" })); S.media = {}; render();`);
  const shots = renderEverything(dz);
  const failed = shots.filter((s) => s.error);
  assert(!failed.length, failed.slice(0, 3).map((s) => s.label + ": " + s.error).join("; "));
  const problems = shots.flatMap((s) => markupProblems(s.html).map((p) => s.label + ": " + p));
  assert(!problems.length, problems.slice(0, 3).join("; "));
  assert(shots.some((s) => s.html.includes("data-pending")), "pending pictures should be marked");
});
await check("leaving clears nothing when there is no cache, and doesn't break", () => {
  const dz = clients[0];
  dz.ev("clearCacheAndReload()");
});

for (const c of clients) c.stop();
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
