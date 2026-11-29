import { defineHandler } from "void";
import { env } from "void/env";
import { readStats } from "../../src/stats";
import { statsSecretMatches } from "../../src/stats-secret";

// GET /api/stats: the same numbers as the admin Overview, for a program holding STATS_SECRET. Anyone else gets Void's own 404, as if the route did not
// exist. Order: the rate limit (STATS_RATE_LIMIT in void.config.ts, per client IP), the secret, then readStats. It reads no session, cookie or Origin
// and sets no cookie: the secret is its only credential, so the response holds counts only, never a person.
export const GET = defineHandler(async (c) => {
  // Cloudflare sets cf-connecting-ip on every deployed request; a local request without it shares one bucket.
  const { success } = await c.env.STATS_RATE_LIMIT.limit({ key: c.req.header("cf-connecting-ip") ?? "local" });
  if (!success) return c.json({ error: "rate_limited" }, 429, { "Cache-Control": "no-store" });
  if (!(await statsSecretMatches(c.req.header("authorization"), env.STATS_SECRET))) return c.notFound();
  c.header("Cache-Control", "no-store"); // after the check, so the 404 above is exactly Void's own
  try {
    return c.json(await readStats());
  } catch (e) {
    console.error("stats: readStats failed", e);
    return c.json({ error: "stats_unavailable" }, 500);
  }
});
