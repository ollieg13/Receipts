// The room of the interactive ad: its rules and its score. Pure logic, nothing else: no server, no timers, no files, and the
// clock is injectable (createRoom({now})), so tests/demo-room.test.mjs plays whole shows in a millisecond.
//
// The stage's film (scripts/demo/stage-player.js, ad-copy.json) asks the room six things on the way: a goal for the week (in
// the lobby; its id is "promise"), to join, to tap until the post goes up, to react to it, whether a photo is real, and the
// penalty ballot; then the screen goes dark, and the phone in last place is told so. The audience's phones answer (run.mjs: POST /__follow/play), and so does whoever is at the
// laptop (stage.mjs: POST /__stage/room, device "stage"). This file says what counts, what it is worth, who leads, who is last
// and what each phone's receipt prints. Who gets to say what (cookies, limits, streams) is the servers' part.
//
//   const room = createRoom({ ...roomSetup(adCopy, family), now? });       questions, penaltyOptions, lastPlace
//   room.seen(device, {key, name})   a phone is here. name = the family member it follows as; the second Grandma is "Grandma 2"
//   room.up(device, bool)            can its screen be reached right now (a stream is open, the page is in front): only such a
//                                    phone can be the one that lights up. seen(), an answer and a tap say yes
//   room.gone(device)                its stream is gone (its answers, its points and its name stay)
//   room.toLobby({fresh}?)           all answers and scores cleared, "promise" open. Already in the lobby: nothing is lost
//                                    (a reloaded stage page must not wipe the promises on screen), unless fresh: true
//   room.startRun()                  a run: keeps the promise answers and the players, clears everything else
//   room.finish()                    the film is over: an open question closes, the score stands
//   room.open(id, ms, lead) -> bool  one question at a time (another one that is open closes first). It can be read at once and
//                                    answered from `lead` ms on, for ms (null = no time limit). Opening the one that is open only
//                                    gives it a new time; one that was closed starts over
//   room.ready(id) -> bool           "push": the film is ready for the end of it (the form is filled in)
//   room.wake()                      tell the listeners: the question went live (only the clock knows; the servers have timers)
//   room.hold(id) / resume(id)       P: the time stands still (answers still count, taps don't: no head start in a pause)
//   room.close(id) -> result | null  (a question that is closed already: its result again)
//   room.answer(device, id, key) -> {ok, changed}   changeable while it is open, points once. "stage" = the laptop: it votes, it is
//                                    never ranked. Up to GRACE_MS after the time is up (the stage closes it a moment later)
//   room.tap(device, n) -> {ok, n}   n (1-20) taps; at most 15 in any second per device, the rest is ignored; n = what counted
//   room.last(stage) -> bool         "dark": the room goes black, the phone in last place is chosen | "lit": it lights up (if it
//                                    left, the next one up) | "reset": every score on a screen rolls to 0 | null: over
//   room.count("reaction" | "comment")   somebody's phone did that in the app: the room's number, nobody's points
//   room.view() -> RoomView, room.me(device) -> MeView, room.on(fn) -> off    fn() after any change
//   room.configure({questions, penaltyOptions, lastPlace})   new texts (ad-copy.json was edited)
//
//   RoomView = { run, phase: "lobby"|"run"|"over", following, players, crowd, reactions, comments, taps,
//     ask: null | { id, kind: "pick"|"taps", title, sub, photo?, react?, options: [{key, text, short?, n}], total, waiting, who?,
//                   openedAt, liveAt, closesAt, live, lead, left, held, level, (taps:) target, full, ready },
//     results: { <id>: { outcome, total, counts: {key: n}, pct: {key: int}, who?, tied?, correct?, (taps:) seconds, target, people } },
//     top: [{name, key, points, rank}], moment: null | {id: "last", stage: "dark"|"lit"|"reset", on} }
//   following = phones here now; players = phones that played (answered or tapped after the promise) = who is ranked; taps = the
//   room's taps in this run. crowd: "full" = the room can have a last place (room.lastPlace in ad-copy.json is on, lastPlaceMin
//   players are here and one of them can be it), "few" = somebody played, "none"; once the lights are out it stays "full".
//   ask.n is null while the question is open wherever there is something to give away (a choice that is worth points: real or
//   fake, the ballot): only total, waiting and following, and who leads is in no view. The promise, join and cheer count in the
//   open; join and cheer also say who: [{name, key, option}], in the order they came (people's lights, their reactions).
//   ask.live: it can be answered; ask.lead = ms until then; ask.left = ms to answer in (all of them before it is live; null
//   without a limit); ask.closesAt = server ms, null without a limit and while held.
//   ask.total = answers (kind taps: taps); ask.waiting = phones here that haven't answered yet (the laptop's vote isn't one).
//   taps: target = perPhone x half the phones here (at least 2), fixed when the question opens; level = taps / target, 0..1, no
//   help from the clock; full = level 1; ready = see room.ready(). Full AND ready: the film closes it.
//   outcome = an option's key | "tie" | "none" (nobody); push: "made" (full) | "short" | "none", seconds = how long it could be
//   answered (a pause isn't counted). A ballot (a question "from": "currentVote") can't end in a tie: between two leaders the one
//   that got to its number first wins (outcome = its key, tied: true). correct = the right answer (real or fake), only in the
//   result: while the question is open nothing gives it away, so its bonus lands when it closes.
//   moment.on = somebody was chosen; WHO is nobody's business but that phone's: no view names it, and with a last place the
//   board (top: 5 at most) stops above the lowest rank.
//   MeView = { name, key, points, rank|null, of, ahead, behind, answers: {id: key}, taps, lines: [{id, label, value, points}], total,
//     moment: null | {id, stage, you}, penalty: null | text }
//   of = how many are ranked; ahead / behind = {name, points} of the neighbours on the board, or null (behind never points at
//   last place); lines = the receipt, in order, only what this phone did: the promise first, worth 0. moment.you: it is you (from
//   "lit" on); penalty = last place's task (ad-copy.json), on that phone from then on. After "reset" the numbers here stay what
//   they were (the receipts print them): whoever shows a score shows 0.
//   Equal points: whoever got there first ranks higher. So a tie for last place goes to whoever got there later.

export const STAGE_DEVICE = "stage"; // the laptop: it votes and taps, it is never ranked and never "following"
export const GRACE_MS = 1500; //        an answer that was on its way when the time ran out still counts (until the stage closes it)
export const EARLY_MS = 300; //         and one that came this much before the question went live (the phone's clock runs ahead)
export const TAP_MAX = 20; //           taps in one call
export const TAP_RATE = 15; //          taps that count per device in any one second
export const TOP_MAX = 5;
export const LAST_STAGES = ["dark", "lit", "reset"];
const MAX_DEVICES = 200; //             forgotten first: phones that left without an answer
const LABELS = { promise: "GOAL", join: "JOINED", push: "TAPS", cheer: "REACTED", fake: "REAL OR FAKE", penalty: "BALLOT" };
const JOINED = "The group"; //          JOINED ... The group (the question says "Join the group")

const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : d);
const str = (v, n = 200) => String(v == null ? "" : v).slice(0, n);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* What createRoom needs, from the film's script (ad-copy.json: "room") and the family (family.json: currentVote, whose
   options the app shows as o0, o1, ... in this order, with exactly these texts; the phones show the script's short ones). */
export function roomSetup(copy, family) {
  const r = (copy && copy.room) || {}, vote = (family && family.currentVote) || {}, qs = r.questions || {};
  const ballot = Object.values(qs).find((q) => q && q.from === "currentVote"), short = ballot && Array.isArray(ballot.short) ? ballot.short : [];
  return {
    questions: qs,
    penaltyOptions: (Array.isArray(vote.options) ? vote.options : []).map((o, i) => ({ key: "o" + i, text: str(o && o.text), ...(short[i] ? { short: str(short[i], 60) } : {}) })),
    lastPlace: { on: r.lastPlace !== false && !!r.lastPlaceTask, min: Math.max(2, int(r.lastPlaceMin, 5)), task: str(r.lastPlaceTask) },
  };
}

/* ad-copy.json's questions, checked: {id: {id, kind, title, sub, photo, react, options, points, bonus, correct, perPlayer, perPhone,
   label, first, secret, named}} */
function readQuestions(questions, penaltyOptions) {
  const out = {};
  for (const [id, q] of Object.entries(questions && typeof questions === "object" ? questions : {})) {
    if (!q || typeof q !== "object" || !/^[a-z][a-z0-9_-]{0,30}$/i.test(id) || own(Object.prototype, id)) continue;
    const vote = q.from === "currentVote", kind = q.kind === "taps" ? "taps" : "pick", react = q.react === true;
    const list = vote ? penaltyOptions : q.options;
    const options = (Array.isArray(list) ? list : []).map((o, i) => (typeof o === "string" ? { key: "o" + i, text: str(o) } : { key: str(o && o.key, 40), text: str(o && o.text), ...(o && o.short ? { short: str(o.short, 60) } : {}) })).filter((o) => o.key);
    out[id] = {
      id, kind, title: str(q.title), sub: str(q.sub), photo: q.photo ? str(q.photo, 40) : null, react, options,
      points: int(q.points), bonus: int(q.bonus), correct: q.correct != null && options.some((o) => o.key === q.correct) ? String(q.correct) : null,
      perPlayer: Math.max(1, int(q.perPlayer, 25)), perPhone: Math.max(1, int(q.perPhone, 18)), label: str(LABELS[id] || id, 40).toUpperCase(), first: vote,
      secret: kind === "pick" && !react && options.length > 1 && int(q.points) > 0, // there is something to give away
      named: kind === "pick" && (react || options.length === 1),
    };
  }
  return out;
}

export function createRoom({ questions = {}, penaltyOptions = [], lastPlace = null, now = Date.now } = {}) {
  let defs = {}, rule = { on: false, min: 5, task: "" };
  const devices = new Map(); // id -> {id, stage, key, name, base, here, up, since, seq, taps, recent, points, lastAt}
  const answers = new Map(); // question id -> Map(device -> {key, at: the first answer, since: this answer})
  const listeners = new Set();
  let results = {}, ask = null, run = 0, phase = "lobby", seq = 0, ranks = null;
  let pushAt = null; //  when this run's first tapping started: who came later had no fair chance, and can't be last
  let moment = null; //  {stage, device: who is last (the server's secret), or null}
  let sentenced = null; // the device that has the penalty, from "lit" until the next run
  const roomCounts = { reactions: 0, comments: 0 };

  const changed = () => { ranks = null; for (const fn of [...listeners]) { try { fn(); } catch {} } };
  function configure({ questions: q = null, penaltyOptions: o = null, lastPlace: l = null } = {}) {
    if (o) penaltyOptions = o;
    if (q) questions = q;
    if (l) rule = { on: !!l.on && !!l.task, min: Math.max(2, int(l.min, 5)), task: str(l.task) };
    defs = readQuestions(questions, penaltyOptions);
    if (ask && !defs[ask.id]) ask = null;
    changed();
  }

  /* ---------------- the phones */
  function record(id) {
    let d = devices.get(id);
    if (!d) {
      if (devices.size >= MAX_DEVICES) { const old = [...devices.values()].find((x) => !x.here && !x.stage && !said(x)); if (old) forget(old.id); }
      d = { id, stage: id === STAGE_DEVICE, key: null, name: null, base: null, here: false, up: false, since: now(), seq: ++seq, taps: 0, recent: [], points: 0, lastAt: 0 };
      devices.set(id, d);
    }
    return d;
  }
  const forget = (id) => { devices.delete(id); for (const m of answers.values()) m.delete(id); };
  const said = (d) => d.taps > 0 || [...answers.values()].some((m) => m.has(d.id)); // anything at all on record
  const played = (d) => !d.stage && (d.taps > 0 || [...answers].some(([id, m]) => id !== "promise" && m.has(d.id)));
  /* "Grandma", then "Grandma 2": the lowest number nobody else has; a phone keeps its name until it follows as someone else */
  function nameIt(d, who) {
    const base = str(who && who.name, 24).trim() || "Guest";
    d.key = who && who.key ? str(who.key, 40) : null;
    if (d.base === base && d.name) return false;
    const taken = new Set([...devices.values()].filter((x) => x !== d && x.base === base).map((x) => x.name));
    let n = 1;
    while (taken.has(n === 1 ? base : `${base} ${n}`)) n++;
    d.base = base; d.name = n === 1 ? base : `${base} ${n}`;
    return true;
  }
  const isDevice = (id) => typeof id === "string" && id.length > 0 && id.length <= 64;
  function seen(id, who = {}) {
    if (!isDevice(id) || id === STAGE_DEVICE) return null;
    const d = record(id), key = d.key, named = nameIt(d, who);
    d.up = true;
    if (!d.here || named || key !== d.key) { d.here = true; changed(); }
    return d.name;
  }
  function up(id, on) { // nobody sees this: it only decides whom the light can reach
    const d = devices.get(id);
    if (d && !d.stage) d.up = !!on && d.here;
  }
  function gone(id) {
    const d = devices.get(id);
    if (d && d.here) { d.here = d.up = false; changed(); }
  }
  const here = () => [...devices.values()].filter((d) => d.here);

  /* ---------------- the score: a phone's receipt, line by line; its points are the sum */
  const answerOf = (id, device) => { const m = answers.get(id), a = m && m.get(device); return a || null; };
  const optionOf = (def, key) => def.options.find((x) => x.key === key) || { key, text: key };
  const tapPoints = (def, taps) => (taps ? Math.min(def.points, Math.max(1, Math.round((def.points * taps) / def.perPlayer))) : 0);
  function lines(d) {
    const out = [];
    for (const def of Object.values(defs)) {
      if (def.kind === "taps") { if (d.taps) out.push({ id: def.id, label: def.label, value: String(d.taps), points: tapPoints(def, d.taps) }); continue; }
      const a = answerOf(def.id, d.id);
      if (!a) continue;
      const right = own(results, def.id) && def.correct !== null && a.key === def.correct; // known only once it is closed
      const o = optionOf(def, a.key);
      out.push({ id: def.id, label: def.label, value: def.id === "join" ? JOINED : o.short || o.text, points: def.points + (right ? def.bonus : 0) });
    }
    return out;
  }
  const sum = (d) => lines(d).reduce((n, l) => n + l.points, 0);
  /* after anything a phone did: its points now, and when it got the last one (equal points: the earlier one ranks higher) */
  function score(d, at = now()) {
    const p = sum(d);
    if (p > d.points) d.lastAt = Math.max(d.lastAt, at);
    d.points = p;
  }
  function ranked() {
    if (!ranks) {
      ranks = [...devices.values()].filter(played).sort((a, b) => b.points - a.points || a.lastAt - b.lastAt || a.seq - b.seq)
        .map((d, i) => ({ id: d.id, name: d.name, key: d.key, points: d.points, rank: i + 1 }));
    }
    return ranks;
  }
  const shown = ({ name, key, points: p, rank }) => ({ name, key, points: p, rank });

  /* ---------------- last place: the lowest on the board whose phone can light up now, and who had a fair chance */
  function lowest() {
    const list = ranked();
    for (let i = list.length - 1; i >= 0; i--) { const d = devices.get(list[i].id); if (d.here && d.up && (pushAt === null || d.since <= pushAt)) return d.id; }
    return null;
  }
  function crowd() {
    if (moment && moment.device) return "full"; // it has begun: the film doesn't change its mind
    const list = ranked();
    if (!list.length) return "none";
    return rule.on && list.filter((r) => devices.get(r.id).here).length >= rule.min && lowest() ? "full" : "few";
  }
  /* is the lowest rank a secret here? (then the board stops above it, and nobody is told that they are just ahead of it) */
  const hush = () => rule.on && ranked().length >= rule.min;
  function last(stage) {
    if (stage === null) { if (moment) { moment = null; changed(); } return true; }
    if (!LAST_STAGES.includes(stage)) return false;
    if (moment && moment.stage === stage) return true; // asked twice
    if (stage === "dark") moment = { stage, device: crowd() === "full" ? lowest() : null };
    else if (stage === "lit") {
      const d = moment && moment.device ? devices.get(moment.device) : null;
      moment = { stage, device: d && d.here && d.up ? d.id : d || crowd() === "full" ? lowest() : null };
      sentenced = moment.device;
    } else moment = { stage, device: moment && moment.stage === "lit" ? moment.device : null };
    changed();
    return true;
  }

  /* ---------------- the questions */
  const leadLeft = () => (ask.held ? ask.lead : Math.max(0, ask.liveAt - now()));
  const timeLeft = () => (ask.held ? ask.left : ask.closesAt === null ? null : Math.max(0, ask.closesAt - Math.max(now(), ask.liveAt)));
  const overdue = () => ask.closesAt !== null && !ask.held && now() > ask.closesAt + GRACE_MS;
  const early = () => leadLeft() > EARLY_MS;
  const tapsIn = () => [...devices.values()].reduce((n, d) => n + d.taps, 0);
  const level = () => Math.min(1, tapsIn() / ask.target);
  function tally(def) {
    const counts = Object.fromEntries(def.options.map((o) => [o.key, 0])), lastAt = {};
    let total = 0;
    for (const a of (answers.get(def.id) || new Map()).values()) {
      if (!own(counts, a.key)) continue;
      counts[a.key]++; total++;
      lastAt[a.key] = Math.max(lastAt[a.key] || 0, a.since); // when it got to this number
    }
    return { counts, total, lastAt };
  }
  const whoIn = (def) => [...(answers.get(def.id) || new Map())].map(([id, a]) => ({ d: devices.get(id), a })).filter((x) => x.d && !x.d.stage).sort((x, y) => x.a.at - y.a.at)
    .map(({ d, a }) => ({ name: d.name, key: d.key, option: a.key }));
  function percent(counts, total) {
    const keys = Object.keys(counts), pct = Object.fromEntries(keys.map((k) => [k, total ? Math.round((100 * counts[k]) / total) : 0]));
    if (keys.length === 2 && total) { const [a, b] = keys, [big, small] = counts[a] >= counts[b] ? [a, b] : [b, a]; pct[small] = 100 - pct[big]; } // 88 + 12, never 88 + 13
    return pct;
  }
  function resultOf(def) {
    if (def.kind === "taps") {
      const total = tapsIn(), people = [...devices.values()].filter((d) => d.taps > 0).length, t = ask.held ? ask.heldAt : now();
      const seconds = Math.round(Math.max(0, t - ask.liveAt) / 100) / 10;
      return { outcome: total >= ask.target ? "made" : total ? "short" : "none", total, counts: { taps: total }, pct: {}, people, target: ask.target, seconds };
    }
    const { counts, total, lastAt } = tally(def);
    const best = Math.max(0, ...Object.values(counts)), top = def.options.filter((o) => counts[o.key] === best).map((o) => o.key);
    let outcome = !total ? "none" : top.length === 1 ? top[0] : "tie";
    const tied = outcome === "tie";
    if (tied && def.first) outcome = top.reduce((a, b) => (lastAt[b] < lastAt[a] ? b : a)); // a ballot has to say something
    return { outcome, total, counts, pct: percent(counts, total), ...(def.named ? { who: whoIn(def) } : {}), ...(tied ? { tied: true } : {}), ...(def.correct !== null ? { correct: def.correct } : {}) };
  }
  function shut() { // the open question gets its result; a right answer gets its bonus now (dated when it was given)
    const def = defs[ask.id];
    results[def.id] = resultOf(def);
    ask = null;
    if (def.correct !== null) for (const [id, a] of answers.get(def.id) || []) { const d = devices.get(id); if (d && a.key === def.correct) score(d, a.since); }
    return results[def.id];
  }
  function open(id, ms = null, lead = 0) {
    const def = own(defs, String(id)) ? defs[id] : null;
    if (!def) return false;
    const t = now(), limit = Number.isFinite(ms) && ms !== null && ms > 0 ? Math.min(Math.round(ms), 600000) : null;
    if (ask && ask.id === id) { if (ask.held) ask.left = limit; else ask.closesAt = limit === null ? null : Math.max(t, ask.liveAt) + limit; changed(); return true; }
    if (ask) shut();
    if (own(results, id)) { // asked again: from the start
      delete results[id];
      if (def.kind === "taps") for (const d of devices.values()) { d.taps = 0; d.recent = []; } else answers.delete(id);
      for (const d of devices.values()) score(d);
    }
    const liveAt = t + Math.min(int(lead), 30000);
    ask = { id, openedAt: t, liveAt, closesAt: limit === null ? null : liveAt + limit, held: false, left: null, lead: 0, heldAt: 0, ready: false, target: def.perPhone * Math.max(2, Math.ceil(here().length / 2)) };
    if (def.kind === "taps" && pushAt === null) pushAt = t;
    changed();
    return true;
  }
  function ready(id = ask && ask.id) {
    if (!ask || ask.id !== id) return false;
    if (!ask.ready) { ask.ready = true; changed(); }
    return true;
  }
  function hold(id = ask && ask.id) {
    if (!ask || ask.id !== id || ask.held) return false;
    ask.left = timeLeft(); ask.lead = leadLeft(); ask.heldAt = now();
    ask.held = true; ask.closesAt = null;
    changed();
    return true;
  }
  function resume(id = ask && ask.id) {
    if (!ask || ask.id !== id || !ask.held) return false;
    const t = now();
    ask.liveAt += t - ask.heldAt; // the pause never happened
    ask.closesAt = ask.left === null ? null : Math.max(t, ask.liveAt) + ask.left;
    ask.held = false; ask.left = null;
    changed();
    return true;
  }
  function close(id = ask && ask.id) {
    if (!ask || ask.id !== id) return id != null && own(results, String(id)) ? results[id] : null;
    const r = shut();
    changed();
    return r;
  }

  /* ---------------- what the room does */
  function actor(device) { const d = record(device); if (!d.name && !d.stage) nameIt(d, {}); if (d.here) d.up = true; return d; }
  function answer(device, id, key) {
    const def = ask && ask.id === id ? defs[ask.id] : null;
    if (!isDevice(device) || !def || def.kind !== "pick" || early() || overdue() || !def.options.some((o) => o.key === key)) return { ok: false, changed: false };
    const d = actor(device), t = Math.max(now(), ask.held ? 0 : ask.liveAt);
    if (!answers.has(id)) answers.set(id, new Map());
    const m = answers.get(id), was = m.get(device);
    if (was && was.key === key) return { ok: true, changed: false };
    m.set(device, { key, at: was ? was.at : t, since: t });
    score(d, t);
    changed();
    return { ok: true, changed: true };
  }
  function tap(device, n = 1) {
    const def = ask ? defs[ask.id] : null, k = Math.min(TAP_MAX, int(n));
    if (!isDevice(device) || !def || def.kind !== "taps" || ask.held || early() || overdue() || !k) return { ok: false, n: 0 };
    const d = actor(device), t = now();
    d.recent = d.recent.filter((x) => t - x.t < 1000 && t >= x.t);
    const take = Math.min(k, Math.max(0, TAP_RATE - d.recent.reduce((s, x) => s + x.n, 0)));
    if (take) { d.recent.push({ t, n: take }); d.taps += take; score(d, t); changed(); }
    return { ok: true, n: take };
  }
  function count(kind) {
    const what = kind === "reaction" ? "reactions" : kind === "comment" ? "comments" : null;
    if (!what || phase === "over") return false; // the receipts are out: the numbers stand
    roomCounts[what]++;
    changed();
    return true;
  }

  /* ---------------- the show */
  function wipe({ promise = null } = {}) {
    results = promise && promise.result ? { promise: promise.result } : {};
    answers.clear();
    if (promise && promise.answers) answers.set("promise", promise.answers);
    roomCounts.reactions = 0; roomCounts.comments = 0;
    pushAt = moment = sentenced = null;
    for (const d of [...devices.values()]) {
      Object.assign(d, { taps: 0, recent: [], points: 0, lastAt: 0 });
      if (!d.here && !d.stage && !said(d)) forget(d.id); // left, and nothing on record
    }
  }
  function toLobby({ fresh = false } = {}) {
    if (phase === "lobby" && !fresh && ask && ask.id === "promise" && !Object.keys(results).length) return; // it is the lobby already
    phase = "lobby"; ask = null;
    wipe();
    if (!open("promise", null)) changed();
  }
  function startRun() {
    if (ask && ask.id !== "promise") ask = null;
    run++; phase = "run";
    wipe({ promise: { answers: answers.get("promise"), result: results.promise } });
    changed();
  }
  function finish() {
    if (phase === "over") return;
    if (ask) shut();
    phase = "over";
    changed();
  }

  /* ---------------- what everyone sees */
  function viewAsk() {
    const def = defs[ask.id], pick = def.kind === "pick", c = pick ? tally(def) : null, lead = leadLeft();
    return {
      id: def.id, kind: def.kind, title: def.title, sub: def.sub, ...(def.photo ? { photo: def.photo } : {}), ...(def.react ? { react: true } : {}),
      options: pick ? def.options.map((o) => ({ ...o, n: def.secret ? null : c.counts[o.key] })) : [],
      total: pick ? c.total : tapsIn(), waiting: here().filter((d) => (pick ? !answerOf(def.id, d.id) : !d.taps)).length, ...(def.named ? { who: whoIn(def) } : {}),
      openedAt: ask.openedAt, liveAt: ask.liveAt, closesAt: ask.closesAt, live: lead === 0, lead, left: timeLeft(), held: ask.held,
      level: pick ? 0 : Math.round(level() * 1000) / 1000, ...(pick ? {} : { target: ask.target, full: tapsIn() >= ask.target, ready: ask.ready }),
    };
  }
  function view() {
    const list = ranked();
    return {
      run, phase, following: here().length, players: list.length, crowd: crowd(), reactions: roomCounts.reactions, comments: roomCounts.comments, taps: tapsIn(),
      ask: ask ? viewAsk() : null,
      results: Object.fromEntries(Object.entries(results).map(([id, r]) => [id, { ...r, counts: { ...r.counts }, pct: { ...r.pct } }])),
      top: list.slice(0, hush() ? Math.min(TOP_MAX, list.length - 1) : TOP_MAX).map(shown),
      moment: moment ? { id: "last", stage: moment.stage, on: !!moment.device } : null,
    };
  }
  function me(device) {
    const d = devices.get(device), list = ranked(), i = d ? list.findIndex((x) => x.id === device) : -1;
    const by = (r) => (r ? { name: r.name, points: r.points } : null), next = i >= 0 ? list[i + 1] : null;
    return {
      name: d ? d.name : null, key: d ? d.key : null, points: d ? d.points : 0, rank: i >= 0 ? i + 1 : null, of: list.length,
      ahead: i > 0 ? by(list[i - 1]) : null, behind: next && !(hush() && i + 2 === list.length) ? by(next) : null,
      answers: Object.fromEntries([...answers].filter(([, m]) => d && m.has(device)).map(([id, m]) => [id, m.get(device).key])),
      taps: d ? d.taps : 0, lines: d ? lines(d) : [], total: d ? d.points : 0,
      moment: moment ? { id: "last", stage: moment.stage, you: !!d && moment.stage !== "dark" && moment.device === device } : null,
      penalty: d && sentenced === device ? rule.task : null,
    };
  }
  function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  configure({ lastPlace });
  return {
    seen, up, gone, startRun, toLobby, finish, open, ready, wake: changed, hold, resume, close, answer, tap, last, count, view, me, on, configure,
    get phase() { return phase; }, get run() { return run; }, get asking() { return ask ? ask.id : null; },
  };
}
