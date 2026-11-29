// Module 6c: --stats (#189): who reaches the admin Overview, and that its numbers match the gate's own count of the user rows, before and after the gate
// adds users on each side of the 7- and 30-day windows. #190: GET /api/stats is Void's own 404 without the right Bearer secret and while STATS_SECRET is
// empty, 200 and no-store with it, passes the app's own no-person walk, and is 429 over its rate limit. The dev secret is read from .env, never printed.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Ctx, GATE_PW } from "../shared";

const LABELS = {
  total: "All users", verified: "Verified email", new7d: "New in the last 7 days", new30d: "New in the last 30 days",
  signedIn7d: "Signed in during the last 7 days", signedIn30d: "Signed in during the last 30 days", banned: "Banned",
} as const;
type Counts = Record<keyof typeof LABELS, number>;
const DAY = 24 * 60 * 60 * 1000;

export async function statsChecks(ctx: Ctx): Promise<void> {
  const { config, app, h } = ctx;
  if (!config.stats) return;
  const envFile = join(app, ".env"), original = readFileSync(envFile, "utf8");
  const check = (ok: unknown, what: string) => { if (!ok) throw new Error(`stats: ${what}`); };
  const ts = Date.now();
  const boss = `stats-boss-${ts}@example.com`, plain = `stats-plain-${ts}@example.com`; // both invited where the app is invite-only; only boss is an admin
  const seeded = [0, 1, 2, 3].map((i) => `stats-seed-${ts}-${i}`);
  try {
    const b = await h.restart(original, { ADMIN_EMAILS: boss });
    const bossCookie = await h.makeUser(boss, { password: GATE_PW, base: b });
    const plainCookie = await h.makeUser(plain, { password: GATE_PW, base: b });
    const page = async (cookie: string) => {
      const r = await h.request("/admin/overview", { base: b, cookie, redirect: "manual" });
      return { status: r.status, text: (await r.text()).replace(/<!--[^]*?-->/g, "") };
    };
    for (const [who, cookie] of [["signed out", ""], ["non-admin", plainCookie]] as const) check((await page(cookie)).status === 404, `${who}: GET /admin/overview was not 404`);

    const shown = async (): Promise<Counts> => {
      const r = await page(bossCookie);
      check(r.status === 200, `admin: GET /admin/overview -> ${r.status}`);
      for (const t of ["<title>Admin: Overview", ">Overview</h1>", "As of <time datetime=", "<caption>Users</caption>"]) check(r.text.includes(t), `the Overview lacks ${t}`);
      check(r.text.indexOf('href="/admin/overview"') < r.text.indexOf('href="/admin"'), "Overview is not the first admin nav entry");
      return Object.fromEntries(Object.entries(LABELS).map(([k, label]) => {
        const m = new RegExp(`>${label}</td>\\s*<td>(\\d+)</td>`).exec(r.text);
        check(m, `the Overview has no number for "${label}"`);
        return [k, Number(m![1])];
      })) as Counts;
    };
    // The gate's own count, straight from the rows: not the app's query.
    const counted = (): Counts => h.withDb("user", (d) => {
      const now = Date.now();
      const users = d.query("SELECT emailVerified, createdAt, lastSignInAt, banned FROM user").all() as { emailVerified: number; createdAt: number; lastSignInAt: number | null; banned: number | null }[];
      const within = (t: number | null, days: number) => t !== null && t >= now - days * DAY;
      return {
        total: users.length, verified: users.filter((u) => u.emailVerified === 1).length,
        new7d: users.filter((u) => within(u.createdAt, 7)).length, new30d: users.filter((u) => within(u.createdAt, 30)).length,
        signedIn7d: users.filter((u) => within(u.lastSignInAt, 7)).length, signedIn30d: users.filter((u) => within(u.lastSignInAt, 30)).length,
        banned: users.filter((u) => u.banned === 1).length,
      };
    }, { readonly: true });
    const same = (a: Counts, e: Counts, what: string) => check(JSON.stringify(a) === JSON.stringify(e), `${what}: the Overview shows ${JSON.stringify(a)}, expected ${JSON.stringify(e)}`);

    const before = await shown();
    same(before, counted(), "before seeding");
    // Four users a day or more from each window's edge: new and signed in this week; new this month, signed in 29 days ago, unverified; banned, outside both windows; never signed in.
    const now = Date.now();
    h.withDb("user", (d) => {
      const rows: [string, number, number, number, number | null][] = [[seeded[0]!, 1, now - 6 * DAY, 0, now - 6 * DAY], [seeded[1]!, 0, now - 8 * DAY, 0, now - 29 * DAY], [seeded[2]!, 1, now - 31 * DAY, 1, now - 31 * DAY], [seeded[3]!, 0, now - 60 * DAY, 0, null]];
      for (const [id, verified, created, banned, signedIn] of rows)
        d.run("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, banned, lastSignInAt) VALUES (?, 'Stats Seed', ?, ?, ?, ?, ?, ?)", [id, `${id}@fixture.test`, verified, created, created, banned, signedIn]);
    });
    const after = await shown();
    same(after, counted(), "after seeding");
    const delta = Object.fromEntries(Object.keys(LABELS).map((k) => [k, after[k as keyof Counts] - before[k as keyof Counts]]));
    same(delta as Counts, { total: 4, verified: 2, new7d: 1, new30d: 2, signedIn7d: 1, signedIn30d: 2, banned: 1 }, "the seeded users' change");
    console.log(`gate: stats Overview 404 signed out and for a non-admin, 200 for an admin, first in the nav; its numbers match the user rows before and after seeding (${JSON.stringify(after)})`);

    // ---- GET /api/stats (#190) ----
    const secret = /^STATS_SECRET=(.*)$/m.exec(original)?.[1] ?? "";
    check(/^[0-9a-f]{64}$/.test(secret), "the scaffolded .env has no 64-hex STATS_SECRET");
    const api = (authorization: string | null, base = b) => h.request("/api/stats", { base, origin: "none", headers: authorization === null ? {} : { authorization } });
    const missing = await h.request(`/api/stats-missing-${ts}`, { base: b, origin: "none" });
    const notFound = { status: missing.status, body: await missing.text() };
    check(notFound.status === 404, `a path that does not exist was ${notFound.status}, not 404`);
    const flipped = (secret[0] === "a" ? "b" : "a") + secret.slice(1);
    for (const [what, auth] of [["no header", null], ["a wrong secret", `Bearer ${flipped}`], ["a wrong scheme", `Basic ${secret}`], ["the bare secret", secret]] as const) {
      const r = await api(auth);
      const body = await r.text();
      check(r.status === 404 && body === notFound.body, `${what}: GET /api/stats -> ${r.status}, not Void's own 404`);
      check(!r.headers.get("set-cookie"), `${what}: GET /api/stats set a cookie`);
    }
    const ok = await api(`Bearer ${secret}`);
    check(ok.status === 200, `the right secret: GET /api/stats -> ${ok.status}`);
    check(ok.headers.get("cache-control") === "no-store", `GET /api/stats Cache-Control is ${ok.headers.get("cache-control")}, not no-store`);
    check(!ok.headers.get("set-cookie"), "GET /api/stats set a cookie");
    const text = await ok.text();
    const report = JSON.parse(text);
    const { personProblems } = (await import(join(app, "src/stats.ts"))) as { personProblems: (v: unknown) => string[] };
    const problems = personProblems(report);
    check(problems.length === 0, `the stats response fails the no-person walk: ${problems.join("; ")}`);
    check(!text.includes("@"), "the stats response holds an @");
    const people = h.withDb("user", (d) => d.query("SELECT id, email FROM user").all() as { id: string; email: string }[], { readonly: true });
    for (const p of people) for (const v of [p.id, p.email]) check(!text.includes(v), "the stats response holds a user's id or email");
    check(report.users.total === people.length, `the stats response says ${report.users.total} users, the table has ${people.length}`);
    if (config.marketing) await marketingStatsChecks(ctx, { b, ts, check, api: () => api(`Bearer ${secret}`), overview: async () => (await page(bossCookie)).text });
    // Empty in .env, after a restart: the right value is a 404 too (a fresh deploy is closed by default). Before the burst: the dev limiter's count
    // survives a restart.
    const e = await h.restart(original, { ADMIN_EMAILS: boss, STATS_SECRET: "" });
    const closed = await api(`Bearer ${secret}`, e);
    check(closed.status === 404 && (await closed.text()) === notFound.body, `STATS_SECRET empty: GET /api/stats with the old value -> ${closed.status}, not Void's own 404`);
    // 30 per 60 s, counted before the secret: at most 30 more answers before a 429 (fewer if this minute's earlier calls count), then 429 for everyone.
    let limited = 0;
    for (let i = 1; i <= 31 && !limited; i++) if ((await api(`Bearer ${secret}`, e)).status === 429) limited = i;
    check(limited, "31 requests in a row never got 429");
    const over = await api(null, e);
    check(over.status === 429 && over.headers.get("cache-control") === "no-store", `over the limit, a request without the secret was ${over.status}, not 429 no-store`);
    console.log(`gate: GET /api/stats is Void's own 404 with no header, a wrong secret, a wrong scheme and with STATS_SECRET empty; 200, no-store and no cookie with the secret; the body passes the no-person walk with no user's id or email; 429 on request ${limited} of a burst`);
  } finally {
    h.withDb("user", (d) => { for (const id of seeded) d.run("DELETE FROM user WHERE id = ?", [id]); });
    writeFileSync(envFile, original);
  }
}

// #192, --stats --marketing: a subscribe, a confirm and an unsubscribe move the newsletter's counts, the confirmed subscribers and the 30-day unsubscribes,
// by exactly one each, the same over the route and on the Overview.
type Marketing = { lists: Record<string, { confirmed: number; pending: number }>; subscribers: number; unsubscribed30d: number };
type MarketingOpts = { b: string; ts: number; check: (ok: unknown, what: string) => void; api: () => Promise<Response>; overview: () => Promise<string> };
async function marketingStatsChecks({ h }: Ctx, { b, ts, check, api, overview }: MarketingOpts): Promise<void> {
  const email = `stats-sub-${ts}@example.com`, LIST = "newsletter";
  const read = async (what: string) => {
    const r = await api();
    check(r.status === 200, `${what}: GET /api/stats -> ${r.status}`);
    const m = (await r.json()).marketing as Marketing;
    check(m?.lists?.[LIST], `${what}: the stats response has no marketing.lists.${LIST}`);
    const text = await overview();
    const row = new RegExp(`<td>${LIST}</td>\\s*<td>(\\d+)</td>\\s*<td>(\\d+)</td>`).exec(text);
    const total = (label: string) => Number(new RegExp(`>${label}</td>\\s*<td>(\\d+)</td>`).exec(text)?.[1] ?? NaN);
    check(text.includes("<caption>Mailing lists</caption>") && row, `${what}: the Overview has no Mailing lists row for ${LIST}`);
    const shown = { confirmed: Number(row![1]), pending: Number(row![2]), subscribers: total("Confirmed on at least one list"), unsubscribed30d: total("Unsubscribed in the last 30 days") };
    const sent = { ...m.lists[LIST]!, subscribers: m.subscribers, unsubscribed30d: m.unsubscribed30d };
    check(JSON.stringify(shown) === JSON.stringify(sent), `${what}: the Overview shows ${JSON.stringify(shown)}, the route ${JSON.stringify(sent)}`);
    return sent;
  };
  const moved = (from: Awaited<ReturnType<typeof read>>, to: typeof from, by: Partial<typeof from>, what: string) => {
    const delta = Object.fromEntries(Object.keys(from).map((k) => [k, to[k as keyof typeof from] - from[k as keyof typeof from]]));
    const want = { confirmed: 0, pending: 0, subscribers: 0, unsubscribed30d: 0, ...by };
    check(JSON.stringify(delta) === JSON.stringify(want), `${what}: the counts moved by ${JSON.stringify(delta)}, expected ${JSON.stringify(want)}`);
  };
  const start = await read("before");
  check((await h.request("/api/lists/subscribe", { base: b, body: { email, list: LIST }, captcha: true })).status === 200, "the stats subscribe was not 200");
  const [link] = await h.waitMails("Confirm your subscription", email, 1, b, "/confirm");
  check(link, "no confirmation mail for the stats subscriber");
  const pending = await read("after a subscribe");
  moved(start, pending, { pending: 1 }, "a subscribe");
  check((await h.request("/api/lists/confirm", { base: b, body: { token: link!.searchParams.get("token")! } })).status === 200, "the stats confirm was not 200");
  const confirmed = await read("after a confirm");
  moved(pending, confirmed, { pending: -1, confirmed: 1, subscribers: 1 }, "a confirm");
  const token = h.withDb("consent", (d) => (d.query("SELECT unsubscribe_token AS t FROM subscriber WHERE email = ?").get(email) as { t: string }).t, { readonly: true });
  const left = await fetch(`${b}/api/lists/unsubscribe?token=${token}&list=${LIST}`, { method: "POST", body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }) });
  check(left.status === 200, `the stats unsubscribe -> ${left.status}`);
  moved(confirmed, await read("after an unsubscribe"), { confirmed: -1, subscribers: -1, unsubscribed30d: 1 }, "an unsubscribe");
  console.log("gate: stats marketing: a subscribe, a confirm and an unsubscribe each move the newsletter's counts, the confirmed subscribers and the 30-day unsubscribes by one, the same over GET /api/stats and on the Overview");
}
