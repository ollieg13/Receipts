// run.mjs's phone gateway (on by default with the stage): your own phone (PRESENTER link) and the audience's phones (AUDIENCE
// link, the QR code on the stage's lobby) on the same Wi-Fi, into the running demo.
// No emulators: the "emulators" here are two tiny servers that answer who they are (on a bare connection: their name; to an
// HTTP request: their name and the request, as JSON). The gateway listens on 127.0.0.1 but says it is at 10.77.0.5 (the
// address a phone would dial), so the tests send that Host header themselves. Every device here is 127.0.0.1, so the roles
// are tried one after the other (the gateway's address lists are cleared in between).
//   DEMO_PORT_SET=8 node tests/demo-phone.test.mjs      (never set 0: that is the real demo's)
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from "node:fs";
import { ROOT, portSet, portSetIndex } from "../scripts/demo/ports.mjs";

const K = process.env.DEMO_PORT_SET ? portSetIndex() : 8;
if (K === 0) { console.error("tests/demo-phone.test.mjs binds the phone gateway's ports, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); process.exit(1); }
process.env.DEMO_PORT_SET = String(K);
const P = portSet(K);
const run = await import("../scripts/demo/run.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 5).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const ADDR = "10.77.0.5", HOSTHDR = `${ADDR}:${P.mobile}`, TOKEN = "t0ken-for-the-phone-tests-0123456789", AUD = "audience-t0ken-for-the-tests-9876543210";
const family = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "family.json"), "utf8"));
const TMP = mkdtempSync(path.join(ROOT, "demo", ".logs", "phone-test-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));

// a site shaped like the real build: the CSP in index.html, the emulator line of app.js, firebase-config.js
const SITE = path.join(TMP, "site");
mkdirSync(SITE);
const APP_LINE = 'if (em) { auth.useEmulator("http://127.0.0.1:" + (em.auth || 9099)); fs.useEmulator("127.0.0.1", em.firestore || 8088); }';
writeFileSync(path.join(SITE, "index.html"), `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' https://*.googleapis.com http://127.0.0.1:* http://localhost:* ws://127.0.0.1:*; worker-src 'self'"><title>Receipts</title></head><body><script src="app.js"></script></body></html>\n`);
writeFileSync(path.join(SITE, "app.js"), `"use strict";\n${APP_LINE}\n`);
writeFileSync(path.join(SITE, "firebase-config.js"), "window.RCPT_FIREBASE = " + JSON.stringify({ apiKey: "demo-key", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 } }) + ";\n");
mkdirSync(path.join(SITE, "firebasejs"));
writeFileSync(path.join(SITE, "firebasejs", "firebase-auth-compat.js"), 'var x = "http://127.0.0.1:* "; var y = useEmulator("http://127.0.0.1:");\n');

function request(p, { host = HOSTHDR, headers = {}, method = "GET", port = P.mobile, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { Host: host, ...headers }, timeout: 5000, agent: false }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => { const text = Buffer.concat(parts).toString(); let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("no answer in 5 s")));
    r.on("error", reject);
    r.end(body || undefined);
  });
}
/* what a TCP gateway gives back: the fake emulator's name, or "" when the gateway hangs up on us */
function dial(port) {
  return new Promise((resolve) => {
    const c = net.connect({ host: "127.0.0.1", port });
    let got = "";
    c.on("data", (d) => { got += d; c.end(); });
    c.on("error", () => resolve(got));
    c.on("close", () => resolve(got));
    c.setTimeout(3000, () => c.destroy());
  });
}
/* a bare connection gets the name at once; an HTTP request gets {emu, method, url, auth, body} (so a filtered request can be
   told from a forwarded one) */
const fakeEmulator = (name) => net.createServer((s) => {
  s.on("error", () => {});
  let buf = Buffer.alloc(0);
  const t = setTimeout(() => s.end(name), 150);
  s.on("data", (d) => {
    clearTimeout(t);
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    const head = buf.slice(0, i).toString(), [line, ...hs] = head.split("\r\n");
    const h = Object.fromEntries(hs.map((x) => [x.slice(0, x.indexOf(":")).toLowerCase(), x.slice(x.indexOf(":") + 1).trim()]));
    const len = Number(h["content-length"] || 0);
    if (buf.length < i + 4 + len) return;
    const [method, url] = line.split(" ");
    const out = JSON.stringify({ emu: name, method, url, auth: h.authorization || null, body: buf.slice(i + 4, i + 4 + len).toString() });
    s.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: ${Buffer.byteLength(out)}\r\nConnection: close\r\n\r\n${out}`);
  });
});
const listen = (s, port) => new Promise((res, rej) => { s.once("error", rej); s.listen(port, "127.0.0.1", () => res(s)); });
const close = (s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });

await check("the port sets give the phone gateway its own three ports (set 0: 5080 app, 5081 Firestore, 5082 Auth)", () => {
  eq([portSet(0).mobile, portSet(0).mobileFirestore, portSet(0).mobileAuth], [5080, 5081, 5082]);
  eq([P.mobile, P.mobileFirestore, P.mobileAuth], [20000 + 1000 * K + 80, 20000 + 1000 * K + 81, 20000 + 1000 * K + 82]);
});

await check("the gateway is on by default with the stage (no Wi-Fi: the demo goes on without it); --no-phone, --phone, --phone-ip", () => {
  eq([run.parseArgs([]).phone, run.parseArgs([]).phoneExplicit], [true, false]);
  eq(run.parseArgs(["--no-phone"]).phone, false);
  eq(run.parseArgs(["--classic"]).phone, false, "--classic: no stage, no lobby");
  eq([run.parseArgs(["--phone"]).phone, run.parseArgs(["--phone"]).phoneExplicit], [true, true]);
  const o = run.parseArgs(["--phone-ip", "192.168.1.9"]);
  eq([o.phone, o.phoneIp, o.phoneExplicit], [true, "192.168.1.9", true]);
});
await check("phone.json keeps both tokens (readable by you only); an older file keeps its presenter token and gets an audience token", () => {
  const f = path.join(TMP, "phone.json");
  const a = run.phoneTokens(f);
  assert(/^[A-Za-z0-9_-]{20,}$/.test(a.token) && /^[A-Za-z0-9_-]{20,}$/.test(a.audience) && a.token !== a.audience, JSON.stringify(Object.keys(a)));
  eq(run.phoneTokens(f), a, "the same codes next time");
  eq(statSync(f).mode & 0o777, 0o600);
  writeFileSync(f, JSON.stringify({ token: TOKEN }));
  const b = run.phoneTokens(f);
  eq(b.token, TOKEN, "the QR code your phone already knows keeps working");
  assert(b.audience && b.audience !== TOKEN, "an audience token was added");
  eq(JSON.parse(readFileSync(f, "utf8")), b);
});

await check("the real app has the emulator line the gateway rewrites, exactly once each", () => {
  const src = readFileSync(path.join(ROOT, "podium-or-penalty.html"), "utf8");
  eq(run.phoneRewriteProblems(src), []);
  eq(run.phoneRewriteProblems(APP_LINE), []);
  eq(run.phoneRewriteProblems("nothing here").length, 2, "a changed app is caught");
});

const fsEmu = await listen(fakeEmulator("FIRESTORE"), P.firestore);
const authEmu = await listen(fakeEmulator("AUTH"), P.auth);
let letIn = [];
const gw = await run.startPhoneGateway({
  address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE,
  ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth },
  onLetIn: (ip) => letIn.push(ip),
});

try {
  await check("the links: the presenter's (?t=, printed under READY) and the audience's (?a=, the stage lobby's QR code)", () => {
    eq(gw.url, `http://${ADDR}:${P.mobile}/?t=${TOKEN}`);
    eq(gw.audienceUrl, `http://${ADDR}:${P.mobile}/?a=${AUD}`);
  });

  await check("before the link: the app port says to scan the code, the emulator ports hang up, nothing leaks", async () => {
    for (const p of ["/", "/__phone", "/__start?as=ollie", "/firebase-config.js", "/app.js"]) {
      const r = await request(p);
      eq(r.status, 401, p);
      assert(/QR code/.test(r.text), p + ": says to scan the QR code");
      assert(!r.text.includes(family.party.code) && !r.text.includes(family.login.password), p + ": no party code or password");
    }
    eq(await dial(P.mobileFirestore), "", "Firestore gateway hung up");
    eq(await dial(P.mobileAuth), "", "Auth gateway hung up");
    eq(letIn, []);
  });

  await check("a wrong token, a wrong cookie or another Host name gets nothing", async () => {
    eq((await request("/?t=wrong")).status, 401);
    eq((await request("/?t=" + TOKEN.slice(0, -1) + "x")).status, 401);
    eq((await request("/", { headers: { Cookie: `${run.PHONE_COOKIE}=nope` } })).status, 401);
    eq((await request("/", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=nope; ${run.PHONE_COOKIE}=${AUD}` } })).status, 401, "the audience token is no presenter cookie");
    eq((await request("/?a=" + TOKEN)).status, 401, "the presenter's token is no audience link");
    eq((await request("/?a=")).status, 401);
    eq((await request("/?t=" + TOKEN, { host: `evil.example:${P.mobile}` })).status, 421, "DNS rebinding: only the literal address");
    eq((await request("/?t=" + TOKEN, { host: `127.0.0.1:${P.mobile}` })).status, 421, "not the Mac's own name either: the phone gateway is for the phone");
    eq([gw.allowed.size, gw.audience.size], [0, 0]);
  });

  await check("the link lets this device in: redirect to the chooser, cookie set, both emulators reachable", async () => {
    const r = await request("/?t=" + TOKEN);
    eq(r.status, 302); eq(r.headers.location, "/__phone");
    const cookie = String(r.headers["set-cookie"]);
    assert(cookie.startsWith(`${run.PHONE_COOKIE}=${TOKEN};`) && /HttpOnly/.test(cookie) && /SameSite=Strict/.test(cookie), cookie);
    eq(letIn, ["127.0.0.1"]);
    eq(await dial(P.mobileFirestore), "FIRESTORE");
    eq(await dial(P.mobileAuth), "AUTH");
  });

  await check("the chooser: Ollie first as you, all 13 people, and an invite link for someone new", async () => {
    const r = await request("/__phone");
    eq(r.status, 200);
    const keys = [...r.text.matchAll(/href="\/__start\?as=([a-z]+)"/g)].map((m) => m[1]);
    eq(keys[0], family.party.owner);
    eq(keys.slice().sort(), family.members.map((m) => m.key).sort());
    assert(r.text.includes(`/__start?fresh=1&amp;next=${encodeURIComponent(`/?join=${family.party.code}&from=`)}`), "the invite link for someone new");
  });

  await check("what the phone gets: the Mac's address in the CSP, app.js and the sign-in helper; the gateway's ports in the config", async () => {
    const html = (await request("/")).text;
    assert(html.includes(`http://127.0.0.1:* http://${ADDR}:* http://localhost:*`), "CSP connect-src: " + html.slice(0, 300));
    const fallback = (await request("/some/screen")).text;
    assert(fallback.includes(`http://${ADDR}:*`), "the app's address-without-extension fallback too");
    const js = (await request("/app.js")).text;
    assert(js.includes(`auth.useEmulator("http://${ADDR}:" + (em.auth || 9099)); fs.useEmulator("${ADDR}", em.firestore || 8088)`), js);
    assert(!js.includes("127.0.0.1"), "nothing left pointing at the phone itself");
    const cfg = (await request("/firebase-config.js")).text;
    const parsed = JSON.parse(/=\s*(\{[\s\S]*\})\s*;/.exec(cfg)[1]);
    eq(parsed.emulator, { auth: P.mobileAuth, firestore: P.mobileFirestore });
    const start = (await request("/__start?as=mom")).text;
    assert(start.includes(`useEmulator("http://${ADDR}:" + authPort()`), "the sign-in helper's Auth emulator");
    const data = JSON.parse(/<script id="demo-config" type="application\/json">([\s\S]*?)<\/script>/.exec(start)[1]);
    eq(data.firebase.emulator, { auth: P.mobileAuth, firestore: P.mobileFirestore }, "the helper's config");
    const sdk = (await request("/firebasejs/firebase-auth-compat.js")).text;
    assert(sdk.includes('useEmulator("http://127.0.0.1:")'), "the Firebase SDK itself is sent as it is");
    const raw = readFileSync(path.join(SITE, "app.js"), "utf8");
    assert(raw.includes('"http://127.0.0.1:"'), "nothing on disk changed");
  });

  await check("the demo's control routes aren't on the phone's port", async () => {
    for (const p of ["/__reset-begin", "/__reset-done", "/__live", "/__stage/reload"]) eq((await request(p, { method: "POST" })).status, 404, p);
  });

  await check("after a restart (allowed list empty) the cookie lets the same phone back in", async () => {
    gw.allowed.clear(); letIn = [];
    eq((await request("/")).status, 401);
    eq(await dial(P.mobileFirestore), "");
    eq((await request("/", { headers: { Cookie: `other=1; ${run.PHONE_COOKIE}=${TOKEN}` } })).status, 200);
    eq(letIn, ["127.0.0.1"]);
    eq(await dial(P.mobileFirestore), "FIRESTORE");
  });

  /* ---------------- the AUDIENCE (the stage lobby's QR code) ---------------- */
  const jwt = (uid) => `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: uid, user_id: uid, iss: "https://securetoken.google.com/demo-receipts" })).toString("base64url")}.`;
  const UIDS = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
  const owner = family.party.owner, ownerEmail = `${owner}@${family.login.emailDomain}`, momEmail = `mom@${family.login.emailDomain}`;
  await check("the audience link lets a device in as AUDIENCE: its own cookie, a 'Follow along live' chooser without the owner or anyone new", async () => {
    gw.allowed.clear(); gw.audience.clear(); letIn = [];
    const r = await request("/?a=" + AUD);
    eq([r.status, r.headers.location], [302, "/__phone"]);
    const cookie = String(r.headers["set-cookie"]);
    assert(cookie.startsWith(`${run.AUDIENCE_COOKIE}=${AUD};`) && /HttpOnly/.test(cookie) && /SameSite=Strict/.test(cookie), cookie);
    assert(run.AUDIENCE_COOKIE !== run.PHONE_COOKIE, "a cookie of its own");
    eq([gw.allowed.size, gw.audience.size, letIn], [0, 1, ["127.0.0.1"]]);
    const c = await request("/__phone");
    eq(c.status, 200);
    assert(/<h1>Follow along live<\/h1>/.test(c.text), "titled for following along");
    const keys = [...c.text.matchAll(/href="\/__start\?as=([a-z]+)"/g)].map((m) => m[1]);
    eq(keys.slice().sort(), family.members.map((m) => m.key).filter((k) => k !== owner).sort(), "everyone but the owner");
    assert(!/fresh=|join=|someone new|invite/i.test(c.text), "no 'someone new'");
    assert(!c.text.includes(family.login.password), "no password");
  });
  await check("an audience phone can't become the owner or join: /__start as the owner or without ?as=, ?fresh, ?next, ?join, an unknown member: 403", async () => {
    for (const p of [`/__start?as=${owner}`, `/__start?as=${owner.toUpperCase()}`, "/__start", "/__start/", "/__start?as=", "/__start?fresh=1", "/__start?fresh=1&as=mom",
      `/__start?fresh=1&next=${encodeURIComponent("/?join=" + family.party.code)}`, "/__start?as=mom&next=/x", `/?join=${family.party.code}&from=Ollie`, "/some/screen?join=ABCDE", "/__start?as=nobody",
      `/%5F%5Fstart?as=${owner}`, `/%5f%5fstart`, `/__st%61rt?fresh=1`, `/__start%2F?as=${owner}`]) {
      const r = await request(p);
      eq(r.status, 403, p);
      assert(/Not on an audience phone/.test(r.text) && r.text.includes('href="/__phone"'), p + ": says why, links back to the family");
    }
  });
  await check("an encoded address is judged as the phone server reads it: /__ addresses other than /__start stay closed, odd ones get 400", async () => {
    for (const p of ["/%5F%5Freset-begin", "/%5F_live", "/_%5Fstage/reload"]) eq((await request(p, { method: "POST" })).status, 404, p);
    for (const p of ["/%255F%255Fstart?as=" + owner, "/x%2F..%2F__start", "/%E0%A4%A"]) eq((await request(p)).status, 400, p);
  });
  await check("an audience phone's sign-in helper: the member it asked for; it doesn't know the owner (not even the email), no default member", async () => {
    const r = await request("/__start?as=mom");
    eq(r.status, 200);
    const data = JSON.parse(/<script id="demo-config" type="application\/json">([\s\S]*?)<\/script>/.exec(r.text)[1]);
    eq(data.members.map((m) => m.key).sort(), family.members.map((m) => m.key).filter((k) => k !== owner).sort());
    eq(data.defaultMember, "");
    assert(!r.text.includes(`"${ownerEmail}"`), "the owner's email isn't on the page"); // (quoted: mollie@ ends in ollie@)
    eq(data.firebase.emulator, { auth: P.mobileAuth, firestore: P.mobileFirestore });
    assert(r.text.includes(`useEmulator("http://${ADDR}:" + authPort()`), "the Mac's address");
    eq([(await request("/app.js")).status, (await request("/")).status, (await request("/firebase-config.js")).status], [200, 200, 200], "the app itself");
  });
  await check("an audience phone's Auth: signing in as a family member (not the owner), lookup and token refresh go through; sign-up, the owner, admin don't", async () => {
    const A = (p, o = {}) => request(p, { port: P.mobileAuth, host: `${ADDR}:${P.mobileAuth}`, method: "POST", ...o, headers: { "Content-Type": "application/json", Origin: `http://${HOSTHDR}`, ...(o.headers || {}) } });
    const signIn = (email) => A("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", { body: JSON.stringify({ email, password: "x", returnSecureToken: true }) });
    const yes = await signIn(momEmail);
    eq([yes.status, yes.json.emu, yes.json.url], [200, "AUTH", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key"]);
    eq(JSON.parse(yes.json.body).email, momEmail, "the body reaches the emulator as it was sent");
    for (const email of [ownerEmail, ownerEmail.toUpperCase(), "ollie@example.com", "someone@new.example", ""]) {
      const r = await signIn(email);
      eq(r.status, 403, "sign in as " + JSON.stringify(email));
      eq([r.json && r.json.error.message, r.headers["access-control-allow-origin"]], ["OPERATION_NOT_ALLOWED", `http://${HOSTHDR}`], "an error the SDK and the browser can read");
    }
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-key", { body: "{}" })).json.emu, "AUTH");
    eq((await A("/securetoken.googleapis.com/v1/token?key=demo-key", { body: "grant_type=refresh_token&refresh_token=x" })).json.emu, "AUTH");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key", { method: "OPTIONS" })).json.emu, "AUTH", "a CORS preflight goes through");
    for (const p of ["accounts:signUp", "accounts:signInWithCustomToken", "accounts:signInWithIdp", "accounts:signInWithEmailLink", "accounts:update", "accounts:delete", "accounts:sendOobCode", "accounts:resetPassword"])
      eq((await A(`/identitytoolkit.googleapis.com/v1/${p}?key=demo-key`, { body: "{}" })).status, 403, p);
    eq((await A("/emulator/v1/projects/demo-receipts/accounts", { method: "DELETE" })).status, 403, "wiping every account");
    for (const p of ["/%65mulator/v1/projects/demo-receipts/accounts", "/%2565mulator/v1/projects/demo-receipts/accounts", "/emulator", "/x/../emulator/v1/projects/demo-receipts/accounts"])
      eq((await A(p, { method: "DELETE" })).status, 403, "DELETE " + p);
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts%3AsignUp?key=demo-key", { body: "{}" })).status, 403, "an encoded sign-up");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts%3AsignInWithPassword?key=demo-key", { body: JSON.stringify({ email: ownerEmail, password: "x" }) })).status, 403, "an encoded sign-in as the owner");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", { headers: { "X-HTTP-Method-Override": "DELETE" }, body: JSON.stringify({ email: momEmail, password: "x" }) })).status, 403, "a method override");
    eq((await A("/identitytoolkit.googleapis.com/v1/projects/demo-receipts/accounts:batchGet", { method: "GET", headers: { Authorization: "Bearer owner" } })).status, 403, "the admin token");
    eq((await A("/identitytoolkit.googleapis.com/v1/projects/demo-receipts/accounts:query", { body: "{}" })).status, 403, "admin routes");
  });
  await check("an audience phone's Firestore: a family member's own requests go through; the owner's token, 'owner', strangers and admin routes don't", async () => {
    const F = (p, o = {}) => request(p, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, ...o });
    const ch = "/google.firestore.v1.Firestore/Listen/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)";
    const hdr = (t) => "&%24httpHeaders=" + encodeURIComponent(`X-Goog-Api-Client:gl-js/ fire/10.14.1\r\nContent-Type:text/plain\r\nAuthorization:Bearer ${t}\r\n`);
    const doc = "/v1/projects/demo-receipts/databases/(default)/documents/parties/GLKFM";
    eq((await F(ch + hdr(jwt(UIDS.mom)))).json.emu, "FIRESTORE", "Mom's WebChannel");
    eq((await F(ch)).json.emu, "FIRESTORE", "signed out (the rules decide)");
    eq((await F(doc, { headers: { Authorization: "Bearer " + jwt(UIDS.grandma) } })).json.emu, "FIRESTORE", "REST as Grandma");
    const listen = "count=1&ofs=0&req0___data__=" + encodeURIComponent(JSON.stringify({ database: "projects/demo-receipts/databases/(default)", addTarget: { targetId: 2 } }));
    const post = await F(ch + hdr(jwt(UIDS.joe)), { method: "POST", body: listen });
    eq([post.json.emu, post.json.body], ["FIRESTORE", listen], "a body goes through exactly as sent");
    // what the SDK really sends (encodeInitMessageHeaders): the token in the first POST's body, headers=
    const init = (t) => "headers=" + encodeURIComponent(`X-Goog-Api-Client:gl-js/ fire/12.0\r\nContent-Type:text/plain\r\nAuthorization:Bearer ${t}\r\n`) + "&" + listen;
    eq((await F(ch, { method: "POST", body: init(jwt(UIDS.mom)) })).json.emu, "FIRESTORE", "Mom's token in the body");
    for (const [what, t] of [["the owner's token in the body", jwt(UIDS[owner])], ["'owner' in the body", "owner"], ["a stranger in the body", jwt("someone-new-123")]])
      eq((await F(ch, { method: "POST", body: init(t) })).status, 403, what);
    eq((await F(ch, { method: "POST", body: init(jwt(UIDS.mom)).replace("Authorization", "authorization") })).json.emu, "FIRESTORE", "any case of the header's name");
    eq((await F(ch, { method: "POST", body: "headers=" + encodeURIComponent(`AUTHORIZATION:Bearer ${jwt(UIDS[owner])}\r\n`) + "&" + listen })).status, 403, "AUTHORIZATION in capitals");
    for (const [what, body] of [["a key the SDK never sends", "count=1&ofs=0&req0_type=x"], ["a repeated key", listen + "&req0___data__=" + encodeURIComponent("{}")],
      ["data that isn't JSON", "count=1&ofs=0&req0___data__=x"], ["a bad escape", "count=1&ofs=0&req0___data__=%E0%A4%A"]])
      eq((await F(ch, { method: "POST", body })).status, 403, what);
    for (const [what, q] of [["$req in the query", "&%24req=" + encodeURIComponent("count=1&ofs=0&req0___data__={}")], ["$httpMethod", "&%24httpMethod=DELETE"], ["req0 in the query", "&req0___data__=%7B%7D"]])
      eq((await F(ch + q)).status, 403, what);
    eq((await F(ch, { headers: { "X-HTTP-Method-Override": "DELETE" } })).status, 403, "a method override");
    eq((await F(ch, { method: "POST", headers: { "Content-Encoding": "gzip" }, body: listen })).status, 403, "an encoded body");
    for (const [what, p, headers] of [["the owner's WebChannel", ch + hdr(jwt(UIDS[owner])), {}], ["'owner' in the WebChannel", ch + hdr("owner"), {}],
      ["'owner' as a header", doc, { Authorization: "Bearer owner" }], ["the owner via REST", doc, { Authorization: "Bearer " + jwt(UIDS[owner]) }],
      ["a stranger (a new account)", doc, { Authorization: "Bearer " + jwt("someone-new-123") }], ["not a JWT", doc, { Authorization: "Bearer abc" }]])
      eq((await F(p, { headers })).status, 403, what);
    eq((await F("/emulator/v1/projects/demo-receipts/databases/(default)/documents", { method: "DELETE" })).status, 403, "wiping the database");
    // the emulator decodes the path: an encoded or odd address is judged as it decodes, or refused
    for (const p of ["/%65mulator/v1/projects/demo-receipts/databases/(default)/documents", "/%2565mulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/EMULATOR/v1/projects/demo-receipts/databases/(default)/documents", "//emulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/v1/../emulator/v1/projects/demo-receipts/databases/(default)/documents", "/google.firestore.v1.Firestore/Listen/channel/../../../emulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/%2e%2e/emulator/v1/projects/demo-receipts/databases/(default)/documents", "/emulator%2Fv1%2Fprojects/x", "/x", "/"])
      eq((await F(p, { method: "DELETE" })).status, 403, "DELETE " + p);
    eq((await F("/google.firestore.v1.Firestore/Listen/%63hannel?VER=8" + hdr(jwt(UIDS.mom)))).json.emu, "FIRESTORE", "an encoded letter of an app address is that address");
  });
  await check("an audience phone may react and comment, but not post, vote, void or touch members (the show's points and vote are the stage's): on the Write stream such a write is re-aimed at audience-refused/ (the rules refuse it, the stream goes on); REST gets a 403", async () => {
    const F = (p, o = {}) => request(p, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, ...o });
    const wch = "/google.firestore.v1.Firestore/Write/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)&SID=s1&RID=2&AID=0&TYPE=xmlhttp"
      + "&%24httpHeaders=" + encodeURIComponent(`Authorization:Bearer ${jwt(UIDS.mom)}\r\n`);
    const docs = "projects/demo-receipts/databases/(default)/documents/";
    const code = family.party.code;
    const write = (...names) => "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ streamToken: "t", writes: names.map((n) => ({ update: { name: docs + n, fields: {} } })) }));
    for (const ok of [`parties/${code}/reactions/e1`, `parties/${code}/comments/c1`, `users/${UIDS.mom}/parties/${code}`]) {
      const r = await F(wch, { method: "POST", body: write(ok) });
      eq([r.status, r.json && r.json.emu, r.json && r.json.body], [200, "FIRESTORE", write(ok)], ok + " (the body exactly as sent)");
    }
    for (const bad of [`parties/${code}/log/p1`, `parties/${code}/punishments/2026-W51`, `parties/${code}/members/${UIDS.mom}`, `parties/${code}`,
      `parties/${code}/media/m1`, `users/${UIDS[owner]}/parties/${code}`]) {
      const r = await F(wch, { method: "POST", body: write(`parties/${code}/reactions/e1`, bad) });
      eq([r.status, r.json && r.json.emu], [200, "FIRESTORE"], bad + ": the stream goes on");
      const sent = JSON.parse(new URLSearchParams(r.json.body).get("req0___data__"));
      eq(sent.writes.map((w) => w.update.name.slice(docs.length)), [`parties/${code}/reactions/e1`, "audience-refused/" + bad.replace(/\//g, "~")], bad);
    }
    const rest = "/v1/projects/demo-receipts/databases/(default)/documents/";
    const auth = { Authorization: "Bearer " + jwt(UIDS.grandma) };
    eq((await F(rest + `parties/${code}/log/p1`, { method: "PATCH", headers: auth, body: "{}" })).status, 403, "REST: a post");
    eq((await F(rest + `parties/${code}/punishments/w`, { method: "DELETE", headers: auth })).status, 403, "REST: deleting a vote");
    const c = await F(rest.slice(0, -1) + ":commit", { method: "POST", headers: auth, body: JSON.stringify({ writes: [{ delete: docs + `parties/${code}/log/p1` }] }) });
    eq(c.status, 403, "REST commit: deleting a post");
    eq((await F(rest + `parties/${code}/reactions/e1`, { method: "PATCH", headers: auth, body: "{}" })).status, 403, "REST: even a reaction (the app writes on the stream)");
    eq((await F(rest + `parties/${code}/comments`, { method: "POST", headers: auth, body: "{}" })).status, 403, "REST: a new document");
    eq((await F(rest.slice(0, -1) + ":batchWrite", { method: "POST", headers: auth, body: "{}" })).status, 403, "REST: batchWrite");
    eq((await F(rest + `parties/${code}`, { headers: auth })).json.emu, "FIRESTORE", "REST: reading goes through");
    eq((await F(rest.slice(0, -1) + ":runQuery", { method: "POST", headers: auth, body: "{}" })).json.emu, "FIRESTORE", "REST: a query goes through");
    // the stream, judged on its JSON: an escaped name, a repeated key, an encoded path all name the same document
    const escaped = "count=1&ofs=4&req0___data__=" + encodeURIComponent(`{"streamToken":"t","writes":[{"update":{"name":"${(docs + `parties/${code}/log/p1`).replace(/\//g, "\\/")}","fields":{}}}]}`);
    const e = await F(wch, { method: "POST", body: escaped });
    eq(JSON.parse(new URLSearchParams(e.json.body).get("req0___data__")).writes[0].update.name, docs + "audience-refused/" + `parties/${code}/log/p1`.replace(/\//g, "~"), "an escaped name (\\/) is the same name");
    for (const [first, last] of [[`parties/${code}/reactions/e1`, `parties/${code}/log/p1`], [`parties/${code}/log/p1`, `parties/${code}/reactions/e1`]]) {
      const dup = "count=1&ofs=4&req0___data__=" + encodeURIComponent(`{"writes":[{"update":{"name":"${docs + first}","name":"${docs + last}","fields":{}}}]}`);
      const sent = (await F(wch, { method: "POST", body: dup })).json.body;
      const v = decodeURIComponent(sent.split("req0___data__=")[1]);
      eq((v.match(/"name"/g) || []).length, 1, "the emulator gets one name, the one that was checked");
      eq(JSON.parse(v).writes[0].update.name, docs + (/log/.test(last) ? "audience-refused/" + last.replace(/\//g, "~") : last), "a repeated key: " + last);
    }
    const enc = await F(wch.replace("/Write/channel", "/Write/%63hannel"), { method: "POST", body: write(`parties/${code}/log/p1`) });
    eq(JSON.parse(new URLSearchParams(enc.json.body).get("req0___data__")).writes[0].update.name.slice(docs.length), "audience-refused/" + `parties/${code}/log/p1`.replace(/\//g, "~"), "Write/%63hannel is the Write stream");
    const odd = await F(wch, { method: "POST", body: "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ writes: [{ update: { name: docs + `parties/${code}/reactions/e1` }, delete: docs + `parties/${code}/log/p1` }] })) });
    eq(JSON.parse(new URLSearchParams(odd.json.body).get("req0___data__")).writes[0].update.name.slice(docs.length), "audience-refused/write", "a write with two operations names nothing allowed");
  });
  await check("presenter rights win: the presenter's link or cookie on an audience device makes it the presenter's (plain pass-through) again", async () => {
    eq((await request(`/__start?as=${owner}`)).status, 403);
    eq((await request("/?t=" + TOKEN)).status, 302);
    eq([gw.allowed.has("127.0.0.1"), gw.audience.has("127.0.0.1")], [true, false]);
    eq((await request(`/__start?as=${owner}`)).status, 200, "the presenter may be the owner");
    assert(/Or as someone new/.test((await request("/__phone")).text), "the presenter's chooser");
    eq(await dial(P.mobileFirestore), "FIRESTORE", "a plain pass-through");
    eq((await request("/?a=" + AUD)).status, 302); eq(gw.allowed.has("127.0.0.1"), true, "opening the audience link too takes nothing away");
    gw.allowed.clear(); gw.audience.clear();
    assert((await request("/__phone", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=${AUD}; ${run.PHONE_COOKIE}=${TOKEN}` } })).text.includes("Or as someone new"), "both cookies: the presenter's");
    gw.allowed.clear(); gw.audience.clear();
    const a = await request("/__phone", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=${AUD}` } });
    assert(/Follow along live/.test(a.text) && gw.audience.has("127.0.0.1") && !gw.allowed.has("127.0.0.1"), "the audience cookie alone: back in as audience");
  });

  await check("the start page only follows an invite link of its own origin after ?fresh=1", () => {
    const src = readFileSync(path.join(ROOT, "scripts", "demo", "start.html"), "utf8");
    const re = new RegExp(/\/(\^\\\/\\\?join=[^/]+\$)\//.exec(src)[1]);
    for (const ok of [`/?join=${family.party.code}&from=Ollie`, "/?join=ABC12"]) assert(re.test(ok), ok);
    for (const bad of ["https://evil.example/", "//evil.example/?join=ABC", "/?join=ABC&from=x&next=//evil", "/?join=<script>", "javascript:alert(1)"]) assert(!re.test(bad), bad);
  });
} finally {
  await gw.close();
  await close(fsEmu); await close(authEmu);
}

await check("caps: 6 presenter devices and 20 audience devices by default; a full list says so; the audience needs a token of its own", async () => {
  eq(run.GATEWAY_LIMITS, { presenter: 6, audience: 20 });
  let err = null;
  await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } }).catch((e) => { err = e; });
  assert(err && /of its own/.test(err.message), String(err && err.message));
  const g = await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE, maxDevices: 0, maxAudience: 0, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } });
  try {
    for (const p of ["/?t=" + TOKEN, "/?a=" + AUD]) { const r = await request(p); eq(r.status, 403, p); assert(/Too many phones/.test(r.text), p); }
    eq([g.allowed.size, g.audience.size], [0, 0]);
  } finally { await g.close(); }
  const none = await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } });
  try { eq(none.audienceUrl, null, "no audience token, no audience link"); eq((await request("/?a=" + AUD)).status, 401); } finally { await none.close(); }
});
await check("the audience filters' rules on their own (audienceAuthRefusal, audienceFirestoreRefusal, tokenUid)", () => {
  const emails = new Set(["mom@x.test"]), uids = new Set(["gk_mom"]);
  const rq = (method, url, headers = {}) => ({ method, url, headers });
  eq(run.audienceAuthRefusal(rq("POST", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=k"), { emails, email: " MOM@x.test " }), null);
  assert(run.audienceAuthRefusal(rq("POST", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword"), { emails, email: null }), "no email");
  eq(run.audienceAuthRefusal(rq("GET", "/identitytoolkit.googleapis.com/v2/recaptchaConfig?key=k"), { emails }), null, "harmless GETs");
  eq(run.tokenUid("a." + Buffer.from('{"user_id":"gk_mom"}').toString("base64url") + "."), "gk_mom");
  eq([run.tokenUid("owner"), run.tokenUid("x.!!!.y")], [null, null]);
  const L = "/google.firestore.v1.Firestore/Listen/channel";
  eq(run.audienceFirestoreRefusal(rq("GET", L, { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom"}').toString("base64url") + "." }), { uids }), null);
  assert(run.audienceFirestoreRefusal(rq("GET", L + "?%24httpHeaders=Authorization%3ABearer%20owner"), { uids }), "owner in the query");
  assert(run.audienceFirestoreRefusal(rq("GET", "/x", { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom"}').toString("base64url") + "." }), { uids }), "an address the app never uses");
  assert(run.audienceFirestoreRefusal(rq("GET", L, { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom","user_id":"gk_ollie"}').toString("base64url") + "." }), { uids }), "every uid claim must be the family's");
  eq([run.tokenIsFamily("a." + Buffer.from('{"user_id":"gk_mom"}').toString("base64url") + ".", uids), run.tokenIsFamily("a." + Buffer.from("{}").toString("base64url") + ".", uids), run.tokenIsFamily("owner", uids)], [true, false, false]);
  // the path as the emulators read it
  eq([run.emulatorPath("/%65mulator/v1?x=%2F"), run.emulatorPath("/a/b"), run.emulatorPath("/google.firestore.v1.Firestore/Write/%63hannel")], ["/emulator/v1", "/a/b", "/google.firestore.v1.Firestore/Write/channel"]);
  for (const bad of ["/%2565mulator", "/%E0%A4%A", "/a/../b", "/a/./b", "//a", "/a\\b", "/a%00b", "http://x/emulator/v1", "*", "/%2e%2e/emulator"]) eq(run.emulatorPath(bad), null, bad);
  eq([run.firestoreNeedsBody(rq("POST", L)), run.firestoreNeedsBody(rq("POST", "/google.firestore.v1.Firestore/Write/channel?VER=8")), run.firestoreNeedsBody(rq("GET", L)), run.firestoreNeedsBody(rq("POST", "/v1/projects/p/databases/d/documents:runQuery"))], [true, true, false, false], "every WebChannel POST is read");
  // the form of a WebChannel body
  eq(run.channelForm("headers=" + encodeURIComponent("Authorization:Bearer t\r\n") + "&count=1&ofs=0&req0___data__=" + encodeURIComponent("{}")).headers, ["Authorization:Bearer t\r\n"]);
  for (const bad of ["count=1&count=2", "count=x", "req0___data__=[1]", "req0___data__=1", "foo=1", "count", "req0___data__=%7B&ofs=0"]) eq(run.channelForm(bad), null, bad);
  eq(run.channelForm("").data, [], "an empty body (the channel's goodbye) is fine");
  const W = "/google.firestore.v1.Firestore/Write/channel?VER=8";
  eq([run.firestoreWriteKind(rq("POST", W)), run.firestoreWriteKind(rq("GET", W)), run.firestoreWriteKind(rq("POST", "/google.firestore.v1.Firestore/Listen/channel"))], ["body", null, null]);
  eq([run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents:commit")), run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents:runQuery")),
    run.firestoreWriteKind(rq("PATCH", "/v1/projects/p/databases/d/documents/a/b")), run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents/a/b:runQuery"))], ["body", null, "url", null]);
  const form = (o) => Buffer.from("count=2&ofs=0&req0___data__=" + encodeURIComponent(JSON.stringify(o[0])) + "&req1___data__=" + encodeURIComponent(JSON.stringify(o[1])));
  const N = (d) => "projects/p/databases/(default)/documents/" + d;
  eq(run.firestoreWrittenDocs(rq("POST", W), form([{ writes: [{ update: { name: N("parties/X/reactions/a") } }] }, { writes: [{ delete: N("parties/X/log/b") }] }])), ["parties/X/reactions/a", "parties/X/log/b"]);
  eq(run.firestoreWrittenDocs(rq("POST", W), form([{ database: "projects/p/databases/(default)" }, { streamToken: "t", writes: [] }])), [], "the stream's handshake writes nothing");
  for (const d of ["parties/X/reactions/a", "parties/X/comments/c", "reports/r", "users/gk_mom/parties/X", "blocks/gk_mom"]) eq(run.audienceMayWrite(d, uids), true, d);
  for (const d of ["parties/X", "parties/X/log/a", "parties/X/punishments/w", "parties/X/members/gk_mom", "parties/X/seasons/s", "parties/X/media/m", "parties/X/flags/f",
    "users/gk_ollie/parties/X", "blocks/gk_ollie", "parties/X/reactions/a/b", ""]) eq(run.audienceMayWrite(d, uids), false, d);
  // the stream's rewrite: only the refused document's name changes; the rest of the body (other params, encoding) is untouched
  const raw = (o) => "count=1&ofs=7&req0___data__=" + encodeURIComponent(JSON.stringify(o));
  const mix = raw({ streamToken: "t", writes: [{ update: { name: N("parties/X/reactions/a"), fields: { note: { stringValue: "a b+c & \"name\":\"" + N("parties/X/log/z") + "\"" } } } },
    { delete: N("parties/X/log/b") }, { transform: { document: N("parties/X/punishments/w") } }] });
  const out = run.audienceWriteRewrite(rq("POST", W), Buffer.from(mix), { uids });
  const o = JSON.parse(new URLSearchParams(out.toString()).get("req0___data__"));
  eq([o.writes[0].update.name, o.writes[1].delete, o.writes[2].transform.document], [N("parties/X/reactions/a"), N("audience-refused/parties~X~log~b"), N("audience-refused/parties~X~punishments~w")]);
  eq(o.writes[0].update.fields.note.stringValue, "a b+c & \"name\":\"" + N("parties/X/log/z") + "\"", "a value that only looks like a name stays");
  assert(out.toString().startsWith("count=1&ofs=7&req0___data__="), "the other params as they were");
  eq(run.audienceWriteRewrite(rq("POST", W), Buffer.from(raw({ writes: [{ update: { name: N("parties/X/comments/a") } }] })), { uids }), null, "nothing to change: null");
  eq(run.audienceWriteRewrite(rq("POST", "/v1/projects/p/databases/d/documents:commit"), Buffer.from(mix), { uids }), null, "REST isn't rewritten (it gets a 403)");
  assert(run.audienceFirestoreRefusal(rq("POST", "/v1/projects/p/databases/d/documents:commit"), { uids, body: Buffer.from(JSON.stringify({ writes: [{ delete: N("parties/X/log/b") }] })) }), "REST commit: refused");
  eq(run.audienceFirestoreRefusal(rq("POST", W), { uids, body: Buffer.from(mix) }), null, "the stream isn't refused (it is rewritten)");
});
await check("a filter that throws (or a rewrite that throws) refuses: the gateway never forwards what it couldn't judge", async () => {
  const up = await listen(http.createServer((req, res) => res.end("UPSTREAM")), P.firestore);
  const mk = (o) => run.createGatewayProxy(P.firestore, { roleOf: () => "audience", needBody: () => true, ...o });
  for (const [what, o] of [["refusal", { refusal: () => { throw new Error("boom"); } }], ["rewrite", { refusal: () => null, rewrite: () => { throw new Error("boom"); } }]]) {
    const g = await listen(mk(o), P.mobileFirestore);
    try {
      const r = await request("/google.firestore.v1.Firestore/Write/channel", { port: P.mobileFirestore, method: "POST", body: "count=1" });
      eq(r.status, 403, what);
    } finally { g.closeAllConnections(); await close(g); }
  }
  const g = await listen(mk({ refusal: () => null }), P.mobileFirestore);
  try { eq((await request("/x", { port: P.mobileFirestore, method: "POST", body: "a" })).text, "UPSTREAM", "a request it lets through"); } finally { g.closeAllConnections(); await close(g); }
  up.closeAllConnections && up.closeAllConnections(); await close(up);
});
await check("a second gateway on ports in use fails with a plain message", async () => {
  const blocker = await listen(net.createServer(), P.mobile);
  try {
    let err = null;
    await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } }).catch((e) => { err = e; });
    assert(err && /already in use/.test(err.message), String(err && err.message));
  } finally { await close(blocker); }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
