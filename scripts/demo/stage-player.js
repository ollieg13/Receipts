/* The self-playing show: the stage page plays the whole 5-minute demo by itself, the way the presenter would.
   Served by scripts/demo/stage.mjs at /__stage/player.js (read on every request) and loaded by scripts/demo/stage.html
   after its own script, so window.Stage exists (its config may still be loading: the player waits for it).

   CONTRACT [C] (this file + the window.Stage block at the end of stage.html)
     window.StagePlayer = { play(opts?), pause(), resume(), stop(), get state, get busy, page, script, totalMs, setShow(steps|null) }
       play({fast?, reset?})  starts the show. Before it: unless the demo is fresh (serverState().fresh === true and the
                              Day-1 phone shows the sign-in screen), POST /__stage/reset (the same as npm run demo:reset)
                              and wait until every phone has restarted and drawn. reset: true forces it, false skips it.
                              fast: no waiting for the doc's times or for speaking (a quick check, about a minute).
                              play() while paused or stuck = resume(); while playing = nothing.
       pause() / resume()     between two taps (a tap or a typing run in progress finishes first); the show's clock stops
                              while paused, so the doc's times move on by the pause. Paused while "resetting", the reset
                              finishes and the show holds before its first step.
       stop()                 ends the run at once (nothing more is sent to the phones); state "idle"
       state                  "idle" | "resetting" | "playing" | "paused" | "done" | "error"
       busy                   a run is on (getting ready, playing, paused or stuck): "error" + busy = stuck (P, or → on
                              the stage, carries on); "error" without busy = the run ended
       page                   this page's id (in every report, so the terminal follows the page that plays)
       script                 [{id, at, scene, beat, label, say, cue?}] the show (at: seconds from the start; cue: the word
                              the step's line waits at for its moment, see "player:cue")
       setShow(steps)         plays these steps instead (tests, experiments); null = the show again
     Events on window (CustomEvent detail):
       "player:state"  {state, error?, step?}
       "player:step"   {index, total, id, scene, beat, say, label, atMs, durationMs, speakMs, elapsedMs, cue}
                       durationMs = until the next step's time (at least the time to say the words); speakMs = the time to
                       say the words alone (2.6 words a second), for a karaoke highlight. cue = null, or {word, speakMs}:
                       say only the words before word number `word` (in speakMs), then hold until "player:cue"
       "player:cue"    {index, word, speakMs}   the moment the rest of the line belongs to (the post step: "Photo, post,
                       plus 15: I'm first." waits for the Post tap); say words `word`.. in speakMs. The step holds until
                       they are said (the next step may start a little later than its time)
       "player:aim"    {phone, label, rect, stageRect, durationMs}   the finger is about to tap there (durationMs from now)
       "player:tap"    {phone, label, rect, stageRect}               a tap; rect in the phone's CSS px ({x, y, w, h, vw, vh}
                       from the bridge), stageRect = the same box in stage-page px (getBoundingClientRect space)
       "player:type"   {phone, text, rect, stageRect, durationMs}    typing starts (the password shows as dots)
       "player:action" {phone, label}                                what the player is doing now ("Day 1: tap Invite")
     A bump of play.requested in /__stage/state (POST /__stage/play: npm run demo:autoplay) starts play() (with
     play.fast / play.reset when the server passes them on); while paused or stuck it resumes.
     Reports: POST /__stage/player {state, step, total, scene, beat, say, label, elapsedMs, error, page} on every state, step
     and action change, and every 2 s while a run is on (5 s when idle), so the terminal can follow; failures are ignored.
     A retired page (Stage.retired: a newer stage window took over) reports nothing.
     A sleeping Mac (or a page frozen for more than 6 s while it was in front) doesn't eat into the show: the show's clock
     skips that gap, so the steps after it keep their pace instead of rushing to catch up with the wall clock.

   THE SHOW: the same steps, words and times as the old scripts/demo/autoplay.mjs show() (the presenter's script; keep them
   in step with demo/README.md "The show"): Title 0:00, Day 1 0:25, start a party 0:40, invite 1:05, Mom 1:15, everyone
   1:25, Five weeks later 1:40, post 1:55, the reactions right after (2:06 at the earliest), void 2:30, vote 3:00,
   standings 3:30, coming next 4:05, end about 4:40 (the run is "done" at 4:40). A step that is ready early waits for its
   time; one that runs late starts the next one late (the next time catches it up). The words are held for as long as
   saying them takes.

   HOW A TAP WORKS (robust on a projector): wait for the button (25 s; a step can say it is already done, e.g. "already on
   Home" for Skip), aim (player:aim), tap (the bridge: el.click() on the app's own button), then wait for an explicit
   "after" condition (the next screen). If it doesn't come and the button is still there and enabled, tap once more; then
   it is an error. Taps that must never happen twice (Create party) wait longer instead. The workout photo goes straight
   into the composer's file input (never the Photo button: that would open the Mac's file picker on the projector):
   /__stage/live-photo, else a drawn 1080x1080 picture.
   A step that still fails stops the show where it is: state "error" with the reason, and a toast. The presenter can do
   that step by hand and press P (play/resume): the show carries on with the next step. Esc (stop) ends it.
   The reactions beat scrolls Ollie's, Mom's and Grandma's feeds to Ollie's new post (its id from the live feed's post
   event; the bridge's reveal), so the real hearts and comment counts tick up on screen; the void beat scrolls Mom and
   Grandma back to the top (their rank cards).
   Commands go to each phone's bridge (scripts/demo/demo-bridge.js, contract [B]) by postMessage; an answer counts only
   from that phone's own origin and window. After each tap the stage takes the keyboard back (Stage.takeKeys()), so P and
   Esc keep working. */
(function () {
  "use strict";
  if (window.StagePlayer) return;
  const CMD = "receipts-stage", BRIDGE = "receipts-demo-bridge";
  const END_S = 280; // about 4:40: the end of "Coming next" (the doc's budget)
  const WPS = 2.6; // speaking pace, words a second (the old autoplay's say())

  /* ------------------------------------------------------------ the show's data
     Defaults = demo/gullick/day1.json, family.json and live.json (tests/demo-bridge.test.mjs checks they still match);
     Stage.config.autoplay, if the stage server ever sends one, wins. No password here: the Day-1 phone's bridge types
     the shared demo password itself (typeSecret). */
  const DEFAULTS = {
    email: "ollie@example.com", name: "Ollie", colorIdx: 6, colorButton: "Color 7", partyName: "Gullick Family",
    description: "Family workouts, runs and walks", firstPost: "First one in! Morning walk 🌤️",
    fakePostId: "w0_matthew_fake", liveTask: "t_workout", note: "Morning workout 💪", penalty: "Rake the leaves",
  };
  /* what the ad's voiceover says (scripts/demo/ad-copy.json, npm run demo:ad): the show's timing follows these words */
  const SAY = {
    title: "Every family makes plans. Work out more. Read more. Help around the house. And by Wednesday they're gone. Meet Receipts: the weekly game for families and friend groups. Do the thing, post a photo as proof, and score points. Finish last and you do the penalty everyone votes on.",
    signup: "It starts with a brand-new phone. An email, a password and you're in.",
    create: "Start a party for your crew. Name it, describe it in one sentence, and Receipts suggests the tasks, each one worth points. Workouts, reading, chores you choose.",
    invite: "Then share one link. That's the whole invite.",
    join: "Mom taps it and she's in.",
    family: "Soon the whole family's playing. Thirteen players. One scoreboard. And of course Grandma posts first.",
    home: "Five weeks later. Monday morning. Ollie's in third place, five points behind his cousin Matthew.",
    post: "So Ollie does his workout. Tap plus. Pick the task. Add the photo. Post. Plus fifteen points and he's in first.",
    reacts: "And everyone sees it, instantly. Grandma loves it. Mom's on fire. And Matthew? Not thrilled. When the whole family's watching you actually do the thing.",
    void: "Now Matthew. Void! Matthew claimed he ran twenty-six miles before breakfast but the photo is a couch. Minus fifteen points: he drops from twenty-one to six. Nice try, Matthew.",
    vote: "Joe's in last place so Joe does a penalty. Ollie casts the final ballot and the verdict is in. Joe rakes the leaves at Grandma's. And yes he'll need receipts. Every week, the family suggests the penalty and everyone votes in secret.",
    standings: "Every Monday, the standings reset. Win weeks. Build streaks. Earn badges. And keep every photo. Last place this week could be first place next week.",
    next: "Coming soon: the iPhone app, with push notifications. Invites by QR code. Sign in with Apple. Home-screen widgets with your rank. And a family jury for suspicious posts. Receipts. Do the thing. Post the proof.",
  };

  /* Conditions (what a phone shows): "selector" | {sel, text?, enabled?} | {any: [...]} | {all: [...]} | {not: c}.
     Actions: {do: "stage" | "tap" | "type" | "secret" | "photo" | "wait" | "click" | "scroll" | "sleep", ...}. */
  const act = (s) => `[data-act="${s}"]`; // the app's own buttons; tabs are tapped in the dock (.dock-btn): the rank card on
  // Home is a [data-act="tab"][data-tab="standings"] too, but a presenter taps the tab bar
  const HOME = { all: [".app-shell", { not: ".tut" }] }; // inside the party, no tour on top
  const stage = (scene, beat) => ({ do: "stage", scene, beat });
  const wordAt = (say, w) => String(say).trim().split(/\s+/).indexOf(w); // -1: no cue
  const tap = (phone, label, target, o) => Object.assign({ do: "tap", phone, label, target }, o || {});
  function buildShow(o) {
    const fake = `${act("toggle-void")}[data-id="${o.fakePostId}"]`;
    const reviewReady = { all: [act("onb-confirm-review"), { any: [".ai-row", ".alert.note"] }] };
    return [
      { id: "title", at: 0, scene: "title", beat: "title", label: "Title", say: SAY.title, acts: [stage("title", "title")] },
      { id: "signup", at: 25, scene: "day1", beat: "signup", label: "Sign up", say: SAY.signup, acts: [
        stage("day1", "signup"),
        tap("day1", "Create account", `${act("fb-mode")}[data-v="signup"]`, { done: `${act("fb-mode")}[data-v="signup"][aria-current="true"]`, after: `${act("fb-mode")}[data-v="signup"][aria-current="true"]`, afterMs: 4000 }),
        { do: "type", phone: "day1", sel: "#fb-email", text: o.email },
        { do: "secret", phone: "day1", sel: "#fb-pass", name: "password" },
        tap("day1", "Create account (the button)", act("fb-email-submit"), { after: `${act("onb-mode")}[data-mode="create"]`, afterMs: 25000, afterLabel: "Let's get started" }),
      ] },
      { id: "create", at: 40, scene: "day1", beat: "create", label: "Start a party", say: SAY.create, acts: [
        stage("day1", "create"),
        tap("day1", "Start a party", `${act("onb-mode")}[data-mode="create"]`, { done: "#f-party", after: "#f-party" }),
        { do: "type", phone: "day1", sel: "#f-party", text: o.partyName },
        { do: "type", phone: "day1", sel: "#f-name", text: o.name },
        tap("day1", o.colorButton || "the colour", `${act("av-color")}[data-i="${o.colorIdx}"]`, { after: `${act("av-color")}[data-i="${o.colorIdx}"].on`, afterMs: 3000, settle: 300 }),
        tap("day1", "Continue", act("onb-continue-basics"), { after: `${act("onb-pick-mode")}[data-mode="themed"]` }),
        tap("day1", "Suggested task list", `${act("onb-pick-mode")}[data-mode="themed"]`, { after: "#f-theme" }),
        { do: "type", phone: "day1", sel: "#f-theme", text: o.description },
        tap("day1", "Suggest tasks", act("onb-theme-generate"), { after: reviewReady, afterMs: 30000, afterLabel: "the task list" }),
        // Create party has no busy state: a second tap would make a second party, so it is tapped once, after the list
        // has finished drawing, and given long enough. Then the tour (or Home, when the app skips the tour).
        tap("day1", "Create party", act("onb-confirm-review"), { ready: reviewReady, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 45000, retap: false, afterLabel: "the new party" }),
        tap("day1", "Skip (the tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 30000 }),
      ] },
      { id: "invite", at: 65, scene: "day1", beat: "invite", label: "Invite", say: SAY.invite, acts: [
        tap("day1", "Invite", act("share-invite"), { after: { sel: ".sheet", text: "Invite" }, afterLabel: "the invite sheet" }),
        stage("day1", "invite"),
      ] },
      { id: "join", at: 75, scene: "day1", beat: "join", label: "Mom joins", say: SAY.join, acts: [
        stage("day1", "join"), // the stage's Next opens the invite link on Mom's phone
        tap("mom", "Join the party", act("do-join"), { wait: 30000, nudge: "invite", nudgeAfterMs: 12000, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 15000, afterLabel: "the party on Mom's phone" }),
        { do: "click", phone: "day1", target: act("close-modal"), label: "close the invite" },
        tap("mom", "Skip (Mom's tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 6000, optional: true }),
      ] },
      { id: "family", at: 85, scene: "day1", beat: "family", label: "Everyone's in", say: SAY.family, acts: [
        stage("day1", "family"),
        { do: "wait", phone: "day1", cond: { sel: "body", text: String(o.firstPost || "First one in").slice(0, 12) }, ms: 40000, optional: true, label: "the family joins; waiting for Grandma's first post" },
      ] },
      { id: "home", at: 100, scene: "later", beat: "home", label: "Monday", say: SAY.home, acts: [
        stage("later", "home"),
        { do: "wait", phone: "ollie", cond: act("open-create"), ms: 40000, label: "Ollie's phone to load" },
      ] },
      { id: "post", at: 115, scene: "later", beat: "post", label: "Post", say: SAY.post, acts: [
        stage("later", "post"),
        tap("ollie", "+ (post)", act("open-create"), { after: `${act("pick-task")}[data-id="${o.liveTask}"]` }),
        tap("ollie", "Workout", `${act("pick-task")}[data-id="${o.liveTask}"]`, { after: act("confirm-log") }),
        { do: "photo", phone: "ollie", target: act("pick-photo"), after: { sel: act("confirm-log"), enabled: true } },
        { do: "type", phone: "ollie", sel: "#log-note", text: o.note },
        tap("ollie", "Post", act("confirm-log"), { after: { not: act("confirm-log") }, afterMs: 10000, afterLabel: "the post", cue: true }),
      ], cue: { word: wordAt(SAY.post, "Post.") } }, // "So Ollie does his workout..." fills the wait; "Post. Plus fifteen..." comes with the Post tap
      { id: "reacts", at: 126, scene: "later", beat: "post", label: "Reactions", say: SAY.reacts, acts: [
        { do: "reveal", member: "ollie", phones: ["ollie", "mom", "grandma"], ms: 6000, optional: true, label: "the phones scroll to Ollie's post" },
        { do: "wait", phone: "ollie", cond: ".badge-n", ms: 30000, optional: true, label: "waiting for the family's reactions (about 15 s)" },
        { do: "sleep", ms: 4000, fastMs: 1000 },
      ] },
      { id: "void", at: 150, scene: "later", beat: "void", label: "Void", say: SAY.void, acts: [
        stage("later", "void"),
        { do: "scroll", phone: "mom", dy: -6000 }, { do: "scroll", phone: "grandma", dy: -6000 }, // back to their rank cards
        tap("ollie", "Standings", `.dock-btn${act("tab")}[data-tab="standings"]`, { after: `${act("board-view")}[data-v="feed"]` }),
        tap("ollie", "Posts", `${act("board-view")}[data-v="feed"]`, { after: fake }),
        tap("ollie", "Void (under Matthew's post)", fake, { done: fake + ".on", after: fake + ".on", afterMs: 5000 }),
        { do: "sleep", ms: 4000, fastMs: 1500 },
      ] },
      { id: "vote", at: 180, scene: "later", beat: "vote", label: "Vote", say: SAY.vote, acts: [
        stage("later", "vote"),
        tap("ollie", "Penalty", `${act("tab")}[data-tab="vote"]`, { after: { sel: act("approve-toggle"), text: o.penalty }, afterMs: 20000, afterLabel: "the ballot" }),
        tap("ollie", "Rake the leaves at Grandma's", { sel: act("approve-toggle"), text: o.penalty }, { done: { sel: act("approve-toggle") + ".picked", text: o.penalty }, after: { sel: act("approve-toggle") + ".picked", text: o.penalty }, afterMs: 4000 }),
        tap("ollie", "Submit ballot", act("submit-ballot"), { after: { not: { sel: act("submit-ballot"), text: "Submit ballot" } }, afterMs: 10000, afterLabel: "the result" }),
        { do: "sleep", ms: 5000, fastMs: 1500 },
      ] },
      { id: "standings", at: 210, scene: "later", beat: "standings", label: "Standings", say: SAY.standings, acts: [
        stage("later", "standings"),
        tap("ollie", "Standings", `.dock-btn${act("tab")}[data-tab="standings"]`, { after: act("board-view") }),
        { do: "click", phone: "ollie", target: `${act("board-view")}[data-v="board"]`, label: "Leaderboard" },
        { do: "sleep", ms: 1200, fastMs: 300 },
        { do: "scroll", phone: "ollie", dy: 500 },
        { do: "sleep", ms: 2500, fastMs: 800 },
        tap("ollie", "Profile", `${act("tab")}[data-tab="you"]`, { after: `${act("tab")}[data-tab="you"][aria-current="true"]`, afterMs: 5000 }),
      ] },
      { id: "next", at: 245, scene: "next", beat: "next", label: "Coming next", say: SAY.next, acts: [stage("next", "next")] },
    ];
  }

  /* ------------------------------------------------------------ small things */
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
  const speakMs = (s) => Math.round((words(s) / WPS) * 1000);
  const holdMs = (s) => Math.max(2000, speakMs(s));
  const ABORT = new Error("stopped");
  const STOPPED = "autoplay stopped"; // the report's label when a run ended in error (P starts a new one); a stuck run keeps its last action
  class StepError extends Error {}
  const emit = (name, detail) => { try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch {} };
  const S = () => window.Stage || null;
  const toast = (t) => { try { S() && S().toast(t); } catch {} };
  const genOf = (s) => (s ? String(s.boot || 0) + ":" + String(s.generation) : null);
  async function whenStage(ms = 30000) {
    const end = Date.now() + ms;
    while (!(S() && S().config)) { if (Date.now() > end) throw new Error("the stage page hasn't loaded its settings"); await rawSleep(100); }
    return S();
  }
  function phoneName(key) { const p = S() && S().phone(key); return (p && p.label) || key; }

  /* ------------------------------------------------------------ talking to the phones (contract [B]) */
  let seq = 0;
  const pending = new Map();
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d || typeof d !== "object" || d.source !== BRIDGE || d.type !== "res") return;
    const p = pending.get(d.id);
    if (!p || e.origin !== p.origin || e.source !== p.win) return;
    pending.delete(d.id);
    clearTimeout(p.timer);
    p.resolve({ ok: !!d.ok, value: d.value, rect: d.rect || null, error: d.error || null });
  });
  /* -> {ok, value, rect, error}; never throws (no answer = {ok: false, error: "no answer"}: the page may be loading) */
  function cmd(key, op, args, ms = 4000) {
    const ph = S() && S().phone(key);
    const win = ph && ph.iframe && ph.iframe.contentWindow;
    if (!win) return Promise.resolve({ ok: false, value: null, error: "no phone " + key });
    const id = "p" + ++seq + "-" + Date.now().toString(36);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, value: null, error: "no answer" }); }, ms);
      pending.set(id, { resolve, timer, origin: ph.origin, win });
      try { win.postMessage({ source: CMD, type: "cmd", id, op, args: args || [] }, ph.origin); }
      catch (err) { clearTimeout(timer); pending.delete(id); resolve({ ok: false, value: null, error: String((err && err.message) || err) }); }
    });
  }
  /* the phone's rect in stage-page px (the phones are scaled with CSS transforms; getBoundingClientRect has them) */
  function toStage(key, r) {
    const ph = S() && S().phone(key);
    if (!ph || !r || !r.vw) return null;
    const b = ph.iframe.getBoundingClientRect(), k = b.width / r.vw;
    return { x: b.left + r.x * k, y: b.top + r.y * k, w: r.w * k, h: r.h * k, scale: k };
  }

  /* conditions: one probe per poll, evaluated here */
  const leaf = (c) => (typeof c === "string" ? { sel: c } : c);
  function leaves(c, out) {
    c = leaf(c);
    if (c.any) c.any.forEach((x) => leaves(x, out));
    else if (c.all) c.all.forEach((x) => leaves(x, out));
    else if (c.not) leaves(c.not, out);
    else out.push(c);
    return out;
  }
  function evaluate(c, it) {
    c = leaf(c);
    if (c.any) return c.any.map((x) => evaluate(x, it)).some(Boolean);
    if (c.all) return c.all.map((x) => evaluate(x, it)).every(Boolean);
    if (c.not) return !evaluate(c.not, it);
    return !!it.next().value;
  }
  /* true / false, or null when the phone didn't answer */
  async function check(key, c) {
    const qs = leaves(c, []).map((q) => ({ sel: q.sel, text: q.text || null, enabled: !!q.enabled }));
    const r = await cmd(key, "probe", [qs], 3000);
    if (!r.ok || !Array.isArray(r.value)) return null;
    return evaluate(c, r.value[Symbol.iterator]());
  }

  /* ------------------------------------------------------------ the player */
  const P = { state: "idle", error: null, run: null, show: null, playSeen: null };
  let runSeq = 0;
  function activeNow(run) { return Date.now() - run.pausedTotal - (run.paused ? Date.now() - run.pausedAt : 0); }
  function elapsed(run) { return run && run.t0 ? Math.max(0, activeNow(run) - run.t0) : 0; }
  async function gate(run) {
    if (run.aborted) throw ABORT;
    while (run.paused || run.stuck) { await rawSleep(80); if (run.aborted) throw ABORT; }
  }
  /* sleeps `ms` of show time (a pause stops the clock) */
  async function sleep(run, ms) {
    const end = activeNow(run) + Math.max(0, ms);
    for (;;) {
      await gate(run);
      const left = end - activeNow(run);
      if (left <= 0) return;
      await rawSleep(Math.min(100, left));
    }
  }
  async function waitFor(run, key, c, ms, nudge) {
    const end = activeNow(run) + ms;
    let nudged = false;
    for (;;) {
      await gate(run);
      if (await check(key, c)) return true;
      if (nudge && !nudged && activeNow(run) > end - ms + nudge.afterMs) { nudged = true; try { nudge.fn(); } catch {} }
      if (activeNow(run) > end) return false;
      await sleep(run, run.fast ? 150 : 250);
    }
  }
  function setState(state, error) {
    P.state = state; P.error = error || null;
    const run = P.run;
    emit("player:state", Object.assign({ state }, error ? { error } : {}, run && run.index >= 0 ? { step: run.index } : {}));
    report(true);
  }
  function setAction(run, phone, label) {
    run.label = label;
    emit("player:action", { phone: phone || null, label });
    report();
  }

  /* reports to the stage server (in order, the latest wins); a retired page (a newer stage window took over) is quiet */
  const PAGE = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const retired = () => { try { return !!(S() && S().retired); } catch { return false; } };
  let reportBusy = false, reportAgain = false;
  function reportBody() {
    const run = P.run, s = run && run.index >= 0 ? run.steps[run.index] : null;
    return {
      state: P.state, step: s ? run.index : null, total: run ? run.steps.length : null, scene: s ? s.scene : null, beat: s ? s.beat : null,
      say: s ? s.say : null, label: run ? run.label || null : null, elapsedMs: run ? Math.round(elapsed(run)) : 0, error: P.error, page: PAGE,
    };
  }
  async function report() {
    if (retired()) return;
    if (reportBusy) { reportAgain = true; return; }
    reportBusy = true;
    try {
      do {
        reportAgain = false;
        try { await fetch("/__stage/player", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reportBody()), signal: AbortSignal.timeout(4000) }); } catch {}
      } while (reportAgain);
    } finally { reportBusy = false; }
  }
  setInterval(() => { const on = P.run && !P.run.finished; if (on || Date.now() - (report.last || 0) > 5000) { report.last = Date.now(); report(); } }, 2000);
  /* the Mac slept (lid shut on battery) or the page froze: the show's clock skips the gap (see the header) */
  let beatAt = Date.now();
  setInterval(() => {
    const t = Date.now(), gap = t - beatAt;
    beatAt = t;
    const run = P.run;
    if (gap < 6000 || document.hidden || !run || run.finished || run.paused) return;
    run.pausedTotal += gap - 1000;
  }, 1000);

  /* ------------------------------------------------------------ actions */
  const settleMs = (run, a) => (run.fast ? 150 : a.settle != null ? a.settle : 550);
  async function moveStage(run, sceneId, beatId) {
    const st = S(), cfg = st.config;
    const si = cfg.scenes.findIndex((s) => s.key === sceneId);
    if (si < 0) throw new StepError(`the stage has no scene "${sceneId}"`);
    const bi = Math.max(0, cfg.scenes[si].beats.findIndex((b) => b.id === beatId));
    const cur = st.state();
    if (cur.scene === si && cur.beat === bi) return;
    const prev = bi > 0 ? [si, bi - 1] : si > 0 ? [si - 1, cfg.scenes[si - 1].beats.length - 1] : null;
    setAction(run, null, `stage: ${cfg.scenes[si].beats[bi].label || cfg.scenes[si].name}`);
    if (prev && cur.scene === prev[0] && cur.beat === prev[1]) st.next(); // the Next button: a beat's action (the invite) runs too
    else st.go(si, bi);
    await sleep(run, run.fast ? 300 : 900);
  }
  async function aimAndTap(run, a, target) {
    const t = leaf(target);
    if (!run.fast) {
      const r = await cmd(a.phone, "rect", [t.sel, t.text || null, { scroll: true }], 5000);
      if (r.ok && r.value) {
        emit("player:aim", { phone: a.phone, label: a.label, rect: r.value, stageRect: toStage(a.phone, r.value), durationMs: 380 });
        await sleep(run, 380);
      }
    }
    await gate(run);
    const r = await cmd(a.phone, "click", [t.sel, t.text || null], 6000);
    if (r.ok && r.value) emit("player:tap", { phone: a.phone, label: a.label, rect: r.rect, stageRect: toStage(a.phone, r.rect) });
    if (a.cue && r.ok && r.value) fireCue(run);
    try { S().takeKeys(); } catch {}
    return r;
  }
  /* the rest of the step's words (player:cue): once per step */
  function fireCue(run) {
    const c = run.cue;
    if (!c || c.at || c.index !== run.index) return;
    c.at = activeNow(run);
    emit("player:cue", { index: c.index, word: c.word, speakMs: c.restMs });
  }
  /* the newest live post of a member (the live feed's post event), or null */
  function livePostId(member) {
    const s = S() && S().serverState(), evs = (s && Array.isArray(s.events) ? s.events : []).filter((e) => e && e.kind === "post" && e.member === member && e.scene !== "day1" && e.target);
    const id = evs.length ? String(evs[evs.length - 1].target) : null;
    return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
  }
  function nudgeFn(name) {
    if (name === "invite") return () => { try { S().invite(); } catch {} }; // the I key: opens the invite link on Mom's phone (again)
    return () => {};
  }
  async function doTap(run, a) {
    const who = phoneName(a.phone), target = leaf(a.target);
    setAction(run, a.phone, `${who}: tap ${a.label}`);
    if (a.done && (await check(a.phone, a.done))) return;
    const want = a.done ? { any: [target, a.done] } : target;
    const waitMs = a.wait || 25000;
    if (!(await waitFor(run, a.phone, want, waitMs, a.nudge ? { afterMs: a.nudgeAfterMs || 8000, fn: nudgeFn(a.nudge) } : null)))
      throw new StepError(`${a.label} didn't appear on ${who}'s phone (waited ${Math.round(waitMs / 1000)} s)`);
    if (a.done && (await check(a.phone, a.done))) return;
    if (a.ready && !(await waitFor(run, a.phone, a.ready, a.readyMs || 30000))) throw new StepError(`${who}'s phone wasn't ready for ${a.label}`);
    const tries = a.retap === false ? 1 : 2, usable = Object.assign({}, target, { enabled: true });
    let taps = 0, misses = 0;
    while (taps < tries) {
      const r = await aimAndTap(run, a, target);
      if (!r.ok) throw new StepError(`couldn't tap ${a.label} on ${who}'s phone: ${r.error || "no answer"}`);
      if (!r.value) { // not tapped: gone or disabled at the last moment (the screen may have moved on by itself)
        if (a.after && (await check(a.phone, a.after))) { await sleep(run, settleMs(run, a)); return; }
        if (++misses > 3 || !(await waitFor(run, a.phone, usable, 5000)))
          throw new StepError(r.error === "disabled" ? `${a.label} stayed disabled on ${who}'s phone` : `${a.label} went away on ${who}'s phone before the tap`);
        continue;
      }
      taps++;
      if (!a.after) { await sleep(run, settleMs(run, a)); return; }
      if (await waitFor(run, a.phone, a.after, taps === 1 ? a.afterMs || 8000 : a.afterMs2 || Math.max(a.afterMs || 8000, 10000))) { await sleep(run, settleMs(run, a)); return; }
      // nothing happened: tap once more, if the button is still there and can be tapped
      if (taps >= tries || !(await check(a.phone, usable))) break;
      setAction(run, a.phone, `${who}: tap ${a.label} (again)`);
    }
    if (a.after && (await waitFor(run, a.phone, a.after, 1500))) { await sleep(run, settleMs(run, a)); return; }
    throw new StepError(`tapped ${a.label} on ${who}'s phone, but ${a.afterLabel || "the next screen"} didn't come`);
  }
  async function doType(run, a, secret) {
    const who = phoneName(a.phone);
    setAction(run, a.phone, `${who}: type ${secret ? "the password" : `"${a.text}"`}`);
    if (!(await waitFor(run, a.phone, a.sel, a.wait || 20000))) throw new StepError(`the field ${a.sel} didn't appear on ${who}'s phone`);
    const ms = run.fast ? 15 : 55, n = secret ? 12 : Array.from(String(a.text)).length;
    const rr = await cmd(a.phone, "rect", [a.sel, null, { scroll: true }], 5000);
    const rect = rr.ok ? rr.value : null;
    emit("player:type", { phone: a.phone, text: secret ? "••••••••" : String(a.text), rect, stageRect: toStage(a.phone, rect), durationMs: n * ms });
    await gate(run);
    const r = secret ? await cmd(a.phone, "typeSecret", [a.sel, a.name, ms], n * ms + 10000) : await cmd(a.phone, "type", [a.sel, String(a.text), ms], n * ms + 8000);
    if (!r.ok || !r.value) throw new StepError(`couldn't type into ${a.sel} on ${who}'s phone${r.error ? ": " + r.error : ""}`);
    try { S().takeKeys(); } catch {}
    await sleep(run, run.fast ? 60 : 250);
  }
  async function doPhoto(run, a) {
    const who = phoneName(a.phone);
    setAction(run, a.phone, `${who}: Photo (${run.photoLabel || "the workout photo"})`);
    if (!(await waitFor(run, a.phone, a.target, a.wait || 20000))) throw new StepError(`the Photo button didn't appear on ${who}'s phone`);
    // the finger goes to the Photo button, but the picture goes straight into the file input: a real tap would open the
    // Mac's file picker on the projector
    const t = leaf(a.target), rr = await cmd(a.phone, "rect", [t.sel, t.text || null, { scroll: true }], 5000);
    if (rr.ok && rr.value) {
      const stageRect = toStage(a.phone, rr.value);
      if (!run.fast) { emit("player:aim", { phone: a.phone, label: "Photo", rect: rr.value, stageRect, durationMs: 380 }); await sleep(run, 380); }
      emit("player:tap", { phone: a.phone, label: "Photo", rect: rr.value, stageRect });
    }
    let file = await run.photo;
    for (let n = 1; n <= 2; n++) {
      await gate(run);
      const r = await cmd(a.phone, "photo", [file], 15000);
      if (!r.ok) throw new StepError(`couldn't hand the photo to ${who}'s phone: ${r.error || "no answer"}`);
      if (r.value && (await waitFor(run, a.phone, a.after, n === 1 ? 20000 : 15000))) { await sleep(run, settleMs(run, a)); return; }
      if (n === 1) {
        // once more; a photo the app couldn't read (a HEIC, say) is swapped for the drawn picture
        if (r.value && !file.drawn) { file = await drawnPhoto(); run.photoLabel = "a drawn workout picture"; }
        setAction(run, a.phone, `${who}: Photo (again, ${run.photoLabel})`);
        if (!r.value) await sleep(run, 1500);
      }
    }
    throw new StepError(`${who}'s phone didn't take the photo`);
  }
  async function doAct(run, a) {
    switch (a.do) {
      case "stage": return moveStage(run, a.scene, a.beat);
      case "tap": return doTap(run, a);
      case "type": return doType(run, a, false);
      case "secret": return doType(run, a, true);
      case "photo": return doPhoto(run, a);
      case "wait": {
        setAction(run, a.phone, a.label || `${phoneName(a.phone)}: waiting`);
        if (await waitFor(run, a.phone, a.cond, a.ms || 20000)) return;
        throw new StepError(`timed out: ${a.label || "waiting on " + phoneName(a.phone) + "'s phone"}`);
      }
      case "click": {
        const t = leaf(a.target);
        const r = await cmd(a.phone, "click", [t.sel, t.text || null], 6000);
        if (r.ok && r.value) emit("player:tap", { phone: a.phone, label: a.label || "", rect: r.rect, stageRect: toStage(a.phone, r.rect) });
        try { S().takeKeys(); } catch {}
        return sleep(run, run.fast ? 100 : 300);
      }
      case "scroll": await cmd(a.phone, "scroll", [a.dy || 0]); return;
      case "reveal": { // scroll these phones to a member's live post (its like button's article), all at once
        setAction(run, null, a.label || "scrolling to the new post");
        let id = null;
        const end = activeNow(run) + (a.ms || 6000);
        while (!(id = livePostId(a.member || "ollie"))) { if (activeNow(run) > end) throw new StepError("no live post in the feed to scroll to (is the family bot on?)"); await sleep(run, 200); }
        const sel = `[data-act="react"][data-id="${id}"]`;
        await Promise.all((a.phones || []).map((k) => cmd(k, "reveal", [sel, null, { closest: a.closest || "article", block: a.block || "center" }], 5000)));
        return sleep(run, run.fast ? 100 : 500);
      }
      case "sleep": return sleep(run, run.fast ? (a.fastMs != null ? a.fastMs : 300) : a.ms || 0);
      default: throw new StepError("unknown action " + a.do);
    }
  }

  /* ------------------------------------------------------------ the workout photo */
  async function workoutPhoto(run) {
    try {
      const r = await fetch("/__stage/live-photo", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const type = (r.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
        const buffer = await r.arrayBuffer();
        let name = "";
        try { name = decodeURIComponent(r.headers.get("x-photo-name") || ""); } catch {}
        if (buffer.byteLength) {
          run.photoLabel = name || "the workout photo";
          return { name: name || "workout." + (type.split("/")[1] || "jpg").replace("jpeg", "jpg"), type, buffer };
        }
      }
    } catch {}
    run.photoLabel = "a drawn workout picture";
    return drawnPhoto();
  }
  async function drawnPhoto() {
    const c = document.createElement("canvas");
    c.width = c.height = 1080;
    const g = c.getContext("2d");
    const bg = g.createLinearGradient(0, 0, 1080, 1080);
    bg.addColorStop(0, "#ff8a3d"); bg.addColorStop(0.55, "#e8456b"); bg.addColorStop(1, "#5b3df5");
    g.fillStyle = bg; g.fillRect(0, 0, 1080, 1080);
    const glow = g.createRadialGradient(540, 460, 40, 540, 460, 520);
    glow.addColorStop(0, "rgba(255,255,255,0.35)"); glow.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = glow; g.fillRect(0, 0, 1080, 1080);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "400px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
    g.fillText("🏋️", 540, 450);
    g.fillStyle = "#ffffff";
    g.font = "800 104px -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif";
    g.fillText("Morning workout", 540, 850);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
    if (!blob) throw new StepError("couldn't draw the stand-in workout picture");
    return { name: "workout.jpg", type: "image/jpeg", buffer: await blob.arrayBuffer(), drawn: true };
  }

  /* ------------------------------------------------------------ before the show: a fresh demo, every phone up */
  async function waitReal(run, fn, ms) {
    const end = Date.now() + ms;
    for (;;) { if (run.aborted) throw ABORT; if (fn()) return true; if (Date.now() > end) return false; await rawSleep(150); }
  }
  async function prepare(run) {
    const st = await whenStage();
    if (run.aborted) throw ABORT;
    run.photo = workoutPhoto(run);
    run.photo.catch(() => {}); // awaited by the photo step; a show without one never asks
    // the server's own word, not the last poll (up to a second old)
    const server = await fetch("/__stage/state", { cache: "no-store", signal: AbortSignal.timeout(4000) }).then((r) => r.json()).catch(() => st.serverState());
    let reset = run.reset === true || (run.reset !== false && !(server && server.fresh === true));
    if (!reset && run.reset !== false) { // fresh says nothing has changed since the reset; the Day-1 phone must still show the sign-in screen
      run.label = "checking the Day-1 phone";
      if (!(await waitFor(run, "day1", act("fb-mode"), 8000))) reset = true;
    }
    const since = Date.now();
    if (reset) {
      setAction(run, null, "resetting the demo (npm run demo:reset)");
      const gen0 = genOf(st.serverState());
      let r = null;
      try {
        const res = await fetch("/__stage/reset", { method: "POST", signal: AbortSignal.timeout(180000) });
        r = await res.json().catch(() => ({ ok: false, error: "HTTP " + res.status }));
        if (!res.ok) r.ok = false;
      } catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
      if (run.aborted) throw ABORT;
      if (!r || r.ok === false) throw new Error("The reset failed: " + ((r && r.error) || "no answer") + ". Run npm run demo:reset in a terminal, then press Play again.");
      // the stage hears of it at its next poll (once a second) and restarts every phone
      if (!(await waitReal(run, () => genOf(st.serverState()) !== gen0, 15000))) throw new Error("The demo was reset, but the stage didn't hear of it. Reload the stage (Cmd-R) and press Play again.");
    }
    setAction(run, null, "waiting for the phones");
    const keys = st.phones();
    const ok = await waitReal(run, () => keys.every((k) => { const p = st.phone(k); return p && p.ready && (!reset || p.startedAt >= since); }), 90000);
    if (!ok) toast("Some phones are still loading: playing anyway");
    run.gen = genOf(st.serverState());
  }

  /* ------------------------------------------------------------ the run */
  async function runShow(run) {
    const steps = run.steps;
    await gate(run); // paused while it was getting ready: hold here
    run.t0 = activeNow(run);
    setState("playing");
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (!run.fast) { const at = (s.at || 0) * 1000; while (elapsed(run) < at) await sleep(run, Math.min(250, at - elapsed(run))); }
      await gate(run);
      run.index = i;
      run.label = ""; // the actions say what they do
      const now = elapsed(run), nextAt = (steps[i + 1] ? steps[i + 1].at : END_S) * 1000;
      const durationMs = run.fast ? Math.max(1500, holdMs(s.say) / 6) : Math.max(nextAt - now, holdMs(s.say));
      const nw = words(s.say), cw = s.cue && Number(s.cue.word) > 0 && Number(s.cue.word) < nw && !run.fast ? Number(s.cue.word) : 0;
      run.cue = cw ? { index: i, word: cw, firstMs: Math.round((cw / WPS) * 1000), restMs: Math.round(((nw - cw) / WPS) * 1000), at: 0, t0: 0 } : null;
      emit("player:step", { index: i, total: steps.length, id: s.id, scene: s.scene, beat: s.beat, say: s.say || "", label: s.label || "", atMs: (s.at || 0) * 1000, durationMs, speakMs: speakMs(s.say), elapsedMs: now,
        cue: cw ? { word: cw, speakMs: run.cue.firstMs } : null });
      report();
      const t0 = activeNow(run);
      if (run.cue) run.cue.t0 = t0;
      try {
        for (const a of s.acts || []) {
          await gate(run);
          try { await doAct(run, a); }
          catch (e) {
            if (e === ABORT || !a.optional) throw e;
            setAction(run, a.phone, `(${(e && e.message) || e}: moving on)`);
          }
        }
      } catch (e) {
        if (e === ABORT || !(e instanceof StepError)) throw e;
        await stuck(run, e.message); // waits for resume() (then the next step) or stop()
        continue;
      }
      if (run.cue) fireCue(run); // the cue's tap never came (it was done already): the words go on now
      let hold = holdMs(s.say) - (activeNow(run) - t0);
      // until the rest is said (after the first words, if the cue came before they were said)
      if (run.cue && run.cue.at) hold = Math.max(hold, Math.max(run.cue.at, run.cue.t0 + run.cue.firstMs) + run.cue.restMs - activeNow(run));
      if (!run.fast) await sleep(run, hold);
    }
    // the doc's end (about 4:40): "Thank you", the applause, then done (the progress bar fills up); not for setShow() steps
    if (!run.fast && run.endAt) await sleep(run, run.endAt * 1000 - elapsed(run));
  }
  /* a step failed: say so and wait; resume() carries on with the next step, stop() ends the run */
  async function stuck(run, message) {
    run.errors.push(message);
    run.stuck = true;
    run.pausedAt = Date.now(); run.paused = true; // the show's clock stops while it waits for the presenter
    setState("error", message);
    toast("Autoplay is stuck: " + message + ". Do it by hand, then press P to carry on (Esc stops).");
    await gate(run);
  }
  function finish(run, state, error) {
    if (run.finished) return;
    run.finished = true;
    if (P.run !== run) return;
    setState(state, error);
  }
  function play(opts) {
    opts = opts || {};
    const cur = P.run;
    if (cur && !cur.finished) {
      if (cur.stuck || cur.paused) resume();
      return cur.promise;
    }
    const steps = P.show || buildShow(Object.assign({}, DEFAULTS, (S() && S().config && S().config.autoplay) || {}));
    const run = {
      id: ++runSeq, fast: !!opts.fast, reset: opts.reset === true ? true : opts.reset === false ? false : null, steps,
      aborted: false, paused: false, stuck: false, pausedAt: 0, pausedTotal: 0, t0: 0, index: -1, label: "", errors: [], finished: false,
      photo: null, photoLabel: "", gen: null, endAt: P.show ? 0 : END_S, cue: null,
    };
    P.run = run;
    setState("resetting");
    run.promise = (async () => {
      try {
        await prepare(run);
        if (run.aborted) throw ABORT;
        await runShow(run);
        run.label = run.errors.length ? `done, with ${run.errors.length} step${run.errors.length === 1 ? "" : "s"} done by hand` : "done";
        finish(run, "done");
      } catch (e) {
        if (e === ABORT) finish(run, "idle");
        else { const msg = (e && e.message) || String(e); run.label = STOPPED; toast("Autoplay stopped: " + msg); finish(run, "error", msg); }
      }
      return P.state;
    })();
    return run.promise;
  }
  function pause() {
    const run = P.run;
    if (!run || run.finished || run.paused || run.stuck || !(P.state === "playing" || P.state === "resetting")) return false; // getting ready: it holds before the first step
    run.paused = true; run.pausedAt = Date.now();
    setState("paused");
    return true;
  }
  function resume() {
    const run = P.run;
    if (!run || run.finished || !(run.paused || run.stuck)) return false;
    run.pausedTotal += Date.now() - run.pausedAt;
    run.paused = false; run.stuck = false;
    setState(run.t0 ? "playing" : "resetting");
    return true;
  }
  function stop() {
    const run = P.run;
    if (!run || run.finished) return false;
    run.aborted = true;
    if (run.paused) { run.pausedTotal += Date.now() - run.pausedAt; run.paused = false; }
    run.stuck = false;
    run.finished = true;
    setState("idle"); // at once: nothing more goes to the phones (a tap in flight finishes)
    return true;
  }

  /* ------------------------------------------------------------ the server's state: Play from the terminal, resets */
  window.addEventListener("stage:state", (e) => {
    const s = e.detail || {};
    const run = P.run;
    // a reset from elsewhere (npm run demo:reset) while the show plays: every phone restarts under it
    if (run && !run.finished && run.gen && genOf(s) !== run.gen) { // run.gen is set once its own reset is done
      run.aborted = true; run.paused = false; run.stuck = false; run.finished = true; run.label = STOPPED;
      toast("The demo was reset while the show played: autoplay stopped");
      setState("error", "the demo was reset while the show played");
    }
    const req = s.play && Number(s.play.requested);
    if (!Number.isFinite(req)) return;
    if (P.playSeen === null) { P.playSeen = req; return; }
    if (req <= P.playSeen) return;
    P.playSeen = req;
    if (P.run && !P.run.finished) { if (!resume()) toast("The show is already playing"); return; }
    play({ fast: !!s.play.fast, reset: s.play.reset === false ? false : s.play.reset === true ? true : undefined });
  });

  const script = buildShow(DEFAULTS).map((s) => ({ id: s.id, at: s.at, scene: s.scene, beat: s.beat, label: s.label, say: s.say, ...(s.cue ? { cue: s.cue.word } : {}) }));
  window.StagePlayer = {
    play, pause, resume, stop,
    get state() { return P.state; },
    get busy() { return !!(P.run && !P.run.finished); },
    page: PAGE,
    get error() { return P.error; },
    get step() { return P.run ? P.run.index : -1; },
    get fast() { return !!(P.run && P.run.fast); },
    get elapsedMs() { return P.run ? Math.round(elapsed(P.run)) : 0; },
    script, totalMs: END_S * 1000, defaults: Object.assign({}, DEFAULTS),
    setShow(steps) { P.show = Array.isArray(steps) ? steps : null; },
  };
  report();
})();
