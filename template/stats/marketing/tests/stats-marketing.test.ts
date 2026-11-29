import type Sqlite from "better-sqlite3";
import { beforeEach, expect, it, vi } from "vite-plus/test";

// The stats report's marketing section (#192): the consent module's consentStats, on an in-memory SQLite behind the same drizzle calls. void/db and the
// mail sender are the only stand-ins. Two declared lists, so per-list counts and a declared list with no rows can be tested; "gone" is not declared.
vi.mock("../src/mail", () => ({ send: vi.fn(async () => {}) }));
vi.mock("../src/app/lists", () => ({ LISTS: [{ name: "first", label: "First list", description: "The first." }, { name: "second", label: "Second list", description: "The second." }] }));
vi.mock("void/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const orm = await import("drizzle-orm");
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    create table user (id text primary key, name text not null, email text not null, emailVerified integer not null, image text, createdAt integer not null,
      updatedAt integer not null, role text, banned integer, banReason text, banExpires integer, lastSignInAt integer);
    create table subscriber (id text primary key, email text not null unique, unsubscribe_token text not null unique, created_at integer not null, last_mail_at integer);
    create table consent (subscriber_id text not null references subscriber(id) on delete cascade, list text not null, state text not null, source text not null, page text not null, wording text not null, requested_at integer not null, confirmed_at integer, withdrawn_at integer, withdrawn_how text, confirm_token text unique, primary key (subscriber_id, list));`);
  return { db: drizzle(sqlite), sqlite, ...orm };
});
vi.mock("@schema", async () => await import("../db/schema/marketing"));

const { consentStats } = await import("../src/consent");
const { personProblems, readStats } = await import("../src/stats");
const { sqlite } = (await import("void/db")) as unknown as { sqlite: Sqlite.Database };

const now = new Date("2026-11-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => now.getTime() - ms;
type Row = { list: string; state: "pending" | "confirmed" | "unsubscribed"; withdrawn?: number; confirmToken?: string };
// One subscriber with a consent row per entry, as the subscribe, confirm and unsubscribe paths leave them.
const seed = (email: string, rows: Row[], unsubscribeToken = `unsub-${email}`) => {
  const id = `sub-${email}`;
  sqlite.prepare("insert into subscriber (id, email, unsubscribe_token, created_at) values (?, ?, ?, ?)").run(id, email, unsubscribeToken, ago(40 * DAY));
  const insert = sqlite.prepare(
    "insert into consent (subscriber_id, list, state, source, page, wording, requested_at, confirmed_at, withdrawn_at, withdrawn_how, confirm_token) values (?, ?, ?, 'form', '/subscribe', 'w', ?, ?, ?, ?, ?)",
  );
  for (const r of rows)
    insert.run(id, r.list, r.state, ago(DAY), r.state === "confirmed" ? ago(DAY) : null, r.withdrawn ?? null, r.withdrawn ? "link" : null, r.state === "unsubscribed" ? null : (r.confirmToken ?? `confirm-${email}-${r.list}`));
};
beforeEach(() => void sqlite.exec("delete from consent; delete from subscriber; delete from user"));

it("counts confirmed and pending per declared list, distinct confirmed subscribers and unsubscribes in the 30 days, one second either side of the edge", async () => {
  seed("a@x.test", [{ list: "first", state: "confirmed" }, { list: "second", state: "confirmed" }]); // one subscriber on two lists counts once
  seed("b@x.test", [{ list: "first", state: "pending" }]);
  seed("c@x.test", [{ list: "first", state: "unsubscribed", withdrawn: ago(30 * DAY - 1000) }]);
  seed("d@x.test", [{ list: "second", state: "confirmed" }, { list: "first", state: "unsubscribed", withdrawn: ago(30 * DAY + 1000) }]);
  seed("e@x.test", [{ list: "gone", state: "confirmed" }]); // an undeclared list: ignored everywhere
  seed("f@x.test", [{ list: "gone", state: "unsubscribed", withdrawn: ago(DAY) }]);
  expect(await consentStats(now)).toEqual({ lists: { first: { confirmed: 1, pending: 1 }, second: { confirmed: 2, pending: 0 } }, subscribers: 2, unsubscribed30d: 1 });
});

it("a declared list with no rows is there with zeros, and so is an app with no subscribers", async () => {
  expect(await consentStats(now)).toEqual({ lists: { first: { confirmed: 0, pending: 0 }, second: { confirmed: 0, pending: 0 } }, subscribers: 0, unsubscribed30d: 0 });
  seed("a@x.test", [{ list: "first", state: "pending" }]);
  expect((await consentStats(now)).lists.second).toEqual({ confirmed: 0, pending: 0 });
});

it("reading the counts writes nothing", async () => {
  seed("a@x.test", [{ list: "first", state: "confirmed" }, { list: "second", state: "pending" }]);
  const changes = () => (sqlite.prepare("select total_changes() n").get() as { n: number }).n;
  const everything = () => JSON.stringify([sqlite.prepare("select * from subscriber").all(), sqlite.prepare("select * from consent").all()]);
  const [before, rows] = [changes(), everything()];
  await consentStats(now);
  await readStats(now);
  expect([changes(), everything()]).toEqual([before, rows]);
});

it("the report holds the marketing section and no subscriber's address, unsubscribe token or confirm token", async () => {
  const canaries = ["canary.subscriber@leak.example", "canary-unsub-token-91f2", "canary-confirm-token-4c7e", "canary.two@leak.example", "canary-unsub-token-2d8a"];
  seed(canaries[0]!, [{ list: "first", state: "pending", confirmToken: canaries[2] }], canaries[1]);
  seed(canaries[3]!, [{ list: "second", state: "unsubscribed", withdrawn: ago(DAY) }], canaries[4]);
  const report = await readStats(now);
  expect(report.marketing).toEqual({ lists: { first: { confirmed: 0, pending: 1 }, second: { confirmed: 0, pending: 0 } }, subscribers: 0, unsubscribed30d: 1 });
  const text = JSON.stringify(report);
  for (const c of [...canaries, "sub-canary", "@", "canary"]) expect([c, text.includes(c)]).toEqual([c, false]);
  expect(personProblems(JSON.parse(text))).toEqual([]);
});

it("the walk takes the declared list names and still rejects any other key", () => {
  expect(personProblems({ marketing: { lists: { first: { confirmed: 1, pending: 0 } }, subscribers: 1, unsubscribed30d: 0 } })).toEqual([]);
  expect(personProblems({ marketing: { lists: { gone: { confirmed: 1, email: 0 } } } })).toEqual(['unknown key "gone" in lists', 'unknown key "email" in gone']);
});
