import fs from "node:fs";
// The game's rules and the helpers behind the screens, checked without a database.
// Run with: node tests/logic.test.mjs   (also part of npm test)
process.env.TZ = "America/Los_Angeles"; // a zone with daylight-saving changes, to catch day-counting mistakes
import { createClient, markupProblems } from "./harness.mjs";

let passed = 0, failed = 0;
// Checks run one after another at the end of the file, so a check can be async (await a share sheet, a picture) and still be
// waited for and counted; headings are queued with them so the output stays in order.
const queue = [];
function check(name, fn) { queue.push({ name, fn }); }
function heading(text) { queue.push({ heading: text }); }
async function runChecks() {
  const keepAlive = setInterval(() => {}, 1 << 30); // the app's own timers don't hold Node open, and a check may be waiting on one
  for (const q of queue) {
    if (q.heading) { console.log(q.heading); continue; }
    try { await q.fn(); passed++; console.log("  ok   " + q.name); }
    catch (e) { failed++; console.log("  FAIL " + q.name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
  }
  clearInterval(keepAlive);
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

let clock = Date.UTC(2026, 9, 26, 19, 0, 0); // Mon 26 Oct 2026, noon in Los Angeles (week 44)
const c = createClient({ uid: "me", fs: null, now: () => clock });
const ev = (code) => c.ev(code);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime(); // local time

heading("weeks");
check("ISO week numbers, including the awkward ends of the year", () => {
  const wk = (y, m, d) => ev(`isoWeekKey(new Date(${y}, ${m - 1}, ${d}, 12))`);
  eq(wk(2026, 1, 1), "2026-W01");
  eq(wk(2025, 12, 29), "2026-W01");
  eq(wk(2027, 1, 1), "2026-W53");
  eq(wk(2027, 1, 3), "2026-W53");
  eq(wk(2027, 1, 4), "2027-W01");
  eq(wk(2024, 12, 30), "2025-W01");
  eq(wk(2020, 12, 31), "2020-W53");
  eq(wk(2026, 10, 25), "2026-W43"); // a Sunday ends the week
  eq(wk(2026, 10, 26), "2026-W44"); // and Monday starts the next
});
check("week labels show the Monday that week starts on", () => {
  const lab = (k) => ev(`weekLabel(${JSON.stringify(k)})`);
  assert(/Oct/.test(lab("2026-W43")) && /19/.test(lab("2026-W43")), lab("2026-W43"));
  assert(/Jan/.test(lab("2027-W01")) && /\b4\b/.test(lab("2027-W01")), "2027-W01 starts Jan 4: " + lab("2027-W01"));
  assert(/Dec/.test(lab("2026-W01")) && /29/.test(lab("2026-W01")), "2026-W01 starts Dec 29: " + lab("2026-W01"));
  assert(/Dec/.test(lab("2026-W53")) && /28/.test(lab("2026-W53")), "2026-W53 starts Dec 28: " + lab("2026-W53"));
  eq(lab("overall"), "All time");
  eq(lab("2026-W44"), "This week");
});
check("an app left open over Monday starts the new week", () => {
  clock = at(2026, 10, 25, 23); // Sunday evening
  ev("THIS_WEEK = isoWeekKey(new Date()); S.periodSel = THIS_WEEK");
  eq(ev("THIS_WEEK"), "2026-W43");
  clock = at(2026, 10, 26, 0) + 5 * 60000; // five minutes past midnight
  ev("checkWeekRollover()");
  eq(ev("THIS_WEEK"), "2026-W44");
  eq(ev("S.periodSel"), "2026-W44");
  clock = Date.UTC(2026, 9, 26, 19);
});
check("the countdown to the end of the week", () => {
  clock = at(2026, 10, 25, 12); // Sunday noon: 12 hours to go
  eq(ev("clockText()"), "12h 0m");
  clock = at(2026, 10, 26, 12); // Monday noon: 6 days 12 hours
  eq(ev("clockText()"), "6d 13h"); // one of those days is 25 hours long: the clocks go back on Sunday
  clock = Date.UTC(2026, 9, 26, 19);
});

heading("scores, ranks and last place");
const members = { a: { name: "Ann" }, b: { name: "Bea" }, c: { name: "Cal" }, d: { name: "Dee" } };
function setup(entries, extra = {}) {
  ev(`S.modal = null; S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(members)};
      S.log = ${JSON.stringify(entries.map((e, i) => ({ id: "e" + i, memberId: e[0], points: e[1], weekKey: e[2] || "2026-W44", ts: e[3] || clock - i * 1000, category: e[4] || "Study", photo: "data:image/jpeg;base64,AA", taskId: "t", taskName: "x" })))};
      S.flags = ${JSON.stringify(extra.flags || {})}; S.punishments = ${JSON.stringify(extra.punishments || {})}; S.reactions = {}; S.comments = {}; S.seasons = {}; _memo = {}; _runCache = null; _questCache = {};`);
}
check("ties share a rank and the next rank is skipped", () => {
  setup([["a", 30], ["b", 20], ["c", 20], ["d", 5]]);
  eq(ev(`ranked(THIS_WEEK).map((r) => r.id + r.rank).join(" ")`), "a1 b2 c2 d4");
});
check("voided posts don't count", () => {
  setup([["a", 30], ["b", 20]], { flags: { e0: { a: 1 } } });
  eq(ev(`scoreFor("a", THIS_WEEK)`), 0);
  eq(ev(`ranked(THIS_WEEK)[0].id`), "b");
});
check("last place is the lowest scorer, and a tie for last is settled the same way every time", () => {
  setup([["a", 30], ["b", 20], ["c", 5], ["d", 5]]);
  const first = ev(`lowScorer(THIS_WEEK).id`);
  assert(["c", "d"].includes(first));
  for (let i = 0; i < 5; i++) eq(ev(`lowScorer(THIS_WEEK).id`), first);
  eq(ev(`lowScorer(THIS_WEEK).drawn`), true);
  setup([["a", 30], ["b", 20], ["c", 10], ["d", 5]]);
  eq(ev(`lowScorer(THIS_WEEK).id`), "d");
  setup([]);
  eq(ev(`lowScorer(THIS_WEEK)`), null);
});
check("a member who hasn't posted is in last place once anyone has points", () => {
  setup([["a", 30]]);
  assert(["b", "c", "d"].includes(ev(`lowScorer(THIS_WEEK).id`)));
});
check("when everyone is tied, nobody is called last place", () => {
  const two = `S.members = { a: { name: "Ann" }, b: { name: "Bea" } }; _memo = {}`;
  setup([["a", 10], ["b", 10]]); ev(two);
  eq(ev(`lowScorer(THIS_WEEK).all`), true);
  const board = ev(`leaderboardPanel(THIS_WEEK)`);
  assert(!board.includes("Last place") && !board.includes("pen-line") && !board.includes("is tied for last"), "a level board has no last place or penalty line");
  assert(board.includes("Everyone is tied at <b>10 pts</b> this week") && board.includes("drawn at random"), "the banner says everyone is level");
  const card = ev(`boardCard()`);
  assert(card.includes("Tied for first with <b>Bea</b>") && !card.includes("bc-line hot"), "Home reads as a tie for first, not a warning");
  ev(`S.pid = "b"; _memo = {}`);
  assert(!ev(`boardCard()`).includes("bc-line hot"), "the person the draw picked isn't warned either");
  const pen = ev(`voteBox(THIS_WEEK)`);
  assert(pen.includes("Picked at random") && pen.includes("everyone is tied at 10 pts") && !pen.includes("Last place"), "the penalty tab says it is a draw among equals");
  // a tie for last among others is still a last place, and a plain last place is unchanged
  setup([["a", 30], ["b", 20], ["c", 5], ["d", 5]]);
  eq(ev(`lowScorer(THIS_WEEK).all`), false);
  const part = ev(`leaderboardPanel(THIS_WEEK)`);
  assert(part.includes("pen-line") && part.includes("is tied for last"), "a tie for last keeps its penalty line");
  eq(part.split('class="zone-t"').length - 1, 2); // both people tied for last are marked
  setup([["a", 30], ["b", 20], ["c", 10], ["d", 5]]);
  eq(ev(`lowScorer(THIS_WEEK).all`), false);
  assert(ev(`leaderboardPanel(THIS_WEEK)`).includes("Dee</") && ev(`leaderboardPanel(THIS_WEEK)`).includes("is last"), "a plain last place is still shown");
});
check("weeks won only counts finished weeks", () => {
  setup([["a", 30, "2026-W43"], ["b", 20, "2026-W43"], ["b", 10, "2026-W44"]]);
  eq(ev(`weeksWon("a")`), 1);
  eq(ev(`weeksWon("b")`), 0);
});
check("rank movement compares with 24 hours ago", () => {
  setup([["a", 30, "2026-W44", clock - 3 * 86400000], ["b", 20, "2026-W44", clock - 2 * 86400000], ["b", 20, "2026-W44", clock - 1000]]);
  const moves = ev(`rankMoves(THIS_WEEK)`);
  eq(moves.b, 1); eq(moves.a, -1);
});

heading("streaks");
check("a streak counts consecutive days, today or yesterday", () => {
  clock = at(2026, 10, 26, 15);
  setup([["a", 5, "2026-W44", at(2026, 10, 26, 9)], ["a", 5, "2026-W43", at(2026, 10, 25, 9)], ["a", 5, "2026-W43", at(2026, 10, 24, 9)], ["a", 5, "2026-W43", at(2026, 10, 22, 9)]]);
  eq(ev(`streakFor("a")`), 3);
  setup([["a", 5, "2026-W43", at(2026, 10, 25, 9)], ["a", 5, "2026-W43", at(2026, 10, 24, 9)]]); // not yet today, still alive
  eq(ev(`streakFor("a")`), 2);
  setup([["a", 5, "2026-W43", at(2026, 10, 23, 9)]]); // missed yesterday
  eq(ev(`streakFor("a")`), 0);
});
check("streaks run through a daylight-saving change", () => {
  clock = at(2026, 11, 4, 15);
  const days = [4, 3, 2, 1].map((d) => ["a", 5, "2026-W44", at(2026, 11, d, 9)]).concat([[ "a", 5, "2026-W43", at(2026, 10, 31, 9) ]]);
  setup(days); // clocks go back on 1 November
  eq(ev(`streakFor("a")`), 5);
  clock = at(2026, 3, 11, 15);
  setup([11, 10, 9, 8, 7].map((d) => ["a", 5, "2026-W10", at(2026, 3, d, 9)])); // clocks go forward on 8 March
  eq(ev(`streakFor("a")`), 5);
});
check("the longest streak of a season is counted by calendar days, across a daylight-saving change", () => {
  clock = at(2026, 11, 10, 15);
  setup([29, 30, 31].map((d) => ["a", 5, "2026-W44", at(2026, 10, d, 9)]).concat([1, 2, 3, 4].map((d) => ["a", 5, "2026-W44", at(2026, 11, d, 9)])).concat([[ "a", 5, "2026-W45", at(2026, 11, 7, 9) ]]));
  eq(ev(`longestStreakInSeason("a", ${at(2026, 10, 25, 0)}, ${at(2026, 11, 9, 23)})`), 7);
  setup([[ "a", 5, "2026-W44", at(2026, 10, 30, 9) ], [ "a", 5, "2026-W44", at(2026, 11, 2, 9) ]]);
  eq(ev(`longestStreakInSeason("a", ${at(2026, 10, 25, 0)}, ${at(2026, 11, 9, 23)})`), 1);
});

heading("limits on how often a task can be posted");
check("per day, per week and cooldown limits", () => {
  clock = at(2026, 10, 28, 15); // Wednesday
  const task = (freq) => ({ id: "t", name: "x", points: 5, cat: "c", freq });
  const logAt = (ts, wk = "2026-W44") => [["a", 5, wk, ts]];
  setup(logAt(at(2026, 10, 28, 9)).map((e) => e)); ev(`S.log.forEach((e) => (e.taskId = "t"))`);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 2 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "week", limit: 1 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "cooldown", hours: 24 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "cooldown", hours: 3 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task(null))})`), false);
  eq(ev(`freqCapReached("b", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  setup(logAt(at(2026, 10, 27, 9))); ev(`S.log.forEach((e) => (e.taskId = "t"))`); // yesterday
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "week", limit: 1 }))})`), true);
  setup([["a", 5, "2026-W44", at(2026, 10, 28, 9)]]); ev(`S.log.forEach((e) => (e.taskId = "t")); S.flags = { e0: { a: 1 } }`); // voided
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  clock = Date.UTC(2026, 9, 26, 19);
});

heading("the penalty vote");
check("nominations are grouped by what they say, ignoring case and spacing", () => {
  const v = { nominations: { a: { text: "Do the dishes" }, b: { text: "  do  THE dishes " }, c: { text: "Plan a hike" } } };
  setup([]);
  const opts = ev(`voteOptions(${JSON.stringify(v)})`);
  eq(opts.length, 2);
  eq(opts.find((o) => /dishes/i.test(o.text)).by.sort(), ["a", "b"]);
});
check("voting needs two different nominations and at least half the party", () => {
  setup([]);
  const can = (n) => ev(`canStartVoting(${JSON.stringify({ nominations: n })})`);
  eq(can({ a: { text: "x" } }), false);
  eq(can({ a: { text: "x" }, b: { text: "x" } }), false);
  eq(can({ a: { text: "x" }, b: { text: "y" } }), true);
});
check("the tally counts every approval, and unknown options are ignored", () => {
  setup([]);
  const v = { options: [{ key: "o0", text: "a", by: [] }, { key: "o1", text: "b", by: [] }], ballots: { a: ["o0"], b: ["o0", "o1"], c: ["o9"] } };
  eq(ev(`voteTally(${JSON.stringify(v)}).counts`), { o0: 2, o1: 1 });
});

heading("the built-in task suggestions");
const themes = {
  "a book club that wants to read more and discuss what we read": /read/i,
  "ultimate frisbee team preparing for a tournament": /throw|practice|run|scrimmage|sprint/i,
  "roommates keeping our apartment clean": /clean|dish|vacuum|trash|laundry|wipe|mop/i,
  "study group for the SAT and homework": /study|practice|homework|review|notes|test/i,
  "friends who want to get in shape and eat healthier": /run|workout|walk|meal|gym|stretch|vegetable|water/i,
  "we play chess every week": /chess|puzzle|game|opening|endgame/i,
  "band rehearsals and learning new songs": /practice|song|rehears|scale|play|instrument/i,
};
for (const [theme, expected] of Object.entries(themes)) {
  check(`suggestions for "${theme.slice(0, 40)}" fit the group and read plainly`, () => {
    for (const count of [5, 12, 30]) {
      const d = ev(`localTaskData(${JSON.stringify(theme)}, ${count})`);
      const tasks = d.categories.flatMap((cat) => cat.tasks.map((t) => ({ ...t, cat: cat.category })));
      assert(tasks.length === count, `asked for ${count}, got ${tasks.length}`);
      assert(d.categories.length >= 2 && d.categories.length <= 8, "categories: " + d.categories.length);
      assert(new Set(tasks.map((t) => t.name.toLowerCase())).size === tasks.length, "duplicate tasks");
      assert(tasks.every((t) => t.name.length > 3 && t.name.length <= 60 && !/[!?]|\{s\}/.test(t.name)), "odd task name: " + tasks.find((t) => t.name.length > 60 || /[!?]|\{s\}/.test(t.name))?.name);
      assert(tasks.every((t) => t.points >= 1 && t.points <= 50), "points out of range");
    }
    const names = ev(`localTaskData(${JSON.stringify(theme)}, 15)`).categories.flatMap((cat) => cat.tasks.map((t) => t.name)).join(" | ");
    assert(expected.test(names), "nothing about the group's topic in: " + names);
  });
}
check("odd descriptions still give a full, sensible list", () => {
  for (const theme of ["", "   ", "asdfghjkl", "🙂🙂🙂", "x".repeat(300), "la clase de español", "<script>alert(1)</script>"]) {
    const d = ev(`localTaskData(${JSON.stringify(theme)}, 15)`);
    const n = d.categories.reduce((s, cat) => s + cat.tasks.length, 0);
    assert(n === 15, `"${theme.slice(0, 20)}": got ${n}`);
  }
});

heading("what comes back from the AI");
check("a reply is cleaned up: bad shapes, huge numbers, duplicates and repeats of existing tasks", () => {
  const reply = { categories: [
    { category: "Reading", tasks: [{ name: "Read 20 pages", points: 12, freq: { type: "day", limit: 2 } }, { name: "read 20 pages", points: 12 }, { name: "Existing task", points: 5 }, { name: "Huge", points: 99999 }, { name: "Tiny", points: -4 }, { name: "", points: 5 }, { name: "Odd freq", points: 8, freq: { type: "cooldown", hours: -3 } }] },
    { category: "x".repeat(100), tasks: "nope" }, null, "junk",
  ] };
  const out = ev(`sanitizeGeneratedTasks(${JSON.stringify(reply)}, ["existing task"], 10)`);
  eq(out.map((t) => t.name), ["Read 20 pages", "Huge", "Tiny", "Odd freq"]);
  eq(out.map((t) => t.points), [12, 40, 3, 8]);
  eq(out[0].freq, { type: "day", limit: 2 });
  eq(out[3].freq, null);
  eq(ev(`sanitizeGeneratedTasks(null, [], 10)`), []);
  eq(ev(`sanitizeGeneratedTasks({ categories: "x" }, [], 10)`), []);
});
check("every way the AI can fail has a plain explanation", () => {
  for (const reason of ["unavailable", "not_granted", "rate_limited", "session_expired", "refused", "empty_completion", "invalid_json", "empty", "upstream_error", "something_new"]) {
    const t = ev(`aiErrorCopy(${JSON.stringify(reason)}).text`);
    assert(t && t.length > 15 && !/[—]/.test(t) && !/!/.test(t), reason + ": " + t);
  }
});

heading("nudging the group and sharing results");
const toastText = () => ev(`$("#toast").textContent`);
const goTo = (y, m, d, h = 12) => { clock = at(y, m, d, h); ev("THIS_WEEK = isoWeekKey(new Date()); S.periodSel = THIS_WEEK; _memo = {}; _runCache = null"); };
const nudge = () => ev("nudgeNotice()");
check("the week-ending nudge appears in the last day and a half, once, and comes back next week", () => {
  c.storage.clear();
  setup([["a", 30], ["b", 20]]);
  goTo(2026, 10, 30, 12); // Friday: three days to go
  eq(nudge(), null);
  goTo(2026, 11, 1, 12); // Sunday noon
  const n = nudge();
  assert(n && n.kind === "week" && /12h 0m left/.test(n.text), JSON.stringify(n));
  ev(`S.ready = true; S.loggedOut = false; S.tab = "home"; S.modal = null; render()`);
  assert(c.html.includes('data-act="nudge-go"') && c.html.includes('data-act="nudge-dismiss"'), "the notice should have both buttons");
  return c.click("nudge-dismiss").then(() => {
    eq(nudge(), null);
    assert(!c.html.includes('data-act="nudge-go"'), "dismissed means gone");
    setup([["a", 30], ["b", 20], ["a", 10, "2026-W45"]]);
    goTo(2026, 11, 8, 12); // the next Sunday is a new week
    const again = nudge();
    assert(again && again.kind === "week", "a new week should ask again: " + JSON.stringify(again));
  });
});
check("a finished week's results are offered Monday to Wednesday, only when someone scored", () => {
  c.storage.clear();
  setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"]]);
  goTo(2026, 11, 2, 12); // Monday of week 45
  const n = nudge();
  assert(n && n.kind === "results" && n.period === "2026-W44" && /Week 44 is final/.test(n.text), JSON.stringify(n));
  goTo(2026, 11, 5, 12); // Thursday: too late to bother
  eq(nudge(), null);
  setup([["a", 30, "2026-W40"]]); // nobody scored in week 44
  goTo(2026, 11, 2, 12);
  eq(nudge(), null);
});
check("when the person has already voted, they're offered a reminder with a count of who hasn't", () => {
  c.storage.clear();
  const vote = (extra) => ({ "2026-W44": { phase: "vote", targetId: "d", targetName: "Dee", options: [{ key: "o0", text: "Dishes", by: ["a"] }, { key: "o1", text: "Karaoke", by: ["b"] }], ballots: {}, nominations: {}, round: 1, ...extra } });
  setup([["a", 30], ["b", 20]], { punishments: vote({ ballots: { a: ["o0"] } }) });
  goTo(2026, 10, 28, 12);
  const n = nudge();
  assert(n && n.kind === "vote" && /3 of 4 haven't voted yet/.test(n.text), JSON.stringify(n));
  ev(`S.pid = "b"`); // someone who hasn't voted gets their own notice instead
  assert(!nudge() || nudge().kind !== "vote", "the person who still has to vote isn't nudged to nudge others");
  ev(`S.pid = "a"`);
  setup([["a", 30], ["b", 20]], { punishments: vote({ ballots: { a: ["o0"], b: ["o0"], c: ["o1"], d: ["o0"] } }) });
  assert(!nudge() || nudge().kind !== "vote", "everyone is in");
  setup([["a", 30], ["b", 20]], { punishments: vote({ phase: "nominate", nominations: { a: { text: "x" } }, ballots: {} }) });
  assert(/haven't nominated yet/.test(nudge().text), nudge().text);
});
check("a reminder is asked again when the vote reaches a runoff", () => {
  c.storage.clear();
  const v = (extra) => ({ "2026-W44": { phase: "vote", targetId: "d", targetName: "Dee", options: [{ key: "o0", text: "x", by: ["a"] }], ballots: { a: ["o0"] }, round: 1, ...extra } });
  setup([["a", 30]], { punishments: v({}) });
  goTo(2026, 10, 28, 12);
  const first = nudge();
  ev(`markNudged(${JSON.stringify(first.key)})`);
  eq(nudge(), null);
  setup([["a", 30]], { punishments: v({ runoff: true }) });
  assert(nudge() && nudge().kind === "vote", "the runoff is a new round of voting");
});
check("the messages are short, plain and complete", () => {
  c.storage.clear();
  setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"], ["c", 5, "2026-W44"]], { punishments: { "2026-W44": { phase: "final", targetId: "d", targetName: "Dee", winner: { key: "o0", text: "Do the dishes", count: 3 }, options: [], results: {} } } });
  goTo(2026, 11, 1, 12);
  eq(ev(`nudgeText("week")`), "T, week 44: 12h 0m left. Ann leads with 30 points. Post your tasks before it ends.");
  goTo(2026, 11, 2, 12);
  eq(ev(`nudgeText("results", "2026-W44")`), "T · Week of Oct 26\n1. Ann 30\n2. Bea 20\n3. Cal 5\n4. Dee 0\nLast place: Dee, 0 points. Penalty: Do the dishes");
  setup([["a", 30, "2026-W44"]], { punishments: { "2026-W44": { phase: "vote", targetId: "d", targetName: "Dee", options: [], ballots: { a: ["o0"] }, round: 1 } } });
  goTo(2026, 10, 28, 12); // a vote is only live in the week it belongs to
  eq(ev(`nudgeText("vote")`), "T: voting is open for Dee's penalty and 1 of 4 are in. Cast your vote.");
  setup([["a", 30]]);
  eq(ev(`nudgeText("results", THIS_WEEK).split("\\n")[0]`), "T · This week so far");
  for (const t of [ev(`nudgeText("week")`), ev(`nudgeText("results", "2026-W44")`), ev(`nudgeText("vote")`)])
    assert(!/[!—]|hot seat|stakes|verdict|crew/i.test(t), "tone: " + t);
});
check("text goes to the share sheet on the hosted app, and to the clipboard when that isn't available or fails", async () => {
  ev(`__shared = []; __copied = []; navigator.clipboard = { writeText: async (t) => { __copied.push(t); } }; navigator.share = async (d) => { __shared.push(d); }`);
  eq(await ev(`shareText("T", "hello", "https://x.test/")`), true);
  eq(ev("__shared"), [{ title: "T", text: "hello", url: "https://x.test/" }]);
  eq(ev("__copied"), []);
  ev(`navigator.share = async () => { throw Object.assign(new Error("closed"), { name: "AbortError" }); }`);
  eq(await ev(`shareText("T", "hello", "https://x.test/")`), false); // closing the sheet isn't a failure to fix
  eq(ev("__copied"), []);
  ev(`navigator.share = async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); }`);
  eq(await ev(`shareText("T", "hello", "https://x.test/")`), true);
  eq(ev("__copied"), ["hello\nhttps://x.test/"]);
  assert(/Copied/.test(toastText()), toastText());
  ev(`navigator.share = undefined; __copied = []`);
  eq(await ev(`shareText("T", "hello", "https://x.test/")`), true);
  eq(ev("__copied"), ["hello\nhttps://x.test/"]);
  ev(`navigator.clipboard = { writeText: async () => { throw new Error("blocked"); } }`);
  eq(await ev(`shareText("T", "hello", "https://x.test/")`), false);
  assert(/Couldn't share/.test(toastText()), toastText());
});
check("in the claude.ai version the share sheet isn't used and the link is the party code", async () => {
  const art = createClient({ uid: "me", fs: null, hosted: false, now: () => clock });
  art.ev(`S.party = { code: "ABCDE", name: "T" }; __shared = []; __copied = []; navigator.share = async (d) => { __shared.push(d); }; navigator.clipboard = { writeText: async (t) => { __copied.push(t); } }`);
  eq(art.ev("joinLine()"), "Party code: ABCDE");
  eq(await art.ev(`shareText("T", "hello", joinLine())`), true);
  eq(art.ev("__shared"), []);
  eq(art.ev("__copied"), ["hello\nParty code: ABCDE"]);
  art.stop();
});

/* a canvas that remembers what was drawn on it, plus the few browser classes the picture code uses */
function drawingKit() {
  ev(`__orig = { create: document.createElement };
    __draw = []; __canvases = [];
    document.createElement = (t) => {
      if (t !== "canvas") return __orig.create(t);
      const cv = { width: 0, height: 0, toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" };
      const ctx = new Proxy({}, { get: (o, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 20 }) : (...a) => { __draw.push([String(k), ...a]); }), set: (o, k, v) => { __draw.push(["set:" + String(k), v]); return true; } });
      cv.getContext = () => ctx; __canvases.push(cv); return cv;
    };
    globalThis.File = class { constructor(parts, name, o) { this.parts = parts; this.name = name; this.type = o.type; } };
    globalThis.Path2D = class {};
    globalThis.Image = class { set src(v) { this._s = v; __images = (globalThis.__images || []).concat(v); setTimeout(() => this.onload && this.onload(), 0); } };
    __images = [];`);
}
function dropKit() { ev(`document.createElement = __orig.create; delete globalThis.File; delete globalThis.Path2D; delete globalThis.Image; navigator.canShare = undefined; navigator.share = undefined`); }
const drawn = (kind) => ev(`__draw.filter((d) => d[0] === ${JSON.stringify(kind)})`);
check("the results picture has a row for each person, marks last place, and shows the penalty once there is one", async () => {
  drawingKit();
  try {
    c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
    setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"], ["c", 5, "2026-W44"]], { punishments: { "2026-W44": { phase: "final", targetId: "d", targetName: "Dee", winner: { key: "o0", text: "Do the dishes", count: 3 }, options: [], results: {} } } });
    goTo(2026, 11, 2, 12);
    const card = await ev(`resultsCard("2026-W44")`);
    eq(card.name, "receipts-2026-W44.png");
    assert(card.dataUrl.startsWith("data:image/png;base64,") && card.file && card.file.type === "image/png" && card.file.name === card.name, "a PNG file");
    const words = drawn("fillText").map((d) => d[1]);
    for (const w of ["RECEIPTS", "T", "WEEK OF OCT 26", "Ann", "Bea", "Cal", "Dee", "30", "20", "5", "0", "LAST", "PENALTY FOR DEE", "Do the dishes"]) assert(words.includes(w), "missing " + w + " in " + JSON.stringify(words));
    eq(words.filter((w) => w === "LAST").length, 1);
    eq(ev("__images.length"), 4); // one avatar per row
    assert(ev("__images").every((u) => u.startsWith("data:image/svg+xml") && decodeURIComponent(u).includes('xmlns="http://www.w3.org/2000/svg"')), "avatars are standalone SVG pictures");
    const h = ev("__canvases[0].height"); assert(h >= 1080 && h <= 2400, "height " + h);
    eq(ev("__canvases[0].width"), 1080);
  } finally { dropKit(); }
});
check("a level board is shared as a tie, not with someone marked last", async () => {
  drawingKit();
  try {
    c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
    setup([["a", 10, "2026-W44"], ["b", 10, "2026-W44"]]);
    ev(`S.members = { a: { name: "Ann" }, b: { name: "Bea" } }; _memo = {}`);
    goTo(2026, 11, 2, 12);
    eq(ev(`nudgeText("results", "2026-W44")`), "T · Week of Oct 26\n1. Ann 10\n1. Bea 10\n" + `Everyone is tied at 10 points. Picked at random: ${ev(`lowScorer("2026-W44").m.name`)}.`);
    await ev(`resultsCard("2026-W44")`);
    const words = drawn("fillText").map((d) => d[1]);
    assert(!words.includes("LAST") && words.includes("Everyone is tied. Last place is picked at random."), JSON.stringify(words));
  } finally { dropKit(); }
});
check("a long list shows the top five and last place, a long penalty is cut to three lines, and nothing breaks without graphics support", async () => {
  drawingKit();
  try {
    c.storage.clear();
    const many = {}; for (let i = 0; i < 12; i++) many["m" + String(i).padStart(2, "0")] = { name: "Person " + String.fromCharCode(65 + i) };
    const entries = Object.keys(many).map((id, i) => [id, 100 - i * 7, "2026-W44"]);
    ev(`S.pid = "m00"; S.party = { code: "ABCDE", name: "A team with a very long name that goes on and on and on", ownerId: "m00", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(many)};
        S.log = ${JSON.stringify(entries.map((e, i) => ({ id: "e" + i, memberId: e[0], points: e[1], weekKey: e[2], ts: clock - i * 1000, category: "Study", photo: "data:image/jpeg;base64,AA", taskId: "t", taskName: "x" })))};
        S.flags = {}; S.punishments = { "2026-W44": { phase: "final", targetId: "m11", targetName: "Person L", winner: { key: "o0", text: ${JSON.stringify("Wear a ridiculous hat to every class this week and explain why to anyone who asks about it ".repeat(4))}, count: 3 }, options: [], results: {} } }; S.reactions = {}; S.comments = {}; S.seasons = {}; _memo = {}; _runCache = null;`);
    goTo(2026, 11, 2, 12);
    await ev(`resultsCard("2026-W44")`);
    const words = drawn("fillText").map((d) => d[1]);
    const people = words.filter((w) => /^Person [A-L]$/.test(w));
    eq(people, ["Person A", "Person B", "Person C", "Person D", "Person E", "Person L"]);
    const penLines = words.filter((w) => /ridiculous|class this|anyone who asks|about it|…$/.test(w) && !/^PENALTY/.test(w) && !/^A team with/.test(w));
    assert(penLines.length === 3 && penLines[2].endsWith("…"), JSON.stringify(penLines));
    // and with no canvas, File, Image or Path2D at all the picture code still produces something or fails cleanly
    dropKit();
    const bare = await ev(`resultsCard("2026-W44").then((x) => ({ ok: true, file: x.file }), (e) => ({ ok: false, why: String(e && e.message) }))`);
    assert(bare.ok ? bare.file === null || bare.file === undefined : true, JSON.stringify(bare));
  } finally { dropKit(); }
});
check("sharing results: the picture goes through the share sheet when the phone can share files", async () => {
  drawingKit();
  try {
    c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
    setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"]]);
    goTo(2026, 11, 2, 12);
    ev(`__shared = []; navigator.canShare = (d) => !!(d && d.files && d.files.length); navigator.share = async (d) => { __shared.push(d); }; navigator.clipboard = { writeText: async () => {} }`);
    await ev(`shareResults("2026-W44", "results:2026-W44")`);
    const sent = ev("__shared");
    assert(sent.length === 1 && sent[0].files.length === 1 && /1\. Ann 30/.test(sent[0].text) && sent[0].text.includes("https://receipts.test/?join=ABCDE"), JSON.stringify(sent));
    eq(ev(`wasNudged("results:2026-W44")`), true);
    eq(ev("S.modal"), null);
  } finally { dropKit(); }
});
check("sharing results: closing the sheet changes nothing; a refusal opens the picture with buttons that each work", async () => {
  drawingKit();
  try {
    c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
    setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"]]);
    goTo(2026, 11, 2, 12);
    ev(`__shared = []; __copied = []; navigator.canShare = () => true; navigator.clipboard = { writeText: async (t) => { __copied.push(t); } };
        navigator.share = async () => { throw Object.assign(new Error("closed"), { name: "AbortError" }); }`);
    await ev(`shareResults("2026-W44", "results:2026-W44")`);
    eq(ev(`wasNudged("results:2026-W44")`), false);
    eq(ev("S.modal"), null);
    ev(`navigator.share = async () => { throw Object.assign(new Error("needs a tap"), { name: "NotAllowedError" }); }`);
    await ev(`shareResults("2026-W44", "results:2026-W44")`);
    eq(ev("S.modal.type"), "card");
    eq(ev(`wasNudged("results:2026-W44")`), true);
    ev(`S.ready = true; S.loggedOut = false; render()`);
    const html = c.html;
    assert(html.includes('data-act="card-share"') && html.includes("Save the picture") && html.includes('data-act="card-copy"') && html.includes('download="receipts-2026-W44.png"') && html.includes('src="data:image/png;base64,'), "the sheet's buttons");
    eq(markupProblems(html), []);
    ev(`navigator.share = async (d) => { __shared.push(d); }`);
    await c.click("card-share");
    assert(ev("__shared").length === 1 && ev("__shared")[0].files.length === 1, "Share should open the sheet straight from the tap");
    await c.click("card-copy");
    assert(/1\. Ann 30/.test(ev("__copied")[0]) && ev("__copied")[0].includes("?join=ABCDE"), "the text should be copied: " + ev("__copied"));
    ev(`S.modal = null; render()`);
  } finally { dropKit(); }
});
check("sharing results on a computer shows the picture without a Share button, and an empty board says so", async () => {
  drawingKit();
  try {
    c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
    setup([["a", 30, "2026-W44"]]);
    goTo(2026, 11, 2, 12);
    ev(`navigator.share = undefined; navigator.canShare = undefined`);
    await c.click("share-results");
    eq(ev("S.modal"), null); // the Standings button follows the period on screen: this week (45) has no points yet
    assert(/Nobody has points/.test(toastText()), toastText());
    ev(`S.periodSel = "2026-W44"`);
    await c.click("share-results");
    eq(ev("S.modal.type"), "card");
    ev(`S.ready = true; S.loggedOut = false; render()`);
    assert(!c.html.includes('data-act="card-share"') && c.html.includes("Save the picture"), "no Share button where files can't be shared");
    ev(`S.modal = null; S.periodSel = THIS_WEEK; S.tab = "standings"; S.boardView = "board"; render()`);
    assert(c.html.includes('data-act="share-results"') && c.html.includes('aria-label="Share these standings"'), "the Standings screen has the button");
  } finally { dropKit(); }
});

heading("inviting people");
check("phone numbers and emails are told apart, tidied and de-duplicated; anything else is handed back", () => {
  const parse = (t) => ev(`parseRecipients(${JSON.stringify(t)})`);
  const got = parse("(555) 123-4567, 555.123.4567; +44 20 7946 0958\nSam@Example.com  Lee <lee@x.org>, junk, 12");
  eq(got.list, [{ k: "sms", v: "5551234567" }, { k: "sms", v: "+442079460958" }, { k: "email", v: "sam@example.com" }, { k: "email", v: "lee@x.org" }]);
  eq(got.bad, ["junk", "12"]);
  eq(parse("a@b.co, A@B.CO").list.length, 1);
  eq(parse("").list, []);
  eq(parse("  ,, ;\n ").bad, []);
  eq(parse("not an email@").bad, ["not an email@"]);
  eq(parse("555 123 4567 ext 12").bad, ["555 123 4567 ext 12"]);
  eq(parse("+1 (555) 123-4567").list, [{ k: "sms", v: "+15551234567" }]);
});
check("numbers are shown the way people write them", () => {
  const lab = (v) => ev(`phoneLabel(${JSON.stringify(v)})`);
  eq(lab("5551234567"), "(555) 123-4567");
  eq(lab("+15551234567"), "+1 (555) 123-4567");
  eq(lab("+442079460958"), "+442079460958");
});
check("a text opens Messages with the number and the invite, written the way iPhones and Android phones each expect", () => {
  setup([["a", 1]]);
  const msg = ev(`inviteBody("Come join us")`);
  eq(msg, "Come join us\n\nhttps://receipts.test/?join=ABCDE&from=Ann\nParty code: ABCDE");
  ev(`navigator.userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126"; navigator.platform = "Linux armv8l"`);
  const android = ev(`smsHref(["+15551234567"], inviteBody("Come join us"))`);
  assert(android.startsWith("sms:+15551234567?body=Come%20join%20us%0A%0Ahttps%3A%2F%2Freceipts.test%2F%3Fjoin%3DABCDE%26from%3DAnn%0AParty%20code%3A%20ABCDE"), android);
  ev(`navigator.userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/604.1"`);
  assert(ev(`smsHref(["5551234567", "+442079460958"], "hi")`) === "sms:5551234567,+442079460958&body=hi", ev(`smsHref(["5551234567", "+442079460958"], "hi")`));
  ev(`navigator.userAgent = "node-test"; navigator.platform = "test"`);
});
check("an email goes to one person, or to several in Bcc so they don't see each other, with the line breaks mail apps expect", () => {
  const one = ev(`mailHref(["sam@example.com"], "Join T on Receipts", "Hi\\n\\nlink")`);
  eq(one, "mailto:sam@example.com?subject=Join%20T%20on%20Receipts&body=Hi%0D%0A%0D%0Alink");
  const many = ev(`mailHref(["a@x.com", "b@y.org"], "S", "B")`);
  eq(many, "mailto:?bcc=a@x.com,b@y.org&subject=S&body=B");
  assert(!/^mailto:[^?]/.test(many), "no one is in To");
});
check("the phone's contact picker is read one way to reach each person, ignoring anything odd", () => {
  const out = ev(`contactsToRecipients([
    { name: ["Sam <b>Lee</b>"], tel: ["(555) 123-4567", "555 999 0000"], email: ["sam@x.com"] },
    { name: ["Pat"], tel: [], email: ["pat@x.com", "second@x.com"] },
    { name: ["Nobody"], tel: ["call me"], email: [] },
    { name: [], tel: ["+44 20 7946 0958"] },
    null, "junk"
  ])`);
  eq(out, [{ k: "sms", v: "5551234567", name: "Sam bLee/b" }, { k: "email", v: "pat@x.com", name: "Pat" }, { k: "sms", v: "+442079460958", name: "" }]);
  eq(ev(`contactsToRecipients(undefined)`), []);
});
check("the invite sheet adds people, tells you what it couldn't read, caps the list, and each row sends one message", () => {
  c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
  setup([["a", 1]]);
  ev(`S.ready = true; S.loggedOut = false; S.inv = null; location.href = ""; __dx = []`);
  c.set("#inv-to", "555 123 4567, sam@example.com, nonsense", "").ev("0");
  ev(`S.modal = { type: "invite" }; invState().text = "555 123 4567, sam@example.com, nonsense"; invAdd(invState().text); render()`);
  eq(ev("S.inv.to.map((r) => r.k + ':' + r.v)"), ["sms:5551234567", "email:sam@example.com"]);
  eq(ev("S.inv.text"), "nonsense");
  assert(/Couldn.t read nonsense/.test(ev("S.inv.err")), ev("S.inv.err"));
  let html = c.html;
  assert(html.includes("(555) 123-4567") && html.includes("sam@example.com") && html.includes('data-act="inv-send" data-i="0"') && html.includes('data-act="inv-send" data-i="1"') && html.includes("receipts.test/?join=ABCDE&amp;from=Ann"), "rows and the link are shown");
  assert(!html.includes("Text all") && !html.includes("Email all"), "no 'all' buttons for a single person of each kind");
  eq(markupProblems(html), []);
  ev(`invAdd("555 123 4567, (555) 123-4567")`); // the same number again changes nothing
  eq(ev("S.inv.to.length"), 2);
  for (let i = 0; i < 30; i++) ev(`invAdd("55501234${String(10 + i)}")`);
  eq(ev("S.inv.to.length"), 20);
  assert(/most you can invite/.test(ev("S.inv.err")), ev("S.inv.err"));
  ev(`S.inv.to = S.inv.to.slice(0, 2); S.inv.err = ""`);
  ev(`invOpen("sms", [S.inv.to[0]])`);
  assert(ev("location.href").startsWith("sms:5551234567?body=") || ev("location.href").startsWith("sms:5551234567&body="), ev("location.href"));
  eq(ev("S.inv.to[0].sent"), true);
  eq(ev("S.inv.to[1].sent"), false);
  assert(c.html.includes("Opened"), "the row shows it was opened");
  ev(`invOpen("email", [S.inv.to[1]])`);
  assert(ev("location.href").startsWith("mailto:sam@example.com?subject=Join%20T%20on%20Receipts&body="), ev("location.href"));
  ev(`S.modal = null; render()`);
});
check("two or more of the same kind get an 'all' button, and the group text warns that numbers are shared", () => {
  setup([["a", 1]]);
  ev(`S.inv = null; invAdd("5551230001, 5551230002, a@x.com, b@x.com"); S.modal = { type: "invite" }; render()`);
  const html = c.html;
  assert(html.includes("Text all 2") && html.includes("Email all 2") && /shows everyone.s number/.test(html), "buttons and warning");
  ev(`invOpen("sms", S.inv.to.filter((r) => r.k === "sms"))`);
  assert(/^sms:5551230001,5551230002[?&]body=/.test(ev("location.href")), ev("location.href"));
  ev(`invOpen("email", S.inv.to.filter((r) => r.k === "email"))`);
  assert(/^mailto:\?bcc=a@x.com,b@x.com&/.test(ev("location.href")), ev("location.href"));
  ev(`S.modal = null; S.inv = null; render()`);
});
check("sharing and copying: the share sheet when there is one, otherwise the clipboard; cancelling counts for nothing", async () => {
  setup([["a", 1]]);
  ev(`S.inv = null; __shared = []; __copied = []; navigator.clipboard = { writeText: async (t) => { __copied.push(t); } }; navigator.share = async (d) => { __shared.push(d); }; navigator.canShare = undefined`);
  await ev(`invShare()`);
  eq(ev("__shared.length"), 1);
  assert(ev("__shared[0].url") === "https://receipts.test/?join=ABCDE&from=Ann" && /Party code: ABCDE/.test(ev("__shared[0].text")) && ev("__shared[0].title") === "Join T", JSON.stringify(ev("__shared")));
  ev(`navigator.share = async () => { throw Object.assign(new Error("closed"), { name: "AbortError" }); }`);
  await ev(`invShare()`);
  eq(ev("__copied.length"), 0);
  ev(`navigator.share = undefined`);
  await ev(`invShare()`);
  assert(ev("__copied.length") === 1 && ev("__copied[0]").includes("?join=ABCDE") && /Party code: ABCDE/.test(ev("__copied[0]")), JSON.stringify(ev("__copied")));
  assert(/Invite copied/.test(toastText()), toastText());
  ev(`navigator.share = undefined`);
});
check("the invite goes only through the hosted app's sheet; the claude.ai version still just copies the code", async () => {
  setup([["a", 1]]);
  ev(`S.ready = true; S.loggedOut = false; S.modal = null; navigator.clipboard = { writeText: async (t) => { globalThis.__c = t; } }`);
  await c.click("share-invite");
  eq(ev("S.modal.type"), "invite");
  ev(`S.modal = null`);
  const solo = createClient({ uid: "me", fs: null, hosted: false, now: () => clock });
  solo.ev(`S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = { a: { name: "Ann" } }; S.ready = true; navigator.clipboard = { writeText: async (t) => { globalThis.__c = t; } }`);
  await solo.click("share-invite");
  eq(solo.ev("S.modal"), null);
  assert(/Code: ABCDE/.test(solo.ev("globalThis.__c")) && !/http/.test(solo.ev("globalThis.__c")), solo.ev("globalThis.__c"));
  solo.stop();
});
check("a friend opening the invite link is remembered with who sent it, and it only ever shows as plain text", () => {
  const friend = createClient({ uid: "f", fs: null, now: () => clock, search: "?join=abcde&from=" + encodeURIComponent("Ollie <script>x</script> 🎉 O'Brien-Smith way too long to fit in a banner") });
  eq(friend.ev("pendingInvite()"), "ABCDE");
  const from = friend.ev("pendingInviter()");
  assert(from.length <= 24 && !/[<>]/.test(from) && from.startsWith("Ollie scriptxscript"), from);
  friend.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  const html = friend.html;
  assert(html.includes("invited you to a party") && html.includes("You're invited"), "the login page says they were invited");
  eq(markupProblems(html), []);
  assert(!html.includes("<script>x"), "the name can't become markup");
  friend.ev(`forgetInvite()`);
  eq(friend.ev("pendingInvite()"), "");
  eq(friend.ev("pendingInviter()"), "");
  friend.stop();
  const plain = createClient({ uid: "g", fs: null, now: () => clock, search: "?join=ABCDE" });
  eq(plain.ev("pendingInviter()"), "");
  plain.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  assert(/You.ve been invited to a party/.test(plain.html), "without a name it still reads naturally");
  plain.stop();
  const nope = createClient({ uid: "h", fs: null, now: () => clock, search: "?join=ABC&from=Ollie" });
  eq(nope.ev("pendingInvite()"), "");
  eq(nope.ev("pendingInviter()"), "");
  nope.stop();
});
check("a newer link without a name doesn't keep an older sender", () => {
  const first = createClient({ uid: "f", fs: null, now: () => clock, search: "?join=ABCDE&from=Ollie" });
  eq(first.ev("pendingInviter()"), "Ollie");
  first.ev(`location.search = "?join=ZZZZZ"; captureInvite()`);
  eq(first.ev("pendingInvite()"), "ZZZZZ");
  eq(first.ev("pendingInviter()"), "");
  first.ev(`location.search = "?utm=1"; captureInvite()`); // a visit that isn't an invite leaves the saved one alone
  eq(first.ev("pendingInvite()"), "ZZZZZ");
  first.stop();
});
check("opened inside Facebook, Instagram and other apps, the login page warns that Google sign-in won't work and offers the link", () => {
  const inApp = createClient({ uid: "f", fs: null, now: () => clock, search: "?join=ABCDE&from=Ollie", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/450.0]" });
  inApp.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  assert(inApp.html.includes("inside another app") && inApp.html.includes('data-act="copy-login-link"'), "warning shown");
  eq(markupProblems(inApp.html), []);
  inApp.ev(`navigator.clipboard = { writeText: async (t) => { globalThis.__c = t; } }`);
  inApp.stop();
  const safari = createClient({ uid: "f", fs: null, now: () => clock, search: "?join=ABCDE", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1" });
  safari.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  assert(!safari.html.includes("inside another app"), "no warning in a normal browser");
  safari.stop();
});

heading("reporting, blocking and the iPhone app");
check("blocking hides a person's posts and comments, survives a restart, and can be undone", async () => {
  c.storage.clear(); c.storage.set("rcpt:welcomed:ABCDE", "1");
  setup([["a", 5], ["b", 7], ["c", 3]]);
  ev(`S.ready = true; S.loggedOut = false; S.blocked = new Set(); __saved = []; S.backend = { saveBlocks: async (u, ids) => { __saved.push(ids); }, loadBlocks: async () => [], saveReport: async () => {} };
      S.comments = { e0: [{ authorId: "b", authorName: "Bea", text: "hello there", ts: 1 }, { authorId: "c", authorName: "Cal", text: "hi again", ts: 2 }] }; S.tab = "home"; render()`);
  assert(c.html.includes('data-act="comments-open"'), "a post with comments offers to open them");
  assert(c.html.includes('data-act="post-menu"'), "other people's posts have a menu");
  await c.click("comments-open", { id: "e0" }); // comments live in a sheet, not under the post
  assert(c.html.includes("Bea") && c.html.includes("hello there"), "visible before");
  await c.click("block", { id: "b" });
  eq(ev("[...S.blocked]"), ["b"]);
  eq(ev("__saved.at(-1)"), ["b"]);
  eq(JSON.parse(c.storage.get("rcpt:blocked:a")), ["b"]);
  ev("render()");
  await c.click("comments-open", { id: "e0" });
  assert(!c.html.includes("hello there") && c.html.includes("hi again"), "Bea's comment hidden, Cal's not");
  eq(ev(`combinedFeed().filter((x) => x.data.memberId === "b").length`), 0);
  eq(ev(`feedPost(S.log.find((e) => e.memberId === "b"), {})`), "");
  await ev(`loadBlocks("a")`); // a restart: read back from the saved list
  eq(ev("[...S.blocked]"), ["b"]);
  ev(`S.blocked = new Set(); loadBlocks("a")`);
  await ev(`loadBlocks("a")`);
  await c.click("unblock", { id: "b" });
  eq(ev("S.blocked.size"), 0);
  ev("render()");
  await c.click("comments-open", { id: "e0" });
  assert(c.html.includes("hello there"), "back after unblocking");
  await ev(`setBlocked("a", true)`); // you can't block yourself
  eq(ev("S.blocked.size"), 0);
  await ev(`setBlocked("../bad", true)`);
  eq(ev("S.blocked.size"), 0);
  eq(markupProblems(c.html), []);
});
check("a report needs a reason, goes to the backend with what was reported, and says thanks", async () => {
  setup([["a", 5], ["b", 7]]);
  ev(`S.ready = true; S.loggedOut = false; S.modal = null; __rep = []; S.backend = { saveReport: async (id, r) => { __rep.push([id, r]); }, saveBlocks: async () => {}, loadBlocks: async () => [] };
      S.log.find((e) => e.memberId === "b").note = "buy my stuff"; render()`);
  const eid = ev(`S.log.find((e) => e.memberId === "b").id`);
  await c.click("post-menu", { id: eid, author: "b" });
  eq(ev("S.modal.type"), "post-menu");
  assert(c.html.includes("Report this post") && c.html.includes("Block Bea"), "menu offers report and block");
  await c.click("report-open", { kind: "post", id: eid, author: "b" });
  eq(ev("S.modal.type"), "report");
  assert(/disabled/.test(c.html.match(/<button class="btn wide"[^>]*data-act="report-send"[^>]*>/)[0]), "Send is off until a reason is chosen");
  await c.click("report-send");
  eq(ev("__rep.length"), 0);
  await c.click("report-reason", { r: "spam" });
  ev(`S.report.note = "  looks like an ad  "`);
  await c.click("report-send");
  eq(ev("__rep.length"), 1);
  const rec = ev("__rep[0][1]");
  eq([rec.by, rec.party, rec.kind, rec.target, rec.author, rec.reason, rec.note, rec.excerpt], ["a", "ABCDE", "post", eid, "b", "spam", "looks like an ad", "buy my stuff"]);
  assert(/^[a-z0-9]{2,}/i.test(ev("__rep[0][0]")), "has an id");
  eq(ev("S.modal"), null);
  assert(/Thanks/.test(toastText()), toastText());
  // a comment report carries the comment, a person report carries no excerpt
  ev(`S.comments = { ${JSON.stringify(eid)}: [{ authorId: "b", authorName: "Bea", text: "rude words", ts: 1 }] }`);
  await c.click("report-open", { kind: "comment", id: eid, author: "b" });
  await c.click("report-reason", { r: "harassment" }); await c.click("report-send");
  eq(ev("__rep[1][1].excerpt"), "rude words");
  await c.click("report-open", { kind: "member", id: "b", author: "b" });
  await c.click("report-reason", { r: "other" }); await c.click("report-send");
  eq([ev("__rep[2][1].kind"), ev("__rep[2][1].excerpt")], ["member", undefined]);
  // a failing save says so instead of pretending
  ev(`S.backend.saveReport = async () => { throw new Error("offline"); }`);
  await c.click("report-open", { kind: "member", id: "b", author: "b" });
  await c.click("report-reason", { r: "spam" }); await c.click("report-send");
  assert(/Couldn.t send/.test(toastText()), toastText());
});
check("the report, block and menu screens are well-formed and the profile and settings offer them", () => {
  setup([["a", 5], ["b", 7]]);
  ev(`S.ready = true; S.loggedOut = false; S.blocked = new Set(["b"]); S.report = { kind: "post", id: "x", author: "b", reason: "spam", note: "<b>x</b>", excerpt: "" }`);
  for (const m of ["{ type: 'post-menu', id: 'e0', author: 'b' }", "{ type: 'report' }", "{ type: 'blocked' }"]) { ev(`S.modal = ${m}; render()`); eq(markupProblems(c.html), [], m); }
  assert(c.html.includes("Bea") && c.html.includes("Unblock"), "blocked sheet lists who");
  ev(`S.modal = null; S.profileId = "b"; S.tab = "home"; render()`);
  assert(c.html.includes('data-act="report-open"') && c.html.includes('data-act="unblock"'), "profile offers report and unblock");
  ev(`S.profileId = null; S.tab = "you"; S.youPage = "settings"; render()`);
  assert(c.html.includes("Blocked people") && c.html.includes("1 blocked"), "settings shows the list");
  ev(`S.youPage = null; S.tab = "home"; S.modal = null; S.blocked = new Set(); S.report = null`);
});
check("inside the iPhone app: no Google button, no install prompts, taps buzz; in a browser none of that", async () => {
  const calls = [];
  const cap = { isNativePlatform: () => true, registerPlugin: (n) => new Proxy({}, { get: (o, k) => (...a) => { calls.push([n, k, ...a]); return Promise.resolve(); } }) };
  const app = createClient({ uid: "n", fs: null, now: () => clock, capacitor: cap });
  await new Promise((r) => setTimeout(r, 5)); // the lock check runs once the whole script has
  eq(app.ev("NATIVE"), true);
  eq(app.ev("isStandalone()"), true);
  assert(app.ev(`typeof installTip`) === "undefined", "no add-to-home-screen prompt");
  app.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signup", error: "", email: "", busy: false }; render()`);
  assert(!app.html.includes("fb-google") && !app.html.includes("Continue with Google") && app.html.includes("fb-email-submit"), "email only");
  assert(/house rules/.test(app.html) && app.html.includes("privacy.html#terms"), "sign-up shows the agreement");
  app.ev(`haptic("ok"); haptic("light"); haptic("heavy"); haptic("warn")`);
  eq(calls.map((x) => x.slice(0, 2).join(".") + ":" + JSON.stringify(x[2] || {})), ['App.addListener:"appUrlOpen"', 'StatusBar.setStyle:{"style":"LIGHT"}', 'Keyboard.setAccessoryBarVisible:{"isVisible":false}', 'Keyboard.addListener:"keyboardDidShow"', 'BiometricAuthNative.checkBiometry:{}', 'SplashScreen.hide:{}', 'Haptics.notification:{"type":"SUCCESS"}', 'Haptics.impact:{"style":"LIGHT"}', 'Haptics.impact:{"style":"HEAVY"}', 'Haptics.notification:{"type":"WARNING"}']);
  app.stop();
  eq(c.ev("NATIVE"), false);
  eq(c.ev("haptic('ok')"), undefined); // nothing happens in a browser
  c.ev(`S.ready = true; S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  assert(c.html.includes("Continue with Google"), "the browser keeps the Google button");
});
check("each screen records how long it was open and how far it was scrolled, and each button which screen it was on", () => {
  const t = createClient({ uid: "t", fs: null, now: () => clock, config: { diag: true } });
  t.ev(`S.pid = "t"; __v = "home"; dxViewKey = () => __v; DX.q.length = 0`);
  t.ev(`dxTrackView()`);
  clock += 12000; t.ev(`DX.maxScroll = 64; __v = "standings:board"; dxTrackView()`);
  clock += 3000; t.ev(`__v = "standings:board"; dxTrackView()`); // same screen again: nothing new
  clock += 5000; t.ev(`__v = "vote"; dxTrackView()`);
  const views = t.ev(`DX.q.filter((e) => e.k === "view").map((e) => e.d)`);
  eq(views.length, 3);
  eq(views[0], { v: "home", i: 1 });
  eq(views[1], { v: "standings:board", f: "home", ms: 12000, sc: 64, i: 2 });
  eq([views[2].f, views[2].ms, views[2].sc, views[2].i], ["standings:board", 8000, 0, 3]);
  t.ev(`DX.q.length = 0; S.ready = true; S.loggedOut = false`);
  t.ev(`S.party = { code: "ABCDE", name: "T", ownerId: "t", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = { t: { name: "Tee" } }; DX.view = "home"; DX.acts = 4`);
  t.click("tab", { tab: "standings" });
  const acts = t.ev(`DX.q.filter((e) => e.k === "act").map((e) => e.d)`);
  eq(acts[0], { a: "tab", v: "home", n: 4 });
  t.ev(`DX.shownAt = Date.now() - 30000; DX.nViews = 3; DX.maxScroll = 40; document.hidden = true; dxVisibility()`);
  const hide = t.ev(`DX.q.filter((e) => e.k === "hide").map((e) => e.d)`);
  eq([hide[0].dur, hide[0].v, hide[0].views, hide[0].acts], [30, "vote", 3, 5]);
  t.stop();
});

heading("the intro tutorial");
check("a new party opens the tutorial: it moves with Next and Back, can be skipped, ends with an action, and is remembered", async () => {
  c.storage.clear();
  setup([["a", 30, "2026-W44"], ["b", 20, "2026-W44"]]);
  goTo(2026, 11, 2, 12);
  const solo = { a: members.a };
  ev(`S.ready = true; S.loggedOut = false; S.modal = null; S.tut = null; S.members = ${JSON.stringify(solo)}; render()`);
  eq(ev(`!!S.tut`), true);
  eq(ev(`S.tut.kind`), "create");
  assert(c.html.includes("How Receipts works, step 1 of 7"), "drawn on first visit");
  assert(c.html.includes("Welcome, ") && c.html.includes('data-act="tut-next"') && c.html.includes('data-act="tut-skip"') && !c.html.includes("tut-back"), "first slide");
  assert(ev(`hasSeenWelcome("ABCDE")`), "marked as seen as soon as it opens");
  await c.click("tut-next"); await c.click("tut-next");
  eq(ev(`S.tut.i`), 2);
  assert(c.html.includes("Climb the standings") && c.html.includes("tut-back"), "slide 3 is the standings");
  await c.click("tut-back");
  assert(c.html.includes("Post what you get done"), "back goes to slide 2");
  for (let k = 0; k < 5; k++) await c.click("tut-next");
  eq(ev(`S.tut.i`), 6);
  assert(c.html.includes("Bring your friends") && c.html.includes('data-act="tut-done"') && !c.html.includes("tut-skip"), "the last slide asks for friends instead of skipping");
  await c.click("tut-done");
  eq(ev(`S.tut`), null);
  await c.click("tut-start"); await c.click("tut-next"); await c.click("tut-skip");
  eq(ev(`S.tut`), null);
  ev(`S.party.ownerId = "b"; S.members = ${JSON.stringify(members)}`);
  await c.click("tut-start");
  eq(ev(`S.tut.kind`), "join");
  ev(`S.tut.i = 6; render()`);
  assert(c.html.includes("all set") && c.html.includes('data-act="tut-post"'), "joiners finish by posting");
  await c.click("tut-post");
  eq(ev(`[S.tut, S.modal && S.modal.type]`), [null, "create"]);
  ev(`S.modal = null; S.party.ownerId = "a"`);
  assert(!/hot seat|stakes|let's play|your crew|legend|unstoppable/i.test(ev(`TUT_SLIDES.map((k) => { S.tut = { kind: "create" }; return tutText(k).join(" "); }).join(" ")`)), "plain wording");
  ev(`S.tut = null`);
});

heading("choosing a party, and the app lock");
check("after signing in with no party you pick start or join; each form has a way back; password managers get a real form", async () => {
  const h = createClient({ uid: "z", fs: null, hosted: true, now: () => clock });
  h.ev(`S.ready = true; S.loggedOut = false; S.pid = "z"; S.party = null; S.members = {}; S.onbMode = "choose"; S.invite = null; render()`);
  assert(h.html.includes('data-act="onb-mode" data-mode="create"') && h.html.includes('data-act="onb-mode" data-mode="join"') && !h.html.includes("f-party"), "just two big choices");
  await h.click("onb-mode", { mode: "create" });
  assert(h.html.includes("f-party") && h.html.includes('data-mode="choose"'), "the create form has a back button");
  await h.click("onb-mode", { mode: "choose" });
  await h.click("onb-mode", { mode: "join" });
  assert(h.html.includes("f-code") && h.html.includes('data-mode="choose"'), "the join form has a back button");
  h.ev(`S.loggedOut = true; S.authForm = { mode: "signin", error: "", email: "", busy: false }; render()`);
  assert(/<form id="fb-form"/.test(h.html) && h.html.includes('autocomplete="username"') && h.html.includes('autocomplete="current-password"') && h.html.includes('type="submit"'), "sign-in is a real form");
  h.ev(`S.authForm.mode = "signup"; render()`);
  assert(h.html.includes('autocomplete="new-password"'), "sign-up asks the phone for a new password");
});
check("what you've typed on the setup screens survives picking an avatar", async () => {
  const h = createClient({ uid: "typed", fs: null, hosted: true, now: () => clock });
  h.ev(`S.ready = true; S.loggedOut = false; S.pid = "typed"; S.party = null; S.members = {}; S.onbMode = "create"; S.onbStep = "basics"; S.invite = null; render()`);
  await h.type("f-party", { value: "Study Group" }); await h.type("f-name", { value: "Sam" });
  await h.click("av-color", { i: "2" });
  assert(h.html.includes('value="Study Group"') && h.html.includes('value="Sam"'), "the party form was emptied");
  await h.click("onb-mode", { mode: "join" });
  await h.type("f-code", { value: "ABCDE" }); await h.type("f-name", { value: "Priya" });
  await h.click("av-shuffle");
  assert(h.html.includes('value="ABCDE"') && h.html.includes('value="Priya"'), "the join form was emptied");
});
check("the real iPhone shell has no registerPlugin: its plugins are found on Capacitor.Plugins, and starting up raises nothing", async () => {
  const calls = [], stray = [], note = (e) => stray.push(String(e && e.message || e));
  const stub = (name) => new Proxy({}, { get: (_, m) => () => { calls.push(name + "." + String(m)); return Promise.resolve(m === "checkBiometry" ? { isAvailable: false, deviceIsSecure: true } : undefined); } });
  process.on("unhandledRejection", note);
  const Plugins = Object.fromEntries(["App", "BiometricAuthNative", "Haptics", "Keyboard", "SplashScreen", "StatusBar", "Browser"].map((n) => [n, stub(n)]));
  const app = createClient({ uid: "r", fs: null, hosted: true, now: () => clock, capacitor: { isNativePlatform: () => true, Plugins } });
  const bare = createClient({ uid: "r2", fs: null, hosted: true, now: () => clock, capacitor: { isNativePlatform: () => true } }); // no plugins at all
  await new Promise((r) => setTimeout(r, 30));
  app.ev(`haptic("light")`);
  process.off("unhandledRejection", note);
  for (const c of ["App.addListener", "BiometricAuthNative.checkBiometry", "StatusBar.setStyle", "Keyboard.setAccessoryBarVisible", "Haptics.impact"]) assert(calls.includes(c), "never reached " + c + ": " + calls.join(" "));
  eq([app.ev("S.lockAvail"), bare.ev("S.lockAvail"), stray], [true, false, []]);
});
check("the app lock: off by default, only offered in the iPhone app, asks the phone, locks again after leaving, and unlocks", async () => {
  const calls = [];
  const cap = { isNativePlatform: () => true, registerPlugin: (name) => new Proxy({}, { get: (_, m) => (arg) => { calls.push(name + "." + String(m)); if (m === "checkBiometry") return Promise.resolve({ isAvailable: true, deviceIsSecure: true }); if (m === "internalAuthenticate") return globalThis.__authFail ? Promise.reject({ code: "userCancel" }) : Promise.resolve(); return undefined; } }) };
  const app = createClient({ uid: "z", fs: null, hosted: true, now: () => clock, capacitor: cap });
  await new Promise((r) => setTimeout(r, 20));
  app.ev(`S.ready = true; S.loggedOut = false; S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(members)}; S.modal = null; S.tab = "you"; S.youPage = "settings"; render()`);
  assert(app.html.includes('data-act="toggle-lock"') && app.html.includes('aria-checked="false"'), "offered, off");
  await app.click("toggle-lock");
  eq(app.ev(`lockOn()`), true);
  assert(calls.includes("BiometricAuthNative.internalAuthenticate"), "asked the phone to confirm");
  app.ev(`S.locked = true; render()`);
  assert(app.html.includes("Receipts is locked") && app.html.includes('data-act="unlock"'), "lock screen");
  await app.click("unlock");
  eq(app.ev(`S.locked`), false);
  assert(!app.html.includes("Receipts is locked"), "unlocked");
  await app.click("toggle-lock");
  eq(app.ev(`lockOn()`), false);
  const web = createClient({ uid: "z", fs: null, hosted: true, now: () => clock });
  web.ev(`S.ready = true; S.loggedOut = false; S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(members)}; S.modal = null; S.tab = "you"; S.youPage = "settings"; render()`);
  assert(!web.html.includes("toggle-lock"), "a browser has no app lock");
});
check("in the tutorial the heart can be tapped and the avatar colour can be changed", async () => {
  c.storage.clear();
  setup([["a", 5, "2026-W44"]]);
  ev(`S.ready = true; S.loggedOut = false; S.modal = null; S.tut = { i: 1, kind: "create", fresh: true, dir: 1 }; render()`);
  assert(c.html.includes('data-act="tut-heart"') && c.html.includes("Try it"), "heart offered");
  await c.click("tut-heart");
  eq(ev(`S.tut.liked`), true);
  assert(c.html.includes('aria-pressed="true"'), "heart shows as tapped");
  ev(`S.tut.i = 5; S.backend = { ...S.backend, saveMember: async () => {} }; render()`);
  assert(c.html.includes('data-act="tut-color"'), "colour choices");
  await c.click("tut-color", { i: "3" });
  eq(ev(`S.members.a.avatarColor`), 3);
  ev(`S.tut = null`);
});

heading("built for touch");
const nativeApp = (extra = {}) => {
  const calls = [];
  const cap = { isNativePlatform: () => true, registerPlugin: (name) => new Proxy({}, { get: (_, m) => (arg) => { calls.push(name + "." + String(m) + ":" + JSON.stringify(arg === undefined ? null : arg)); if (m === "checkBiometry") return Promise.resolve({ isAvailable: false }); return undefined; } }) };
  const app = createClient({ uid: "z", fs: null, hosted: true, now: () => clock, capacitor: cap, ...extra });
  app.ev(`S.ready = true; S.loggedOut = false; S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(members)}; S.modal = null; S.tab = "home"; render()`);
  calls.length = 0;
  return { app, calls };
};
check("gesture thresholds: a short pull does nothing, a long or fast one counts", () => {
  eq([ev(`pullDone(40)`), ev(`pullDone(72)`), ev(`pullDone(120)`)], [false, true, true]);
  eq([ev(`sheetDismisses(20, 0)`), ev(`sheetDismisses(60, 0.2)`), ev(`sheetDismisses(60, 0.9)`), ev(`sheetDismisses(140, 0)`)], [false, false, true, true]);
  eq([ev(`edgeBackDone(40, 0)`), ev(`edgeBackDone(90, 10)`), ev(`edgeBackDone(90, 120)`)], [false, true, false]);
  const r = [10, 100, 400].map((d) => ev(`rubber(${d}, 130)`));
  assert(r[0] < r[1] && r[1] < r[2] && r[2] < 130, "resistance grows but never passes the limit");
});
check("the right taps buzz: switching screens, opening +, anything destructive, and nothing for ordinary taps", () => {
  eq([ev(`hapticFor("tab")`), ev(`hapticFor("open-create")`), ev(`hapticFor("confirm-logout")`), ev(`hapticFor("toggle-pref")`), ev(`hapticFor("react")`), ev(`hapticFor("copy-code")`)], ["light", "medium", "warn", "light", "", ""]);
  const { app, calls } = nativeApp();
  app.click("tab", { tab: "standings" });
  app.click("open-create");
  app.click("confirm-logout");
  eq(calls.filter((x) => x.startsWith("Haptics.")).slice(0, 3), ['Haptics.impact:{"style":"LIGHT"}', 'Haptics.impact:{"style":"MEDIUM"}', 'Haptics.notification:{"type":"WARNING"}']);
});
check("buttons click quietly, + pops, posting chimes, a backdrop stays silent, and Settings can turn sounds off", async () => {
  const { app } = nativeApp();
  // a stand-in for Web Audio that writes down the first pitch of every note
  app.ev(`globalThis.__tones = []; _ac = null; _acFailed = false; window.AudioContext = class { constructor() { this.state = "running"; this.currentTime = 0; this.destination = {}; }
    createOscillator() { return { type: "", frequency: { setValueAtTime: (f) => __tones.push(f), exponentialRampToValueAtTime() {} }, connect: (g) => g, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (d) => d }; } }`);
  const tones = () => app.ev(`__tones.splice(0)`);
  const BTN = { tagName: "BUTTON" };
  await app.click("copy-code", {}, BTN);
  eq(tones(), [1100], "an ordinary button clicks");
  await app.click("open-create", {}, BTN);
  eq(tones(), [520], "+ has its own pop");
  await app.click("del-entry", { id: "nope" }, BTN);
  eq(tones(), [330], "anything you can't take back sounds low");
  await app.click("scrim", {}, { tagName: "DIV" });
  eq(tones(), [], "tapping a backdrop or a photo makes no sound");
  app.ev(`haptic("ok")`);
  eq(tones(), [784, 1175], "a finished post chimes");
  app.ev(`haptic("warn", true)`);
  eq(tones(), [], "going offline buzzes but stays quiet");
  app.ev(`S.lightbox = { id: "x" }; goBack()`);
  eq(tones(), [], "a gesture (the back swipe closing a photo) buzzes but stays quiet");
  app.ev(`S.modal = null; S.tab = "you"; S.youPage = "settings"; render()`);
  assert(app.html.includes('data-k="sounds"'), "Settings has a Sounds switch");
  await app.click("toggle-pref", { k: "sounds" }, BTN);
  eq(app.ev(`getPrefs().sounds`), false);
  tones();
  await app.click("copy-code", {}, BTN);
  eq(tones(), [], "off means off");
  await app.click("toggle-pref", { k: "sounds" }, BTN);
  eq(tones(), [880], "turning it back on plays one, so you hear what you chose");
});
check("the status bar follows the app's own light or dark choice, not just the phone's", async () => {
  const { app, calls } = nativeApp();
  await app.click("set-theme", { v: "dark" });
  await app.click("set-theme", { v: "light" });
  eq(calls.filter((x) => x.startsWith("StatusBar.")), ['StatusBar.setStyle:{"style":"DARK"}', 'StatusBar.setStyle:{"style":"LIGHT"}']);
});
check("each tab remembers where you were; tapping the tab you are on goes to the top", async () => {
  const { app } = nativeApp();
  app.ev(`window.scrollY = 640; scrollTo = (a, b) => { globalThis.__st = [a, b]; }`);
  await app.click("tab", { tab: "standings" });
  eq(app.ev(`S.tabScroll.home`), 640);
  app.ev(`window.scrollY = 90`);
  await app.click("tab", { tab: "home" });
  eq(app.ev(`S.tabScroll.standings`), 90);
  eq(app.ev(`globalThis.__st[0]`), { top: 640, behavior: "instant" });
  await app.click("tab", { tab: "home" });
  eq(app.ev(`globalThis.__st[0]`), { top: 0, behavior: "smooth" });
});
check("a repeated sign-in event for the person already in their party doesn't send them back to Home", async () => {
  const { app } = nativeApp();
  await app.click("tab", { tab: "standings" });
  await app.ev(`onAuth({ uid: "a", email: "a@example.test" })`);
  eq(app.ev(`S.tab`), "standings");
  eq(app.ev(`S.party.code`), "ABCDE");
});
check("swiping sideways moves between the four tabs, and stops at the ends", () => {
  eq(["home", "standings", "vote", "you"].map((t) => ev(`tabSwipeTarget("${t}", -80)`)), ["standings", "vote", "you", null]);
  eq(["home", "standings", "vote", "you"].map((t) => ev(`tabSwipeTarget("${t}", 80)`)), [null, "home", "standings", "vote"]);
  eq([ev(`tabSwipeDone(40, 0)`), ev(`tabSwipeDone(90, 10)`), ev(`tabSwipeDone(90, 80)`), ev(`tabSwipeDone(-90, 20)`)], [false, true, false, true]);
});
check("changing screens slides inside a view transition where the phone has them, and just changes where it doesn't", async () => {
  const { app } = nativeApp();
  const other = app.ev(`Object.keys(S.members).find((id) => id !== S.pid)`);
  // no view transitions: the change is immediate and ordinary
  await app.click("open-profile", { id: other });
  eq(app.ev(`S.profileId`), other);
  await app.click("profile-back");
  eq(app.ev(`S.profileId`), null);
  // with them: the change runs inside one, tagged with the direction, and the tag is cleared afterwards
  app.ev(`globalThis.__vt = []; document.startViewTransition = (cb) => { __vt.push(document.documentElement.dataset.nav); cb(); return { finished: Promise.resolve() }; }`);
  app.ev(`window.scrollY = 420; scrollTo = (a) => { globalThis.__st = a; }`);
  await app.click("open-profile", { id: other });
  eq(app.ev(`S.profileId`), other);
  eq(app.ev(`__st`), { top: 0, behavior: "instant" });
  app.ev(`window.scrollY = 0`);
  await app.click("profile-back");
  eq(app.ev(`S.profileId`), null);
  eq(app.ev(`__st`), { top: 420, behavior: "instant" }); // back lands where the feed was
  await app.click("tab", { tab: "standings" });
  eq(app.ev(`__vt`), ["push", "pop", "fade"]);
  await new Promise((r) => setTimeout(r, 10));
  eq(app.ev(`document.documentElement.dataset.nav`), undefined);
  // a sheet is its own animation: no slide underneath it
  app.ev(`S.modal = { type: "create" }`);
  await app.click("tab", { tab: "home" });
  eq(app.ev(`__vt.length`), 3);
});
check("links open in the in-app browser; phone links and the app's own screens are left alone", () => {
  const { app, calls } = nativeApp();
  app.ev(`openLink("https://example.com/privacy.html")`);
  assert(calls.includes('Browser.open:{"url":"https://example.com/privacy.html"}'), "Browser.open was called: " + calls.join(" | "));
  const web = createClient({ uid: "w", fs: null, hosted: true, now: () => clock });
  web.ev(`window.open = (u) => { globalThis.__opened = u; }; openLink("https://example.com/x")`);
  eq(web.ev(`globalThis.__opened`), "https://example.com/x");
});
check("going offline shows a bar and says so; coming back removes it", () => {
  const { app } = nativeApp();
  app.ev(`S.offline = true; render()`);
  assert(app.html.includes("offline-bar") && app.html.includes("You're offline"), "bar shown");
  app.ev(`S.offline = false; render()`);
  assert(!app.html.includes("offline-bar"), "bar gone");
});
check("closing a sheet clears its draft, and the back swipe closes the photo viewer first", async () => {
  const { app } = nativeApp();
  app.ev(`S.modal = { type: "create" }; S.draftNote = "hello"`);
  await app.click("close-modal");
  eq(app.ev(`[S.modal, S.draftNote]`), [null, ""]);
  app.ev(`S.lightbox = "e0"; render()`);
  eq(app.ev(`goBack()`), true);
  eq(app.ev(`S.lightbox`), null);
});
heading("the post sheet");
const composerApp = () => {
  const { app } = nativeApp();
  app.ev(`S.party.customTasks = [{ id: "t1", name: "Run", points: 20, cat: "Fitness", addedBy: "a" }, { id: "t2", name: "Read", points: 10, cat: "Mind", addedBy: "a" }]; S.log = []; S.backend = { addEntry: async () => {} }`);
  app.ev(`globalThis.__toasts = []; toast = (m) => { __toasts.push(m); }`); // this client has no database harness, so listen for toasts directly
  return app;
};
const lastToast = (app) => { const t = app.ev(`__toasts`); return t[t.length - 1] || ""; };
const PIC = "data:image/jpeg;base64,AAAA";
check("the picture comes first: choosing a task keeps the photo and caption, and Change goes back to the list with them", async () => {
  const app = composerApp();
  await app.click("open-create");
  eq(app.ev(`S.modal.type`), "create");
  assert(app.html.includes('id="log-q"') && app.html.includes('data-act="pick-photo"'), "the picture buttons on top and search in the bottom bar");
  app.ev(`S.draftPhoto = ${JSON.stringify(PIC)}; S.draftNote = "felt great"; render()`);
  assert(app.html.includes("Photo added") && app.html.includes('data-act="pick-task"'), "the list stays, with the picture shown small");
  await app.click("pick-task", { id: "t1" });
  eq(app.ev(`[S.modal.type, S.modal.task.id, S.draftPhoto, S.draftNote]`), ["log", "t1", PIC, "felt great"]);
  assert(app.html.includes("Post · +20 pts") && app.html.includes('data-act="change-task"') && !app.html.includes('id="log-q"'), "the bar now holds the caption and Post, with the points");
  await app.click("change-task");
  eq(app.ev(`[S.modal.type, S.draftPhoto]`), ["create", PIC]);
});
check("without a photo the post button says what is missing, and a recent task is offered first", async () => {
  const app = composerApp();
  app.ev(`S.log = [{ id: "e1", memberId: "a", taskId: "t2", taskName: "Read", points: 10, ts: ${clock - 1000}, weekKey: THIS_WEEK }]`);
  await app.click("open-create");
  assert(app.html.includes("<h3>Recent</h3>"), "Recent comes first");
  assert(app.html.indexOf("<h3>Recent</h3>") < app.html.indexOf("<h3>Fitness</h3>"), "and above the categories");
  await app.click("pick-task", { id: "t1" });
  assert(app.html.includes("Add a photo or video to post") && /data-act="confirm-log"\s+disabled/.test(app.html), "Post is off until there is a picture");
});
check("a draft survives the app being reloaded, and closing the sheet throws it away", async () => {
  const app = composerApp();
  await app.click("open-create");
  app.ev(`S.draftPhoto = ${JSON.stringify(PIC)}`);
  await app.click("pick-task", { id: "t2" });
  app.ev(`S.draftNote = "two chapters"; draftSync()`);
  app.ev(`S.modal = null; S.draftPhoto = null; S.draftNote = ""; S.draftVideo = null`); // what a reload does: the sheet is gone, the storage is not
  await app.click("open-create");
  eq(app.ev(`[S.modal.type, S.modal.task && S.modal.task.id, S.draftNote, S.draftPhoto]`), ["log", "t2", "two chapters", PIC]);
  eq(lastToast(app), "Draft restored");
  await app.click("close-modal");
  await app.click("open-create");
  eq(app.ev(`[S.modal.type, S.draftNote, S.draftPhoto]`), ["create", "", null]);
});
check("a video draft keeps the task and caption but not the picture, which would post as a plain photo", async () => {
  const app = composerApp();
  await app.click("open-create");
  app.ev(`S.draftPhoto = ${JSON.stringify(PIC)}; S.draftVideo = "blob:x"`);
  await app.click("pick-task", { id: "t1" });
  eq(app.ev(`[localStorage.getItem(draftKey()) !== null, localStorage.getItem(draftKey() + ":photo")]`), [true, null]);
});
check("a post shows Sending… until it is saved, then the toast says where you stand", async () => {
  const app = composerApp();
  app.ev(`S.backend = { addEntry: () => new Promise((r) => { globalThis.__saved = r; }) }`);
  await app.click("open-create");
  app.ev(`S.draftPhoto = ${JSON.stringify(PIC)}`);
  await app.click("pick-task", { id: "t1" });
  const done = app.click("confirm-log");
  await new Promise((r) => setTimeout(r, 5));
  eq(app.ev(`[_pendingPosts.size, S.modal, localStorage.getItem(draftKey())]`), [1, null, null]);
  assert(app.html.includes("Sending…"), "the post card says it is on its way");
  app.ev(`globalThis.__saved()`);
  await done;
  eq(app.ev(`_pendingPosts.size`), 0);
  assert(/^Posted\. (You're|Up to) #\d+$/.test(lastToast(app)), "toast was: " + lastToast(app));
});
check("Return moves from one field to the next and submits the last; numbers get the number pad", async () => {
  const src = require_html();
  assert(/data-next="#f-name"/.test(src) && /data-enter="do-join"/.test(src) && /data-enter="onb-continue-basics"/.test(src), "forms chain");
  assert(/type="number" inputmode="numeric"/.test(src), "number pad");
  assert(/enterkeyhint="send"/.test(src), "comments say Send");
});
check("the tab bar can't get stuck hidden, and short buttons next to a field stay on one line", async () => {
  // found on a real iPhone simulator: WebKit sends no focusout when a focused field is removed from the page, so after
  // adding a penalty with Return the tab bar stayed hidden. The page now re-checks after every screen change.
  const src = require_html();
  assert(/new MutationObserver\(\(\) => \{\s*const cl = document\.documentElement\.classList;\s*if \(cl\.contains\("kb"\) && !typing\(document\.activeElement\)\) cl\.remove\("kb"\);/.test(src), "kb class is cleared when the focused field disappears");
  assert(/\.inline-form > \.btn \{[^}]*white-space: nowrap/.test(src), "the Add button next to a field doesn't wrap");
});
function require_html() { return fs.readFileSync(new URL("../podium-or-penalty.html", import.meta.url), "utf8"); }

heading("what the screens call things");
check("the app's wording stays plain", () => {
  const src = ev(`[${["DEFAULT_PUNISHMENTS", "PUN_MILD", "PUN_MEDIUM", "PUN_SPICY", "ACHIEVEMENTS.map((a) => a.name + ' ' + a.desc)", "DEMO_PUNISHMENTS", "Object.values(DEMO_CAPTIONS).flat()", "DEMO_COMMENTS", "DEMO_ROSTER.map((r) => r.bio)"].join(", ")}].flat(2).join("\\n")`);
  const banned = /hot seat|stakes|verdict|let's play|your crew|contest|lock in|unstoppable|legend|beast mode|pirate|mascot|costume|pinnie/i;
  const hit = banned.exec(src);
  assert(!hit, "found \"" + (hit && hit[0]) + "\"");
});

await runChecks();
console.log(`\n${passed} passed, ${failed} failed`);
c.stop();
process.exit(failed ? 1 : 0);
