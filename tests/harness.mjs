// Runs the app's own script (podium-or-penalty.html) in a Node `vm` context with a stub browser, wired to the Firestore
// emulator through the real security rules. Each call to createClient() is one signed-in person on their own device, so a
// test can have several people use the same party at once.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webcrypto } from "node:crypto";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";

const PAGE_PATH = process.env.RCPT_PAGE ? resolve(process.env.RCPT_PAGE) : fileURLToPath(new URL("../podium-or-penalty.html", import.meta.url));
export const PAGE_HTML = readFileSync(PAGE_PATH, "utf8"); // RCPT_PAGE: test another copy of the page
// The app's script is run from a copy of the page in which everything but the script is blanked out (newlines kept), so
// every offset and line number matches the real file. That lets a coverage tool (c8) report on podium-or-penalty.html itself.
const blank = (t) => t.replace(/[^\n]/g, " ");
const S0 = PAGE_HTML.indexOf("<script>") + "<script>".length, S1 = PAGE_HTML.lastIndexOf("</script>");
const SCRIPT = blank(PAGE_HTML.slice(0, S0)) + PAGE_HTML.slice(S0, S1).replace(/\nboot\(\);\s*$/, blank) + blank(PAGE_HTML.slice(S1));

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, what = "condition", ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("timed out waiting for " + what);
    await sleep(25);
  }
}

// Firestore only accepts plain objects from its own realm, so everything the page hands it is re-created here first.
function toHost(x) {
  if (Array.isArray(x)) return x.map(toHost);
  if (x && typeof x === "object" && Object.prototype.toString.call(x) === "[object Object]" && (Object.getPrototypeOf(x) === null || Object.getPrototypeOf(x).constructor.name === "Object")) {
    const o = {};
    for (const k of Object.keys(x)) o[k] = toHost(x[k]);
    return o;
  }
  return x;
}
// The part of Firestore that the page uses. What the page writes goes through toHost; what it reads is passed on as it is.
function wrapFirestore(fs) {
  const ref = (r) => ({
    raw: r,
    get: () => r.get(),
    set: (d, o) => r.set(toHost(d), o),
    update: (...a) => r.update(...a.map(toHost)),
    delete: () => r.delete(),
    onSnapshot: (a, b) => r.onSnapshot(a, b),
  });
  return {
    doc: (p) => ref(fs.doc(p)), collection: (p) => fs.collection(p), raw: fs,
    batch: () => { const b = fs.batch(), w = { set: (r, d, o) => { b.set(r.raw || r, toHost(d), o); return w; }, commit: () => b.commit() }; return w; },
  };
}

// stands in for a canvas context: any property is a function that returns something that is also anything
const anything = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : anything()), apply: () => anything(), set: () => true });
// A stand-in for a page element. It keeps what is assigned to it (innerHTML, value, classes) and finds nothing when searched.
// There is no layout, so no test here can tell how a screen looks.
function makeElement(tag = "div") {
  const classes = new Set();
  const e = {
    tagName: String(tag).toUpperCase(), dataset: {}, style: {}, value: "", textContent: "", innerHTML: "", innerText: "", hidden: false,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c) => (classes.has(c) ? classes.delete(c) : classes.add(c)), contains: (c) => classes.has(c) },
    addEventListener() {}, removeEventListener() {}, appendChild: (c) => c, remove() {}, focus() {}, click() {}, closest: () => null, setSelectionRange() {},
    querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, getAttribute: () => null, insertAdjacentHTML() {},
    getContext: () => anything(),
    toDataURL: () => "data:image/jpeg;base64,AAAA",
  };
  return e;
}

/**
 * One person on one device.
 *   uid        their Firebase uid
 *   fs         a Firestore (compat API) signed in as that uid, e.g. env.authenticatedContext(uid).firestore()
 *   config     optional overrides for window.RCPT_FIREBASE (hosted mode)
 *   search     the page's query string, e.g. "?join=ABCDE&from=Sam" for someone opening an invite link
 *   userAgent  what the browser calls itself
 *   capacitor  pass an object to run as inside the iPhone app shell (window.Capacitor)
 */
export function createClient({ uid, fs, config = {}, hosted = true, now, search = "", userAgent = "node-test", capacitor, saved = [], fetchImpl, navigatorExtra = {} }) {
  const storage = new Map(saved); // `saved`: what this device already has in localStorage (a reload, or someone who used the app before)
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(), key: (i) => [...storage.keys()][i] ?? null, get length() { return storage.size; },
  };
  const registry = { "#app": makeElement(), "#toast": makeElement() };
  const inputs = {}; // selector -> element-like, filled in by tests for handlers that read form fields
  const listeners = {};
  const toasts = [];
  const timers = new Set();
  const documentStub = {
    documentElement: makeElement("html"), body: makeElement("body"), head: makeElement("head"), hidden: false, activeElement: null,
    querySelector: (s) => inputs[s] || registry[s] || null, querySelectorAll: (s) => (Array.isArray(inputs[s]) ? inputs[s] : []),
    getElementById: (id) => inputs["#" + id] || registry["#" + id] || null, createElement: (t) => makeElement(t),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  };
  // The page's global object. Its addEventListener does nothing, so the app's listeners on window (errors, online and offline,
  // pagehide, scroll) never run in a test. Listeners on document are kept; click, type, change and hide below call them.
  const g = {
    document: documentStub, localStorage, console, firebase, crypto: webcrypto, URL, URLSearchParams, Blob, atob, btoa, performance, EventTarget, Event, TextEncoder, TextDecoder, structuredClone,
    location: { search, pathname: "/", origin: "https://receipts.test", hash: "", href: "https://receipts.test/" + search },
    history: { replaceState() {} }, navigator: { userAgent, share: undefined, clipboard: { writeText: async () => {} }, maxTouchPoints: 0, platform: "test", ...navigatorExtra },
    matchMedia: () => ({ matches: false, addEventListener() {} }), scrollTo() {}, addEventListener() {}, requestAnimationFrame: (f) => setTimeout(f, 0),
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; }, clearTimeout,
    setInterval: (f, ms) => { const t = setInterval(f, ms); t.unref?.(); timers.add(t); return t; }, clearInterval,
    JSON: { ...JSON, parse: (s, r) => JSON.parse(s, r), stringify: (v, r, i) => JSON.stringify(v, r, i) }, // host-realm objects out of JSON.parse
  };
  if (now) {
    const RealDate = Date;
    g.Date = class extends RealDate {
      constructor(...a) { if (a.length) super(...a); else super(now()); }
      static now() { return now(); }
    };
  }
  if (capacitor) g.Capacitor = capacitor;
  if (fetchImpl) g.fetch = fetchImpl; // only tests that talk to a local server give the page a network
  if (hosted) g.RCPT_FIREBASE = { apiKey: "demo", projectId: "demo-receipts", ai: false, diag: false, ...config }; // usage reports are off unless a test turns them on (config: { diag: true })
  const ctx = vm.createContext(g);
  ctx.window = ctx;
  vm.runInContext(SCRIPT, ctx, { filename: pathToFileURL(PAGE_PATH).href });
  const ev = (code) => vm.runInContext(code, ctx);

  const client = {
    uid, ctx, ev, inputs, toasts, storage,
    get S() { return ev("S"); },
    get html() { return ev("app.innerHTML"); },
    get renderError() { return ev("S.renderError"); },
    set(selector, value) { inputs[selector] = { ...makeElement("input"), value, dataset: {} }; return client; },
    clearInputs() { for (const k of Object.keys(inputs)) delete inputs[k]; },
    /** run an action exactly like a tap on `<button data-act="...">` */
    async click(act, data = {}, extra = {}) {
      const node = { dataset: { act, ...data }, ...extra };
      const e = { target: { closest: (s) => (s === "[data-act]" ? node : null) }, preventDefault() {} };
      node.dataset = { act, ...data };
      e.target.closest = (s) => (s === "[data-act]" ? node : null);
      for (const fn of listeners.click || []) await fn(e);
      return client;
    },
    /** a keystroke in a field */
    async type(id, extra = {}) {
      const el = { id, dataset: {}, value: "x", closest: () => null, classList: { contains: () => false }, ...extra };
      for (const fn of listeners.input || []) await fn({ target: el });
    },
    /** the app going to the background or coming back */
    async hide(hidden) { documentStub.hidden = hidden; for (const fn of listeners.visibilitychange || []) await fn({}); },
    async change(act, data = {}, value = "", extra = {}) {
      const node = { dataset: { act, ...data }, value, closest: () => null, ...extra };
      const e = { target: { closest: (s) => (s === "[data-act]" ? node : null) } };
      for (const fn of listeners.change || []) await fn(e);
    },
    /** become signed in the way onAuth() does it, minus Firebase Auth itself */
    signIn({ email = uid + "@example.test", displayName = "" } = {}) {
      g.__fs = wrapFirestore(fs);
      g.__user = { uid, email, displayName };
      g.__deleted = false;
      ev(`_fb = { auth: { currentUser: { uid: __user.uid, email: __user.email, delete: async () => { __deleted = true; }, getIdToken: async () => "t" }, signOut() {} }, fs: __fs.raw, db: firestoreShim(__fs), appCheck: null };
          S.user = { uid: __user.uid, email: __user.email, name: "" }; S.pid = __user.uid; S.loggedOut = false; S.ready = true; S.sampleAvailable = true;
          S.backend = makeCloud(_fb.db);`);
      // capture toasts (the stub #toast element just stores the last text)
      Object.defineProperty(registry["#toast"], "textContent", { get() { return this._t || ""; }, set(v) { this._t = v; toasts.push(v); }, configurable: true });
      return client;
    },
    /** claude.ai mode: the same screens on top of a plain document database (no Firebase), as the artifact's own db provides */
    useDatabase(db) {
      g.__db = db;
      ev(`S.pid = ${JSON.stringify(uid)}; S.loggedOut = false; S.ready = true; S.sampleAvailable = false; S.backend = makeCloud(__db);`);
      Object.defineProperty(registry["#toast"], "textContent", { get() { return this._t || ""; }, set(v) { this._t = v; toasts.push(v); }, configurable: true });
      return client;
    },
    lastToast: () => toasts[toasts.length - 1] || "",
    stop() { for (const t of timers) clearInterval(t); ev("demoLiveStop && demoLiveStop()"); },
  };
  return client;
}

/** a tiny HTML tag/attribute tokenizer for the markup the app itself produces, used to check that nothing user-supplied broke out of its attribute */
export function tagsOf(html) {
  const tags = [];
  const re = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = {};
    const are = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let a;
    while ((a = are.exec(m[2]))) attrs[a[1]] = a[2] ?? a[3] ?? a[4] ?? "";
    tags.push({ name: m[1].toLowerCase(), attrs });
  }
  return tags;
}
const BAD_ATTR = /^on/i;
const OK_TAGS = new Set(["div", "form", "span", "button", "b", "i", "em", "u", "small", "p", "h1", "h2", "h3", "h4", "svg", "path", "g", "circle", "rect", "polyline", "defs", "radialgradient", "stop", "img", "video", "input", "textarea", "select", "option", "label", "ol", "ul", "li", "a", "section", "article", "main", "header", "nav", "details", "summary", "br", "canvas", "polygon", "line", "ellipse", "title", "use", "linearGradient".toLowerCase()]);
/** problems that would mean user-controlled text became markup */
export function markupProblems(html) {
  const out = [];
  for (const t of tagsOf(html)) {
    if (!OK_TAGS.has(t.name)) out.push("unexpected <" + t.name + ">");
    for (const k of Object.keys(t.attrs)) {
      if (BAD_ATTR.test(k)) out.push("event handler attribute " + k + " on <" + t.name + ">");
      if (/^(src|href|poster)$/i.test(k) && /^\s*(javascript|vbscript):/i.test(t.attrs[k])) out.push("script URL in " + k);
      if (/^(src|poster)$/i.test(k) && /^https?:|^\/\//i.test(t.attrs[k])) out.push("external " + k + " " + t.attrs[k].slice(0, 40));
      if (k === "style" && /expression\(|url\(/i.test(t.attrs[k])) out.push("risky style");
    }
  }
  return out;
}

/** draws every screen the app has for this person (tabs, sub-pages, profiles, sheets, the photo viewer) and returns the markup of each */
export function renderEverything(c) {
  const shots = [];
  const grab = (label) => { shots.push({ label, html: c.html, error: c.ev("S.renderError") }); };
  const state = (code) => { c.ev(code + "; render();"); };
  c.ev("S.modal = null; S.lightbox = null; S.profileId = null; S.youPage = null; S.tab = 'home'; S.profTab = 'posts';");
  state("S.tab = 'home'; S.feedSort = 'latest'"); grab("home");
  state("S.feedSort = 'top'"); grab("home (top posts)");
  state("S.feedSort = 'latest'; S.feedLimit = 5000"); grab("home (everything)");
  state("S.feedLimit = 20; S.tab = 'standings'; S.boardView = 'board'; S.periodSel = THIS_WEEK"); grab("standings");
  state("S.periodSel = 'overall'"); grab("standings (all time)");
  for (const wk of c.ev("knownWeeks()")) { state(`S.periodSel = ${JSON.stringify(wk)}`); grab("standings " + wk); }
  state("S.periodSel = THIS_WEEK; S.boardView = 'feed'; S.actFilter = 'all'"); grab("posts");
  for (const f of ["mine", "photo", "void"]) { state(`S.actFilter = '${f}'`); grab("posts " + f); }
  state("S.boardView = 'board'; S.actFilter = 'all'; S.tab = 'vote'"); grab("penalty");
  for (const k of Object.keys(c.S.punishments)) { /* each vote's own box is part of the penalty tab */ }
  state("S.tab = 'you'; S.youPage = null; S.profTab = 'posts'"); grab("profile");
  for (const t of ["stats", "more", "posts"]) { state(`S.profTab = '${t}'`); grab("profile " + t); }
  for (const p of ["activity", "achievements", "objectives", "hallOfFame", "party", "settings", "editProfile"]) { state(`S.youPage = '${p}'`); grab("you / " + p); }
  state("S.youPage = null; S.tab = 'home'");
  for (const id of Object.keys(c.S.members)) { state(`S.profileId = ${JSON.stringify(id)}; S.profTab = 'posts'`); grab("profile of " + id); state("S.profTab = 'stats'"); grab("stats of " + id); }
  state("S.profileId = null; S.tab = 'home'");
  const firstEntry = c.S.log[0];
  const modals = [
    "{ type: 'create' }", "{ type: 'create', quick: true }", "{ type: 'parties' }", "{ type: 'statement', period: THIS_WEEK }", "{ type: 'punish-gen' }", "{ type: 'regen' }", "{ type: 'activity', since: 0 }",
    "{ type: 'logout' }", "{ type: 'delete-account' }", "{ type: 'fill-demo' }", "{ type: 'feedback' }",
    ...(firstEntry ? [`{ type: 'likes', id: ${JSON.stringify(firstEntry.id)} }`, `{ type: 'log', task: { id: 't', name: 'x', points: 5, cat: 'c' } }`] : []),
    ...Object.keys(c.S.punishments).map((k) => `{ type: 'footage', period: ${JSON.stringify(k)} }`),
  ];
  for (const m of modals) { state(`S.modal = ${m}`); grab("sheet " + m.slice(0, 30)); }
  state("S.modal = null");
  for (const e of c.S.log.slice(0, 40)) { state(`S.lightbox = ${JSON.stringify(e.id)}`); grab("photo viewer " + e.id); }
  for (const k of Object.keys(c.S.punishments)) { state(`S.lightbox = ${JSON.stringify("pun-" + k)}`); grab("photo viewer pun-" + k); }
  state("S.lightbox = null; S.modal = null; S.tab = 'home'; S.youPage = null");
  return shots;
}

/** a small in-memory document database with just the calls the artifact's db offers: doc/collection, get/set/update/delete, onSnapshot */
export function memoryDatabase() {
  const docs = new Map(), subs = new Set();
  const notify = () => setTimeout(() => subs.forEach((f) => f()), 0);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const snap = (path) => ({ id: path.split("/").pop(), exists: docs.has(path), data: () => (docs.has(path) ? clone(docs.get(path)) : undefined) });
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length && a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? merge(a[k], v) : v; return o; };
  const children = (col) => [...docs.keys()].filter((k) => k.startsWith(col + "/") && !k.slice(col.length + 1).includes("/"));
  const collection = (col, order) => ({
    orderBy: (field, dir) => collection(col, [field, dir]),
    get: async () => ({ docs: children(col).map(snap) }),
    onSnapshot(cb) {
      const f = () => { let list = children(col).map(snap); if (order) list = list.sort((a, b) => (order[1] === "desc" ? -1 : 1) * ((a.data()[order[0]] || 0) - (b.data()[order[0]] || 0))); cb({ docs: list }); };
      subs.add(f); setTimeout(f, 0); return () => subs.delete(f);
    },
  });
  return {
    docs,
    doc: (path) => ({
      get: async () => snap(path),
      set: async (d) => { docs.set(path, clone(d)); notify(); },
      update: async (p) => { if (!docs.has(path)) throw new Error("no such document"); docs.set(path, merge(docs.get(path), clone(p))); notify(); },
      delete: async () => { docs.delete(path); notify(); },
      onSnapshot(cb) { const f = () => cb(snap(path)); subs.add(f); setTimeout(f, 0); return () => subs.delete(f); },
    }),
    collection: (path) => collection(path),
  };
}
