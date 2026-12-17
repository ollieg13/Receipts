#!/usr/bin/env node
// Takes the phone pictures in docs/ui/images/app/ from the real app, so the UI specification can be renewed after a change:
//   npm run docs:screens              all pictures
//   npm run docs:screens -- --only home,penalty
// It builds the app for the local emulators, makes a new account with the name Alex, starts the app's own demo team (sample people and
// drawn pictures, so nobody real is shown) and photographs the screens in headless Chrome. Needs Java (for Firestore) and Google
// Chrome. The Firebase SDK and the font are loaded from Google; the account and the
// party exist only in the local emulators. Everything it creates is in a temporary folder that is deleted at the end.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SELF = process.argv.includes("--inside"); // the second start, inside `firebase emulators:exec`
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;
const OUT = "docs/ui/images/app", W = 390, H = 844, CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!SELF) { // start the emulators around this script
  execFileSync("npx", ["firebase", "emulators:exec", "--only", "auth,firestore", "--project", "demo-receipts", `node scripts/doc-screens.mjs --inside ${only ? "--only " + only.join(",") : ""}`], { stdio: "inherit" });
  process.exit(0);
}
if (!existsSync(CHROME)) throw new Error("Google Chrome isn't at " + CHROME + ". Set CHROME to its path.");

const tmp = mkdtempSync(path.join(tmpdir(), "receipts-docs-")), site = path.join(tmp, "site");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 20000) { const end = Date.now() + ms; for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error("timed out waiting for " + what); await sleep(150); } }

/* the built site, on a free port */
execFileSync("node", ["build.mjs", "--emulator", "--out", site], { stdio: "ignore" });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = createServer((q, r) => { const f = path.join(site, path.normalize(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html")); if (!f.startsWith(site) || !existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); r.end(readFileSync(f)); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));

/* Chrome, driven through its debugging port */
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "chrome")}`, "--no-first-run", "--disable-extensions", "--disable-sync", "--mute-audio", "--hide-scrollbars", "--disable-background-networking", "about:blank"], { stdio: "ignore" });
let ws, seq = 0; const waiting = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params })); });
async function run(expression) { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
const find = (sel, text = "") => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.offsetWidth && e.textContent.includes(${JSON.stringify(text)}))`;
async function tap(sel, text) { await until(() => run(`!!${find(sel, text)}`), `${sel} ${text || ""}`); await run(`${find(sel, text)}.click()`); await sleep(700); }
const type = (sel, value) => run(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const scroll = async (y) => { await run(`scrollTo({ top: ${y}, behavior: "instant" })`); await sleep(400); };
/* scrolls so that the first element that itself contains this text (or matches this selector) is near the top */
const toText = (sel, text) => run(`(() => { const e = ${text ? `[...document.querySelectorAll("#app *")].find((e) => e.offsetWidth && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim() === ${JSON.stringify(text)}))` : find(sel)}; scrollTo({ top: e.getBoundingClientRect().top + scrollY - 130, behavior: "instant" }); })()`).then(() => sleep(400));
async function shot(name) {
  if (only && !only.includes(name)) return;
  await until(() => run(`!document.querySelector("#toast.show") && [...document.images].filter((i) => i.offsetWidth).every((i) => i.complete)`), "pictures", 9000).catch(() => {}); await sleep(300);
  const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 84 });
  writeFileSync(path.join(OUT, name + ".jpg"), Buffer.from(data, "base64")); console.log("  " + name);
}
const theme = async (v) => { await run(`(localStorage.setItem("rcpt:theme", "${v}"), applyTheme(), render())`); await sleep(400); };
const tab = (t) => tap(`.dock-btn[data-tab="${t}"]`), close = async () => { await run(`dismissModal()`); await sleep(500); };

try {
  mkdirSync(OUT, { recursive: true });
  const port = await until(async () => readFileSync(path.join(tmp, "chrome/DevToolsActivePort"), "utf8").split("\n")[0], "Chrome");
  const page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"), "a page");
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const j = JSON.parse(m.data), p = waiting.get(j.id); if (!p) return; waiting.delete(j.id); j.error ? p.rej(new Error(`${p.method}: ${j.error.message}`)) : p.res(j.result); };
  await send("Page.enable"); await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });

  // the sign-in emulator puts a warning over the tab bar
  await run(`(() => { const s = document.createElement("style"); s.textContent = ".firebase-emulator-warning{display:none!important}"; document.head.appendChild(s); })()`);
  await tap('[data-act="fb-mode"][data-v="signup"]');
  await type("#fb-email", `alex.${Date.now().toString(36)}@example.com`); await type("#fb-pass", Math.random().toString(36).slice(2) + "Aa1-" + Math.random().toString(36).slice(2));
  await tap('[data-act="fb-email-submit"]');
  await tap('[data-act="start-demo"]');
  await until(() => run(`!S.modal && !S.demoBusy && !!document.querySelector(".post")`), "the demo team", 150000); await sleep(1500);
  await run(`(async () => { await saveMyProfile({ name: "Alex" }); })()`).catch(() => {}); await sleep(800);

  await scroll(0); await shot("home");
  await toText(".post", ""); await shot("feed");
  await tap('[data-act="open-activity"]'); await shot("activity"); await close();
  await scroll(0); await run(`(S.modal = { type: "create" }, render())`); await sleep(600); await shot("post-sheet"); await close();
  await tab("standings"); await scroll(0); await shot("standings"); await toText("", "Compare"); await shot("compare");
  await tab("vote"); await scroll(0); await shot("penalty"); await scroll(520); await shot("ballot");
  await tab("you"); await scroll(0); await shot("profile"); await tap(".seg button, .tabs button", "Stats"); await scroll(0); await toText("", "Weekly points").catch(() => {}); await shot("stats");
  await scroll(0); await tap(".seg button, .tabs button", "More"); await shot("more"); await tap('[data-act="you-page"][data-you="settings"]'); await scroll(0); await shot("settings");
  await theme("dark"); await tab("home"); await scroll(0); await shot("home-dark"); await tab("standings"); await scroll(0); await shot("standings-dark");
} finally {
  chrome.kill(); server.close(); await sleep(800); rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
