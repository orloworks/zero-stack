// Module 6c: --stats (#189): who reaches the admin Overview, and that its numbers match the gate's own count of the user rows, before and after the gate
// adds users on each side of the 7- and 30-day windows.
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
  } finally {
    h.withDb("user", (d) => { for (const id of seeded) d.run("DELETE FROM user WHERE id = ?", [id]); });
    writeFileSync(envFile, original);
  }
}
