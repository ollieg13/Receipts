// Checks what `node build.mjs` produces: a proper page, no inline scripts, a strict policy, and files that run.
// Run with: npm run test:build
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }

const dir = mkdtempSync(join(tmpdir(), "receipts-site-"));
execFileSync("node", ["build.mjs", "--emulator", "--out", dir], { stdio: "pipe" });
const prodDir = mkdtempSync(join(tmpdir(), "receipts-site-prod-"));
// a production build needs a project config; use a stand-in so the real one is never read
const cfgDir = mkdtempSync(join(tmpdir(), "receipts-cfg-"));
writeFileSync(join(cfgDir, "firebase-config.json"), JSON.stringify({ apiKey: "k", authDomain: "x.web.app", projectId: "x", appId: "1:2:web:3" }));
execFileSync("node", ["build.mjs", "--config", join(cfgDir, "firebase-config.json"), "--out", prodDir], { stdio: "pipe" });
const read = (d, f) => readFileSync(join(d, f), "utf8");

check("the site has the files the page needs", () => {
  for (const f of ["index.html", "app.js", "app.css", "firebase-config.js", "sw.js", "sw-register.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "privacy.html", "404.html"]) assert(existsSync(join(dir, f)), "missing " + f);
});
check("the page is a complete document with the basics in the head", () => {
  const h = read(dir, "index.html");
  assert(/^<!doctype html>/i.test(h) && /<html lang="en">/.test(h), "doctype or language missing");
  assert(/<meta charset="utf-8">/.test(h) && /name="viewport"/.test(h) && /<title>Receipts<\/title>/.test(h), "head basics missing");
  assert(h.indexOf("<title>") < h.indexOf("</head>"), "title is outside the head");
  assert(/rel="manifest"/.test(h) && /rel="apple-touch-icon"/.test(h), "install links missing");
});
check("there is no inline script and no inline style block", () => {
  const h = read(dir, "index.html");
  const inline = [...h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1].trim()).filter(Boolean);
  assert(!inline.length, "inline script found: " + String(inline[0]).slice(0, 60));
  assert(!/<style/i.test(h), "inline <style> found");
  assert(!/\son[a-z]+="/i.test(h), "inline event handler found");
});
check("the policy only lets the site and Google's Firebase hosts run scripts", () => {
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(read(prodDir, "index.html"))[1];
  const dirs = Object.fromEntries(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert(dirs["script-src"].includes("'self'") && !dirs["script-src"].some((s) => /unsafe/.test(s)), "script-src: " + dirs["script-src"]);
  assert(dirs["script-src"].every((s) => s === "'self'" || /^https:\/\/(www\.gstatic\.com|apis\.google\.com|www\.google\.com|www\.recaptcha\.net)$/.test(s)), "unexpected script host: " + dirs["script-src"]);
  assert(dirs["object-src"].join() === "'none'" && dirs["base-uri"].join() === "'self'", "object-src or base-uri too loose");
  assert(!/127\.0\.0\.1|localhost/.test(csp), "the production policy mentions localhost");
  assert(/127\.0\.0\.1/.test(/content="([^"]*)"/.exec(read(dir, "index.html").split("Content-Security-Policy")[1])[1]), "the emulator build can't reach the emulators");
});
check("the page loads its own files with versioned names, and the script is valid", () => {
  const h = read(dir, "index.html");
  assert(/src="app\.js\?v=[0-9a-f]{10}"/.test(h) && /href="app\.css\?v=[0-9a-f]{10}"/.test(h), "versioned names missing");
  execFileSync("node", ["--check", join(dir, "app.js")]);
  assert(!/<script|<style/.test(read(dir, "app.js").slice(0, 200)), "wrapper tags left in app.js");
});
check("the build id is filled in, so every usage report names the version it came from", () => {
  const js = read(dir, "app.js");
  assert(!js.includes("__BUILD__"), "placeholder left in app.js");
  const id = /const BUILD_ID = "([^"]*)"/.exec(js);
  assert(id && /^([0-9a-f]{7}\+?|nogit)\.[0-9a-f]{10}$/.test(id[1]), "build id was " + (id && id[1]));
  assert(/src="app\.js\?v=([0-9a-f]{10})"/.test(read(dir, "index.html")), "script not versioned");
});
check("the site's own config file is only the config", () => {
  const c = read(prodDir, "firebase-config.js");
  assert(/^window\.RCPT_FIREBASE = \{/.test(c) && !/emulator/.test(c), "production config looks wrong: " + c.slice(0, 80));
  assert(/emulator/.test(read(dir, "firebase-config.js")), "emulator config missing");
});
check("the privacy page has its own strict policy and no scripts", () => {
  const p = read(prodDir, "privacy.html");
  assert(/Content-Security-Policy/.test(p) && /default-src 'none'/.test(p), "no policy");
  assert(!/<script/i.test(p), "script in the privacy page");
});
check("the service worker and manifest are the ones in assets/", () => {
  assert(read(dir, "sw.js") === readFileSync("assets/sw.js", "utf8"), "sw.js differs");
  const m = JSON.parse(read(dir, "manifest.webmanifest"));
  assert(m.start_url === "/" && m.display === "standalone" && m.icons.length >= 2, "manifest incomplete");
});
// first-five-minutes statistics (docs/FTUE.md): only when the config names the server
const withFtue = (url) => {
  const out = mkdtempSync(join(tmpdir(), "receipts-site-ftue-")), cfg = join(mkdtempSync(join(tmpdir(), "receipts-cfg-ftue-")), "c.json");
  writeFileSync(cfg, JSON.stringify({ apiKey: "k", authDomain: "x.web.app", projectId: "x", appId: "1:2:web:3", ...(url === undefined ? {} : { ftue: { url } }) }));
  execFileSync("node", ["build.mjs", "--config", cfg, "--out", out], { stdio: "pipe" });
  return out;
};
const csp = (d) => /Content-Security-Policy" content="([^"]*)"/.exec(read(d, "index.html"))[1];
check("with no statistics server the page may not contact one and the privacy page doesn't mention it", () => {
  for (const d of [prodDir, withFtue("")]) {
    const p = read(d, "privacy.html");
    assert(!/PostHog|First-visit/.test(p), "privacy page mentions statistics that are off");
    assert(/no advertising or third-party analytics trackers/.test(p) && /Last updated November 16, 2026/.test(p) && !/ftue:/.test(p), "privacy page changed or has leftover markers");
    assert(!/workers\.dev/.test(csp(d)), "policy allows a statistics server");
  }
});
check("with one, the page may contact exactly that address and the privacy page says what is sent", () => {
  const d = withFtue("https://receipts-ftue.example.workers.dev/"), p = read(d, "privacy.html");
  assert(/connect-src [^;]* https:\/\/receipts-ftue\.example\.workers\.dev(;| )/.test(csp(d) + ";"), "not in connect-src: " + csp(d));
  assert(/First-visit statistics<\/h2>/.test(p) && /PostHog/.test(p) && /Share setup stats/.test(p), "privacy page doesn't explain it");
  assert(!/no advertising or third-party analytics trackers/.test(p) && !/ftue:/.test(p) && (p.match(/Last updated/g) || []).length === 1, "privacy page contradicts itself");
});
check("an insecure statistics address stops the build", () => {
  let stopped = false; try { withFtue("http://stats.example.com"); } catch { stopped = true; }
  assert(stopped, "built with plain http");
});
check("firebase.json sends the security headers and keeps the pages fresh", () => {
  const cfg = JSON.parse(readFileSync("firebase.json", "utf8"));
  const by = (src) => (cfg.hosting.headers.find((h) => h.source === src) || { headers: [] }).headers.map((x) => x.key);
  const all = by("**");
  for (const k of ["X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options", "Permissions-Policy"]) assert(all.includes(k), k + " missing");
  for (const src of ["/", "/index.html", "/app.js", "/app.css", "/sw.js", "/sw-register.js", "/firebase-config.js", "/privacy.html", "/manifest.webmanifest"]) assert(by(src).includes("Cache-Control"), src + " can be cached stale");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
