import type Sqlite from "better-sqlite3";
import { beforeEach, expect, it, vi } from "vite-plus/test";

// The admin Subscribers page's entry points and the consent module's admin functions, on an in-memory SQLite behind the same drizzle calls.
// void/db, the session and the mail sender are the stand-ins. D1 runs a batch as one transaction; the stand-in does the same.
const mail = vi.hoisted(() => ({ send: vi.fn(async (..._a: unknown[]) => {}) }));
const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string; emailVerified: boolean } }));
vi.mock("../src/mail", () => mail);
vi.mock("void/env", () => ({ env: { ADMIN_EMAILS: "boss@example.com" } }));
vi.mock("void/auth", () => ({
  getAuth: () => null,
  requireAuth: () => {
    if (!session.user) throw new Error("signed out");
    return session.user;
  },
}));
vi.mock("void", () => ({ defineHandler: (h: unknown) => h, defineHead: (h: unknown) => h }));
// Two lists, whatever the app declares; the app's own file is checked by the declarations test.
vi.mock("../src/app/lists", () => ({ LISTS: [{ name: "first", label: "First list", description: "The first." }, { name: "second", label: "Second list", description: "The second." }] }));
vi.mock("void/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const orm = await import("drizzle-orm");
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    create table subscriber (id text primary key, email text not null unique, unsubscribe_token text not null unique, created_at integer not null, last_mail_at integer);
    create table mail_ceiling (hour integer primary key, sent integer not null);
    create table consent (subscriber_id text not null references subscriber(id) on delete cascade, list text not null, state text not null, source text not null, page text not null, wording text not null, requested_at integer not null, confirmed_at integer, withdrawn_at integer, withdrawn_how text, confirm_token text unique, primary key (subscriber_id, list));
    create table audit_entry (id text primary key, actor_user_id text, actor_email text, target_user_id text, target_email text, verb text not null, detail text, old_value text, new_value text, created_at integer not null);`);
  const db = drizzle(sqlite);
  const exec = (q: { all(): unknown; run(): unknown }) => {
    try {
      return q.all();
    } catch (e) {
      if (/does not return data/.test(String(e))) return q.run();
      throw e;
    }
  };
  return { db: Object.assign(db, { batch: async (qs: never[]) => sqlite.transaction(() => qs.map(exec))() }), sqlite, ...orm };
});
vi.mock("@schema", async () => ({ ...(await import("../db/schema/marketing")), ...(await import("../db/schema/admin")) }));

const { addSubscriber, listSubscribers, receivableCsv, unsubscribeByAdmin } = await import("../src/consent");
const { csvCell } = await import("../src/lib/csv");
const pageModule = (await import("../pages/admin/subscribers.server")) as unknown as { loader: Handler; actions: Record<string, Handler> };
const { GET: exportRoute } = (await import("../routes/api/admin/subscribers/export")) as unknown as { GET: Handler };
const { sqlite } = (await import("void/db")) as unknown as { sqlite: Sqlite.Database };
type Handler = (c: never) => Promise<unknown>;

const BOSS = { id: "a1", email: "boss@example.com", emailVerified: true };
const ORIGIN = "http://app.test";
const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a) as Record<string, unknown>[];
const consentOf = (email: string) => rows("select c.* from consent c join subscriber s on s.id = c.subscriber_id where s.email = ? order by c.list", email);
const audit = (verb: string) => rows("select * from audit_entry where verb = ?", verb);
const everything = () => JSON.stringify([rows("select * from subscriber order by email"), rows("select * from consent order by subscriber_id, list"), rows("select * from audit_entry")]);
const seed = (email: string, state: string, list = "first") => {
  const id = crypto.randomUUID();
  sqlite.prepare("insert or ignore into subscriber (id, email, unsubscribe_token, created_at) values (?, ?, ?, ?)").run(id, email, crypto.randomUUID(), Date.now());
  const sid = (rows("select id from subscriber where email = ?", email)[0] as { id: string }).id;
  sqlite
    .prepare("insert into consent (subscriber_id, list, state, source, page, wording, requested_at, confirmed_at, confirm_token) values (?, ?, ?, 'form', '/subscribe', 'w', ?, ?, ?)")
    .run(sid, list, state, Date.now(), state === "confirmed" ? Date.now() : null, crypto.randomUUID());
};
// A page or route context: a form-encoded POST (or a GET) from the app's own origin.
const ctx = (body: Record<string, string> = {}, query: Record<string, string> = {}) => {
  const raw = new Request(`${ORIGIN}/admin/subscribers`);
  return {
    req: { url: raw.url, raw, query: (k: string) => query[k], header: (n: string) => ({ origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" })[n.toLowerCase()], parseBody: async () => body, json: async () => body },
    executionCtx: { waitUntil: () => {} },
  } as never;
};

beforeEach(() => {
  sqlite.exec("delete from consent; delete from subscriber; delete from mail_ceiling; delete from audit_entry; drop trigger if exists no_audit");
  mail.send.mockReset();
  mail.send.mockImplementation(async () => {});
  session.user = BOSS;
});

it("the page, both actions and the export refuse a signed-out user and a non-admin with 404, and change nothing", async () => {
  seed("someone@example.com", "confirmed");
  const before = everything();
  for (const user of [null, { id: "u2", email: "plain@example.com", emailVerified: true }, { ...BOSS, emailVerified: false }]) {
    session.user = user;
    const calls: [string, () => Promise<unknown>][] = [
      ["loader", () => pageModule.loader(ctx())],
      ["add", () => pageModule.actions.add!(ctx({ email: "new@example.com", list: "first" }))],
      ["unsubscribe", () => pageModule.actions.unsubscribe!(ctx({ email: "someone@example.com", scope: "all" }))],
      ["export", () => exportRoute(ctx())],
    ];
    for (const [what, call] of calls) await expect(call(), `${what} for ${user?.email ?? "signed out"}`).rejects.toMatchObject({ status: 404 });
  }
  expect(everything()).toBe(before);
  expect(mail.send).not.toHaveBeenCalled();
});

it("add writes the pending consent and its audit entry together and mails the ordinary confirmation; the address is not confirmed", async () => {
  const out = await addSubscriber(BOSS, " New@Example.com ", "second", ORIGIN);
  expect(out).toMatchObject({ ok: true });
  expect(consentOf("new@example.com")).toMatchObject([{ list: "second", state: "pending", source: "admin", page: "/admin/subscribers", confirmed_at: null, wording: "Second list: The second." }]);
  expect(audit("add-subscriber")).toMatchObject([{ actor_email: "boss@example.com", target_email: "new@example.com", detail: "second" }]);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(String(mail.send.mock.calls[0]![2])).toMatch(/^http:\/\/app\.test\/confirm\?token=/);
});

it("add: when the audit entry cannot be written, the consent row is not written either and nothing is mailed", async () => {
  sqlite.exec("create trigger no_audit before insert on audit_entry begin select raise(abort, 'audit refused'); end");
  await expect(addSubscriber(BOSS, "new@example.com", "first", ORIGIN)).rejects.toThrow();
  expect(consentOf("new@example.com")).toEqual([]);
  expect(mail.send).not.toHaveBeenCalled();
});

it("add: a failed mail takes the consent row and the audit entry back out", async () => {
  mail.send.mockRejectedValueOnce(new Error("mail down"));
  await expect(addSubscriber(BOSS, "new@example.com", "first", ORIGIN)).rejects.toThrow("mail down");
  expect(consentOf("new@example.com")).toEqual([]);
  expect(audit("add-subscriber")).toEqual([]);
});

it("two adds of one address at once mail once and write one audit entry", async () => {
  const [a, b] = await Promise.all([addSubscriber(BOSS, "dup@example.com", "first", ORIGIN), addSubscriber(BOSS, "dup@example.com", "first", ORIGIN)]);
  expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(audit("add-subscriber")).toHaveLength(1);
});

it("add for a confirmed address changes and mails nothing, and says so", async () => {
  seed("in@example.com", "confirmed");
  const before = everything();
  expect(await addSubscriber(BOSS, "in@example.com", "first", ORIGIN)).toEqual({ ok: false, message: "in@example.com is already subscribed to First list." });
  expect(everything()).toBe(before);
  expect(mail.send).not.toHaveBeenCalled();
  expect((await addSubscriber(BOSS, "not-an-email", "first", ORIGIN)).ok).toBe(false);
  expect((await addSubscriber(BOSS, "x@example.com", "nope", ORIGIN)).ok).toBe(false);
});

it("unsubscribe takes one list or every list at once, with its audit entry; a repeat changes and records nothing", async () => {
  seed("leave@example.com", "confirmed", "first");
  seed("leave@example.com", "pending", "second");
  expect(await unsubscribeByAdmin(BOSS, "LEAVE@example.com", "first")).toEqual({ ok: true, message: "Unsubscribed leave@example.com from First list." });
  expect(consentOf("leave@example.com").map((r) => `${r.list}:${r.state}:${r.withdrawn_how}`)).toEqual(["first:unsubscribed:admin", "second:pending:null"]);
  expect(await unsubscribeByAdmin(BOSS, "leave@example.com", "all")).toMatchObject({ ok: true });
  expect(consentOf("leave@example.com").every((r) => r.state === "unsubscribed" && r.confirm_token === null)).toBe(true);
  expect(audit("unsubscribe").map((r) => `${r.actor_email} ${r.target_email} ${r.detail}`)).toEqual(["boss@example.com leave@example.com first", "boss@example.com leave@example.com all"]);
  expect(await unsubscribeByAdmin(BOSS, "leave@example.com", "all")).toEqual({ ok: false, message: "leave@example.com is not subscribed to every list." });
  expect(await unsubscribeByAdmin(BOSS, "nobody@example.com", "first")).toMatchObject({ ok: false });
  expect(audit("unsubscribe")).toHaveLength(2);
});

it("unsubscribe: when the audit entry cannot be written, the consent is left as it was", async () => {
  seed("stay@example.com", "confirmed");
  sqlite.exec("create trigger no_audit before insert on audit_entry begin select raise(abort, 'audit refused'); end");
  await expect(unsubscribeByAdmin(BOSS, "stay@example.com", "all")).rejects.toThrow();
  expect(consentOf("stay@example.com")[0]!.state).toBe("confirmed");
});

it("the list: search in any case, filter by list and state, 50 a page, undeclared lists ignored", async () => {
  for (let i = 0; i < 52; i++) seed(`p${String(i).padStart(2, "0")}@page.test`, i % 2 ? "confirmed" : "pending");
  seed("Find.Me@example.com".toLowerCase(), "unsubscribed", "second");
  seed("find.me@example.com", "confirmed", "retired"); // a list no longer declared
  const all = { q: "", list: "", state: "", page: 1 };
  expect((await listSubscribers(all)).total).toBe(53);
  expect((await listSubscribers(all)).rows).toHaveLength(50);
  expect((await listSubscribers({ ...all, page: 2 })).rows).toHaveLength(3);
  expect((await listSubscribers({ ...all, q: "FIND.ME" })).rows).toMatchObject([{ email: "find.me@example.com", list: "second" }]);
  expect((await listSubscribers({ ...all, q: "%" })).total).toBe(0); // a % is a character, not a wildcard
  expect((await listSubscribers({ ...all, list: "second" })).total).toBe(1);
  expect((await listSubscribers({ ...all, state: "confirmed" })).total).toBe(26);
  expect((await listSubscribers({ ...all, list: "first", state: "unsubscribed" })).total).toBe(0);
});

it("the CSV holds only the addresses that may receive each declared list, and escapes what a spreadsheet would run", async () => {
  seed("yes@example.com", "confirmed", "first");
  seed("yes@example.com", "confirmed", "second");
  seed("=cmd@example.com", "confirmed", "first");
  seed("wait@example.com", "pending", "first");
  seed("gone@example.com", "unsubscribed", "first");
  seed("old@example.com", "confirmed", "retired");
  const lines = (await receivableCsv()).trimEnd().split("\r\n");
  expect(lines[0]).toBe("email,list,confirmed_at");
  expect(lines.slice(1).map((l) => l.split(",").slice(0, 2).join(","))).toEqual(["'=cmd@example.com,first", "yes@example.com,first", "yes@example.com,second"]);
  expect([csvCell("a,b"), csvCell('say "hi"'), csvCell("=1+1"), csvCell("+1"), csvCell("-1"), csvCell("@x"), csvCell("=a,b"), csvCell("plain")]).toEqual([
    '"a,b"', '"say ""hi"""', "'=1+1", "'+1", "'-1", "'@x", `"'=a,b"`, "plain",
  ]);
});

it("the export answers a CSV download for an admin", async () => {
  seed("yes@example.com", "confirmed");
  const res = (await exportRoute(ctx())) as Response;
  expect(res.headers.get("content-type")).toMatch(/^text\/csv/);
  expect(res.headers.get("content-disposition")).toContain("attachment");
  expect(await res.text()).toContain("yes@example.com,first,");
});
