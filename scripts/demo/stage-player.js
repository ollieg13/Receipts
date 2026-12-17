/* The self-playing show: the stage page plays the whole demo by itself, with the taps the presenter would make.
   Served by scripts/demo/stage.mjs at /__stage/player.js (read on every request) and loaded by scripts/demo/stage.html
   after its own script, so window.Stage exists (its config may still be loading: the player waits for it).

   CONTRACT [C] (this file + the window.Stage block at the end of stage.html)
     window.StagePlayer = { play(opts?), pause(), resume(), stop(), get state, get busy, page, script, totalMs, setShow(steps|null),
                            rect(phone, sel) }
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
       rect(phone, sel)       -> Promise<{x, y, w, h, vw, vh} | null>: where that element is on a phone's screen now (CSS px): what
                              a close-up is framed on
     Events on window (CustomEvent detail):
       "player:state"  {state, error?, step?}
       "player:step"   {index, total, id, scene, beat, say, label, atMs, durationMs, speakMs, elapsedMs, cue}
                       durationMs = until the next step's time (at least the time to say the words); speakMs = the time to
                       say the words alone (2.6 words a second), for a karaoke highlight. cue = null, or {word, speakMs}:
                       say only the words before word number `word` (in speakMs), then hold until "player:cue"
       "player:cue"    {index, word, speakMs}   the moment the rest of the line belongs to (the post step: "Photo, post,
                       plus 15: I'm first." waits for the Post tap); say words `word`.. in speakMs. The step holds until
                       they are said (the next step may start a little later than its time)
       "player:aim"    {phone, label, sel, rect, stageRect, durationMs}   the finger is about to tap there (durationMs from now: 380,
                       600 for the taps the film shows close up); sel: the button's selector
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

   THE SHOW (the interactive ad; the voiceover, questions and cues are scripts/demo/ad-copy.json): Title 0:00, Setup 0:17, invite 0:31,
   Mom and the room join 0:37, everyone 0:43, Five weeks later 0:53, post 1:07 (the room taps to post it), reactions 1:21, void 1:33 (the room says real or fake), vote 2:00 (the room's pick
   is Ollie's ballot, and his ballot breaks the tie), standings 2:28 (last place is in the room), coming next 2:44, end 3:08.
   The room (scripts/demo/stage-room.js, window.StageRoom) is optional: without it, or in a fast run, its steps don't wait.
   Waiting for the room never becomes dead air: with nobody playing (no phone follows and no key was pressed, StageRoom.playing)
   a question stands for 3.5 s or isn't asked; with everyone's answer in, it closes. Either way the show's clock jumps over the
   time that was saved, so the steps after it move up with it (nobody playing: about 30 s shorter in all).
   A step that is ready early waits for its time; one that runs late starts the next one late (the next time catches it up).
   The words are held for as long as saying them takes.
   OFF SCREEN: the account and the party's name are filled in on the Day-1 phone while the title plays (hidden: no finger, no
   events, quick). What isn't done 16 s in is done in front of everybody, first thing in the next step, and the show gets that
   much longer instead of rushing to catch up. A phone that focuses a field of its own never keeps the keyboard.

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
   FILM MODE (the stage page with ?film=1; npm run demo:record): play() runs buildFilm() instead: 240 seconds on fixed times, cut to the
   score (scripts/demo/film-copy.json has the pictures and the words). Nothing is spoken and nobody is asked anything. "until" holds
   a tap for its exact second; "bg" works on phones that are out of the picture (hidden, no finger) while another shot has the frame.
   Commands go to each phone's bridge (scripts/demo/demo-bridge.js, contract [B]) by postMessage; an answer counts only
   from that phone's own origin and window. After each tap the stage takes the keyboard back (Stage.takeKeys()), so P and
   Esc keep working. */
(function () {
  "use strict";
  if (window.StagePlayer) return;
  const CMD = "receipts-stage", BRIDGE = "receipts-demo-bridge";
  const END_S = 188; // 3:08: the end of "Coming next" (the room joins, pushes, answers, judges and votes on the way; alone it is about 30 s shorter)
  const WPS = 2.6; // speaking pace, words a second (the old autoplay's say())
  const AIM_MS = 380, MACRO_MS = 600; // the finger's way to its button; on a close-up the eye needs longer
  const ALONE_MS = 3500; // how long a question stands when nobody is playing: long enough to read it, short enough to stay a film

  /* ------------------------------------------------------------ the show's data
     Defaults = demo/gullick/day1.json, family.json and live.json (tests/demo-bridge.test.mjs checks they still match);
     Stage.config.autoplay, if the stage server ever sends one, wins. No password here: the Day-1 phone's bridge types
     the shared demo password itself (typeSecret). */
  const DEFAULTS = {
    email: "ollie@example.com", name: "Ollie", colorIdx: 6, colorButton: "Color 7", partyName: "Gullick Family",
    description: "Family workouts, runs and walks",
    fakePostId: "w0_matthew_fake", liveTask: "t_workout", note: "Morning workout", penalty: "Rake the leaves",
  };
  /* what the ad's voiceover says when nobody in the room plays (scripts/demo/ad-copy.json has the other branches): the
     show's timing follows these words */
  const SAY = {
    title: "It's easy to set a goal on Monday. By Wednesday, nobody's checking. Receipts is a weekly points game for families and friends. You finish a task, post a photo, and earn points for it.",
    create: "To start a group, you describe it in a sentence. Receipts suggests the tasks, and what each one is worth. After that, it's ready to use.",
    invite: "You invite people with a link.",
    join: "They open it, and they're in.",
    family: "Everyone shares one scoreboard, and every post is visible to the whole group.",
    home: "This is a group five weeks in. This account is in third place, five points behind first.",
    post: "A workout is worth fifteen points, which is enough for first place. The post goes up, and the points count right away.",
    reacts: "The rest of the group can react and comment.",
    void: "The photo has to match the task. This one claims a twenty-six mile run before breakfast. It's a TV remote on a bed. The group's owner can void it, and the points are removed.",
    vote: "Whoever finishes last does a penalty. The group votes on what it is. This vote is tied, with one ballot left. That result is live in the app.",
    standings: "Scores reset every Monday, so everyone starts the next week at zero.",
    next: "Planned next: an iPhone app, QR code invites, and group votes on whether to void a post. Receipts. Weekly goals, with photo proof.",
  };

  /* Conditions (what a phone shows): "selector" | {sel, text?, enabled?} | {any: [...]} | {all: [...]} | {not: c}.
     Actions: {do: "stage" | "tap" | "type" | "secret" | "photo" | "wait" | "click" | "scroll" | "sleep" | "until" | "reveal" | "invite", ...}, and for the
     room: "open" {ask, ms, lead, alone} puts a question to the room (and carries on): it can be read for `lead` ms before it
     can be answered for `ms`; alone: false = not asked when nobody is playing. "gather" {ask} waits for its answers, "spare"
     {by, is, ms} gives back time only a room needs, when outcome(by) is `is` ("none"). "sleep" {ms, film}: the film may hold the
     step up to `film` ms longer (StageAd.holding: the slip is up, or the voice is still speaking). "invite" opens the link on Mom's phone.
     Any action: if: "push:short" = only with that outcome; hidden: true = done off screen, quickly, without a finger (the
     account form, under the title). What is not finished by the step's hideBy (s) is done on screen in the next step. */
  const act = (s) => `[data-act="${s}"]`; // the app's own buttons; tabs are tapped in the dock (.dock-btn): the rank card on
  // Home is a [data-act="tab"][data-tab="standings"] too, but a presenter taps the tab bar
  const HOME = { all: [".app-shell", { not: ".tut" }] }; // inside the party, no tour on top
  const stage = (scene, beat) => ({ do: "stage", scene, beat });
  const wordAt = (say, w) => String(say).trim().split(/\s+/).indexOf(w); // -1: no cue
  const tap = (phone, label, target, o) => Object.assign({ do: "tap", phone, label, target }, o || {});
  /* a tap whose words the room picks: StageRoom.choiceText(ask) replaces the text of its target, done and after (and the label) */
  const roomTap = (ask, t) => Object.assign(t, { room: ask });
  function buildShow(o) {
    const fake = `${act("toggle-void")}[data-id="${o.fakePostId}"]`;
    const reviewReady = { all: [act("onb-confirm-review"), { any: [".ai-row", ".alert.note"] }] };
    return [
      { id: "title", at: 0, scene: "title", beat: "title", label: "Title", say: SAY.title, hideBy: 16, acts: [
        stage("title", "title"),
        { do: "until", s: 1 },
        // the account and the party's basics, on the hidden Day-1 phone: nobody came to watch a form
        ...[
          tap("day1", "Create account", `${act("fb-mode")}[data-v="signup"]`, { done: `${act("fb-mode")}[data-v="signup"][aria-current="true"]`, after: `${act("fb-mode")}[data-v="signup"][aria-current="true"]`, afterMs: 4000 }),
          { do: "type", phone: "day1", sel: "#fb-email", text: o.email },
          { do: "secret", phone: "day1", sel: "#fb-pass", name: "password" },
          tap("day1", "Create account (the button)", act("fb-email-submit"), { done: `${act("onb-mode")}[data-mode="create"]`, after: `${act("onb-mode")}[data-mode="create"]`, afterMs: 25000, afterLabel: "Let's get started" }),
          tap("day1", "Start a party", `${act("onb-mode")}[data-mode="create"]`, { done: "#f-party", after: "#f-party" }),
          { do: "type", phone: "day1", sel: "#f-party", text: o.partyName },
          { do: "type", phone: "day1", sel: "#f-name", text: o.name },
          tap("day1", o.colorButton || "the colour", `${act("av-color")}[data-i="${o.colorIdx}"]`, { done: `${act("av-color")}[data-i="${o.colorIdx}"].on`, after: `${act("av-color")}[data-i="${o.colorIdx}"].on`, afterMs: 3000, settle: 300 }),
          tap("day1", "Continue", act("onb-continue-basics"), { done: `${act("onb-pick-mode")}[data-mode="themed"]`, after: `${act("onb-pick-mode")}[data-mode="themed"]` }),
          tap("day1", "Suggested task list", `${act("onb-pick-mode")}[data-mode="themed"]`, { done: "#f-theme", after: "#f-theme" }),
        ].map((x) => Object.assign(x, { hidden: true })),
      ] },
      { id: "create", at: 17, scene: "day1", beat: "create", label: "Setup", say: SAY.create, acts: [
        stage("day1", "create"),
        { do: "until", s: 1.5 },
        { do: "type", phone: "day1", sel: "#f-theme", text: o.description },
        tap("day1", "Suggest tasks", act("onb-theme-generate"), { after: reviewReady, afterMs: 30000, afterLabel: "the task list" }),
        { do: "until", s: 9.4 }, // the tasks and their points, close up
        // Create party has no busy state: a second tap would make a second party, so it is tapped once, after the list
        // has finished drawing, and given long enough. Then the tour (or Home, when the app skips the tour).
        tap("day1", "Create party", act("onb-confirm-review"), { ready: reviewReady, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 45000, retap: false, settle: 100, aimMs: MACRO_MS, afterLabel: "the new party" }),
        tap("day1", "Skip (the tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 30000, hidden: true }),
      ] },
      { id: "invite", at: 31, scene: "day1", beat: "invite", label: "Invite", say: SAY.invite, acts: [
        tap("day1", "Invite", act("share-invite"), { after: { sel: ".sheet", text: "Invite" }, settle: 100, afterLabel: "the invite sheet" }),
        stage("day1", "invite"),
        { do: "until", s: 1.6 },
        { do: "invite" }, // Mom's phone opens the link now, behind the code, so that her Join button is there when the film gets to her
        { do: "spare", by: "phones", ms: 2000 }, // the room's own code is only shown to a room
      ] },
      { id: "join", at: 37, scene: "day1", beat: "join", label: "Mom joins", say: SAY.join, acts: [
        stage("day1", "join"), // the stage's Next opens the invite link on Mom's phone
        { do: "open", ask: "join", ms: 4200, lead: 400, alone: false }, // the room joins when she does
        tap("mom", "Join the party", act("do-join"), { wait: 30000, nudge: "invite", nudgeAfterMs: 12000, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 15000, afterLabel: "the party on Mom's phone" }),
        { do: "click", phone: "day1", target: act("close-modal"), label: "close the invite", quiet: true },
        tap("mom", "Skip (Mom's tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 6000, optional: true, hidden: true }),
        { do: "gather", ask: "join" },
      ] },
      { id: "family", at: 43, scene: "day1", beat: "family", label: "Everyone's in", say: SAY.family, acts: [stage("day1", "family")] }, // the family joins by itself (live.json)
      { id: "home", at: 53, scene: "later", beat: "home", label: "Monday", say: SAY.home, acts: [
        stage("later", "home"),
        // three phones, three screens (they all opened on the same feed): Mom looks at the standings, Grandma at the posts
        { do: "click", phone: "mom", target: `.dock-btn${act("tab")}[data-tab="standings"]`, label: "Mom's standings", quiet: true, optional: true },
        { do: "scroll", phone: "grandma", dy: 900 },
        { do: "wait", phone: "ollie", cond: act("open-create"), ms: 40000, label: "Ollie's phone to load" },
      ] },
      { id: "post", at: 67, scene: "later", beat: "post", label: "Post", say: SAY.post, acts: [
        stage("later", "post"),
        { do: "open", ask: "push", ms: 7200, lead: 800 }, // the room taps him on while he gets it done
        { do: "click", phone: "mom", target: `.dock-btn${act("tab")}[data-tab="home"]`, label: "Mom's home", quiet: true, optional: true },
        { do: "scroll", phone: "grandma", dy: -6000 },
        tap("ollie", "+ (post)", act("open-create"), { after: `${act("pick-task")}[data-id="${o.liveTask}"]` }),
        tap("ollie", "Workout", `${act("pick-task")}[data-id="${o.liveTask}"]`, { after: act("confirm-log") }),
        { do: "photo", phone: "ollie", target: act("pick-photo"), after: { sel: act("confirm-log"), enabled: true } },
        { do: "type", phone: "ollie", sel: "#log-note", text: o.note },
        { do: "ready", ask: "push" }, // the form is filled in: from now on a full meter closes the question
        { do: "gather", ask: "push" },
        { do: "sleep", ms: 2300, if: "push:short" }, // the voice says it will be posted anyway
        tap("ollie", "Post", act("confirm-log"), { after: { not: act("confirm-log") }, afterMs: 10000, aimMs: MACRO_MS, afterLabel: "the post", cue: true }),
      ], cue: { word: wordAt(SAY.post, "The") } }, // the first sentences fill the wait; the last one comes with the Post tap
      { id: "reacts", at: 81, scene: "later", beat: "post", label: "Reactions", say: SAY.reacts, acts: [
        { do: "reveal", member: "ollie", phones: ["ollie", "mom", "grandma"], ms: 6000, optional: true, label: "the phones scroll to Ollie's post" },
        { do: "until", s: 1.4 },
        { do: "open", ask: "cheer", ms: 4200, lead: 600, alone: false }, // the room's reactions, on his phone
        { do: "gather", ask: "cheer", keep: true },
      ] },
      { id: "void", at: 93, scene: "later", beat: "void", label: "Void", say: SAY.void, acts: [
        stage("later", "void"),
        { do: "scroll", phone: "mom", dy: -6000 }, { do: "scroll", phone: "grandma", dy: -6000 }, // back to their rank cards
        tap("ollie", "Standings", `.dock-btn${act("tab")}[data-tab="standings"]`, { after: `${act("board-view")}[data-v="feed"]`, hidden: true }),
        tap("ollie", "Posts", `${act("board-view")}[data-v="feed"]`, { after: fake, hidden: true }),
        { do: "reveal", target: fake, phones: ["ollie"], optional: true, label: "Matthew's post" },
        { do: "until", s: 6.9 }, // his photo fills the screen from 5.9
        { do: "open", ask: "fake", ms: 9000, lead: 1000 }, { do: "gather", ask: "fake" }, // real or fake? the room says
        { do: "sleep", ms: 4200, fastMs: 100 }, // the answer is read out, the picture moves in, then the void
        tap("ollie", "Void (under Matthew's post)", fake, { done: fake + ".on", after: fake + ".on", afterMs: 5000, aimMs: MACRO_MS }),
        { do: "sleep", ms: 4600, fastMs: 1500, film: 3000 }, // "Voided", "-15", who can void
      ] },
      { id: "vote", at: 120, scene: "later", beat: "vote", label: "Vote", say: SAY.vote, acts: [
        stage("later", "vote"),
        { do: "click", phone: "ollie", target: `${act("board-view")}[data-v="board"]`, quiet: true, optional: true }, // Standings will open on the leaderboard again
        tap("ollie", "Penalty", `${act("tab")}[data-tab="vote"]`, { after: { sel: act("approve-toggle"), text: o.penalty }, afterMs: 20000, hidden: true, afterLabel: "the ballot" }),
        { do: "until", s: 7 }, // how the penalty works
        { do: "open", ask: "penalty", ms: 9000, lead: 2400 }, { do: "gather", ask: "penalty" }, // the room's pick is Ollie's ballot
        roomTap("penalty", tap("ollie", "Rake the leaves at Grandma's", { sel: act("approve-toggle"), text: o.penalty }, { done: { sel: act("approve-toggle") + ".picked", text: o.penalty }, after: { sel: act("approve-toggle") + ".picked", text: o.penalty }, afterMs: 4000, settle: 350 })),
        tap("ollie", "Submit ballot", act("submit-ballot"), { after: { not: { sel: act("submit-ballot"), text: "Submit ballot" } }, afterMs: 10000, aimMs: MACRO_MS, afterLabel: "the result" }),
        { do: "sleep", ms: 5200, fastMs: 1500, film: 3000 }, // the slip, then "live in the app"
      ] },
      { id: "standings", at: 148, scene: "later", beat: "standings", label: "Standings", say: SAY.standings, acts: [
        stage("later", "standings"),
        tap("ollie", "Standings", `.dock-btn${act("tab")}[data-tab="standings"]`, { after: act("board-view"), hidden: true }),
        { do: "click", phone: "ollie", target: `${act("board-view")}[data-v="board"]`, label: "Leaderboard", quiet: true },
        { do: "spare", by: "crowd", ms: 7000 }, // nobody played: the 31 becomes a 0, and on
        { do: "spare", by: "crowd", is: "few", ms: 6000 }, // a handful: the board and its reset, nobody is last
      ] },
      { id: "next", at: 164, scene: "next", beat: "next", label: "Coming next", say: SAY.next, acts: [
        stage("next", "next"),
        { do: "spare", by: "crowd", ms: 5500 }, // nobody has a receipt to read: the end card stands half as long
      ] },
    ];
  }

  /* ------------------------------------------------------------ the film (?film=1)
     Times are fixed: the score and scripts/demo/film-copy.json are cut to them. s = seconds into the step. tapAt: the tap itself
     lands on that second (the finger sets off before it). bg: done on phones that are out of the picture, one after the other,
     while the film goes on; what fails there is reported and skipped. A screen that the camera shows is set up at least 3 s
     earlier, so nothing loads or scrolls in front of it without being meant. */
  const FILM = (() => { try { return new URLSearchParams(location.search).get("film") === "1"; } catch { return false; } })();
  const FILM_END_S = 240;
  const tapAt = (s, phone, label, target, o) => tap(phone, label, target, Object.assign({ hitS: s }, o || {}));
  const at = (s) => ({ do: "until", s });
  const bg = (...acts) => ({ do: "bg", acts: acts.map((x) => Object.assign({ hidden: true, optional: true }, x)) });
  const dock = (t) => `.dock-btn${act("tab")}[data-tab="${t}"]`;
  const quiet = (phone, target, label, o) => Object.assign({ do: "click", phone, target, label: label || "", quiet: true, optional: true }, o || {});
  const view = (phone, target, o) => Object.assign({ do: "reveal", target, phones: [phone], optional: true, label: "setting the next screen" }, o || {});
  /* a page of someone's own profile. The profile tab opens where it was left; a second tap takes it back to its first screen */
  const own = (phone, page, ready) => [quiet(phone, dock("you")), quiet(phone, dock("you")),
    ...(page === "summary" ? [tap(phone, "Weekly summary", act("open-statement"), { after: ".sheet" })]
      : page === "stats" ? [tap(phone, "Stats", `${act("profile-tab")}[data-t="stats"]`, { after: ready || ".heat" })]
        : [tap(phone, "More", `${act("profile-tab")}[data-t="more"]`, { after: `${act("you-page")}[data-you="${page}"]` }), tap(phone, page, `${act("you-page")}[data-you="${page}"]`, { after: ready })]),
    ...(page === "summary" ? [] : [{ do: "scroll", phone, dy: -6000 }])];
  const goHome = (phone) => [quiet(phone, act("close-modal")), quiet(phone, act("close-lightbox")), tap(phone, "Home", dock("home"), { after: ".board-card" }), { do: "scroll", phone, dy: -6000 }];
  const pick = (phone, sel, value) => ({ do: "pick", phone, sel, value }); // a <select>
  function buildFilm(o) {
    const fake = `${act("toggle-void")}[data-id="${o.fakePostId}"]`, me = "gk_ollie", him = "gk_matthew";
    const reviewReady = { all: [act("onb-confirm-review"), { any: [".ai-row", ".alert.note"] }] };
    const signup = buildShow(o)[0].acts.filter((x) => x.hidden);
    const board = (phone) => [tap(phone, "Standings", dock("standings"), { after: act("board-view") }), quiet(phone, `${act("board-view")}[data-v="board"]`)];
    const story = (id) => `${act("story-open")}[data-id="${id}"]`;
    const ballotOpt = { sel: act("approve-toggle"), text: o.penalty }, ballotPicked = { sel: act("approve-toggle") + ".picked", text: o.penalty };
    return [
      { id: "title", at: 0, scene: "title", beat: "title", label: "Title", hideBy: 17, acts: [stage("title", "title"), at(0.4), ...signup] },
      { id: "create", at: 18, scene: "day1", beat: "create", label: "Describe your group", acts: [
        stage("day1", "create"),
        at(0.8),
        { do: "type", phone: "day1", sel: "#f-theme", text: o.description, perChar: 76 },
        tapAt(4.3, "day1", "Suggest tasks", act("onb-theme-generate"), { after: reviewReady, afterMs: 30000, afterLabel: "the task list", settle: 0 }),
        { do: "scroll", phone: "day1", dy: 190 }, // past the list's head, to the tasks
        at(11.9),
        { do: "type", phone: "day1", sel: ".ai-list .ai-row:nth-child(3) .ai-pts", text: "20", perChar: 260, optional: true },
        at(14.15), // the camera leaves this phone here, and comes back to it 1.85 s later
        tap("day1", "Create party", act("onb-confirm-review"), { ready: reviewReady, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 45000, retap: false, settle: 0, hidden: true, afterLabel: "the new party" }),
        tap("day1", "Skip (the tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 30000, hidden: true }),
      ] },
      { id: "invite", at: 34, scene: "day1", beat: "invite", label: "Invite with a link", acts: [
        stage("day1", "invite"),
        tapAt(1.4, "day1", "Invite", act("share-invite"), { after: { sel: ".sheet", text: "Invite" }, settle: 0, afterLabel: "the invite sheet" }),
        { do: "invite" },
        at(5.3),
        quiet("day1", act("close-modal"), "close the invite"),
        tapAt(6.9, "mom", "Join the party", act("do-join"), { wait: 30000, nudge: "invite", nudgeAfterMs: 9000, after: { any: [act("tut-skip"), ".app-shell"] }, afterMs: 15000, settle: 0, afterLabel: "the party on Mom's phone" }),
        tap("mom", "Skip (Mom's tour)", act("tut-skip"), { done: HOME, after: { not: ".tut" }, wait: 6000, optional: true, hidden: true }),
      ] },
      { id: "family", at: 43, scene: "day1", beat: "family", label: "People on one scoreboard", acts: [stage("day1", "family"),
        bg(view("grandma", ".post")) ] }, // the third phone of the next chapter's first shot shows a photo
      { id: "home", at: 55, scene: "later", beat: "home", label: "Where you stand", acts: [
        stage("later", "home"),
        { do: "wait", phone: "ollie", cond: act("open-create"), ms: 40000, label: "Ollie's phone to load" },
      ] },
      { id: "post", at: 70, scene: "later", beat: "post", label: "Photo or video proof", acts: [
        stage("later", "post"),
        bg({ do: "scroll", phone: "grandma", dy: -6000 }),
        tapAt(1.4, "ollie", "+ (post)", act("open-create"), { after: `${act("pick-task")}[data-id="${o.liveTask}"]`, settle: 0 }),
        tapAt(3.3, "ollie", "Workout", `${act("pick-task")}[data-id="${o.liveTask}"]`, { after: act("confirm-log"), settle: 0 }),
        at(4.3),
        { do: "photo", phone: "ollie", target: act("pick-photo"), after: { sel: act("confirm-log"), enabled: true }, settle: 0 },
        at(6.4),
        { do: "type", phone: "ollie", sel: "#log-note", text: o.note, perChar: 70 },
        tapAt(9.5, "ollie", "Post", act("confirm-log"), { after: { not: act("confirm-log") }, afterMs: 10000, aimMs: MACRO_MS, settle: 0, afterLabel: "the post" }),
        bg({ do: "reveal", member: "ollie", phones: ["mom", "grandma"], ms: 6000, label: "the other phones scroll to the new post" }),
        at(15.75),
        bg({ do: "reveal", member: "ollie", phones: ["ollie"], ms: 1000, optional: true, label: "the phone scrolls to the new post" }),
      ] },
      { id: "reacts", at: 86, scene: "later", beat: "post", label: "Live on every phone", acts: [
        at(5.6),
        bg({ do: "scroll", phone: "mom", dy: -6000 }),
        bg(...board("grandma"), pick("grandma", act("rival-a"), me), pick("grandma", act("rival-b"), "gk_keilah"), view("grandma", ".matchup", { closest: ".matchup" })),
        { do: "tapPost", member: "ollie", act: "comments-open", phone: "ollie", hitS: 6.7, label: "Comments", optional: true },
      ] },
      { id: "story", at: 97, scene: "later", beat: "standings", label: "Stories", acts: [
        bg(quiet("ollie", act("close-modal")), ...board("ollie"), { do: "scroll", phone: "ollie", dy: -6000 }),
        tapAt(1.6, "mom", "A story", story("gk_keilah"), { after: ".lightbox", afterMs: 5000, settle: 0, optional: true }),
        tapAt(3.1, "mom", "Close", ".lightbox", { after: { not: ".lightbox" }, afterMs: 3000, settle: 0, optional: true }),
        tapAt(4.0, "mom", "The next story", story("gk_maddy"), { after: ".lightbox", afterMs: 5000, settle: 0, optional: true }),
      ] },
      { id: "board", at: 105, scene: "later", beat: "standings", label: "Standings", acts: [
        bg(quiet("mom", act("close-lightbox")), ...own("mom", "objectives", ".challenges"), view("mom", ".challenges", { closest: ".challenges" })),
        at(3.4),
        pick("ollie", act("period"), "overall"),
        at(6.7),
        pick("ollie", act("period"), "this"),
        at(9.1),
        view("ollie", ".kings", { closest: ".block" }),
      ] },
      { id: "compare", at: 117, scene: "later", beat: "standings", label: "Compare two people", acts: [
        bg(...own("ollie", "stats")),
        at(2.4),
        pick("grandma", act("rival-b"), him),
      ] },
      { id: "profile", at: 127, scene: "later", beat: "standings", label: "Your record", acts: [
        bg(tap("grandma", "Penalty", dock("vote"), { after: ".ballot" }), view("grandma", ".ballot", { closest: ".ballot" })),
        at(5.55),
        view("ollie", ".cells", { closest: ".cells" }),
        at(8.2),
        view("ollie", ".badges", { closest: ".badges", block: "start" }),
      ] },
      { id: "goals", at: 139, scene: "later", beat: "standings", label: "Weekly challenges", acts: [
        bg(tap("ollie", "Standings", dock("standings"), { after: `${act("board-view")}[data-v="feed"]` }), tap("ollie", "Posts", `${act("board-view")}[data-v="feed"]`, { after: fake }), view("ollie", fake)),
      ] },
      { id: "void", at: 147, scene: "later", beat: "void", label: "Posts can be voided", acts: [
        stage("later", "void"),
        bg(...own("mom", "summary")),
        at(12.8),
        tapAt(14.0, "ollie", "Void", fake, { done: fake + ".on", after: fake + ".on", afterMs: 5000, aimMs: MACRO_MS, settle: 0 }),
      ] },
      { id: "vote", at: 167, scene: "later", beat: "vote", label: "Last place does a penalty", acts: [
        stage("later", "vote"),
        quiet("ollie", `${act("board-view")}[data-v="board"]`),
        tap("ollie", "Penalty", dock("vote"), { after: ballotOpt, afterMs: 20000, hidden: true, afterLabel: "the ballot" }),
        at(4.0),
        bg(...goHome("grandma"), view("grandma", ".post-video", { closest: ".post" })),
        at(6.85),
        view("ollie", act("submit-ballot"), { block: "center" }),
        tapAt(10.6, "ollie", "Rake the leaves", ballotOpt, { done: ballotPicked, after: ballotPicked, afterMs: 4000, settle: 0 }),
        tapAt(12.5, "ollie", "Submit ballot", act("submit-ballot"), { after: { not: { sel: act("submit-ballot"), text: "Submit ballot" } }, afterMs: 10000, aimMs: MACRO_MS, settle: 0, afterLabel: "the result" }),
        at(16.7),
        bg(...board("ollie"), pick("ollie", act("period"), "this"), { do: "scroll", phone: "ollie", dy: -6000 }),
      ] },
      { id: "reset", at: 190, scene: "later", beat: "standings", label: "Scores reset every Monday", acts: [
        stage("later", "standings"),
        bg(...own("grandma", "hallOfFame", ".awards")),
      ] },
      { id: "summary", at: 198, scene: "later", beat: "standings", label: "Weekly summary", acts: [
        bg(...own("ollie", "settings", act("set-theme")), quiet("ollie", `${act("set-theme")}[data-v="dark"]`), ...goHome("ollie")),
        at(6.2),
        bg(quiet("mom", act("close-modal")), ...own("mom", "party", "#ct-name"), view("mom", "#ct-name", { closest: ".card", block: "center" }),
          { do: "type", phone: "mom", sel: "#ct-name", text: "Practice Spanish" }, { do: "type", phone: "mom", sel: "#ct-cat", text: "Mind" }),
      ] },
      { id: "more", at: 208, scene: "later", beat: "standings", label: "More", acts: montage() },
      { id: "next", at: 220, scene: "later", beat: "standings", label: "Planned next", acts: [
        bg(quiet("mom", act("close-modal")), ...goHome("mom")), bg(quiet("grandma", act("close-modal")), ...goHome("grandma")) ] },
      { id: "end", at: 229, scene: "later", beat: "standings", label: "Receipts", acts: [] },
    ];
  }
  /* the montage: film-copy.json (more.world) cuts on each bar; here each screen is made ready while the shots before it have the
     frame: own tasks (mom, ready since "summary"), suggested points (cards), a video post (grandma), dark mode (ollie, ready),
     light mode (grandma, the same screen), the standings as an image (mom), several groups (ollie) */
  const BAR_S = 12 / 7;
  function montage() {
    const n = (k) => at(k * BAR_S + 0.1);
    return [
      bg(...goHome("grandma"), view("grandma", ".post-video", { closest: ".post" })),
      n(1), bg(tap("mom", "Standings", dock("standings"), { after: act("share-results") }), quiet("mom", act("share-results"))),
      n(3), bg({ do: "scroll", phone: "grandma", dy: -6000 }),
      n(4), bg(...own("ollie", "settings", act("set-theme")), quiet("ollie", `${act("set-theme")}[data-v="system"]`), tap("ollie", "Home", dock("home"), { after: act("open-parties") }), quiet("ollie", act("open-parties"))),
      n(7), bg(quiet("ollie", act("close-modal")), { do: "scroll", phone: "ollie", dy: -6000 }),
    ];
  }

  /* ------------------------------------------------------------ small things */
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
  const speakMs = (s) => Math.round((words(s) / WPS) * 1000);
  const holdMs = (s) => Math.max(2000, speakMs(s));
  const ABORT = new Error("stopped"), DEFER = new Error("later, on screen");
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
  /* Asks a phone again and again until condition c holds: true, or false after ms of show time (a pause doesn't count). Throws
     DEFER when a hidden step isn't done by its hideBy time, so that it is finished on screen. nudge {afterMs, fn}: what to try
     once if it takes that long. */
  async function waitFor(run, key, c, ms, nudge) {
    const end = activeNow(run) + ms;
    let nudged = false;
    for (;;) {
      await gate(run);
      if (await check(key, c)) return true;
      if (run.hidden && run.hideBy && activeNow(run) > run.hideBy) throw DEFER; // not done under the title: on screen, then
      if (nudge && !nudged && activeNow(run) > end - ms + nudge.afterMs) { nudged = true; try { nudge.fn(); } catch {} }
      if (activeNow(run) > end) return false;
      await sleep(run, run.fast || run.hidden ? 120 : 250);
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

  /* a phone that focuses one of its own fields (the app does, when a form appears) takes the keyboard with it: while the show
     plays it is taken back, or P and Esc would do nothing. Not when someone clicked into that phone */
  let clickedAt = 0;
  window.addEventListener("message", (e) => { if (e.data && e.data.source === BRIDGE && e.data.type === "focus") clickedAt = Date.now(); });
  window.addEventListener("blur", () => setTimeout(() => {
    const run = P.run;
    if (run && !run.finished && !run.paused && !run.stuck && P.state === "playing" && Date.now() - clickedAt > 2000) { try { S().takeKeys(); } catch {} }
  }, 0));

  /* ------------------------------------------------------------ actions */
  const settleMs = (run, a) => (run.fast || run.hidden ? 120 : a.settle != null ? a.settle : 550);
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
    await sleep(run, run.fast ? 300 : run.film ? 0 : 900);
  }
  /* One tap: shows the finger on its way (player:aim), then clicks the app's own button through the phone's bridge. -> the
     bridge's answer; value false = not tapped, the button was gone or disabled. */
  async function aimAndTap(run, a, target) {
    const t = leaf(target);
    if (!run.fast && !run.hidden) {
      const r = await cmd(a.phone, "rect", [t.sel, t.text || null, { scroll: true }], 5000);
      if (r.ok && r.value) {
        emit("player:aim", { phone: a.phone, label: a.label, sel: t.sel, rect: r.value, stageRect: toStage(a.phone, r.value), durationMs: a.aimMs || AIM_MS });
        await sleep(run, a.aimMs || AIM_MS);
      }
      if (a.hitS != null) await sleep(run, a.hitS * 1000 - 25 - (activeNow(run) - run.stepT0)); // 25 ms: the way to the phone and back
    }
    await gate(run);
    const r = await cmd(a.phone, "click", [t.sel, t.text || null], 6000);
    if (r.ok && r.value && !run.hidden) emit("player:tap", { phone: a.phone, label: a.label, rect: r.rect, stageRect: toStage(a.phone, r.rect) });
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
    if (a.hitS != null && !run.hidden && !run.fast) await sleep(run, a.hitS * 1000 - (a.aimMs || AIM_MS) - 160 - (activeNow(run) - run.stepT0));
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
  /* Types into a field of a phone. secret: a password, of which this page only knows the name (a.name); the phone's bridge looks
     it up itself, and the stage shows dots. */
  async function doType(run, a, secret) {
    const who = phoneName(a.phone);
    setAction(run, a.phone, `${who}: type ${secret ? "the password" : `"${a.text}"`}`);
    if (!(await waitFor(run, a.phone, a.sel, a.wait || 20000))) throw new StepError(`the field ${a.sel} didn't appear on ${who}'s phone`);
    const ms = run.fast ? 15 : run.hidden ? 20 : a.perChar || 55, n = secret ? 12 : Array.from(String(a.text)).length;
    const rr = await cmd(a.phone, "rect", [a.sel, null, { scroll: true }], 5000);
    const rect = rr.ok ? rr.value : null;
    if (!run.hidden) emit("player:type", { phone: a.phone, text: secret ? "••••••••" : String(a.text), rect, stageRect: toStage(a.phone, rect), durationMs: n * ms });
    await gate(run);
    const r = secret ? await cmd(a.phone, "typeSecret", [a.sel, a.name, ms], n * ms + 10000) : await cmd(a.phone, "type", [a.sel, String(a.text), ms], n * ms + 8000);
    if (!r.ok || !r.value) throw new StepError(`couldn't type into ${a.sel} on ${who}'s phone${r.error ? ": " + r.error : ""}`);
    try { S().takeKeys(); } catch {}
    await sleep(run, run.fast || run.hidden ? 60 : 250);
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
      if (!run.fast) { emit("player:aim", { phone: a.phone, label: "Photo", sel: t.sel, rect: rr.value, stageRect, durationMs: AIM_MS }); await sleep(run, AIM_MS); }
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
  /* the room (scripts/demo/stage-room.js): null in a fast run or without it */
  const roomOf = (run) => (!run.fast && !run.film && window.StageRoom && typeof window.StageRoom.open === "function" ? window.StageRoom : null);
  const nobody = (R) => { try { return R.playing === false; } catch { return false; } };
  function roomChoice(run, a) {
    const R = roomOf(run);
    let t = null;
    try { t = R ? R.choiceText(a.room) : null; } catch {}
    if (!t) return a;
    const w = (c) => (c && typeof c === "object" && c.sel ? Object.assign({}, c, { text: t }) : c);
    return Object.assign({}, a, { label: t, target: w(a.target), done: w(a.done), after: w(a.after) });
  }
  function fits(run, cond) { // "push:short": that question's outcome; never in a fast run
    const R = roomOf(run), [by, is] = String(cond).split(":");
    try { return !!R && R.outcome(by) === is; } catch { return false; }
  }
  async function doAct(run, a) {
    switch (a.do) {
      case "stage": return moveStage(run, a.scene, a.beat);
      case "tap": return doTap(run, a.room ? roomChoice(run, a) : a);
      case "open": { // the question goes out to the phones and the big screen; the show goes on until "gather"
        const R = roomOf(run);
        if (!R) return;
        const lead = a.lead || 0, full = (a.ms || 9000) + lead, t = activeNow(run), alone = nobody(R);
        if (alone && a.alone === false) { run.asks[a.ask] = { until: t, full: t, skip: true }; return; }
        const ms = alone ? Math.min(full, ALONE_MS) : full;
        run.asks[a.ask] = { until: t + ms, full: t + full };
        try { R.open(a.ask, Math.max(0, ms - lead), lead); } catch {}
        return;
      }
      case "ready": { // what the phone on stage had to get done first is done (the push: the form is filled in)
        const R = roomOf(run);
        try { if (R && R.formReady) R.formReady(a.ask); } catch {}
        return;
      }
      case "gather": { // until its time is up (the show's clock: a pause holds it), or everyone in the room has answered
        const R = roomOf(run), q = run.asks[a.ask];
        if (!R || !q) return;
        if (q.skip) { delete run.asks[a.ask]; return; }
        setAction(run, null, nobody(R) ? "a question for the room" : "the room is answering");
        while (activeNow(run) < q.until) {
          let all = false;
          try { all = !!R.allIn(a.ask); } catch {}
          if (all) { await sleep(run, 900); break; }
          await sleep(run, 120);
        }
        delete run.asks[a.ask];
        await gate(run);
        if (!a.keep) run.t0 -= Math.max(0, q.full - activeNow(run)); // the time nobody needed: the rest of the show moves up
        try { await Promise.race([R.close(a.ask), rawSleep(1500)]); } catch {}
        return;
      }
      case "spare": { // time that only a (full) room needs: without one the rest of the show moves up
        const R = roomOf(run);
        let fits = false;
        try { fits = !!R && R.outcome(a.by) === (a.is || "none"); } catch {}
        if (fits) run.t0 -= a.ms || 0;
        return;
      }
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
        if (r.ok && r.value && !a.quiet) emit("player:tap", { phone: a.phone, label: a.label || "", rect: r.rect, stageRect: toStage(a.phone, r.rect) });
        try { S().takeKeys(); } catch {}
        return sleep(run, run.fast ? 100 : 300);
      }
      case "scroll": await cmd(a.phone, "scroll", [a.dy || 0]); return;
      case "reveal": { // scroll these phones to a member's live post (its like button's article), or to a target, all at once
        setAction(run, null, a.label || "scrolling to the new post");
        let id = null;
        const end = activeNow(run) + (a.ms || 6000);
        while (!a.target && !(id = livePostId(a.member || "ollie"))) { if (activeNow(run) > end) throw new StepError("no live post in the feed to scroll to (is the family bot on?)"); await sleep(run, 200); }
        const sel = a.target || `[data-act="react"][data-id="${id}"]`;
        await Promise.all((a.phones || []).map((k) => cmd(k, "reveal", [sel, null, { closest: a.closest || "article", block: a.block || "center" }], 5000)));
        return sleep(run, run.fast ? 100 : 500);
      }
      case "bg": { // the phones that are out of the picture: the film doesn't wait for them
        const own = Object.create(run); // its own hidden/hideBy; the clock, pause and stop are the run's
        Object.defineProperties(own, { hidden: { value: true, writable: true }, hideBy: { value: 0, writable: true }, label: { value: "", writable: true } });
        (async () => {
          for (const x of a.acts) {
            try { await doAct(own, x); }
            catch (e) { if (e === ABORT) return; console.warn("film: " + (x.label || x.do) + " (" + (x.phone || "") + "): " + ((e && e.message) || e)); }
          }
        })();
        return;
      }
      case "pick": { // a <select> on a phone: "this" = its first option (this week)
        const v = a.value === "this" ? null : a.value;
        const r = await cmd(a.phone, "select", [a.sel, v], 4000);
        if (!r.ok && v) await cmd(a.phone, "type", [a.sel, v, 0], 4000); // an older bridge: the last of its change events has the whole value
        return;
      }
      case "tapPost": { // a button of a member's newest live post
        const id = livePostId(a.member);
        if (!id) throw new StepError("no live post yet");
        return doTap(run, Object.assign({ settle: 0, after: ".sheet", afterMs: 4000 }, a, { target: `[data-act="${a.act}"][data-id="${id}"]` }));
      }
      case "until": return run.fast ? sleep(run, 100) : sleep(run, (a.s || 0) * 1000 - (activeNow(run) - run.stepT0));
      case "sleep": {
        await sleep(run, run.fast ? (a.fastMs != null ? a.fastMs : 300) : a.ms || 0);
        const end = activeNow(run) + (run.fast ? 0 : a.film || 0), holding = () => { try { return !!(window.StageAd && window.StageAd.holding); } catch { return false; } };
        while (activeNow(run) < end && holding()) await sleep(run, 60);
        return;
      }
      case "invite": { // quietly: the stage's own toast about it is for a presenter
        try { S().invite(); const t = document.getElementById("toast"); if (t) t.classList.remove("on"); } catch {}
        return;
      }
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
  /* Before the show: resets the demo, unless the server says it is fresh and the Day-1 phone shows the sign-in form, and then waits
     up to 90 s until every phone has restarted. Throws when the reset fails. */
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
  /* Plays the steps in order. A step starts at its time or later, and lasts at least as long as its words take to say. Hidden
     actions that weren't done in time move to the start of the next step, on screen. A failed action holds the show (stuck). */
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
      const now = elapsed(run), nextAt = (steps[i + 1] ? steps[i + 1].at : run.film ? FILM_END_S : END_S) * 1000;
      const durationMs = run.fast ? Math.max(1500, holdMs(s.say) / 6) : run.film ? Math.max(0, nextAt - now) : Math.max(nextAt - now, holdMs(s.say));
      const nw = words(s.say), cw = s.cue && Number(s.cue.word) > 0 && Number(s.cue.word) < nw && !run.fast ? Number(s.cue.word) : 0;
      run.cue = cw ? { index: i, word: cw, firstMs: Math.round((cw / WPS) * 1000), restMs: Math.round(((nw - cw) / WPS) * 1000), at: 0, t0: 0 } : null;
      emit("player:step", { index: i, total: steps.length, id: s.id, scene: s.scene, beat: s.beat, say: s.say || "", label: s.label || "", atMs: (s.at || 0) * 1000, durationMs, speakMs: speakMs(s.say), elapsedMs: now,
        cue: cw ? { word: cw, speakMs: run.cue.firstMs } : null });
      report();
      const t0 = (run.stepT0 = activeNow(run));
      if (run.cue) run.cue.t0 = t0;
      try {
        const own = s.acts || [], lead = own[0] && own[0].do === "stage" ? 1 : 0, late = run.carry || [], acts = own.slice(0, lead).concat(late, own.slice(lead)); // what the last step couldn't hide comes first, on this step's scene
        const lateFrom = late.length ? lead : -1, lateTo = lead + late.length;
        let lateT = 0;
        run.carry = null;
        run.hideBy = s.hideBy && !run.fast ? t0 + s.hideBy * 1000 : 0;
        for (let k = 0; k < acts.length; k++) {
          const a = acts[k];
          await gate(run);
          if (k === lateFrom) lateT = activeNow(run);
          if (k === lateTo && lateT) { const spent = activeNow(run) - lateT; run.t0 += spent; run.stepT0 += spent; lateT = 0; } // the show is that much longer
          if (a.if && !fits(run, a.if)) continue;
          if (a.hidden && run.hideBy && activeNow(run) > run.hideBy) { run.carry = acts.slice(k).map((x) => Object.assign({}, x, { hidden: false })); break; }
          run.hidden = !!a.hidden;
          try { await doAct(run, a); }
          catch (e) {
            if (e === DEFER) { run.carry = acts.slice(k).map((x) => Object.assign({}, x, { hidden: false })); break; } // the rest of it on screen, first thing in the next step
            if (e === ABORT || !a.optional) throw e;
            setAction(run, a.phone, `(${(e && e.message) || e}: moving on)`);
          } finally { run.hidden = false; }
        }
      } catch (e) {
        if (e === ABORT || !(e instanceof StepError)) throw e;
        await stuck(run, e.message); // waits for resume() (then the next step) or stop()
        continue;
      }
      if (run.cue) fireCue(run); // the cue's tap never came (it was done already): the words go on now
      let hold = run.film ? 0 : holdMs(s.say) - (activeNow(run) - t0);
      // until the rest is said (after the first words, if the cue came before they were said)
      if (run.cue && run.cue.at) hold = Math.max(hold, Math.max(run.cue.at, run.cue.t0 + run.cue.firstMs) + run.cue.restMs - activeNow(run));
      if (!run.fast) await sleep(run, hold);
    }
    // the show's end (END_S, 3:08): "Thank you", the applause, then done (the progress bar fills up); not for setShow() steps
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
    const film = FILM && !P.show && !opts.fast;
    const steps = P.show || (film ? buildFilm : buildShow)(Object.assign({}, DEFAULTS, (S() && S().config && S().config.autoplay) || {}));
    const run = {
      id: ++runSeq, fast: !!opts.fast, reset: opts.reset === true ? true : opts.reset === false ? false : null, steps,
      aborted: false, paused: false, stuck: false, pausedAt: 0, pausedTotal: 0, t0: 0, index: -1, label: "", errors: [], finished: false,
      photo: null, photoLabel: "", gen: null, endAt: P.show ? 0 : film ? FILM_END_S : END_S, cue: null, asks: {}, film,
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

  const script = (FILM ? buildFilm : buildShow)(DEFAULTS).map((s) => ({ id: s.id, at: s.at, scene: s.scene, beat: s.beat, label: s.label, say: s.say, ...(s.cue ? { cue: s.cue.word } : {}) }));
  window.StagePlayer = {
    play, pause, resume, stop,
    get state() { return P.state; },
    get busy() { return !!(P.run && !P.run.finished); },
    page: PAGE,
    get error() { return P.error; },
    get step() { return P.run ? P.run.index : -1; },
    get fast() { return !!(P.run && P.run.fast); },
    get elapsedMs() { return P.run ? Math.round(elapsed(P.run)) : 0; },
    script, film: FILM, totalMs: (FILM ? FILM_END_S : END_S) * 1000, defaults: Object.assign({}, DEFAULTS),
    setShow(steps) { P.show = Array.isArray(steps) ? steps : null; },
    rect: (phone, sel) => cmd(phone, "rect", [sel], 2000).then((r) => (r.ok && r.value) || null),
  };
  report();
})();
