// Run with: npm run test:rules   (starts the Firestore emulator, runs this, shuts it down)
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { readFileSync } from "node:fs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message || e).split("\n")[0]); }
}

const db = (uid) => (uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore());
const CODE = "ABCDE";

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore();
    await f.doc(`parties/${CODE}`).set({ name: "Test Team", code: CODE, ownerId: "owner" });
    await f.doc(`parties/${CODE}/members/owner`).set({ name: "Owner" });
    await f.doc(`parties/${CODE}/members/alice`).set({ name: "Alice" });
    await f.doc(`parties/${CODE}/members/bob`).set({ name: "Bob" });
    await f.doc(`parties/${CODE}/log/e_alice`).set({ memberId: "alice", points: 10, ts: 1 });
    await f.doc(`parties/${CODE}/log/e_bob`).set({ memberId: "bob", points: 5, ts: 2 });
    await f.doc(`parties/OTHER`).set({ name: "Other", code: "OTHER", ownerId: "zed" });
    await f.doc(`parties/OTHER/members/zed`).set({ name: "Zed" });
    await f.doc(`parties/OTHER/log/z1`).set({ memberId: "zed", points: 1, ts: 1 });
  });
}

console.log("parties");
await seed();
await check("signed-out users can't read a party", () => assertFails(db(null).doc(`parties/${CODE}`).get()));
await check("signed-in users can look a party up by code (to join)", () => assertSucceeds(db("stranger").doc(`parties/${CODE}`).get()));
await check("nobody can list/search parties", () => assertFails(db("stranger").collection("parties").get()));
await check("anyone can create a party they own", () => assertSucceeds(db("newbie").doc("parties/NEWPT").set({ name: "Mine", code: "NEWPT", ownerId: "newbie" })));
await check("can't create a party owned by someone else", () => assertFails(db("newbie").doc("parties/NEWP2").set({ name: "Hijack", code: "NEWP2", ownerId: "owner" })));
await check("member can update the party", () => assertSucceeds(db("alice").doc(`parties/${CODE}`).update({ punishmentPool: ["x"] })));
await check("member can't change the owner", () => assertFails(db("alice").doc(`parties/${CODE}`).update({ ownerId: "alice" })));
await check("non-member can't update a party", () => assertFails(db("stranger").doc(`parties/${CODE}`).update({ name: "pwned" })));
await check("non-owner can't delete a party", () => assertFails(db("alice").doc(`parties/${CODE}`).delete()));

console.log("joining + members");
await seed();
await check("a stranger can join (create their own member doc)", () => assertSucceeds(db("stranger").doc(`parties/${CODE}/members/stranger`).set({ name: "Sam", joinedAt: 1 })));
await check("can't join as someone else", () => assertFails(db("stranger").doc(`parties/${CODE}/members/alice`).set({ name: "Fake Alice" })));
await check("can't join a party that doesn't exist", () => assertFails(db("stranger").doc(`parties/NOPE1/members/stranger`).set({ name: "Sam" })));
await check("members can read the roster", () => assertSucceeds(db("alice").collection(`parties/${CODE}/members`).get()));
await check("non-members can't read the roster", () => assertFails(db("outsider").collection(`parties/${CODE}/members`).get()));
await check("members edit their own profile", () => assertSucceeds(db("alice").doc(`parties/${CODE}/members/alice`).set({ name: "Alice B", bio: "hi" })));
await check("members can't edit a teammate's profile", () => assertFails(db("alice").doc(`parties/${CODE}/members/bob`).set({ name: "Bob (hacked)" })));
await check("a teammate can apply a handicap", () => assertSucceeds(db("alice").doc(`parties/${CODE}/members/bob`).update({ handicap: { byId: "alice", until: 9 } })));
await check("…but not rename them while doing it", () => assertFails(db("alice").doc(`parties/${CODE}/members/bob`).update({ handicap: { until: 9 }, name: "Nope" })));

console.log("posts");
await seed();
await check("members read the feed", () => assertSucceeds(db("alice").collection(`parties/${CODE}/log`).orderBy("ts", "desc").get()));
await check("outsiders can't read the feed", () => assertFails(db("stranger").collection(`parties/${CODE}/log`).get()));
await check("members can't read another party's feed", () => assertFails(db("alice").collection(`parties/OTHER/log`).get()));
await check("a member can post as themselves", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/n1`).set({ memberId: "alice", points: 5, ts: 3 })));
await check("a member can't post as someone else", () => assertFails(db("alice").doc(`parties/${CODE}/log/n2`).set({ memberId: "bob", points: 99, ts: 3 })));
await check("outsiders can't post", () => assertFails(db("stranger").doc(`parties/${CODE}/log/n3`).set({ memberId: "stranger", points: 1, ts: 3 })));
await check("posts can't be edited", () => assertFails(db("alice").doc(`parties/${CODE}/log/e_alice`).update({ points: 9999 })));
await check("you can delete your own post", () => assertSucceeds(db("alice").doc(`parties/${CODE}/log/e_alice`).delete()));
await check("you can't delete someone else's post", () => assertFails(db("alice").doc(`parties/${CODE}/log/e_bob`).delete()));
await check("the owner can delete any post", () => assertSucceeds(db("owner").doc(`parties/${CODE}/log/e_bob`).delete()));

console.log("voiding, reactions, comments, shop, seasons");
await seed();
await check("only the owner can void a post", () => assertSucceeds(db("owner").doc(`parties/${CODE}/flags/e_bob`).set({ voters: { owner: 1 } })));
await check("a normal member can't void", () => assertFails(db("alice").doc(`parties/${CODE}/flags/e_bob`).set({ voters: { alice: 1 } })));
await check("members react + comment", async () => {
  await assertSucceeds(db("alice").doc(`parties/${CODE}/reactions/e_bob`).set({ "❤️": { alice: 1 } }));
  await assertSucceeds(db("alice").doc(`parties/${CODE}/comments/e_bob`).set({ items: [{ id: "c", authorId: "alice", text: "hi", ts: 1 }] }));
});
await check("outsiders can't react or comment", async () => {
  await assertFails(db("stranger").doc(`parties/${CODE}/reactions/e_bob`).set({ "❤️": { stranger: 1 } }));
  await assertFails(db("stranger").doc(`parties/${CODE}/comments/e_bob`).set({ items: [] }));
});
await check("members record their own purchases", () => assertSucceeds(db("alice").doc(`parties/${CODE}/purchases/p1`).set({ memberId: "alice", kind: "frames", item: "gold", cost: 140, ts: 1 })));
await check("…but not on behalf of someone else", () => assertFails(db("alice").doc(`parties/${CODE}/purchases/p2`).set({ memberId: "bob", kind: "frames", item: "gold", cost: 140, ts: 1 })));
await check("only the owner archives a season", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}/seasons/s1`).set({ number: 1 }));
  await assertFails(db("alice").doc(`parties/${CODE}/seasons/s2`).set({ number: 2 }));
});
await check("members vote on punishments", () => assertSucceeds(db("alice").doc(`parties/${CODE}/punishments/2026-W42`).set({ phase: "nominate" })));
await check("outsiders can't touch punishments", () => assertFails(db("stranger").doc(`parties/${CODE}/punishments/2026-W42`).set({ phase: "final" })));

console.log("demo tooling (owner only)");
await seed();
await check("the owner can add a fake demo_ teammate and their posts", async () => {
  await assertSucceeds(db("owner").doc(`parties/${CODE}/members/demo_maya`).set({ name: "Maya" }));
  await assertSucceeds(db("owner").doc(`parties/${CODE}/log/d1`).set({ memberId: "demo_maya", points: 10, ts: 5 }));
  await assertSucceeds(db("owner").doc(`parties/${CODE}/purchases/dp1`).set({ memberId: "demo_maya", kind: "frames", item: "slate", cost: 28, ts: 1 }));
});
await check("a normal member can't create demo_ teammates", () => assertFails(db("alice").doc(`parties/${CODE}/members/demo_x`).set({ name: "X" })));
await check("even the owner can't create a member doc for a real user id", () => assertFails(db("owner").doc(`parties/${CODE}/members/some-real-uid`).set({ name: "Impersonated" })));

console.log("my parties list");
await seed();
await check("you can read/write your own list", async () => {
  await assertSucceeds(db("alice").doc("users/alice/parties/ABCDE").set({ code: "ABCDE", name: "Test Team" }));
  await assertSucceeds(db("alice").collection("users/alice/parties").get());
});
await check("you can't read or write someone else's list", async () => {
  await assertFails(db("bob").collection("users/alice/parties").get());
  await assertFails(db("bob").doc("users/alice/parties/EVIL1").set({ code: "EVIL1" }));
});

console.log("deleting a whole party (the app's order: content first, members last)");
await seed();
await check("the owner can tear a party down", async () => {
  const o = db("owner");
  for (const sub of ["log"]) {
    const snap = await assertSucceeds(o.collection(`parties/${CODE}/${sub}`).get());
    for (const d of snap.docs) await assertSucceeds(o.doc(`parties/${CODE}/${sub}/${d.id}`).delete());
  }
  const mem = await assertSucceeds(o.collection(`parties/${CODE}/members`).get());
  for (const d of mem.docs) await assertSucceeds(o.doc(`parties/${CODE}/members/${d.id}`).delete());
  await assertSucceeds(o.doc(`parties/${CODE}`).delete());
});

console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
