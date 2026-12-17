// The one list of what the first-time experience (FTUE) system may record. The ingest server keeps only these events and, on
// each, only these properties with these types; everything else is thrown away before anything is stored or forwarded, so
// nothing a person typed (names, emails, captions, party codes) can reach the log or PostHog even if a client sends it.
// The app carries the matching table (FTUE_EVENTS in podium-or-penalty.html); tests/ftue.test.mjs fails if they drift.
// Plain module with no Node imports: it also runs inside the Cloudflare Worker.

export const WINDOW_MS = 5 * 60 * 1000; // "the first five minutes": five minutes with the app on screen
export const EXPIRY_MS = 24 * 60 * 60 * 1000; // ...within a day of the first open

const oneOf = (...v) => ({ type: "enum", values: v });
const int = (min, max) => ({ type: "int", min, max });
const bool = { type: "bool" };
const code = { type: "code" }; // a short machine code such as auth/weak-password: no spaces, no @, at most 60 characters

export const CODE_RE = /^[A-Za-z0-9_.:\/+-]{1,60}$/;
export const SCREEN_RE = /^[a-z]{1,16}(:[A-Za-z-]{1,24})?$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** the milestones of a first visit, in the order people normally reach them */
export const STEPS = [
  "app_opened", "auth_screen_viewed", "auth_submitted", "signed_up", "chooser_viewed", "party_entered", "tour_started", "tour_ended", "home_viewed",
  "composer_opened", "media_added", "task_picked", "post_submitted", "post_succeeded", "invite_opened", "invite_sent", "reaction_added", "comment_sent",
];

/** funnels the local report computes (and docs/FTUE.md says to build in PostHog) */
export const FUNNELS = {
  "Activation": ["app_opened", "auth_screen_viewed", "auth_submitted", "signed_up", "party_entered", "composer_opened", "post_submitted", "post_succeeded"],
  "Arrived by invite link": ["app_opened", "signed_up", "party_joined", "composer_opened", "post_succeeded"],
  "Started a party": ["signed_up", "party_created", "invite_opened", "invite_sent"],
  // two funnels, because the photo and the task are chosen in either order
  "First post: the photo": ["composer_opened", "media_added", "post_submitted", "post_succeeded"],
  "First post: the task": ["composer_opened", "task_picked", "post_submitted", "post_succeeded"],
};

const FIELDS = ["email", "password", "party_name", "your_name", "invite_code", "theme", "caption", "task_search", "task_name", "comment", "feedback"];
const BLOCKS = ["no_party_name", "no_name", "bad_code", "code_not_found", "no_theme", "no_tasks", "no_media", "cap", "no_email", "no_task_name", "no_recipient"];

// phase and when are for the documentation and the reports. max is how often one device records the event; with `by` it is
// counted separately for each value of that property. The app keeps to max, the server doesn't check it.
const e = (phase, when, max, props = {}, by = "") => ({ phase, when, max, props, by });

export const EVENTS = {
  // ---- arriving
  app_opened: e("Arriving", "the very first time the app is opened on a device", 1),
  app_reopened: e("Arriving", "the page is loaded again inside the first five minutes", 10),
  app_ready: e("Arriving", "the first real screen is drawn", 10, { load_ms: int(0, 600000) }),
  auth_screen_viewed: e("Arriving", "the sign-in screen shows", 1, { invited: bool }),
  in_app_browser_warned: e("Arriving", "the page is inside another app's browser and says so", 1),
  login_link_copied: e("Arriving", "the link is copied to open in a real browser", 2),
  privacy_opened: e("Arriving", "the privacy page link is tapped", 2),

  // ---- making an account
  auth_mode_switched: e("Account", "switching between Log in and Create account", 6, { to: oneOf("signin", "signup") }),
  field_started: e("Account", "the first keystroke in a field", 1, { field: oneOf(...FIELDS) }, "field"),
  auth_submitted: e("Account", "Log in, Create account or Google is pressed", 10, { method: oneOf("password", "google"), mode: oneOf("signin", "signup") }),
  auth_failed: e("Account", "signing in or up fails", 10, { method: oneOf("password", "google"), code }),
  password_reset_requested: e("Account", "Forgot password is tapped", 3),
  signed_up: e("Account", "a new account is made", 1, { method: oneOf("password", "google", "other") }),
  logged_in: e("Account", "an existing account signs in (this ends the first-time window)", 1, { method: oneOf("password", "google", "other") }),

  // ---- getting into a party
  chooser_viewed: e("Setup", "the start-or-join screen shows", 1),
  path_chosen: e("Setup", "Start a party, Join with a code or Try a demo team is picked", 2, { path: oneOf("create", "join", "demo") }, "path"),
  setup_step_viewed: e("Setup", "a setup screen shows", 1, { step: oneOf("basics", "mode", "theme", "review", "join") }, "step"),
  setup_back: e("Setup", "going back during setup", 8),
  basics_submitted: e("Setup", "Continue is pressed on the party name screen", 3),
  avatar_changed: e("Setup", "the avatar or profile photo is changed", 2, { how: oneOf("shuffle", "color", "photo_open", "photo_set", "remove") }, "how"),
  form_blocked: e("Setup", "something stops them: a missing field, a wrong code, a task limit", 3, { why: oneOf(...BLOCKS) }, "why"),
  party_mode_picked: e("Setup", "own tasks or AI-made tasks is picked", 3, { mode: oneOf("personal", "themed") }),
  ai_requested: e("Setup", "AI suggestions are asked for", 3, { kind: oneOf("tasks", "penalties", "points") }, "kind"),
  ai_result: e("Setup", "AI suggestions come back or fail", 5, { kind: oneOf("tasks", "penalties", "points"), ok: bool, ms: int(0, 600000), reason: code }),
  ai_list_edited: e("Setup", "the suggested task list is changed", 3, { how: oneOf("add", "remove", "regenerate") }, "how"),
  ai_skipped: e("Setup", "AI task suggestions are skipped", 1),
  join_submitted: e("Setup", "Join the party is pressed", 6),
  party_created: e("Setup", "a party is made", 2, { mode: oneOf("personal", "themed"), tasks: int(0, 200) }),
  party_joined: e("Setup", "a party is joined", 2, { via: oneOf("invite", "code") }),
  invite_declined: e("Setup", "someone who came by invite link chooses not to join", 1),
  demo_started: e("Setup", "a demo team is being set up", 2),
  demo_ready: e("Setup", "the demo team is ready", 2, { ms: int(0, 600000) }),
  demo_failed: e("Setup", "the demo team couldn't be set up", 2),
  party_entered: e("Setup", "they are inside a party, however they got there", 1, { how: oneOf("created", "joined", "demo") }),

  // ---- the walkthrough
  tour_started: e("Tour", "the walkthrough starts", 1, { kind: code }),
  tour_step: e("Tour", "a walkthrough slide is reached", 1, { i: int(0, 30) }, "i"),
  tour_interacted: e("Tour", "the practice post in the walkthrough is tapped", 1),
  tour_ended: e("Tour", "the walkthrough is finished or skipped", 1, { how: oneOf("done", "skip"), i: int(0, 30) }),
  tour_cta: e("Tour", "the walkthrough's post or invite button is used", 1, { to: oneOf("post", "invite") }),

  // ---- looking around
  home_viewed: e("Exploring", "Home is seen for the first time", 1),
  screen_viewed: e("Exploring", "any other screen or sheet is seen for the first time", 1, { screen: code }, "screen"),
  feed_scrolled: e("Exploring", "Home is scrolled half way, or nearly to the end", 1, { depth: int(0, 100) }, "depth"),
  feed_sorted: e("Exploring", "Latest or Top posts is switched", 2, { to: code }),
  feed_refreshed: e("Exploring", "pull to refresh", 2),
  story_opened: e("Exploring", "a person in the strip at the top of Home is tapped", 2),
  media_opened: e("Exploring", "a photo or video is opened full screen", 3),
  profile_opened: e("Exploring", "someone's profile is opened", 3),
  activity_opened: e("Exploring", "notifications are opened", 1),
  summary_opened: e("Exploring", "the weekly summary is opened", 1),
  party_switcher_opened: e("Exploring", "the party switcher is opened", 2),
  penalty_action: e("Exploring", "something is done in the penalty vote", 2, { what: oneOf("open_vote", "nominate", "start_voting", "ballot") }, "what"),

  // ---- bringing friends
  invite_opened: e("Inviting", "the invite sheet is opened", 3),
  invite_recipient_added: e("Inviting", "a phone number or email is added to the invite", 3),
  invite_sent: e("Inviting", "an invite is sent, shared or copied", 5, { via: oneOf("text", "email", "share", "copy"), n: int(0, 100) }),
  code_copied: e("Inviting", "the party code is copied", 3),
  results_shared: e("Inviting", "results or a nudge are shared", 2, { what: code, ok: bool }),

  // ---- the first post
  composer_opened: e("Posting", "the new post sheet opens", 5, { from: code }),
  draft_restored: e("Posting", "an unfinished post comes back", 2),
  media_picker_opened: e("Posting", "Photo or Video is tapped", 2, { kind: oneOf("photo", "video") }, "kind"),
  media_added: e("Posting", "a photo or video is ready", 5, { kind: oneOf("photo", "video"), ms: int(0, 600000) }),
  media_failed: e("Posting", "a photo or video can't be read", 5, { kind: oneOf("photo", "video") }),
  media_cleared: e("Posting", "the chosen photo or video is removed", 3),
  task_picked: e("Posting", "a task is chosen, from the list or by making a new one", 5, { how: oneOf("existing", "new") }),
  task_changed: e("Posting", "Change task is tapped", 3),
  task_filter_used: e("Posting", "a task category is tapped", 1),
  task_create_opened: e("Posting", "New task is tapped", 2),
  task_created: e("Posting", "their own task is made", 3),
  post_submitted: e("Posting", "Post is pressed", 5, { media: oneOf("photo", "video", "none"), note: bool }),
  post_succeeded: e("Posting", "the post is saved (the moment that matters)", 5, { media: oneOf("photo", "video"), pts: int(0, 10000), note: bool }),
  post_failed: e("Posting", "the post can't be saved", 5),
  composer_abandoned: e("Posting", "the new post sheet is closed without posting", 5, { stage: oneOf("empty", "media", "task", "caption") }),

  // ---- joining in
  reaction_added: e("Social", "they react to a post", 3),
  reaction_picker_opened: e("Social", "the reaction picker is opened", 1),
  comments_opened: e("Social", "comments are opened", 3),
  comment_sent: e("Social", "they comment", 3),
  content_reported: e("Social", "something is reported", 2),

  // ---- settings, trouble and leaving
  setting_changed: e("Settings", "a setting is changed", 2, { key: oneOf("theme", "sounds", "autoplay", "ticker", "lock", "stats") }, "key"),
  feedback_opened: e("Settings", "Send feedback is opened", 2),
  feedback_sent: e("Settings", "feedback is sent (not its text)", 2),
  error_seen: e("Trouble", "something breaks (the kind and code only, never the message)", 3, { src: code, code }, "src"),
  offline: e("Trouble", "the phone loses its connection", 3),
  app_hidden: e("Leaving", "the app is put away or closed (the screen says where they were)", 15),
  app_returned: e("Leaving", "they come back", 15, { away_s: int(0, 86400) }),
  logged_out: e("Leaving", "they log out", 1),
  account_deleted: e("Leaving", "they delete their account", 1),
  ftue_ended: e("Leaving", "the first-time window closes, with a summary", 1, {
    reason: oneOf("time", "expired", "returning", "logout", "deleted"), furthest: { type: "enum", values: ["none", ...STEPS] }, steps: { type: "list", values: STEPS }, posted: bool, active_s: int(0, 86400),
  }),
};

/** what travels with every report: coarse facts about the device, nothing that picks one phone out of a crowd */
export const CONTEXT = {
  platform: oneOf("web", "home_screen", "ios_app"),
  os: oneOf("ios", "android", "mac", "windows", "linux", "other"),
  browser: oneOf("safari", "chrome", "firefox", "edge", "samsung", "app", "other"),
  in_app: bool,
  theme: oneOf("dark", "light"),
  lang: { type: "lang" },
  width: oneOf("narrow", "phone", "tablet", "desktop"),
  entry: oneOf("direct", "invite"),
};

/** the markdown table of every event, for docs/FTUE.md */
export function catalogMarkdown() {
  const out = ["| Event | Recorded when | Properties | At most |", "|---|---|---|---|"];
  let phase = "";
  for (const [name, s] of Object.entries(EVENTS)) {
    if (s.phase !== phase) { phase = s.phase; out.push(`| **${phase}** | | | |`); }
    const props = Object.entries(s.props).map(([k, p]) => (p.type === "enum" && p.values.length <= 6 ? `\`${k}\`: ${p.values.join(" / ")}` : `\`${k}\``)).join("; ");
    out.push(`| \`${name}\` | ${s.when} | ${props || "–"} | ${s.max}${s.by ? ` per \`${s.by}\`` : ""} |`);
  }
  return out.join("\n");
}
