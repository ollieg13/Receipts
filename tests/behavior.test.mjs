// How far people get and what they do: the numbers behind the dashboard's behaviour panels, from made-up usage reports.
import { behavior, journey, STAGES } from "../scripts/behavior.mjs";
import { buildDashboard } from "../scripts/dashboard.mjs";
import { analyze } from "../scripts/admin-lib.mjs";

let passed = 0, failed = 0;
function check(name, fn) { try { fn(); passed++; console.log("  ok   " + name); } catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message || e).split("\n")[0]); } }
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); };
const assert = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };

const H = 3600000, D = 24 * H;
const T0 = new Date(2026, 10, 2, 9, 0, 0).getTime(); // a Monday morning
const NOW = T0 + 6 * D;
let seq = 0;
const E = (uid, sid, t, k, d = {}) => ({ t, k, d, uid, sid, v: "b1", p: "ABCDE", at: t, skew: 0, _n: seq++ });
// Ann: signs up, makes a party, posts on two days, reacts, votes, invites; comes back the next day
// Ben: opens the app once and looks at one screen
// Cy: signs up, joins a party, opens the post sheet, never posts
const events = [
  E("ann", "s1", T0, "session", { pwa: 1 }), E("ann", "s1", T0 + 1000, "view", { v: "onboard:basics", i: 1 }), E("ann", "s1", T0 + 20000, "signup", { how: "password" }),
  E("ann", "s1", T0 + 30000, "view", { v: "home", f: "onboard:basics", ms: 29000, sc: 0, i: 2 }), E("ann", "s1", T0 + 31000, "party_new", { mode: "personal" }),
  E("ann", "s1", T0 + 60000, "act", { a: "tab", v: "home", n: 1 }), E("ann", "s1", T0 + 61000, "view", { v: "sheet:log", f: "home", ms: 30000, sc: 40, i: 3 }),
  E("ann", "s1", T0 + 90000, "post", { pts: 10, media: "photo", note: true }), E("ann", "s1", T0 + 95000, "act", { a: "react", v: "home", n: 2 }),
  E("ann", "s1", T0 + 99000, "view", { v: "vote", f: "home", ms: 38000, sc: 80, i: 4 }), E("ann", "s1", T0 + 100000, "act", { a: "submit-ballot", v: "vote", n: 3 }),
  E("ann", "s1", T0 + 110000, "invite_send", { via: "text", n: 2 }), E("ann", "s1", T0 + 120000, "hide", { dur: 119, v: "vote", views: 4, acts: 3, sc: 20 }),
  E("ann", "s2", T0 + D + H, "session", {}), E("ann", "s2", T0 + D + H + 500, "view", { v: "home", i: 1 }), E("ann", "s2", T0 + D + H + 9000, "post", { pts: 5, media: "video", note: false }),
  E("ben", "s3", T0 + 2 * D, "session", {}), E("ben", "s3", T0 + 2 * D + 100, "view", { v: "home", i: 1 }),
  E("cy", "s4", T0 + 3 * D, "session", {}), E("cy", "s4", T0 + 3 * D + 100, "signup", {}), E("cy", "s4", T0 + 3 * D + 200, "party_join", { via: "invite" }),
  E("cy", "s4", T0 + 3 * D + 300, "view", { v: "home", i: 1 }), E("cy", "s4", T0 + 3 * D + 4000, "view", { v: "sheet:log", f: "home", ms: 3700, sc: 10, i: 2 }),
  E("cy", "s4", T0 + 3 * D + 6000, "view", { v: "standings:board", f: "sheet:log", ms: 2000, sc: 0, i: 3 }),
];
const b = behavior(events, { now: NOW, users: [{ uid: "ann", created: T0 - 2000 }] });

check("each step of the way counts the people who reached it", () => {
  const by = Object.fromEntries(b.stages.map((s) => [s.label, s.people]));
  eq(by["Opened the app"], 3); eq(by["Signed up"], 2); eq(by["In a party"], 2);
  eq(by["Opened the post sheet"], 2); eq(by["Made a first post"], 1); eq(by["Posted a second time"], 1);
  eq(by["Posted on two different days"], 1); eq(by["Reacted or commented"], 1); eq(by["Voted on a penalty"], 1); eq(by["Invited someone"], 1);
  eq(b.stages.length, STAGES.length);
  eq(Math.round(b.stages[1].ofFirst * 100), 67);
  eq(Math.round(b.stages[4].ofPrev * 100), 50);
});
check("everyone is placed at the furthest step they reached", () => {
  eq(Object.fromEntries(b.furthest), { "Invited someone": 1, "Opened the app": 1, "Opened the post sheet": 1 });
});
check("visits are measured by how many different screens they touched, and sheets don't count as screens", () => {
  eq(b.sessions, 4);
  eq(b.depth.map((d) => d.sessions), [2, 2, 0, 0]); // Ann s2 and Ben: 1 screen; Cy: 2 (the sheet is not a screen); Ann s1: 3
  eq(b.bounced, 2);
});
check("where visits start and end, and the paths between screens", () => {
  eq(Object.fromEntries(b.entries), { home: 3, "onboard:basics": 1 });
  eq(Object.fromEntries(b.exits), { home: 2, vote: 1, "standings:board": 1 });
  eq(Object.fromEntries(b.transitions), { "onboard:basics → home": 1, "home → vote": 1, "home → standings:board": 1 });
});
check("time and scrolling are credited to the screen that was left", () => {
  const home = b.screens.find((s) => s.v === "home");
  eq([home.visits, home.medianMs, Math.round(home.avgScroll)], [3, 30000, 43]);
  assert(b.screens.some((s) => s.v === "onboard:basics" && s.medianMs === 29000));
});
check("what share of active people used each button", () => {
  const react = b.adoption.find((x) => x.a === "react");
  eq([react.people, Math.round(react.share * 100)], [1, 33]);
});
check("coming back: the next day, within a week, the days people were active, and how long a first post took", () => {
  eq([b.backNextDay, b.eligibleNextDay], [1, 3]);
  eq([b.backInWeek, b.eligibleWeek], [0, 0]); // nobody has been around a full week yet
  eq(b.spread.map((x) => x.people), [2, 1, 0, 0]);
  eq(b.medianToFirstPost, 90000 + 2000); // from the account being made (2s before the first event) to the first post
  eq(b.peopleWhoPosted, 1);
});
check("with no reports yet nothing breaks", () => {
  const e = behavior([], { now: NOW });
  eq([e.sessions, e.people, e.stages[0].people, e.avgScreens], [0, 0, 0, null]);
});
check("one person's visits come out as a readable timeline", () => {
  const j = journey(events, "ann");
  eq(j.length, 2);
  const text = j[0].steps.map((s) => s.text);
  assert(text[0] === "opened the app (installed)" && text.includes("pressed react on home") && text.includes("posted a photo for 10 points with a caption") && text.includes("invited 2 by text"), JSON.stringify(text));
  assert(text.some((t) => /left home after 38s, scrolled 80%/.test(t)), JSON.stringify(text));
  assert(text.at(-1).startsWith("left the app after 119s"), text.at(-1));
  eq(j[0].steps[1].after, 1000);
  eq(journey(events, "nobody"), []);
});
check("the dashboard draws with and without behaviour data, and what people typed can't become markup", () => {
  const parties = [{ code: "ABCDE", name: "<b>Crew</b>", ownerId: "ann", demo: false, deleted: false, createdAt: T0, members: [{ _id: "ann", name: "<img src=x onerror=1>" }], entries: [{ memberId: "ann", ts: T0 + 90000, weekKey: "2026-W45" }] }];
  const a = analyze({ events, users: [], parties, since: T0 - D, now: NOW });
  const full = buildDashboard({ a, parties, users: [], days: 30, project: "p", now: NOW, b, reports: [{}] });
  assert(full.includes("How far people get") && full.includes("Where each person stopped") && full.includes("Common paths") && full.includes("1 report"), "sections present");
  assert(!full.includes("<img src=x") && !full.includes("<b>Crew</b>"), "escaped");
  const bare = buildDashboard({ a: analyze({ events: [], users: [], parties: [], since: T0, now: NOW }), parties: [], users: [], days: 30, project: "p", now: NOW, b: behavior([], { now: NOW }) });
  assert(bare.includes("Fills in once people use a build"), "empty state");
  assert(!/undefined|NaN/.test(full) && !/undefined|NaN/.test(bare), "no undefined or NaN in the page: " + (full.match(/.{20}(undefined|NaN).{20}/) || bare.match(/.{20}(undefined|NaN).{20}/) || [""])[0]);
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
