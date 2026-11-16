// Run with: npm run test:rules   (starts the Firestore emulator, runs this, shuts it down)
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { readFileSync } from "node:fs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});
const FV = firebase.firestore.FieldValue;

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message || e).split("\n")[0]); }
}

const db = (uid) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());
const CODE = "ABCDE";
const now = () => Date.now();
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";
const entry = (memberId, extra = {}) => ({ memberId, memberName: memberId, taskId: "t1", taskName: "Read", points: 10, category: "Study", photo: PHOTO, weekKey: "2026-W43", ts: now(), ...extra });
const member = (name, extra = {}) => ({ name, avatarSeed: 12, avatarColor: 3, joinedAt: now(), ...extra });
const party = (extra = {}) => ({ name: "Test Team", code: CODE, ownerId: "owner", mode: "personal", createdAt: now(), punishmentPool: [], customTasks: [], ...extra });
const task = (id, extra = {}) => ({ id, name: "Read", points: 10, cat: "Study", addedBy: "alice", freq: null, ...extra });
const vote = (extra = {}) => ({ phase: "nominate", targetId: "bob", targetName: "Bob", score: 5, nominations: {}, ballots: {}, round: 1, openedBy: "Owner", openedAt: now(), ...extra });

async function seed({ demo = false } = {}) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    await f.doc(`parties/${CODE}`).set(party(demo ? { demo: true } : {}));
    await f.doc(`parties/${CODE}/members/owner`).set(member("Owner"));
    await f.doc(`parties/${CODE}/members/alice`).set(member("Alice"));
    await f.doc(`parties/${CODE}/members/bob`).set(member("Bob"));
    await f.doc(`parties/${CODE}/log/e_alice`).set(entry("alice", { points: 10, ts: 1 }));
    await f.doc(`parties/${CODE}/log/e_bob`).set(entry("bob", { points: 5, ts: 2 }));
    await f.doc(`parties/${CODE}/punishments/2026-W42`).set(vote({ nominations: { alice: { text: "Dishes", source: "custom", ts: 1 } }, ballots: { alice: ["o0"] } }));
    await f.doc(`parties/OTHER`).set({ name: "Other", code: "OTHER", ownerId: "zed" });
    await f.doc(`parties/OTHER/members/zed`).set(member("Zed"));
    await f.doc(`parties/OTHER/log/z1`).set(entry("zed", { ts: 1 }));
  });
}

console.log("parties");
await seed();
await check("signed-out users can't read a party", () => assertFails(db(null).doc(`parties/${CODE}`).get()));
await check("signed-in users can look a party up by code (to join)", () => assertSucceeds(db("stranger").doc(`parties/${CODE}`).get()));
await check("nobody can list/search parties", () => assertFails(db("stranger").collection("parties").get()));
await check("anyone can create a party they own", () => assertSucceeds(db("newbie").doc("parties/NEWPT").set(party({ code: "NEWPT", ownerId: "newbie" }))));
await check("can't create a party owned by someone else", () => assertFails(db("newbie").doc("parties/NEWP2").set(party({ code: "NEWP2", ownerId: "owner" }))));
await check("a party code has to look like the app's codes", async () => {
  await assertFails(db("newbie").doc("parties/abcde").set(party({ code: "abcde", ownerId: "newbie" })));
  await assertFails(db("newbie").doc("parties/IIIII").set(party({ code: "IIIII", ownerId: "newbie" })));
  await assertFails(db("newbie").doc("parties/AB").set(party({ code: "AB", ownerId: "newbie" })));
  await assertFails(db("newbie").doc('parties/A"><B').set(party({ code: 'A"><B', ownerId: "newbie" })));
});
await check("a new party can't carry unknown fields, a huge name, or start out deleted", async () => {
  await assertFails(db("newbie").doc("parties/NEWP3").set(party({ code: "NEWP3", ownerId: "newbie", evil: "x" })));
  await assertFails(db("newbie").doc("parties/NEWP4").set(party({ code: "NEWP4", ownerId: "newbie", name: "x".repeat(81) })));
  await assertFails(db("newbie").doc("parties/NEWP5").set(party({ code: "NEWP5", ownerId: "newbie", deleted: true })));
  await assertFails(db("newbie").doc("parties/NEWP6").set(party({ code: "NEWP6", ownerId: "newbie", mode: "chaos" })));
});
await seed();
await check("a member can add to the shared task and penalty lists", async () => {
  await assertSucceeds(db("alice").doc(`parties/${CODE}`).update({ punishmentPool: ["x"] }));
  await assertSucceeds(db("alice").doc(`parties/${CODE}`).update({ customTasks: [task("t1")] }));
  await assertSucceeds(db("bob").doc(`parties/${CODE}`).update({ customTasks: FV.arrayUnion(task("t2", { addedBy: "bob" })) }));
  await assertSucceeds(db("bob").doc(`parties/${CODE}`).update({ customTasks: FV.arrayRemove(task("t2", { addedBy: "bob" })) }));
});
await check("a member can't change the owner", () => assertFails(db("alice").doc(`parties/${CODE}`).update({ ownerId: "alice" })));
await check("a member can't delete the party by marking it deleted", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ deleted: true, deletedAt: now() }));
  await assertFails(db("alice").doc(`parties/${CODE}`).set(party({ deleted: true })));
});
await check("a member can't rename the party, change its mode or switch on demo mode", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ name: "Hacked" }));
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ mode: "themed" }));
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ demo: true }));
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ themeGenCount: 0 }));
});
await check("a member can't stuff the lists beyond their limits or add unknown fields", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ punishmentPool: Array.from({ length: 61 }, (_, i) => "p" + i) }));
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ customTasks: Array.from({ length: 151 }, (_, i) => task("t" + i)) }));
  await assertFails(db("alice").doc(`parties/${CODE}`).update({ evil: 1 }));
});
await check("the owner can rename the party and mark it deleted", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}`).update({ name: "Renamed" }));
  await assertSucceeds(db("owner").doc(`parties/${CODE}`).update({ deleted: true, deletedAt: now() }));
});
await seed();
await check("non-member can't update a party", () => assertFails(db("stranger").doc(`parties/${CODE}`).update({ name: "pwned" })));
await check("non-owner can't delete a party", () => assertFails(db("alice").doc(`parties/${CODE}`).delete()));

console.log("joining + members");
await seed();
await check("a stranger can join (create their own member doc)", () => assertSucceeds(db("stranger").doc(`parties/${CODE}/members/stranger`).set(member("Sam"))));
await check("can't join as someone else", () => assertFails(db("stranger").doc(`parties/${CODE}/members/alice`).set(member("Fake Alice"))));
await check("can't join a party that doesn't exist", () => assertFails(db("stranger").doc(`parties/NOPE1/members/stranger`).set(member("Sam"))));
await check("members can read the roster", () => assertSucceeds(db("alice").collection(`parties/${CODE}/members`).get()));
await check("non-members can't read the roster", () => assertFails(db("outsider").collection(`parties/${CODE}/members`).get()));
await check("members edit their own profile", () => assertSucceeds(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice B", { bio: "hi", equip: { title: "iron_will" } }))));
await check("members can't edit a teammate's profile", () => assertFails(db("alice").doc(`parties/${CODE}/members/bob`).set(member("Bob (hacked)"))));
await check("…even the party owner can't edit a real member's profile", () => assertFails(db("owner").doc(`parties/${CODE}/members/bob`).update({ name: "Renamed" })));
await check("a profile can't carry unknown fields, oversized text, or the wrong types", async () => {
  const me = db("alice").doc(`parties/${CODE}/members/alice`);
  await assertFails(me.set(member("Alice", { handicap: { byId: "bob", until: 9 } })));
  await assertFails(me.set(member("x".repeat(81))));
  await assertFails(me.set(member("Alice", { bio: "x".repeat(201) })));
  await assertFails(me.set(member("Alice", { avatarSeed: '"><script>alert(1)</script>' })));
  await assertFails(me.set(member("Alice", { equip: { title: "t", frame: "gold" } })));
  await assertFails(me.set(member("")));
});
await check("a user id with odd characters can't join", async () => {
  await assertFails(db('bad"id').doc(`parties/${CODE}/members/bad"id`).set(member("Bad")));
});

console.log("posts");
await seed();
await check("members read the feed", () => assertSucceeds(db("alice").collection(`parties/${CODE}/log`).orderBy("ts", "desc").get()));
await check("outsiders can't read the feed", () => assertFails(db("stranger").collection(`parties/${CODE}/log`).get()));
await check("members can't read another party's feed", () => assertFails(db("alice").collection(`parties/OTHER/log`).get()));
await check("a member can post as themselves", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/n1`).set(entry("alice"))));
await check("a post can include a short video", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/n1v`).set(entry("alice", { video: "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/" }))));
await check("a member can't post as someone else", () => assertFails(db("alice").doc(`parties/${CODE}/log/n2`).set(entry("bob", { points: 99 }))));
await check("outsiders can't post", () => assertFails(db("stranger").doc(`parties/${CODE}/log/n3`).set(entry("stranger"))));
await check("a post has to look like what the app writes", async () => {
  const p = (id, extra) => db("alice").doc(`parties/${CODE}/log/${id}`).set(entry("alice", extra));
  await assertFails(p("v1", { points: 101 }));
  await assertFails(p("v2", { points: -1 }));
  await assertFails(p("v3", { photo: "https://tracker.example/x.png" }));
  await assertFails(p("v4", { photo: 'data:image/jpeg;base64,AAA" onerror="alert(1)'.replace("data:image", "x:image") }));
  await assertFails(p("v5", { photo: "data:image/jpeg;base64," + "A".repeat(250000) }));
  await assertFails(p("v6", { video: "https://tracker.example/v.mp4" }));
  await assertFails(p("v7", { weekKey: "<img src=x onerror=alert(1)>" }));
  await assertFails(p("v8", { evil: "x" }));
  await assertFails(p("v9", { taskName: "x".repeat(81) }));
  await assertFails(p("v10", { note: "x".repeat(301) }));
  await assertFails(p("v11", { ts: now() + 3 * 86400000 }));
  await assertFails(p("v12", { ts: now() - 5 * 86400000 }));
  await assertFails(p('bad"id', {}));
  await assertFails(p("a".repeat(65), {}));
});
await check("posts can't be edited", () => assertFails(db("alice").doc(`parties/${CODE}/log/e_alice`).update({ points: 9999 })));
await check("you can delete your own post", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/e_alice`).delete()));
await check("you can't delete someone else's post", () => assertFails(db("alice").doc(`parties/${CODE}/log/e_bob`).delete()));
await check("the owner can delete any post", () => assertSucceeds(db("owner").doc(`parties/${CODE}/log/e_bob`).delete()));

console.log("voiding");
await seed();
await check("only the owner can void a post", () => assertSucceeds(db("owner").doc(`parties/${CODE}/flags/e_bob`).set({ voters: { owner: 1 } })));
await check("a normal member can't void", () => assertFails(db("alice").doc(`parties/${CODE}/flags/e_bob`).set({ voters: { alice: 1 } })));
await check("a void holds one voter and nothing else", async () => {
  await assertFails(db("owner").doc(`parties/${CODE}/flags/e_alice`).set({ voters: { owner: 1, alice: 1 } }));
  await assertFails(db("owner").doc(`parties/${CODE}/flags/e_alice`).set({ voters: { owner: 1 }, evil: 1 }));
});
await check("the owner can lift a void", () => assertSucceeds(db("owner").doc(`parties/${CODE}/flags/e_bob`).delete()));

console.log("reactions");
await seed();
await check("members react, each under their own name", async () => {
  await assertSucceeds(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { "❤️": 1 } }, { merge: true }));
  await assertSucceeds(db("bob").doc(`parties/${CODE}/reactions/e_bob`).set({ bob: { "🔥": 2 } }, { merge: true }));
  const snap = await assertSucceeds(db("owner").doc(`parties/${CODE}/reactions/e_bob`).get());
  if (!snap.data().alice || !snap.data().bob) throw new Error("one of the reactions was lost");
});
await check("nobody can react as someone else, or wipe other people's reactions", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ bob: { "❤️": 1 } }, { merge: true }));
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { "❤️": 1 } }));
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).update({ bob: FV.delete() }));
});
await check("a person can take their reaction back", () => assertSucceeds(db("alice").doc(`parties/${CODE}/reactions/e_bob`).update(new firebase.firestore.FieldPath("alice", "❤️"), FV.delete())));
await check("a reaction can't be a pile of junk", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: "x" }, { merge: true }));
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 } }, { merge: true }));
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/bad"id`).set({ alice: { "❤️": 1 } }));
});
await check("outsiders can't react", () => assertFails(db("stranger").doc(`parties/${CODE}/reactions/e_bob`).set({ stranger: { "❤️": 1 } })));
await check("the owner of a real party can't react as somebody else", () => assertFails(db("owner").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { "❤️": 1 } }, { merge: true })));
await check("only the post's author or the owner can delete its reactions", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/reactions/e_bob`).delete());
  await assertSucceeds(db("bob").doc(`parties/${CODE}/reactions/e_bob`).delete());
});

console.log("comments");
await seed();
const comment = (id, authorId, text = "hi", extra = {}) => ({ id, authorId, authorName: authorId, text, ts: now(), ...extra });
await check("members comment as themselves, and comments pile up without overwriting each other", async () => {
  await assertSucceeds(db("alice").doc(`parties/${CODE}/comments/e_bob`).set({ items: FV.arrayUnion(comment("c1", "alice")) }, { merge: true }));
  await assertSucceeds(db("bob").doc(`parties/${CODE}/comments/e_bob`).set({ items: FV.arrayUnion(comment("c2", "bob")) }, { merge: true }));
  const snap = await assertSucceeds(db("owner").doc(`parties/${CODE}/comments/e_bob`).get());
  if (snap.data().items.length !== 2) throw new Error("expected 2 comments, got " + snap.data().items.length);
});
await check("nobody can comment in someone else's name", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_bob`).set({ items: FV.arrayUnion(comment("c3", "bob")) }, { merge: true }));
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_alice`).set({ items: [comment("c4", "bob")] }));
});
await check("nobody can edit or remove other people's comments", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_bob`).set({ items: [comment("c1", "alice", "edited")] }));
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_bob`).update({ items: FV.arrayRemove(comment("c2", "bob")) }));
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_bob`).update({ items: [] }));
});
await check("a comment has to be a normal comment", async () => {
  const add = (c) => db("alice").doc(`parties/${CODE}/comments/e_alice`).set({ items: FV.arrayUnion(c) }, { merge: true });
  await assertFails(add(comment("x1", "alice", "x".repeat(301))));
  await assertFails(add(comment("x2", "alice", "hi", { evil: 1 })));
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_alice`).set({ items: [comment("x3", "alice"), comment("x4", "alice")] }));
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_alice`).set({ items: [comment("x5", "alice")], evil: 1 }));
});
await check("outsiders can't comment", () => assertFails(db("stranger").doc(`parties/${CODE}/comments/e_bob`).set({ items: [comment("z", "stranger")] })));
await check("only the post's author or the owner can delete its comments", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/comments/e_bob`).delete());
  await assertSucceeds(db("bob").doc(`parties/${CODE}/comments/e_bob`).delete());
});

console.log("the penalty vote");
await seed();
const pun = (uid) => db(uid).doc(`parties/${CODE}/punishments/2026-W42`);
await check("members read and open votes", async () => {
  await assertSucceeds(pun("bob").get());
  await assertSucceeds(db("alice").doc(`parties/${CODE}/punishments/2026-W43`).set(vote()));
  await assertSucceeds(db("alice").doc(`parties/${CODE}/punishments/overall`).set(vote()));
});
await check("a vote has to be a vote", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/punishments/2026-W44`).set(vote({ phase: "chaos" })));
  await assertFails(db("alice").doc(`parties/${CODE}/punishments/whenever`).set(vote()));
  await assertFails(db("alice").doc(`parties/${CODE}/punishments/2026-W45`).set(vote({ evil: 1 })));
  await assertFails(db("alice").doc(`parties/${CODE}/punishments/2026-W46`).set(vote({ targetName: "x".repeat(81) })));
});
await check("everyone can add their own nomination and their own ballot", async () => {
  await assertSucceeds(pun("bob").update({ "nominations.bob": { text: "Walk the dog", source: "custom", ts: 5 } }));
  await assertSucceeds(pun("bob").update({ "ballots.bob": ["o0"] }));
  await assertSucceeds(pun("alice").update({ "ballots.alice": ["o0", "o1"] }));
});
await check("nobody can nominate or vote for someone else", async () => {
  await assertFails(pun("bob").update({ "ballots.alice": ["o1"] }));
  await assertFails(pun("bob").update({ "nominations.alice": { text: "forged", source: "custom", ts: 1 } }));
  await assertFails(pun("bob").update({ ballots: { alice: ["o1"], bob: ["o1"] } }));
});
await check("a vote can still be reset, advanced and cleared by anyone in the party", async () => {
  await assertSucceeds(pun("bob").update({ ballots: {}, phase: "vote", runoff: true }));
  await assertSucceeds(pun("alice").update({ phase: "final", winner: { key: "o0", text: "Dishes", count: 2 }, results: { o0: 2 } }));
  await assertSucceeds(pun("bob").delete());
});
await check("only the person in last place posts the penalty video or comments on the result", async () => {
  await seed();
  await assertFails(pun("alice").update({ footage: { by: "alice", name: "Alice", note: "", photo: PHOTO, ts: 1 } }));
  await assertFails(pun("alice").update({ footage: { by: "bob", name: "Bob", note: "", photo: PHOTO, ts: 1 } }));
  await assertSucceeds(pun("bob").update({ footage: { by: "bob", name: "Bob", note: "done", photo: PHOTO, ts: 1 } }));
  await assertFails(pun("alice").update({ appeal: { text: "forged", by: "Bob", ts: 1 } }));
  await assertSucceeds(pun("bob").update({ appeal: { text: "close one", by: "Bob", ts: 1 } }));
  await assertSucceeds(pun("alice").update({ phase: "vote" })); // changing something else leaves the footage and comment alone
});
await check("outsiders can't touch punishments", () => assertFails(db("stranger").doc(`parties/${CODE}/punishments/2026-W42`).set(vote({ phase: "final" }))));

console.log("seasons");
await seed();
await check("only the owner archives a season", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}/seasons/s1`).set({ number: 1, name: "Fall", startedAt: 1, endedAt: 2, endedBy: "Owner", standings: [], awards: {} }));
  await assertFails(db("alice").doc(`parties/${CODE}/seasons/s2`).set({ number: 2, name: "x" }));
  await assertFails(db("owner").doc(`parties/${CODE}/seasons/weird`).set({ number: 3, name: "x" }));
  await assertFails(db("owner").doc(`parties/${CODE}/seasons/s4`).set({ number: 4, name: "x", evil: 1 }));
});
await check("the shop is gone: nobody can write purchases", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/purchases/p1`).set({ memberId: "alice", kind: "frames", item: "gold", cost: 140, ts: 1 }));
  await assertFails(db("owner").doc(`parties/${CODE}/purchases/p2`).set({ memberId: "owner", kind: "frames", item: "gold", cost: 140, ts: 1 }));
});
await check("…and nobody can read old ones either", () => assertFails(db("alice").collection(`parties/${CODE}/purchases`).get()));
await check("outsiders can't write anywhere else in a party", () => assertFails(db("stranger").doc(`parties/${CODE}/whatever/x`).set({ a: 1 })));

console.log("demo tooling (owner of a demo party only)");
await seed({ demo: true });
await check("the owner can add a fake demo_ teammate and their posts", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}/members/demo_maya`).set(member("Maya")));
  await assertSucceeds(db("owner").doc(`parties/${CODE}/log/d1`).set(entry("demo_maya", { ts: now() - 30 * 86400000 })));
});
await check("…and their reactions, comments and a finished vote", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}/reactions/d1`).set({ alice: { "❤️": 1 }, demo_maya: { "🔥": 2 } }));
  await assertSucceeds(db("owner").doc(`parties/${CODE}/comments/d1`).set({ items: [comment("k1", "demo_maya"), comment("k2", "alice")] }));
  await assertSucceeds(db("owner").doc(`parties/${CODE}/punishments/2026-W41`).set(vote({ phase: "final", nominations: { alice: { text: "x", source: "pool", ts: 1 }, bob: { text: "y", source: "pool", ts: 1 } }, ballots: { alice: ["o0"], bob: ["o0"] } })));
});
await check("in a demo party the owner can backdate their own posts", () => assertSucceeds(db("owner").doc(`parties/${CODE}/log/d2`).set(entry("owner", { ts: now() - 20 * 86400000 }))));
await check("…but not post as a real teammate", () => assertFails(db("owner").doc(`parties/${CODE}/log/d3`).set(entry("alice", { ts: now() - 20 * 86400000 }))));
await check("a normal member can't create demo_ teammates", () => assertFails(db("alice").doc(`parties/${CODE}/members/demo_x`).set(member("X"))));
await check("even the owner can't create a member doc for a real user id", () => assertFails(db("owner").doc(`parties/${CODE}/members/some-real-uid`).set(member("Impersonated"))));
await seed();
await check("in an ordinary party nobody can backdate a post, the owner included", async () => {
  await assertFails(db("owner").doc(`parties/${CODE}/log/d4`).set(entry("owner", { ts: now() - 20 * 86400000 })));
  await assertFails(db("alice").doc(`parties/${CODE}/log/d5`).set(entry("alice", { ts: now() - 20 * 86400000 })));
});
await check("in an ordinary party the owner can't forge anyone's reactions, comments or ballots", async () => {
  await assertFails(db("owner").doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { "❤️": 1 } }));
  await assertFails(db("owner").doc(`parties/${CODE}/comments/e_bob`).set({ items: [comment("f1", "alice")] }));
  await assertFails(db("owner").doc(`parties/${CODE}/punishments/2026-W42`).update({ "ballots.alice": ["o9"] }));
});

console.log("my parties list");
await seed();
await check("you can read/write your own list", async () => {
  await assertSucceeds(db("alice").doc("users/alice/parties/ABCDE").set({ code: "ABCDE", name: "Test Team", mine: false }));
  await assertSucceeds(db("alice").collection("users/alice/parties").get());
  await assertSucceeds(db("alice").doc("users/alice/parties/ABCDE").delete());
});
await check("you can't read or write someone else's list", async () => {
  await assertFails(db("bob").collection("users/alice/parties").get());
  await assertFails(db("bob").doc("users/alice/parties/EVIL1").set({ code: "EVIL1" }));
});
await check("your own list holds only what the app writes", () => assertFails(db("alice").doc("users/alice/parties/EVIL2").set({ code: "EVIL2", name: "x", secret: "y" })));

console.log("deleting a whole party (the app's order: content first, members last)");
await seed();
await check("the owner can tear a party down, including comments, reactions, votes and seasons", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    await f.doc(`parties/${CODE}/flags/e_bob`).set({ voters: { owner: 1 } });
    await f.doc(`parties/${CODE}/reactions/e_bob`).set({ alice: { "❤️": 1 } });
    await f.doc(`parties/${CODE}/comments/e_bob`).set({ items: [comment("c1", "alice")] });
    await f.doc(`parties/${CODE}/seasons/s1`).set({ number: 1, name: "S1" });
  });
  const o = db("owner");
  await assertSucceeds(o.doc(`parties/${CODE}`).update({ deleted: true, deletedAt: now() }));
  for (const sub of ["log", "flags", "punishments", "reactions", "comments", "seasons", "members"]) {
    const snap = await assertSucceeds(o.collection(`parties/${CODE}/${sub}`).get());
    for (const d of snap.docs) await assertSucceeds(o.doc(`parties/${CODE}/${sub}/${d.id}`).delete());
  }
  await assertSucceeds(o.doc(`parties/${CODE}`).delete());
});

console.log("post pictures (a small picture in the post, the full photo saved beside it)");
await seed();
const THUMB = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMC";
const splitEntry = (memberId, extra = {}) => { const { photo, ...rest } = entry(memberId); return { ...rest, thumb: THUMB, ...extra }; };
const writeBoth = (ctx, id, post, media) => { const b = ctx.batch(); b.set(ctx.doc(`parties/${CODE}/log/${id}`), post); b.set(ctx.doc(`parties/${CODE}/media/${id}`), media); return b.commit(); };
await check("a post with a small picture and its full photo saved together is accepted", () => assertSucceeds(writeBoth(db("alice"), "s1", splitEntry("alice"), { photo: PHOTO })));
await check("a clip's full photo and video go in the media document", () => assertSucceeds(writeBoth(db("alice"), "s2", splitEntry("alice", { vid: true }), { photo: PHOTO, video: "data:video/webm;base64,AAAA" })));
await check("posts saved the original way, with the photo inside, are still accepted", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/old1`).set(entry("alice"))));
await check("a post must carry proof: a photo, or a small picture with the full photo beside it", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/log/p1`).set(splitEntry("alice"))); // small picture but no full photo saved with it
  const { photo, ...none } = entry("alice");
  await assertFails(db("alice").doc(`parties/${CODE}/log/p2`).set(none)); // no picture at all
  await assertFails(writeBoth(db("alice"), "p3", none, { photo: PHOTO })); // a full photo, but the post has no small picture and no photo of its own
});
await check("the full photo can't be saved without its post, or for someone else's post", async () => {
  await assertFails(db("alice").doc(`parties/${CODE}/media/lonely`).set({ photo: PHOTO }));
  await assertFails(db("alice").doc(`parties/${CODE}/media/e_bob`).set({ photo: PHOTO })); // bob's existing post
  await assertFails(writeBoth(db("alice"), "f1", splitEntry("bob"), { photo: PHOTO })); // a post written in bob's name
});
await check("the picture documents have a fixed shape and size", async () => {
  await assertFails(writeBoth(db("alice"), "z1", splitEntry("alice", { thumb: "x".repeat(30001) }), { photo: PHOTO }));
  await assertFails(writeBoth(db("alice"), "z2", splitEntry("alice", { thumb: "data:text/html;base64,AAAA" }), { photo: PHOTO }));
  await assertFails(writeBoth(db("alice"), "z3", splitEntry("alice", { vid: "yes" }), { photo: PHOTO }));
  await assertFails(writeBoth(db("alice"), "z4", splitEntry("alice"), { photo: PHOTO, extra: "x" }));
  await assertFails(writeBoth(db("alice"), "z5", splitEntry("alice"), { photo: "x".repeat(250001) }));
  await assertFails(writeBoth(db("alice"), "z6", splitEntry("alice"), { photo: "javascript:alert(1)" }));
  await assertFails(writeBoth(db("alice"), "z7", splitEntry("alice"), { photo: PHOTO, video: "data:text/html;base64,AAAA" }));
  await assertFails(writeBoth(db("alice"), "z8", splitEntry("alice", { evil: 1 }), { photo: PHOTO }));
});
await check("only members read the full photo; nobody changes it", async () => {
  await assertSucceeds(db("bob").doc(`parties/${CODE}/media/s1`).get());
  await assertFails(db("stranger").doc(`parties/${CODE}/media/s1`).get());
  await assertFails(db(null).doc(`parties/${CODE}/media/s1`).get());
  await assertFails(db("stranger").collection(`parties/${CODE}/media`).get());
  await assertFails(db("alice").doc(`parties/${CODE}/media/s1`).update({ photo: PHOTO }));
  await assertFails(db("alice").doc(`parties/${CODE}/media/s1`).set({ photo: PHOTO }));
});
await check("the author and the party's creator can delete a post's full photo; another member can't", async () => {
  await assertFails(db("bob").doc(`parties/${CODE}/media/s1`).delete());
  await assertSucceeds(db("alice").doc(`parties/${CODE}/media/s1`).delete());
  await assertSucceeds(db("owner").doc(`parties/${CODE}/media/s2`).delete());
});
await check("a post and its full photo go together, as the app deletes them", async () => {
  await assertSucceeds(writeBoth(db("alice"), "d1", splitEntry("alice"), { photo: PHOTO }));
  await assertSucceeds(db("alice").doc(`parties/${CODE}/media/d1`).delete()); // media first, while the post still exists
  await assertSucceeds(db("alice").doc(`parties/${CODE}/log/d1`).delete());
});

console.log("diagnostics (write-only reports for the site's owner)");
await env.clearFirestore();
const TS = firebase.firestore.Timestamp;
const DAY = 86400000;
const report = (uid, extra = {}) => ({ uid, sid: "s1", v: "abc123", n: 3, at: FV.serverTimestamp(), exp: TS.fromMillis(now() + 90 * DAY), data: JSON.stringify({ ct: now(), e: [{ t: now(), k: "view", d: { v: "home" } }] }), ...extra });
/** what the app does: the report and the sender's own "last report" time go in one batch */
function sendReport(uid, extra = {}, state = { last: FV.serverTimestamp() }, ctx = db(uid)) {
  const b = ctx.batch();
  b.set(ctx.doc("telemetry/r" + Math.random().toString(36).slice(2)), report(uid, extra));
  b.set(ctx.doc("telemetry_state/" + uid), state);
  return b.commit();
}
await check("a signed-in person can send a report about themselves", () => assertSucceeds(sendReport("rep1")));
await check("signed-out visitors can't send reports", () => assertFails(sendReport("rep2", {}, undefined, db(null))));
await check("a report can't be sent in someone else's name", () => assertFails(sendReport("rep3", { uid: "someone-else" })));
await check("a report has the fixed shape: no extra fields, nothing missing", async () => {
  await assertFails(sendReport("rep4", { extra: "x" }));
  const { data, ...noData } = report("rep4");
  const f = db("rep4"), b = f.batch();
  b.set(f.doc("telemetry/missing"), noData); b.set(f.doc("telemetry_state/rep4"), { last: FV.serverTimestamp() });
  await assertFails(b.commit());
});
await check("reports are size-limited and must be real counts and server times", async () => {
  await assertFails(sendReport("rep5", { data: "x".repeat(24001) }));
  await assertSucceeds(sendReport("rep6", { data: "x".repeat(24000) }));
  await assertFails(sendReport("rep7", { n: 0 }));
  await assertFails(sendReport("rep7", { n: 401 }));
  await assertFails(sendReport("rep7", { n: 1.5 }));
  await assertFails(sendReport("rep7", { sid: "s".repeat(41) }));
  await assertFails(sendReport("rep7", { v: "v".repeat(41) }));
  await assertFails(sendReport("rep7", { at: TS.fromMillis(now()) })); // must be the server's time, not the phone's
});
await check("a report expires within 100 days, never in the past", async () => {
  await assertFails(sendReport("rep8", { exp: TS.fromMillis(now() - DAY) }));
  await assertFails(sendReport("rep8", { exp: TS.fromMillis(now() + 101 * DAY) }));
  await assertSucceeds(sendReport("rep8", { exp: TS.fromMillis(now() + 99 * DAY) }));
});
await check("nobody can read, list, change or delete a report, not even the person who sent it", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry/seeded").set({ uid: "rep9", sid: "s", v: "v", n: 1, at: TS.now(), exp: TS.fromMillis(now() + DAY), data: "{}" }); });
  const own = db("rep9");
  await assertFails(own.doc("telemetry/seeded").get());
  await assertFails(own.collection("telemetry").get());
  await assertFails(own.collection("telemetry").where("uid", "==", "rep9").get());
  await assertFails(own.doc("telemetry/seeded").update({ n: 2 }));
  await assertFails(own.doc("telemetry/seeded").delete());
  await assertFails(db(null).doc("telemetry/seeded").get());
});
await check("a report has to move the sender's own last-report time in the same write", async () => {
  await assertFails(db("rep10").doc("telemetry/alone").set(report("rep10"))); // no batch partner
  const f = db("rep10"), b = f.batch();
  b.set(f.doc("telemetry/other"), report("rep10")); b.set(f.doc("telemetry_state/someone-else"), { last: FV.serverTimestamp() });
  await assertFails(b.commit()); // moving a stranger's time doesn't count
  await assertFails(sendReport("rep10", {}, { last: TS.fromMillis(now()) })); // and it has to be the server's time
});
await check("one report a minute per person", async () => {
  await assertSucceeds(sendReport("rate1"));
  await assertFails(sendReport("rate1")); // straight away again
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/rate2").set({ last: TS.fromMillis(now() - 30000) }); });
  await assertFails(sendReport("rate2")); // 30 seconds ago
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/rate3").set({ last: TS.fromMillis(now() - 120000) }); });
  await assertSucceeds(sendReport("rate3")); // two minutes ago
});
await check("the last-report record is private and holds only a server time", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/priv1").set({ last: TS.fromMillis(now() - DAY) }); });
  await assertFails(db("priv1").doc("telemetry_state/priv1").get());
  await assertFails(db("priv1").doc("telemetry_state/priv1").delete());
  await assertFails(db("stranger").doc("telemetry_state/priv1").set({ last: FV.serverTimestamp() }));
  await assertFails(db("priv1").doc("telemetry_state/priv1").set({ last: FV.serverTimestamp(), extra: 1 }));
  await assertFails(db("priv1").doc("telemetry_state/priv1").set({ last: TS.fromMillis(now()) }));
  await assertSucceeds(db("priv1").doc("telemetry_state/priv1").set({ last: FV.serverTimestamp() }));
  await assertFails(db("priv1").doc("telemetry_state/priv1").set({ last: FV.serverTimestamp() })); // and not more than once a minute
});

console.log("profile photos, reports and blocking");
await check("a member can save their own JPEG profile picture, and nothing else in that field", async () => {
  await seed();
  const jpeg = "data:image/jpeg;base64," + "A".repeat(20000);
  await assertSucceeds(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: jpeg })));
  await assertFails(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: "data:image/png;base64,AAAA" })));
  await assertFails(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: "https://example.com/x.jpg" })));
  await assertFails(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: "data:image/jpeg;base64," + "A".repeat(41000) })));
  await assertFails(db("alice").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: 5 })));
  await assertFails(db("bob").doc(`parties/${CODE}/members/alice`).set(member("Alice", { avatarPhoto: jpeg }))); // not someone else's
});
const rpt = (by, extra = {}) => ({ by, party: CODE, kind: "post", target: "e_alice", author: "alice", reason: "spam", ts: now(), ...extra });
await check("anyone signed in can file a report as themselves; nobody can read, change or delete one", async () => {
  await seed();
  await assertSucceeds(db("bob").doc("reports/r1").set(rpt("bob", { note: "looks fake", excerpt: "hi" })));
  await assertFails(db("bob").doc("reports/r2").set(rpt("alice"))); // can't file as someone else
  await assertFails(db(null).doc("reports/r3").set(rpt("bob")));
  await assertFails(db("bob").doc("reports/r1").get());
  await assertFails(db("owner").doc("reports/r1").get());
  await assertFails(db("bob").doc("reports/r1").set(rpt("bob", { reason: "spam" })));
  await assertFails(db("bob").doc("reports/r1").delete());
});
await check("a report must have the right shape and size", async () => {
  await seed();
  await assertFails(db("bob").doc("reports/r4").set(rpt("bob", { reason: "because" })));
  await assertFails(db("bob").doc("reports/r5").set(rpt("bob", { kind: "party" })));
  await assertFails(db("bob").doc("reports/r6").set(rpt("bob", { note: "x".repeat(201) })));
  await assertFails(db("bob").doc("reports/r7").set(rpt("bob", { extra: 1 })));
  await assertFails(db("bob").doc("reports/r8").set(rpt("bob", { party: "ABC" })));
  await assertFails(db("bob").doc("reports/r9").set(rpt("bob", { target: "a/b" })));
  await assertSucceeds(db("bob").doc("reports/r10").set(rpt("bob", { kind: "member", target: "alice" })));
});
await check("a blocked list is private to its owner and holds at most 200 people", async () => {
  await seed();
  await assertSucceeds(db("bob").doc("blocks/bob").set({ ids: ["alice"] }));
  await assertSucceeds(db("bob").doc("blocks/bob").get());
  await assertFails(db("alice").doc("blocks/bob").get());
  await assertFails(db("alice").doc("blocks/bob").set({ ids: [] }));
  await assertFails(db("bob").doc("blocks/bob").set({ ids: Array.from({ length: 201 }, (_, i) => "u" + i) }));
  await assertFails(db("bob").doc("blocks/bob").set({ ids: ["alice"], extra: 1 }));
  await assertFails(db("bob").doc("blocks/bob").set({ ids: "alice" }));
  await assertFails(db(null).doc("blocks/bob").get());
});

console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
