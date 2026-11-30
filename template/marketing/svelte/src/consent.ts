import { HTTPException } from "hono/http-exception";
import type { SQL } from "void/db";
import { auditRow, PAGE_SIZE } from "./admin";
import { LISTS } from "./app/lists";
import { CONSENT_HEADER, consentState, type ListDecl, mayReceive, nextConsent, SIGN_UP_CONSENT } from "./lib/consent-core";
import { csvOf } from "./lib/csv";
import { send } from "./mail";

// Consent for marketing mail: who asked for which list, and what they confirmed. Routes and pages call these named entry points, never the tables.
// Declare lists in src/app/lists.ts (this file never changes for that). The rules (next state, who may receive) are pure and live in src/lib/consent-core.ts.
//
// Invariant: every way of adding an address needs a confirmation from that inbox before any marketing mail goes to it. Marketing mail never goes through
// the sender in src/mail.ts: that one is for transactional mail, and the confirmation below is the only mail it sends here.
export { CONSENT_HEADER, LISTS };

export const CHECK_INBOX = "Check your inbox to confirm";
export const CONFIRM_TTL_MS = 7 * 24 * 60 * 60 * 1000; // a confirmation link is good for seven days
export const RESEND_MS = 10 * 60 * 1000; // at most one confirmation mail per address in ten minutes, whichever list it is for
export const CEILING_PER_HOUR = 100; // and at most this many in an hour, app-wide
// What the Account page and the admin delete show when removing the subscriber fails: the deletion is refused.
export const SUBSCRIBER_REMOVAL_FAILED = {
  code: "SUBSCRIBER_REMOVAL_FAILED",
  message: "Couldn't remove the account's email subscriptions, so the account was not deleted. Try again.",
};

// void/db and @schema are imported on use: Void's plugin loads auth.ts (and so this file) at startup, where bindings are not available.
const store = async () => ({ ...(await import("void/db")), ...(await import("@schema")) });

// LISTS is `as const`: read as any number of lists, so an emptied list still type-checks.
const lists: readonly ListDecl[] = LISTS;
const listNames = () => lists.map((l) => l.name);
export const findList = (name: unknown): ListDecl | undefined => lists.find((l) => l.name === name);
const wordingOf = (l: ListDecl) => `${l.label}: ${l.description}`;

export function normalizeEmail(raw: unknown): string | null {
  const e = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  // No markup, list separators or quotes: an address like that is not worth a mail.
  return e.length <= 254 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(e) ? e : null;
}
const tokenOf = (raw: unknown): string | null => (typeof raw === "string" && raw.length > 0 && raw.length <= 200 ? raw : null);
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

// The app's own origin (for the link), the page (or other site) the person was asked on, how (default the form), and the words they were shown (default the list's).
type Ask = { origin: string; page: string; source?: "form" | "site" | "admin" | "sign-up"; wording?: string };
type Store = Awaited<ReturnType<typeof store>>;
type Audit = ReturnType<typeof auditRow>;
// Why a request mailed or did not: the admin page says it; the public form never does.
type Requested = "mailed" | "confirmed" | "recent" | "ceiling" | "gone";

// An audit row written only while `where` matches a consent row, in the same batch as the change it records: a request that changed nothing writes no entry.
const auditWhere = ({ db, sql, consent, auditEntry }: Store, row: Audit, where: ReturnType<typeof sql>) =>
  db.insert(auditEntry).select((qb) => {
    const cols = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, sql`${v instanceof Date ? v.getTime() : v}`.as(k)]));
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- drizzle's insert-select typing cannot see that the named columns match audit_entry
    const named = cols as never;
    return qb.select(named).from(consent).where(where).limit(1) as never;
  });

const logCeiling = () => console.warn(`marketing: the hourly ceiling of ${CEILING_PER_HOUR} confirmation mails is reached; a request was not mailed`);
const hourOf = (d: Date) => Math.floor(d.getTime() / (60 * 60 * 1000));

// The one way a confirmation mail is requested. Claim-then-mail-then-free, as the invites module does. Three claims, each one conditional write, taken in this order:
// the address's ten-minute slot (subscriber.last_mail_at), then a slot under the app-wide hourly ceiling (mail_ceiling, a counter per clock hour), then the consent row.
// A claim that fails gives back the ones before it and sends nothing, so two requests at once mail once and the ceiling counts real sends; a mail that fails gives all of them back.
// `audit`: an admin's add, whose entry is written in one batch with the consent row (and taken out again if the mail fails).
async function request(email: string, list: ListDecl, ask: Ask, audit?: Audit): Promise<Requested> {
  const st = await store();
  const { db, eq, and, or, ne, isNull, lt, sql, subscriber, consent, mailCeiling, auditEntry } = st;
  const now = new Date();
  const since = new Date(now.getTime() - RESEND_MS);
  const hour = hourOf(now);
  // The row is made first because the address's slot lives on it and two first-time requests must meet at one row (the insert is one conditional write: the loser's does
  // nothing). An address is not kept unless it is mailed: whichever request made the row takes it away again, in one conditional delete, when no mail goes out.
  const created = (await db.insert(subscriber).values({ id: crypto.randomUUID(), email, unsubscribeToken: randomToken(), createdAt: now, lastMailAt: null }).onConflictDoNothing().returning({ id: subscriber.id })).length === 1;
  const sub = (await db.select().from(subscriber).where(eq(subscriber.email, email)).limit(1))[0];
  if (!sub) return "gone"; // removed between the insert and this read (an account deletion): nothing to mail, and the answer is the same as for any address
  const row = (await db.select().from(consent).where(and(eq(consent.subscriberId, sub.id), eq(consent.list, list.name))).limit(1))[0];
  const sent = (await db.select({ sent: mailCeiling.sent }).from(mailCeiling).where(eq(mailCeiling.hour, hour)).limit(1))[0]?.sent ?? 0;
  const mailedRecently = !!sub.lastMailAt && sub.lastMailAt > since;
  // Only a row this request made, still unmailed and with no consent, goes: one that has a mail slot taken or any consent is never deleted here.
  const dropIfUnused = async () => {
    if (created) await db.delete(subscriber).where(and(eq(subscriber.id, sub.id), isNull(subscriber.lastMailAt), sql`not exists (select 1 from consent where subscriber_id = ${sub.id})`));
  };
  const next = nextConsent(consentState(row?.state), { kind: "request" }, { mailedRecently, ceilingHit: sent >= CEILING_PER_HOUR });
  if (!next.mail) {
    if (sent >= CEILING_PER_HOUR && !mailedRecently && row?.state !== "confirmed") logCeiling();
    await dropIfUnused();
    return row?.state === "confirmed" ? "confirmed" : mailedRecently ? "recent" : "ceiling";
  }
  // 1. The address's slot: one mail per address per ten minutes, whichever list it is for.
  const slot = await db
    .update(subscriber)
    .set({ lastMailAt: now })
    .where(and(eq(subscriber.id, sub.id), or(isNull(subscriber.lastMailAt), lt(subscriber.lastMailAt, since))))
    .returning({ id: subscriber.id });
  if (!slot.length) return (await dropIfUnused(), "recent");
  const freeSlot = () => db.update(subscriber).set({ lastMailAt: sub.lastMailAt }).where(and(eq(subscriber.id, sub.id), eq(subscriber.lastMailAt, now)));
  // 2. A slot under the hourly ceiling: the counter row is created at 1 or raised by 1, and only while it is under the ceiling.
  const ceiling = await db
    .insert(mailCeiling)
    .values({ hour, sent: 1 })
    .onConflictDoUpdate({ target: mailCeiling.hour, set: { sent: sql`${mailCeiling.sent} + 1` }, setWhere: lt(mailCeiling.sent, CEILING_PER_HOUR) })
    .returning({ hour: mailCeiling.hour });
  if (!ceiling.length) {
    logCeiling();
    await freeSlot();
    return (await dropIfUnused(), "ceiling");
  }
  const freeCeiling = () => db.update(mailCeiling).set({ sent: sql`${mailCeiling.sent} - 1` }).where(and(eq(mailCeiling.hour, hour), sql`${mailCeiling.sent} > 0`));
  // 3. The consent row.
  const token = randomToken();
  const fresh = { state: "pending", source: ask.source ?? "form", page: ask.page, wording: ask.wording ?? wordingOf(list), requestedAt: now, confirmedAt: null, withdrawnAt: null, withdrawnHow: null, confirmToken: token };
  let claimed: { id: string }[];
  try {
    const write = row
      ? db
          .update(consent)
          .set(fresh)
          .where(and(eq(consent.subscriberId, sub.id), eq(consent.list, list.name), ne(consent.state, "confirmed")))
          .returning({ id: consent.subscriberId })
      : db.insert(consent).values({ subscriberId: sub.id, list: list.name, ...fresh }).onConflictDoNothing().returning({ id: consent.subscriberId });
    // The audit entry lands only if the row now holds this request's token, so a write that matched nothing records nothing.
    claimed = audit ? (await db.batch([write, auditWhere(st, audit, sql`${consent.confirmToken} = ${token}`)]))[0] : await write;
  } catch (e) {
    // The write failed (a deletion removed the subscriber after the claims, so the foreign key refuses): the slots go back. A subscriber that is gone answers like any
    // address; any other failure is the caller's to see.
    await freeCeiling();
    await freeSlot();
    if ((await db.select({ id: subscriber.id }).from(subscriber).where(eq(subscriber.id, sub.id)).limit(1)).length) throw e;
    return "gone";
  }
  if (!claimed.length) {
    await freeCeiling(); // confirmed meanwhile, or another request wrote the row first
    await freeSlot();
    return (await dropIfUnused(), "confirmed");
  }
  try {
    await send(email, "Confirm your subscription", `${ask.origin}/confirm?token=${token}`, `Confirm that you want ${list.label} (${list.description}) at this address. Open this link, then press Confirm:`);
  } catch (e) {
    const mine = and(eq(consent.subscriberId, sub.id), eq(consent.list, list.name), eq(consent.confirmToken, token));
    try {
      if (row) {
        // a mail that never went out frees every slot and puts the row back
        const { state, source, page, wording, requestedAt, confirmedAt, withdrawnAt, withdrawnHow, confirmToken } = row;
        await db.update(consent).set({ state, source, page, wording, requestedAt, confirmedAt, withdrawnAt, withdrawnHow, confirmToken }).where(mine);
      } else await db.delete(consent).where(mine);
      if (audit) await db.delete(auditEntry).where(eq(auditEntry.id, audit.id)); // nothing was asked of the inbox, so nothing is recorded
      await freeCeiling();
      await freeSlot();
      await dropIfUnused();
    } catch (undoError) {
      // the send error is the one the caller needs; the failed undo is logged beside it, never in its place
      console.error("marketing: could not give back a confirmation mail's slots after the send failed", undoError instanceof Error ? undoError.message : "unknown error");
    }
    throw e;
  }
  return "mailed";
}

export const PURGE_BATCH = 100; // subscribers removed per run of the daily job (crons/purge-pending.ts)

// The daily purge: an address whose consent is all pending, and whose newest request is past the link's lifetime, was never confirmed and never can be. Its consent
// rows go with it (the cascade). One conditional delete, so a second run (or two at once) removes only what is still stale. Returns how many subscribers went.
export async function purgeUnconfirmed(now: Date = new Date(), limit = PURGE_BATCH): Promise<number> {
  const { db, sql, subscriber } = await store();
  const cutoff = now.getTime() - CONFIRM_TTL_MS;
  const gone = await db
    .delete(subscriber)
    .where(sql`${subscriber.id} in (select s.id from subscriber s where exists (select 1 from consent c where c.subscriber_id = s.id) and not exists (select 1 from consent c where c.subscriber_id = s.id and (c.state <> 'pending' or c.requested_at >= ${cutoff})) limit ${limit})`)
    .returning({ id: subscriber.id });
  return gone.length;
}

// What a route checks before it answers, so the answer does not wait for the work: the address and the list, or why they are refused.
export function parseJoin(rawEmail: unknown, listName: unknown): { email: string; list: ListDecl } | "bad-email" | "bad-list" {
  const email = normalizeEmail(rawEmail);
  const list = findList(listName);
  return !email ? "bad-email" : !list ? "bad-list" : { email, list };
}

// The subscribe form. Returns nothing that depends on the address (a refused address or list is a refusal of the input, not of who is subscribed).
export async function requestJoin(rawEmail: unknown, listName: unknown, ask: Ask): Promise<"ok" | "bad-email" | "bad-list"> {
  const email = normalizeEmail(rawEmail);
  const list = findList(listName);
  if (!email) return "bad-email";
  if (!list) return "bad-list";
  await request(email, list, ask);
  return "ok";
}

// "Subscribe again" on the unsubscribe page: a new request, found by the unsubscribe token, mailing a confirmation. It confirms nothing by itself:
// the token sits in every mail, so a forwarded copy must not be able to re-subscribe someone. An unknown token answers "ok" and does nothing.
export async function requestAgain(rawToken: unknown, listName: unknown, ask: Ask): Promise<"ok" | "bad-list"> {
  const list = findList(listName);
  if (!list) return "bad-list";
  const t = tokenOf(rawToken);
  if (!t) return "ok";
  const { db, eq, subscriber } = await store();
  const sub = (await db.select({ email: subscriber.email }).from(subscriber).where(eq(subscriber.unsubscribeToken, t)).limit(1))[0];
  if (sub) await request(sub.email, list, ask);
  return "ok";
}

export type Confirmation = { status: "ready" | "confirmed" | "expired" | "unknown"; list?: ListDecl };

// What the confirm page shows. A read: it changes nothing, so a mail scanner opening the link does no harm.
export async function readConfirmation(rawToken: unknown): Promise<Confirmation> {
  const t = tokenOf(rawToken);
  if (!t) return { status: "unknown" };
  const { db, eq, consent } = await store();
  const row = (await db.select().from(consent).where(eq(consent.confirmToken, t)).limit(1))[0];
  const list = row && findList(row.list);
  if (!row || !list || (row.state !== "pending" && row.state !== "confirmed")) return { status: "unknown" };
  if (row.state === "confirmed") return { status: "confirmed", list };
  return { status: Date.now() - row.requestedAt.getTime() < CONFIRM_TTL_MS ? "ready" : "expired", list };
}

// The Confirm button's POST: the only way a mailed link records consent.
export async function confirm(rawToken: unknown): Promise<Confirmation> {
  const read = await readConfirmation(rawToken);
  const t = tokenOf(rawToken);
  if (!t || read.status === "confirmed" || read.status === "unknown") return read;
  const next = nextConsent("pending", { kind: "confirm-press", tokenValid: read.status === "ready" });
  if (next.state !== "confirmed") return read;
  const { db, eq, and, gt, consent } = await store();
  const done = await db
    .update(consent)
    .set({ state: "confirmed", confirmedAt: new Date() })
    .where(and(eq(consent.confirmToken, t), eq(consent.state, "pending"), gt(consent.requestedAt, new Date(Date.now() - CONFIRM_TTL_MS))))
    .returning({ id: consent.subscriberId });
  return done.length ? { status: "confirmed", list: read.list } : readConfirmation(t);
}

// Takes effect at once, needs no sign-in, and is repeatable. An unknown token does nothing (and the route answers the same). The confirmation token is cleared, so a
// link mailed before the withdrawal cannot confirm again.
export async function unsubscribe(rawToken: unknown, scope: { list: string } | "all", how: "link" | "one-click"): Promise<void> {
  const t = tokenOf(rawToken);
  if (!t) return;
  const { db, eq, and, ne, subscriber, consent } = await store();
  const sub = (await db.select({ id: subscriber.id }).from(subscriber).where(eq(subscriber.unsubscribeToken, t)).limit(1))[0];
  if (!sub) return;
  await db
    .update(consent)
    .set({ state: "unsubscribed", withdrawnAt: new Date(), withdrawnHow: how, confirmToken: null })
    .where(and(eq(consent.subscriberId, sub.id), ne(consent.state, "unsubscribed"), scope === "all" ? undefined : eq(consent.list, scope.list)));
}

// The counts the stats module reports (src/stats.ts, with --stats). A read: it writes nothing and returns no address, id or token. Per declared list, its
// confirmed and pending rows (a pending row past its link's lifetime counts until the purge removes it); `subscribers`, the addresses with a confirmed
// consent on any declared list; `unsubscribed30d`, rows withdrawn in the last 30 days. Rows for a list that is no longer declared are ignored.
export async function consentStats(now: Date = new Date()) {
  const names = listNames();
  const lists = Object.fromEntries(names.map((n) => [n, { confirmed: 0, pending: 0 }]));
  if (!names.length) return { lists, subscribers: 0, unsubscribed30d: 0 };
  const { db, sql, eq, gte, inArray, consent } = await store();
  const n = (where: SQL) => sql<number>`count(case when ${where} then 1 end)`.mapWith(Number);
  const declared = inArray(consent.list, names);
  const perList = await db.select({ list: consent.list, confirmed: n(eq(consent.state, "confirmed")), pending: n(eq(consent.state, "pending")) }).from(consent).where(declared).groupBy(consent.list);
  for (const r of perList) lists[r.list] = { confirmed: r.confirmed, pending: r.pending };
  const [totals] = await db
    .select({
      subscribers: sql<number>`count(distinct case when ${eq(consent.state, "confirmed")} then ${consent.subscriberId} end)`.mapWith(Number),
      unsubscribed30d: n(gte(consent.withdrawnAt, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))),
    })
    .from(consent)
    .where(declared);
  return { lists, subscribers: totals?.subscribers ?? 0, unsubscribed30d: totals?.unsubscribed30d ?? 0 };
}

// Account deletion, by the user and by an admin: the subscriber and its consent go first, and a failure throws so the caller refuses the deletion.
// No record is kept afterwards: the invariant above is what makes that safe (the same address subscribing again is pending until confirmed).
export async function removeSubscriber(email: string): Promise<void> {
  const { db, eq, inArray, subscriber, consent } = await store();
  const e = email.trim().toLowerCase();
  await db.batch([
    db.delete(consent).where(inArray(consent.subscriberId, db.select({ id: subscriber.id }).from(subscriber).where(eq(subscriber.email, e)))),
    db.delete(subscriber).where(eq(subscriber.email, e)),
  ]);
}

// ---- the account: sign-up and the Account page (#117) -----------------------------------------------------------------------------
// A signed-in user's address is the session's own, never one from the request; a subscriber who joined by the form with that address before the account
// existed is the same one subscriber.

type AccountUser = { email: string; emailVerified?: boolean | null } | null | undefined;
export type EmailPreference = ListDecl & { subscribed: boolean };

// Sign-up with the box ticked: the ordinary confirmation mail for the first declared list. auth.ts calls it from the user-create hook, so only a sign-up that made
// a user row asks (a refused or repeat sign-up never gets here). Verifying the account or setting its password confirms nothing: only the Confirm press does.
// A failure is logged, never thrown, so the account stands.
export async function joinAtSignUp(rawEmail: string, origin: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const list = lists[0];
  if (!email || !list) return;
  await request(email, list, { origin, page: "/sign-up", source: "sign-up", wording: SIGN_UP_CONSENT }).catch((error: unknown) =>
    console.error("marketing: the sign-up confirmation mail failed", error instanceof Error ? error.message : "unknown error"),
  );
}

const statesOf = async (email: string): Promise<Map<string, string>> => {
  const { db, eq, subscriber, consent } = await store();
  const rows = await db.select({ list: consent.list, state: consent.state }).from(consent).innerJoin(subscriber, eq(subscriber.id, consent.subscriberId)).where(eq(subscriber.email, email));
  return new Map(rows.map((r) => [r.list, r.state]));
};

// The Account page's Email preferences: each declared list, ticked when the address is confirmed on it (pending is not yet). Null for an unverified user, who is
// told to verify first.
export async function emailPreferences(user: AccountUser): Promise<EmailPreference[] | null> {
  const email = user?.emailVerified === true ? normalizeEmail(user.email) : null;
  if (!email) return null;
  const states = await statesOf(email);
  return lists.map((l) => ({ ...l, subscribed: states.get(l.name) === "confirmed" }));
}

// Saving them: each declared list, ticked or not, takes effect at once in both directions and mails nothing (a verified user's own choice, source "account").
// 401 signed out, 403 for an unverified user. A list whose state would not change is not written, so an untick never makes a row.
export async function saveEmailPreferences(user: AccountUser, ticked: (list: string) => boolean): Promise<void> {
  if (!user) throw new HTTPException(401, { message: "Unauthorized" });
  const email = user.emailVerified === true ? normalizeEmail(user.email) : null;
  if (!email) throw new HTTPException(403, { message: "Verify your email to manage email preferences." });
  const states = await statesOf(email);
  const changes = lists.flatMap((list) => {
    const current = consentState(states.get(list.name));
    const next = nextConsent(current, { kind: "own-choice", subscribe: ticked(list.name) }, { verifiedUser: true }).state;
    return next && next !== current ? [{ list, next }] : [];
  });
  if (!changes.length) return;
  const { db, eq, and, ne, subscriber, consent } = await store();
  const now = new Date();
  await db.insert(subscriber).values({ id: crypto.randomUUID(), email, unsubscribeToken: randomToken(), createdAt: now, lastMailAt: null }).onConflictDoNothing();
  const sub = (await db.select({ id: subscriber.id }).from(subscriber).where(eq(subscriber.email, email)).limit(1))[0];
  if (!sub) return; // removed meanwhile (the account is being deleted)
  for (const { list, next } of changes) {
    if (next === "confirmed") {
      const row = { state: "confirmed", source: "account", page: "/settings", wording: wordingOf(list), requestedAt: now, confirmedAt: now, withdrawnAt: null, withdrawnHow: null, confirmToken: null };
      await db.insert(consent).values({ subscriberId: sub.id, list: list.name, ...row }).onConflictDoUpdate({ target: [consent.subscriberId, consent.list], set: row });
    } else {
      await db
        .update(consent)
        .set({ state: "unsubscribed", withdrawnAt: now, withdrawnHow: "account", confirmToken: null })
        .where(and(eq(consent.subscriberId, sub.id), eq(consent.list, list.name), ne(consent.state, "unsubscribed")));
    }
  }
}

// ---- the admin Subscribers page ---------------------------------------------------------------------------------------------------
// Each entry point is bound to the admin (`actor`) and writes the change and its audit entry in one batch, so a change is never unrecorded.

type Actor = { id: string; email: string };
export type AdminResult = { ok: true; message: string } | { ok: false; message: string };

// "Add": the ordinary confirmation mail, as the form sends it. The address is pending, and gets nothing, until its owner presses Confirm.
export async function addSubscriber(actor: Actor, rawEmail: unknown, listName: unknown, origin: string): Promise<AdminResult> {
  const join = parseJoin(rawEmail, listName);
  if (join === "bad-email") return { ok: false, message: "Enter a valid email address." };
  if (join === "bad-list") return { ok: false, message: "Choose a list." };
  const { email, list } = join;
  const audit = auditRow({ actor, verb: "add-subscriber", target: { id: null, email }, detail: list.name });
  const out = await request(email, list, { origin, page: "/admin/subscribers", source: "admin" }, audit);
  if (out === "mailed") return { ok: true, message: `Confirmation mail requested for ${email}. They are subscribed to ${list.label} once they press Confirm.` };
  if (out === "confirmed") return { ok: false, message: `${email} is already subscribed to ${list.label}.` };
  if (out === "recent") return { ok: false, message: `A confirmation mail went to ${email} in the last ten minutes. Try again later.` };
  if (out === "ceiling") return { ok: false, message: "The hourly limit on confirmation mails is reached. Try again later." };
  return { ok: false, message: "Couldn't add the address. Try again." };
}

// "Unsubscribe": a request that came by reply or by post, for one list or all ("all"). Takes effect at once, as the link does.
export async function unsubscribeByAdmin(actor: Actor, rawEmail: unknown, scope: unknown): Promise<AdminResult> {
  const email = normalizeEmail(rawEmail);
  if (!email) return { ok: false, message: "Enter a valid email address." };
  const list = scope === "all" ? "all" : findList(scope);
  if (!list) return { ok: false, message: "Choose a list, or all lists." };
  const st = await store();
  const { db, eq, ne, sql, subscriber, consent } = st;
  const which = list === "all" ? "every list" : list.label;
  const where = sql`${consent.subscriberId} = (select ${subscriber.id} from ${subscriber} where ${eq(subscriber.email, email)}) and ${ne(consent.state, "unsubscribed")}${list === "all" ? sql`` : sql` and ${eq(consent.list, list.name)}`}`;
  const audit = auditRow({ actor, verb: "unsubscribe", target: { id: null, email }, detail: list === "all" ? "all" : list.name });
  // The entry first, while the rows it matches still say subscribed: a repeat, or an address with nothing to leave, writes neither.
  const [, changed] = await db.batch([
    auditWhere(st, audit, where),
    db.update(consent).set({ state: "unsubscribed", withdrawnAt: new Date(), withdrawnHow: "admin", confirmToken: null }).where(where).returning({ id: consent.subscriberId }),
  ]);
  return changed.length ? { ok: true, message: `Unsubscribed ${email} from ${which}.` } : { ok: false, message: `${email} is not subscribed to ${which}.` };
}

export type SubscriberFilter = { q: string; list: string; state: string; page: number };

// One row per subscriber and declared list, newest request first, 50 a page: how, where and when they were asked, what they were told, and what they did.
export async function listSubscribers(f: SubscriberFilter) {
  const { db, eq, and, desc, asc, sql, count, inArray, subscriber, consent } = await store();
  const needle = `%${f.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
  const where = and(
    inArray(consent.list, listNames()),
    f.q ? sql`${subscriber.email} like ${needle} escape '\\'` : undefined,
    findList(f.list) ? eq(consent.list, f.list) : undefined,
    consentState(f.state) ? eq(consent.state, f.state) : undefined,
  );
  const rows = await db
    .select({ email: subscriber.email, list: consent.list, state: consent.state, source: consent.source, page: consent.page, wording: consent.wording, requestedAt: consent.requestedAt, confirmedAt: consent.confirmedAt, withdrawnAt: consent.withdrawnAt, withdrawnHow: consent.withdrawnHow })
    .from(consent)
    .innerJoin(subscriber, eq(subscriber.id, consent.subscriberId))
    .where(where).orderBy(desc(consent.requestedAt), asc(subscriber.email), asc(consent.list)).limit(PAGE_SIZE).offset((f.page - 1) * PAGE_SIZE);
  const [{ n }] = await db.select({ n: count() }).from(consent).innerJoin(subscriber, eq(subscriber.id, consent.subscriberId)).where(where);
  return { rows, total: n };
}

// "Export CSV": the addresses that may receive each declared list, one row per address and list.
// shortcut: built in memory; a list of a few thousand fits, page through it when a list outgrows that.
export async function receivableCsv(): Promise<string> {
  const { db, eq, and, asc, inArray, subscriber, consent } = await store();
  const rows = await db
    .select({ email: subscriber.email, list: consent.list, state: consent.state, confirmedAt: consent.confirmedAt })
    .from(consent)
    .innerJoin(subscriber, eq(subscriber.id, consent.subscriberId))
    .where(and(eq(consent.state, "confirmed"), inArray(consent.list, listNames())))
    .orderBy(asc(consent.list), asc(subscriber.email));
  return csvOf([["email", "list", "confirmed_at"], ...rows.filter((r) => mayReceive(r.state)).map((r) => [r.email, r.list, r.confirmedAt?.toISOString() ?? ""])]);
}
