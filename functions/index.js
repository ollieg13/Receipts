// OPTIONAL: real Claude-written suggestions for the hosted site.
// Not wired into firebase.json by default (functions need the pay-as-you-go plan). See SETUP.md, "Real AI".
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
admin.initializeApp();

const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
const PER_USER_PER_HOUR = 30;

exports.ai = onRequest({ secrets: [ANTHROPIC_API_KEY], cors: true, maxInstances: 5 }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();

  // only signed-in people may spend the key
  const m = /^Bearer (.+)$/.exec(req.get("Authorization") || "");
  if (!m) return res.status(401).json({ error: "unauthenticated" });
  let uid;
  try { uid = (await admin.auth().verifyIdToken(m[1])).uid; } catch { return res.status(401).json({ error: "unauthenticated" }); }

  const prompt = String((req.body || {}).prompt || "").slice(0, 4000);
  if (!prompt) return res.status(400).json({ error: "empty" });

  // simple per-user rate limit (clients can't touch the aiUsage collection — rules deny it)
  const ref = admin.firestore().doc("aiUsage/" + uid), hour = Math.floor(Date.now() / 3.6e6);
  const allowed = await admin.firestore().runTransaction(async (t) => {
    const s = await t.get(ref), d = s.exists ? s.data() : {};
    const n = d.hour === hour ? d.n : 0;
    if (n >= PER_USER_PER_HOUR) return false;
    t.set(ref, { hour, n: n + 1 });
    return true;
  });
  if (!allowed) return res.status(429).json({ error: "rate_limited" });

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": ANTHROPIC_API_KEY.value(), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 2000, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) return res.status(502).json({ error: "upstream" });
  const j = await r.json();
  const text = (j.content || []).map((c) => c.text || "").join("");
  try { return res.json({ data: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) }); }
  catch { return res.status(502).json({ error: "bad_json" }); }
});
