// The FTUE server as a Cloudflare Worker: the free way to put it on the internet. It keeps nothing itself; a report is
// only acknowledged once PostHog has taken it, otherwise the app holds on to it and sends it again. See docs/FTUE.md.
//   cd server/ftue && npx wrangler secret put POSTHOG_API_KEY && npx wrangler deploy
// Settings (wrangler.toml [vars] or secrets): POSTHOG_API_KEY, POSTHOG_HOST, FTUE_ORIGINS.
import { createIngest } from "./core.mjs";
import { createPostHog, US_HOST } from "./posthog.mjs";

// One handler per set of settings, kept between requests: it holds the rate limits and the ids already seen.
const built = new WeakMap();
function build(env) {
  const posthog = env.POSTHOG_API_KEY ? createPostHog({ key: env.POSTHOG_API_KEY, host: env.POSTHOG_HOST || US_HOST, attempts: 2, backoffMs: 250, log: (m) => console.log(m) }) : null;
  return createIngest({
    origins: String(env.FTUE_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    log: (m) => console.log(m),
    status: () => ({ posthog: !!posthog }),
    sink: async (events) => {
      if (!posthog) throw new Error("POSTHOG_API_KEY is not set");
      const r = await posthog.send(events);
      return { retry: r.retry };
    },
  });
}

export default {
  async fetch(request, env) {
    let handle = built.get(env);
    if (!handle) built.set(env, (handle = build(env)));
    return handle(request, { ip: request.headers.get("cf-connecting-ip") || "" });
  },
};
