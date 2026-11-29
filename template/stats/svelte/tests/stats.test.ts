import type Sqlite from "better-sqlite3";
import { beforeEach, expect, it, vi } from "vite-plus/test";

// The stats module's real queries, on an in-memory SQLite behind the same drizzle calls; void/db is the only stand-in.
vi.mock("void/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const orm = await import("drizzle-orm");
  const sqlite = new Database(":memory:");
  sqlite.exec(`create table user (id text primary key, name text not null, email text not null, emailVerified integer not null, image text, createdAt integer not null,
    updatedAt integer not null, role text, banned integer, banReason text, banExpires integer, lastSignInAt integer);`);
  return { db: drizzle(sqlite), sqlite, ...orm };
});

const { FORMAT, personProblems, readStats } = await import("../src/stats");
const { statsSecretMatches } = await import("../src/stats-secret");
const { sqlite } = (await import("void/db")) as unknown as { sqlite: Sqlite.Database };

const now = new Date("2026-11-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => now.getTime() - ms;
type Seed = { id: string; name?: string; email?: string; verified?: boolean; created: number; signedIn?: number | null; banned?: boolean; banReason?: string | null };
const seed = (...users: Seed[]) => {
  const insert = sqlite.prepare("insert into user (id, name, email, emailVerified, createdAt, updatedAt, banned, banReason, lastSignInAt) values (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const u of users)
    insert.run(u.id, u.name ?? "User", u.email ?? `${u.id}@example.com`, u.verified ? 1 : 0, u.created, u.created, u.banned ? 1 : 0, u.banReason ?? null, u.signedIn ?? null);
};
beforeEach(() => void sqlite.exec("delete from user"));

it("counts users, with each window's edge one second either side", async () => {
  seed(
    { id: "in-7d", verified: true, created: ago(7 * DAY - 1000), signedIn: ago(7 * DAY - 1000) },
    { id: "out-7d", created: ago(7 * DAY + 1000), signedIn: ago(7 * DAY + 1000) },
    { id: "in-30d", verified: true, created: ago(30 * DAY - 1000), signedIn: ago(30 * DAY - 1000) },
    { id: "out-30d", verified: true, banned: true, created: ago(30 * DAY + 1000), signedIn: ago(30 * DAY + 1000) },
    { id: "never", created: ago(90 * DAY), signedIn: null },
  );
  const stats = await readStats(now);
  expect(stats).toMatchObject({ format: FORMAT, generatedAt: now.toISOString() });
  expect(stats.users).toEqual({ total: 5, verified: 3, new7d: 1, new30d: 3, signedIn7d: 1, signedIn30d: 3, banned: 1 });
});

it("an empty app is all zeros, not missing numbers", async () => {
  expect((await readStats(now)).users).toEqual({ total: 0, verified: 0, new7d: 0, new30d: 0, signedIn7d: 0, signedIn30d: 0, banned: 0 });
});

// ---- no person in the report -------------------------------------------------------------------------------------------------------

it("no name, email or id reaches the report, and every field is a count or fixed metadata", async () => {
  const canaries = ["canary-id-7f3a", "Canary Q. Person", "canary.person@leak.example", "canary-ban-reason"];
  seed(
    { id: canaries[0]!, name: canaries[1], email: canaries[2], verified: true, created: ago(DAY), signedIn: ago(DAY), banned: true, banReason: canaries[3] },
    { id: "canary-id-2b9c", name: "Canary Two", email: "canary.two@leak.example", created: ago(40 * DAY) },
  );
  const text = JSON.stringify(await readStats(now));
  for (const c of [...canaries, "canary-id-2b9c", "Canary Two", "canary.two@leak.example", "@", "canary"]) expect([c, text.includes(c)]).toEqual([c, false]);
  expect(personProblems(JSON.parse(text))).toEqual([]);
});

it("the walk rejects its own bad examples, so a walk that stops working fails", () => {
  expect(personProblems({ format: 1, users: { total: 1, email: 0 } })).toEqual(['unknown key "email" in users']);
  expect(personProblems({ users: { total: "ann@example.com", verified: -1, banned: 1.5 } })).toEqual([
    'total is not a count: "ann@example.com"',
    "verified is not a count: -1",
    "banned is not a count: 1.5",
  ]);
  // A list's items are walked: an email inside one is caught; null (a number the app could not read) passes.
  expect(personProblems({ users: { total: [1, "ann@example.com", null] } })).toEqual(['total[] is not a count: "ann@example.com"']);
  expect(personProblems({ users: { total: [{ email: 0 }] } })).toEqual(['unknown key "email" in total[]']);
  expect(personProblems({ zeroStack: "ann@example.com", generatedAt: "yesterday" })).toEqual([
    'zeroStack is not in its fixed shape: "ann@example.com"',
    'generatedAt is not in its fixed shape: "yesterday"',
  ]);
});

// ---- the stats route's secret ---------------------------------------------------------------------------------------------------------
// Generated values only: no real secret is ever written into a test.

it("the secret matches only the exact value, sent as a Bearer token", async () => {
  const secret = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", ""); // 64 characters
  const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === "a" ? "b" : "a") + s.slice(i + 1);
  expect(await statsSecretMatches(`Bearer ${secret}`, secret)).toBe(true);
  expect(await statsSecretMatches(`bearer ${secret}`, secret)).toBe(true); // the scheme is case-insensitive (RFC 9110)
  for (const [what, header] of [
    ["first character differs", `Bearer ${flip(secret, 0)}`],
    ["last character differs", `Bearer ${flip(secret, secret.length - 1)}`],
    ["a prefix", `Bearer ${secret.slice(0, -1)}`],
    ["a longer value", `Bearer ${secret}x`],
    ["an empty header", ""],
    ["no header", undefined],
    ["Bearer with nothing after it", "Bearer "],
    ["a wrong scheme", `Basic ${secret}`],
    ["no scheme", secret],
  ] as const)
    expect([what, await statsSecretMatches(header, secret)]).toEqual([what, false]);
});

it("an unset, empty or short configured secret matches nothing, not even itself", async () => {
  const short = "s".repeat(31);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const [what, secret] of [["unset", undefined], ["empty", ""], ["31 characters", short]] as const) {
    expect([what, await statsSecretMatches(`Bearer ${secret ?? ""}`, secret)]).toEqual([what, false]);
    expect([what, await statsSecretMatches("Bearer ", secret)]).toEqual([what, false]);
  }
  expect(await statsSecretMatches(`Bearer ${"s".repeat(32)}`, "s".repeat(32))).toBe(true); // 32 is enough
  expect(error).toHaveBeenCalledTimes(1); // the short value is logged once per isolate, never the value itself
  expect(String(error.mock.calls[0]![0])).not.toContain(short);
  error.mockRestore();
});
