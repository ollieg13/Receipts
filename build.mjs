// Builds ./site (what gets deployed) from the single-file app.
//   node build.mjs                       -> uses firebase-config.json (your real project)
//   node build.mjs --emulator            -> points the app at the local Firebase emulators
//   node build.mjs --out some/dir        -> writes somewhere other than ./site (used by the tests)
//   node build.mjs --config some.json    -> reads the project config from another file
//
// The app file is one HTML fragment: <title>, <meta>, a <style>, two <div>s and a <script>. The site gets a proper page
// around it, with the style and the script as separate files, so the page can forbid inline scripts altogether
// (Content-Security-Policy). The same single file still works on its own, e.g. as a claude.ai artifact.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const emulator = process.argv.includes("--emulator");
const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? process.argv[outArg + 1] : "site";

const cfgArg = process.argv.indexOf("--config");
const CONFIG = cfgArg > 0 ? process.argv[cfgArg + 1] : "firebase-config.json";
let config;
if (emulator) {
  config = { apiKey: "demo-key", authDomain: "demo-receipts.firebaseapp.com", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 }, ...(process.env.RCPT_CACHE ? { cache: true } : {}) }; // RCPT_CACHE=1 turns the offline cache on for local testing
} else {
  if (!existsSync(CONFIG)) {
    console.error(`\nMissing ${CONFIG} — create it from the Firebase console (see docs/SETUP.md, step 4).\n`);
    process.exit(1);
  }
  config = JSON.parse(readFileSync(CONFIG, "utf8"));
}

// First-five-minutes statistics (docs/FTUE.md) are off unless the config names the ingest server. Emulator: RCPT_FTUE=http://localhost:8790
if (emulator && process.env.RCPT_FTUE) config.ftue = { url: process.env.RCPT_FTUE };
let ftueOrigin = "";
if (config.ftue && config.ftue.url) {
  let u = null; try { u = new URL(config.ftue.url); } catch {}
  if (!u || (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname))) { console.error(`\nftue.url in the config must be an https:// address (or http://localhost for testing), not ${JSON.stringify(config.ftue.url)}.\n`); process.exit(1); }
  ftueOrigin = " " + u.origin;
}

const src = readFileSync("podium-or-penalty.html", "utf8");
// Takes one part out of the app file. A missing part stops the build, so a change of the file's shape can't go online unnoticed.
const grab = (re, what) => { const m = re.exec(src); if (!m) { console.error("podium-or-penalty.html changed shape: can't find " + what); process.exit(1); } return m; };
const title = grab(/<title>([^<]*)<\/title>/, "<title>")[1];
const description = grab(/<meta name="description" content="([^"]*)"/, "the description")[1];
const fontsHref = grab(/<link rel="stylesheet" href="(https:\/\/fonts\.googleapis\.com[^"]*)"/, "the font stylesheet")[1];
const css = grab(/<style>([\s\S]*?)<\/style>/, "<style>")[1];
const body = grab(/<\/style>\s*([\s\S]*?)\s*<script>/, "the page markup")[1];
const js = grab(/<script>([\s\S]*?)<\/script>\s*$/, "<script>")[1];
if (/<script|<style/i.test(body)) { console.error("unexpected script or style in the page markup"); process.exit(1); }

// What the page may load and talk to. Scripts only from this site and the few Google hosts Firebase needs; no inline scripts.
const GOOGLE = "https://www.gstatic.com https://apis.google.com https://www.google.com https://www.recaptcha.net";
const local = emulator ? " http://127.0.0.1:* http://localhost:* ws://127.0.0.1:*" : "";
const csp = [
  "default-src 'self'",
  `script-src 'self' ${GOOGLE}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://www.gstatic.com https://www.google.com https://www.recaptcha.net",
  "media-src 'self' blob: data:",
  `connect-src 'self' https://*.googleapis.com https://www.google.com https://www.recaptcha.net https://www.gstatic.com${ftueOrigin}${local}`,
  "frame-src 'self' https://www.google.com https://www.recaptcha.net https://accounts.google.com https://*.firebaseapp.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
const privacyCsp = "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; base-uri 'none'; form-action 'none'";

const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 10);
// The build id travels with every usage report, so a problem can be tied to the exact version it happened on:
// <git commit>.<hash of the script>, with a + after the commit when the files had uncommitted changes.
const git = (...a) => execFileSync("git", a, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
let sha = "nogit";
try { sha = git("rev-parse", "--short=7", "HEAD") + (git("status", "--porcelain") ? "+" : ""); } catch {}
// The config isn't part of the id: two builds of the same script with different configs share one.
const buildId = `${sha}.${hash(js)}`;
if (!js.includes('"__BUILD__"')) { console.error("podium-or-penalty.html changed shape: can't find the build id placeholder"); process.exit(1); }
const jsOut = js.replace('"__BUILD__"', JSON.stringify(buildId));
const swRegister = `// Registers the service worker (it keeps the app opening offline and refreshes files whenever there is a connection).
const inApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
if ("serviceWorker" in navigator && !inApp && !(window.RCPT_FIREBASE && window.RCPT_FIREBASE.emulator)) {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
`;
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#080b10" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f1f4f9" media="(prefers-color-scheme: light)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="Receipts">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fontsHref}">
<link rel="stylesheet" href="app.css?v=${hash(css)}">
<script src="firebase-config.js"></script>
</head>
<body>
${body}
<script src="app.js?v=${hash(jsOut)}"></script>
<script src="sw-register.js"></script>
</body>
</html>
`;

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/index.html`, page);
writeFileSync(`${OUT}/app.css`, css.replace(/^\n+/, "").replace(/\s+$/, "") + "\n");
writeFileSync(`${OUT}/app.js`, jsOut.replace(/^\n+/, "").replace(/\s+$/, "") + "\n");
writeFileSync(`${OUT}/sw-register.js`, swRegister);
writeFileSync(`${OUT}/firebase-config.js`, "window.RCPT_FIREBASE = " + JSON.stringify(config, null, 2) + ";\n");
for (const f of ["manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]) {
  if (existsSync("assets/" + f)) copyFileSync("assets/" + f, `${OUT}/${f}`);
}
// the privacy page is plain HTML; it gets its own, much stricter policy
// the privacy page says what this build really does: the first-visit statistics paragraphs are in only when they are on
const leaveOut = ftueOrigin ? "off" : "on";
const privacyText = readFileSync("assets/privacy.html", "utf8")
  .replace(new RegExp(`[ \\t]*<!--ftue:${leaveOut}-->[\\s\\S]*?<!--/ftue:${leaveOut}-->\\n?`, "g"), "")
  .replace(/[ \t]*<!--\/?ftue:(on|off)-->\n?/g, "");
const privacy = privacyText.replace("<meta charset=\"utf-8\">", `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${privacyCsp}">`);
writeFileSync(`${OUT}/privacy.html`, privacy);
// Firebase Hosting serves 404.html for any address that doesn't exist
const notFound = readFileSync("assets/404.html", "utf8").replace("<meta charset=\"utf-8\">", `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${privacyCsp}">`);
writeFileSync(`${OUT}/404.html`, notFound);
// shown inside the iPhone app when the site can't be reached (the app shell bundles this copy)
writeFileSync(`${OUT}/offline.html`, readFileSync("assets/offline.html", "utf8").replace("<meta charset=\"utf-8\">", `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${privacyCsp}">`)); // with the same strict policy as the privacy page
console.log(`Built ${OUT}/ ` + (emulator ? "(emulator mode)" : "for project " + config.projectId) + `, build ${buildId}`);
