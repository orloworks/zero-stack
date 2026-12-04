// Module 6b: --marketing: joining, confirming, leaving and deleting, over HTTP with the dev inbox (#113). No marketing mail exists yet: the only mail is the confirmation,
// through the transactional sender. The ten-minute throttle and the seven-day expiry are tested by backdating rows in the app database.
// The deletion helpers at the top are used by the payments module too, which holds the subscription state their refusal has to leave alone.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GateHarness } from "../harness";
import { type Ctx, GATE_PW } from "../shared";
import { accountConsentChecks } from "./account-consent";

const SUBJECT = "Confirm your subscription";
const CHECK_INBOX = "Check your inbox to confirm";
export const REMOVAL_FAILED = { code: "SUBSCRIBER_REMOVAL_FAILED", message: "Couldn't remove the account's email subscriptions, so the account was not deleted. Try again." };
const TEN_MINUTES = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

// A subscriber with a consent row per list, as the form and the confirm page would leave it, made straight in the app database. Returns its unsubscribe token.
export function seedSubscriber(h: GateHarness, email: string, state = "confirmed", lists: string[] = ["newsletter"]): string {
  const id = crypto.randomUUID(), token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  h.withDb("consent", (d) => {
    d.run("INSERT INTO subscriber (id, email, unsubscribe_token, created_at) VALUES (?, ?, ?, ?)", [id, email.toLowerCase(), token, Date.now()]);
    for (const list of lists)
      d.run("INSERT INTO consent (subscriber_id, list, state, source, page, wording, requested_at, confirmed_at, confirm_token) VALUES (?, ?, ?, 'form', '/subscribe', 'gate', ?, ?, ?)",
        [id, list, state, Date.now(), state === "confirmed" ? Date.now() : null, crypto.randomUUID().replaceAll("-", "")]);
  });
  return token;
}

// How many subscriber rows and consent rows the address has.
export const subscriberCounts = (h: GateHarness, email: string) =>
  h.withDb("consent", (d) => d.query("SELECT (SELECT count(*) FROM subscriber WHERE email = ?1) AS subscribers, (SELECT count(*) FROM consent WHERE subscriber_id IN (SELECT id FROM subscriber WHERE email = ?1)) AS consents").get(email.toLowerCase()) as { subscribers: number; consents: number }, { readonly: true });

// Runs `fn` with the database refusing to delete a subscriber: an aborting trigger added here and dropped again, whatever `fn` does.
export async function failRemoval<T>(h: GateHarness, fn: () => Promise<T>): Promise<T> {
  h.withDb("subscriber", (d) => d.run("CREATE TRIGGER gate_abort_delete BEFORE DELETE ON subscriber BEGIN SELECT RAISE(ABORT, 'gate: removal refused'); END"));
  try {
    return await fn();
  } finally {
    h.withDb("subscriber", (d) => d.run("DROP TRIGGER IF EXISTS gate_abort_delete"));
  }
}

export async function marketingChecks(ctx: Ctx): Promise<void> {
  const { config, app, h } = ctx;
  if (!config.marketing) return;
  const envFile = join(app, ".env"), original = readFileSync(envFile, "utf8");
  const check = (ok: unknown, what: string) => { if (!ok) throw new Error(`marketing: ${what}`); };
  const ts = Date.now();
  const addr = (n: string) => `${n}-${ts}@example.com`;
  try {
    const b = await h.restart(original, {}); // the scaffold's .env: ADMIN_EMAILS=@example.com, the Turnstile test secret
    const send = (path: string, o: { method?: string; headers?: Record<string, string>; body?: BodyInit; cookie?: string } = {}) =>
      fetch(b + path, { method: o.method ?? "POST", redirect: "manual", headers: { ...(o.cookie && { cookie: o.cookie }), ...o.headers }, body: o.body }); // no Origin, no cookie unless given
    const subscribe = (email: string, o: { captcha?: boolean; origin?: "same" | "none" | { foreign: string }; list?: string } = {}) =>
      h.request("/api/lists/subscribe", { body: { email, list: o.list ?? "newsletter" }, captcha: o.captcha ?? true, origin: o.origin });
    const same = async (r: Response) => `${r.status} ${await r.text()}`;
    const q = <T,>(sql: string, ...args: (string | number)[]) => h.withDb("consent", (d) => d.query(sql).all(...args) as T[], { readonly: true });
    const consent = (email: string) => q<Record<string, any>>("SELECT c.* FROM consent c JOIN subscriber s ON s.id = c.subscriber_id WHERE s.email = ? ORDER BY c.list", email.toLowerCase());
    const unsubToken = (email: string) => q<{ t: string }>("SELECT unsubscribe_token AS t FROM subscriber WHERE email = ?", email.toLowerCase())[0]!.t;
    // Moves the address's times back: its last confirmation mail (the ten-minute throttle) and its consent requests (the seven-day expiry).
    const age = (email: string, ms: number) => h.withDb("consent", (d) => {
      d.run("UPDATE subscriber SET last_mail_at = last_mail_at - ?1 WHERE email = ?2", [ms, email.toLowerCase()]);
      d.run("UPDATE consent SET requested_at = requested_at - ?1 WHERE subscriber_id = (SELECT id FROM subscriber WHERE email = ?2)", [ms, email.toLowerCase()]);
    });
    const mails = (email: string) => h.mailUrls(SUBJECT, email, b, "/confirm");
    // A send writes last_mail_at and the consent's confirm_token before it mails, so a late wrong send shows there even if its mail has not landed yet.
    const sendState = (email: string) => h.withDb("consent", (d) => JSON.stringify(d.query("SELECT s.last_mail_at, (SELECT group_concat(c.confirm_token) FROM consent c WHERE c.subscriber_id = s.id) AS tokens FROM subscriber s WHERE s.email = ?").get(email.toLowerCase())), { readonly: true });
    // `n` mails have arrived and no more do. `before` is sendState taken BEFORE a request that must not send: the wait compares against it, so a wrong send that
    // writes both fields within milliseconds is caught. Without it (a request that must send once) the state is taken after the mail lands, which catches a second send.
    const settled = async (email: string, n: number, what: string, before?: string) => {
      check((await h.waitMails(SUBJECT, email, n, b, "/confirm")).length === n, `${what}: expected ${n} confirmation mail(s) for ${email}`);
      const sent = before ?? sendState(email);
      await Bun.sleep(750);
      check((await mails(email)).length === n && sendState(email) === sent, `${what}: more than ${n} confirmation mail(s) for ${email}, or a send changed last_mail_at or the confirm token`);
    };

    // 1. The three pages are public and say what they should; a GET of each changes nothing (the rows are compared at the end of each step below).
    const page = async (path: string) => { const r = await h.request(path, { origin: "none" }); return { status: r.status, text: await r.text() }; };
    const subscribePage = await page("/subscribe");
    check(subscribePage.status === 200 && /type="email"/.test(subscribePage.text) && /Newsletter/.test(subscribePage.text), `/subscribe -> ${subscribePage.status} without the form`);
    const bare = await page("/confirm");
    check(bare.status === 200 && /isn&#39;t valid|isn't valid/.test(bare.text), "/confirm with no token does not say the link is not valid");
    console.log("gate: marketing: /subscribe, /confirm and /unsubscribe are public pages");

    // 2. Subscribe: no Turnstile token is refused before anything is written; the answer is the same for a new, pending, confirmed and unsubscribed address.
    const ann = addr("ann");
    const verified = h.fakeTurnstileCalls; // #237: the route's own verifier must use the gate's fake siteverify, like the captcha plugin
    const noToken = await subscribe(ann, { captcha: false });
    check(noToken.status === 400, `a subscribe with no Turnstile token -> ${noToken.status}, expected 400`);
    check(h.fakeTurnstileCalls === verified, "a subscribe with no Turnstile token reached siteverify");
    for (const [what, origin] of [["no Origin", "none"], ["a foreign Origin", { foreign: "https://evil.example" }]] as const) {
      const r = await subscribe(ann, { origin });
      check(r.status === 403, `a subscribe with ${what} -> ${r.status}, expected 403 (no other origin is declared yet)`);
    }
    check((await subscribe(ann, { list: "nope" })).status === 400 && (await subscribe("not-an-email")).status === 400, "a subscribe for an unknown list or a bad address was not 400");
    check(h.fakeTurnstileCalls > verified, "a subscribe with a token did not reach the fake siteverify; the subscribe route is not using TURNSTILE_VERIFY_URL");
    await Bun.sleep(500);
    check(!consent(ann).length && !(await mails(ann)).length, "a refused subscribe wrote a row or mailed");
    const first = await subscribe(ann);
    const firstAnswer = await same(first);
    check(first.status === 200 && firstAnswer.includes(CHECK_INBOX), `subscribe -> ${firstAnswer}`);
    await settled(ann, 1, "a new address");
    check(consent(ann).length === 1 && consent(ann)[0]!.state === "pending" && consent(ann)[0]!.confirmed_at === null, "a new address is not pending");
    const pendingState = sendState(ann);
    check((await same(await subscribe(ann))) === firstAnswer, "a pending address got a different answer");
    await settled(ann, 1, "a second request inside ten minutes", pendingState);
    const [raw] = await h.rawMails(SUBJECT, ann, b);
    check(raw && /^subject:\s*Confirm your subscription/im.test(raw) && /content-type:\s*text\/plain/i.test(raw) && !/content-type:\s*text\/html/i.test(raw) && /\/confirm\?token=/.test(raw), "the confirmation is not one plain-text mail with the confirm link");
    // Past ten minutes a request mails again, with a new link that replaces the old one.
    const [link1] = await mails(ann);
    age(ann, TEN_MINUTES + 5000);
    await subscribe(ann);
    await settled(ann, 2, "a request after ten minutes");
    const links = await mails(ann);
    const link = links.find((l) => l.searchParams.get("token") !== link1!.searchParams.get("token"));
    check(link, "the second confirmation mail has the same link as the first");
    console.log("gate: marketing: subscribe without a Turnstile token (and from no Origin or a foreign one) is refused and writes nothing; one plain-text confirmation mail goes out, none inside ten minutes, one more after");

    // 3. Confirm: the GET changes nothing; an expired and an unknown link do not confirm; a press from no Origin is refused; the POST confirms.
    const stateOf = (email: string) => JSON.stringify(consent(email));
    const before = stateOf(ann);
    const get = await h.request(link!.pathname + link!.search, { origin: "none" });
    const getText = await get.text();
    check(get.status === 200 && /Press Confirm to get/.test(getText) && /<button/.test(getText) && !/older than seven days/.test(getText) && stateOf(ann) === before, `GET of the confirm link -> ${get.status}, or it changed the row`);
    const token = link!.searchParams.get("token")!;
    const press = (t: string, o: { origin?: "same" | "none" } = {}) => h.request("/api/lists/confirm", { body: { token: t }, origin: o.origin });
    check((await press(token, { origin: "none" })).status === 403 && stateOf(ann) === before, "a Confirm press with no Origin was not refused");
    check((await press("no-such-token")).status === 400 && (await press("")).status === 400 && stateOf(ann) === before, "an unknown token was not refused or changed a row");
    age(ann, 8 * DAY); // expired: the request is eight days old
    const expiredPage = await page(link!.pathname + link!.search);
    check(/older than seven days/.test(expiredPage.text), "the page for an expired link does not say it is older than seven days");
    const expired = await press(token);
    check(expired.status === 400 && consent(ann)[0]!.state === "pending", `an expired link -> ${expired.status}, state ${consent(ann)[0]!.state}`);
    age(ann, -8 * DAY);
    check((await press(token)).status === 200 && consent(ann)[0]!.state === "confirmed" && consent(ann)[0]!.confirmed_at > 0, "the Confirm press did not confirm");
    check((await press(token)).status === 200, "a second Confirm press was not answered as confirmed");
    console.log("gate: marketing: the confirm GET changes nothing, an expired link says to ask again and does not confirm, an unknown token and a press with no Origin do not, the press confirms");

    // 4. A confirmed address gets the same answer and no mail (the throttle is out of the way); the form answers the same for an unsubscribed one.
    age(ann, TEN_MINUTES + 5000);
    const confirmedState = sendState(ann);
    const confirmedAnswer = await same(await subscribe(ann));
    await settled(ann, 2, "a confirmed address", confirmedState);
    check(confirmedAnswer === firstAnswer && consent(ann)[0]!.state === "confirmed", "a confirmed address got a different answer or was changed");
    const gone = addr("gone");
    seedSubscriber(h, gone, "unsubscribed");
    check((await same(await subscribe(gone))) === firstAnswer, "an unsubscribed address got a different answer");
    await settled(gone, 1, "an unsubscribed address asking again");
    check(consent(gone)[0]!.state === "pending", "an unsubscribed address asking again is not pending");
    console.log("gate: marketing: the form answers the same for a new, pending, confirmed and unsubscribed address; a confirmed address gets no mail");

    // 5. Unsubscribe: the GET changes nothing; the POST needs no cookie and no Origin, in each body encoding, answers 200 with no redirect, and is repeatable.
    const stay = addr("stay");
    const stayToken = seedSubscriber(h, stay, "confirmed", ["newsletter", "second"]);
    const unsubPath = (t: string, list = "newsletter") => `/unsubscribe?token=${t}&list=${list}`;
    const unsubPost = (t: string, list = "newsletter") => `/api/lists/unsubscribe?token=${t}&list=${list}`;
    const stayBefore = stateOf(stay);
    const unsubPage = await page(unsubPath(stayToken));
    check(unsubPage.status === 200 && /Unsubscribe from Newsletter/.test(unsubPage.text) && /Unsubscribe from everything/.test(unsubPage.text) && stateOf(stay) === stayBefore, "the unsubscribe page lacks its two choices, or its GET changed the row");
    const form = () => new URLSearchParams({ "List-Unsubscribe": "One-Click" });
    const multipart = () => { const f = new FormData(); f.set("List-Unsubscribe", "One-Click"); return f; };
    const encodings: [string, () => { body: BodyInit; headers?: Record<string, string> }, string][] = [
      ["urlencoded", () => ({ body: form() }), "one-click"],
      ["multipart", () => ({ body: multipart() }), "one-click"],
      ["json", () => ({ body: JSON.stringify({}), headers: { "content-type": "application/json" } }), "link"],
    ];
    let knownAnswer = "";
    for (const [i, [how, make, withdrawn]] of encodings.entries()) {
      const who = addr(`leaver-${i}`);
      const t = seedSubscriber(h, who);
      const r = await send(unsubPost(t), make());
      const answer = await same(r);
      knownAnswer ||= answer;
      check(r.status === 200 && !r.headers.get("location") && answer === knownAnswer, `a ${how} unsubscribe with no cookie and no Origin -> ${r.status} ${r.headers.get("location") ?? ""}`);
      check(consent(who)[0]!.state === "unsubscribed" && consent(who)[0]!.withdrawn_how === withdrawn && consent(who)[0]!.confirm_token === null, `a ${how} unsubscribe did not unsubscribe (${JSON.stringify(consent(who)[0])})`);
      check((await send(unsubPost(t), make())).status === 200 && consent(who)[0]!.state === "unsubscribed", `a repeated ${how} unsubscribe was not 200`);
    }
    const unknown = await send(unsubPost("unknown-token"), { body: form() });
    check(unknown.status === 200 && (await same(unknown)) === knownAnswer, "an unknown token did not get the same answer");
    // This list leaves the other list alone; everything covers every list.
    check((await send(unsubPost(stayToken), { body: form() })).status === 200, "unsubscribing from this list was not 200");
    check(consent(stay).map((c) => `${c.list}:${c.state}`).join() === "newsletter:unsubscribed,second:confirmed", `this list left ${consent(stay).map((c) => `${c.list}:${c.state}`)}`);
    const everything = new URLSearchParams({ scope: "all" });
    check((await send(unsubPost(stayToken), { body: everything })).status === 200 && consent(stay).every((c) => c.state === "unsubscribed"), "everything did not cover every list");
    console.log("gate: marketing: the unsubscribe GET changes nothing; the POST with no cookie and no Origin unsubscribes from urlencoded, multipart and JSON bodies, answers 200 with no redirect, is repeatable, gives an unknown token the same answer; this list leaves the other alone and everything covers every list");

    // 6. Subscribe again mails a confirmation and confirms nothing by itself (an unknown token gets the same answer and no mail).
    const again = (t: string, list = "newsletter") => h.request("/api/lists/resubscribe", { body: { token: t, list } });
    const stayAnswer = await same(await again(stayToken));
    check(stayAnswer.includes(CHECK_INBOX), `subscribe again -> ${stayAnswer}`);
    await settled(stay, 1, "subscribe again");
    check(consent(stay)[0]!.state === "pending" && consent(stay)[0]!.confirmed_at === null && consent(stay)[0]!.withdrawn_at === null, "subscribe again did not leave a pending row");
    const stayState = sendState(stay);
    await again(stayToken);
    await settled(stay, 1, "subscribe again inside ten minutes", stayState);
    check((await same(await again("unknown-token"))) === stayAnswer, "subscribe again with an unknown token got a different answer");
    console.log("gate: marketing: Subscribe again mails one confirmation and leaves the row pending, never confirmed");

    // 7. Deleting an account removes its subscriber and consent first, on both paths; with the removal made to fail the account is not deleted; the same
    // address subscribing afterwards is pending until confirmed.
    const bossCookie = await h.makeUser(addr("boss"), { password: GATE_PW, base: b });
    for (const how of config.accountDeletion ? (["self-service deletion", "admin removal"] as const) : (["admin removal"] as const)) {
      const mail = addr(how === "admin removal" ? "doomed-admin" : "doomed-self");
      const cookie = await h.makeUser(mail, { password: GATE_PW, base: b, requireSignIn: true });
      const uid = h.idOf(mail);
      seedSubscriber(h, mail, "confirmed", ["newsletter", "second"]);
      const remove = () => (how === "admin removal" ? h.request("/api/auth/admin/remove-user", { body: { userId: uid }, cookie: bossCookie }) : h.authPost("/api/auth/delete-user", { password: GATE_PW }, b, cookie));
      const refused = await failRemoval(h, remove);
      const why = (await refused.json()) as { code?: string; message?: string };
      check(refused.status === 500 && why.code === REMOVAL_FAILED.code && why.message === REMOVAL_FAILED.message, `${how} with the removal failing -> ${refused.status} ${JSON.stringify(why)}`);
      const kept = subscriberCounts(h, mail);
      check(h.hasUser(mail) && kept.subscribers === 1 && kept.consents === 2, `${how} with the removal failing deleted the account or changed the subscriber (${JSON.stringify(kept)})`);
      const done = await remove();
      check(done.ok, `${how} -> ${done.status}`);
      const left = subscriberCounts(h, mail);
      check(!h.hasUser(mail) && left.subscribers === 0 && left.consents === 0, `${how} left the user or the subscriber rows (${JSON.stringify(left)})`);
      // Nothing of the old consent is kept: the same address subscribing again starts pending and needs its own confirmation.
      check((await subscribe(mail)).status === 200, `${how}: subscribing the deleted address again failed`);
      await settled(mail, 1, `${how}: the deleted address subscribing again`);
      check(consent(mail).length === 1 && consent(mail)[0]!.state === "pending" && consent(mail)[0]!.confirmed_at === null, `${how}: the address subscribing again is not pending (${JSON.stringify(consent(mail))})`);
      console.log(`gate: marketing: ${how} stops with 500 SUBSCRIBER_REMOVAL_FAILED while the removal fails (account, subscriber and consent untouched), then removes the subscriber and consent rows with the account; the address subscribing again is pending`);
    }

    // 8. An UNVERIFIED account does not own its address: sign-up does not wait for verification, so a visitor can register someone else's address. Deleting that account,
    // by an admin or (where an unverified user can sign in) by itself, deletes the account and leaves the real owner's confirmed subscription alone.
    for (const how of config.accountDeletion && !config.inviteOnly ? (["self-service deletion", "admin removal"] as const) : (["admin removal"] as const)) {
      // Not on the scaffold's ADMIN_EMAILS (@example.com): a listed sign-up gets no session (#153).
      const squat = `${how === "admin removal" ? "squatter-admin" : "squatter-self"}-${ts}@squat.test`;
      seedSubscriber(h, squat, "confirmed", ["newsletter"]); // the real owner's confirmed subscription
      // Invite-only refuses an uninvited sign-up, so the squatter's address is invited first (marketing implies admin, so the invites route exists).
      if (config.inviteOnly) {
        const invited = await h.request("/api/admin/invites", { body: { kind: "email", value: squat }, cookie: bossCookie, base: b });
        check(invited.ok, `${how}: inviting the squatter's address -> ${invited.status}`);
      }
      const cookie = await h.makeUser(squat, { password: GATE_PW, base: b, inviteLink: false, markVerified: false });
      const uid = h.idOf(squat);
      check(h.hasUser(squat) && !(await h.withDb("user", (d) => (d.query("SELECT emailVerified AS v FROM user WHERE id = ?").get(uid) as { v: number }).v, { readonly: true })), `${how}: the squatter's account is verified`);
      const gone = await (how === "admin removal" ? h.request("/api/auth/admin/remove-user", { body: { userId: uid }, cookie: bossCookie }) : h.authPost("/api/auth/delete-user", { password: GATE_PW }, b, cookie));
      check(gone.ok, `${how} of an unverified account -> ${gone.status}`);
      const kept = subscriberCounts(h, squat);
      check(!h.hasUser(squat) && kept.subscribers === 1 && kept.consents === 1 && consent(squat)[0]!.state === "confirmed", `${how} of an unverified account removed or changed the address's subscription (${JSON.stringify(kept)})`);
      console.log(`gate: marketing: ${how} of an unverified account deletes it and leaves the address's confirmed subscription alone`);
    }

    // 9. The admin Subscribers page (#114): 404 for anyone but an admin on the page and every route; a missing or foreign Origin is refused; search, filters and
    // paging; Add mails one confirmation and stays pending until the Confirm press; Unsubscribe is at once; both are in the audit log; the CSV; the empty state.
    const strip = (t: string) => t.replace(/<!--[^]*?-->/g, "");
    const view = async (path: string, cookie = bossCookie) => { const r = await h.request(path, { origin: "none", cookie, base: b }); return { status: r.status, text: strip(await r.text()), type: r.headers.get("content-type") ?? "" }; };
    const act = (name: "add" | "unsubscribe", body: Record<string, string>, o: { cookie?: string; origin?: "none" | string } = {}) =>
      fetch(`${b}/admin/subscribers?${name}`, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: { "content-type": "application/x-www-form-urlencoded", ...(o.origin !== "none" && { origin: o.origin ?? b }), ...((o.cookie ?? bossCookie) && { cookie: o.cookie ?? bossCookie }) } });
    const audits = () => q<{ verb: string; actor_email: string; target_email: string; detail: string }>("SELECT verb, actor_email, target_email, detail FROM audit_entry WHERE verb IN ('add-subscriber', 'unsubscribe')");
    const plainMail = `plain-${ts}@squat.test`; // not on ADMIN_EMAILS
    if (config.inviteOnly) check((await h.request("/api/admin/invites", { body: { kind: "email", value: plainMail }, cookie: bossCookie, base: b })).ok, "inviting the non-admin");
    const plainCookie = await h.makeUser(plainMail, { password: GATE_PW, base: b, requireSignIn: true });
    const added = addr("added");
    const before9 = JSON.stringify(audits());
    for (const [who, cookie] of [["signed out", ""], ["a non-admin", plainCookie]] as const) {
      for (const path of ["/admin/subscribers", "/api/admin/subscribers/export"]) check((await view(path, cookie)).status === 404, `${who}: GET ${path} was not 404`);
      check((await act("add", { email: added, list: "newsletter" }, { cookie })).status === 404, `${who}: the add action was not 404`);
      check((await act("unsubscribe", { email: ann, scope: "all" }, { cookie })).status === 404, `${who}: the unsubscribe action was not 404`);
    }
    check((await act("add", { email: added, list: "newsletter" }, { origin: "none" })).status === 403, "an add with no Origin was not 403");
    check([403, 404].includes((await act("add", { email: added, list: "newsletter" }, { origin: "https://evil.example" })).status), "an add from a foreign Origin was not refused");
    check((await act("unsubscribe", { email: ann, scope: "all" }, { origin: "none" })).status === 403, "an unsubscribe with no Origin was not 403");
    await Bun.sleep(500);
    check(!consent(added).length && !(await mails(added)).length && consent(ann)[0]!.state === "confirmed" && JSON.stringify(audits()) === before9, "a refused admin action wrote a row, mailed or audited");
    console.log("gate: marketing: the Subscribers page, its export and both actions are 404 for signed out and a non-admin; an action with no Origin or a foreign one is refused; nothing changes");

    // Search in any case, each filter, paging.
    const pageText = (await view("/admin/subscribers")).text;
    for (const t of ["<caption>", 'scope="col"', '<label for="add-email">', '<label for="leave-email">', '<label for="q">', "There is no import", "Export CSV", 'href="/admin/subscribers"']) check(pageText.includes(t), `the Subscribers page lacks ${t}`);
    const tag = `pg${ts}`;
    h.withDb("consent", (d) => {
      for (let i = 0; i < 52; i++) {
        const id = crypto.randomUUID();
        d.run("INSERT INTO subscriber (id, email, unsubscribe_token, created_at) VALUES (?, ?, ?, ?)", [id, `${tag}-${i}@page.test`, crypto.randomUUID(), Date.now()]);
        d.run("INSERT INTO consent (subscriber_id, list, state, source, page, wording, requested_at, confirm_token) VALUES (?, 'newsletter', ?, 'form', '/subscribe', 'gate', ?, ?)", [id, i % 2 ? "confirmed" : "pending", Date.now() - i * 1000, crypto.randomUUID()]);
      }
    });
    const found = await view(`/admin/subscribers?q=${tag.toUpperCase()}`);
    check(found.text.includes("Showing 1–50 of 52") && found.text.includes("Older") && found.text.includes(`${tag}-0@page.test`) && !found.text.includes(ann), "search (any case) did not narrow to the tagged addresses, 50 a page");
    check((await view(`/admin/subscribers?q=${tag}&page=2`)).text.includes("Showing 51–52 of 52"), "page 2 of the search is wrong");
    check((await view(`/admin/subscribers?q=${tag}&state=pending`)).text.includes("of 26") && (await view(`/admin/subscribers?q=${tag}&list=newsletter`)).text.includes("of 52") && (await view(`/admin/subscribers?q=${tag}&state=unsubscribed`)).text.includes("No subscribers match."), "the state or list filter did not filter");
    // The gate app declares only newsletter: the stay address's "second" row (seeded above, now unsubscribed) is undeclared, so it is never listed. Its newsletter row is pending.
    check((await view(`/admin/subscribers?q=${stay}`)).text.includes("Showing 1–1 of 1") && (await view(`/admin/subscribers?q=${stay}&list=newsletter&state=pending`)).text.includes(stay) && !(await view(`/admin/subscribers?q=${stay}&list=newsletter&state=confirmed`)).text.includes("Showing"), "the list and state filters did not pick the stay address's rows, or an undeclared list was listed");
    const empty = (await view("/admin/subscribers?q=nobody-here-xyz")).text;
    check(empty.includes("No subscribers match.") && empty.includes("People join on the") && empty.includes('href="/subscribe"'), "the empty state does not say how people join");
    console.log("gate: marketing: Subscribers search (any case), the list and state filters, 50 a page with Older, and the empty state saying how people join");

    // Add: one confirmation mail, pending until the Confirm press, audited with the admin and the address.
    const addAnswer = await act("add", { email: added.toUpperCase(), list: "newsletter" });
    check(addAnswer.status === 200 && (await addAnswer.text()).includes(`Confirmation mail requested for ${added}`), `the add action -> ${addAnswer.status}`);
    await settled(added, 1, "an admin's add");
    check(consent(added).length === 1 && consent(added)[0]!.state === "pending" && consent(added)[0]!.source === "admin", `an admin's add is not pending from the admin (${JSON.stringify(consent(added))})`);
    check((await view(`/admin/subscribers?q=${added}`)).text.includes("Newsletter: Pending"), "the added address is not listed as pending");
    const again2 = await act("add", { email: added, list: "newsletter" });
    check((await again2.text()).includes("in the last ten minutes"), "a second add inside ten minutes did not say so");
    await settled(added, 1, "a second admin add");
    const [addLink] = await mails(added);
    check((await h.request("/api/lists/confirm", { body: { token: addLink!.searchParams.get("token")! } })).status === 200 && consent(added)[0]!.state === "confirmed", "the Confirm press did not confirm an admin's add");
    // Unsubscribe: at once.
    const unsubAnswer = await act("unsubscribe", { email: added, scope: "newsletter" });
    check(unsubAnswer.status === 200 && (await unsubAnswer.text()).includes(`Unsubscribed ${added} from Newsletter.`) && consent(added)[0]!.state === "unsubscribed" && consent(added)[0]!.withdrawn_how === "admin", "the unsubscribe action did not unsubscribe at once");
    const entries = audits().filter((r) => r.target_email === added);
    check(JSON.stringify(entries.map((r) => [r.verb, r.actor_email, r.detail])) === JSON.stringify([["add-subscriber", addr("boss").toLowerCase(), "newsletter"], ["unsubscribe", addr("boss").toLowerCase(), "newsletter"]]), `the audit entries for ${added} are ${JSON.stringify(entries)}`);
    const log = (await view(`/admin/audit?user=${added}`)).text;
    check(log.includes(`${addr("boss").toLowerCase()} asked for a confirmation from ${added} for newsletter`) && log.includes(`${addr("boss").toLowerCase()} unsubscribed ${added} from newsletter`), "the audit page does not show the add and the unsubscribe");
    console.log("gate: marketing: Add mails one confirmation and stays pending until the Confirm press; a second add inside ten minutes mails nothing; Unsubscribe is at once; the audit page shows both with the admin and the address");

    // The CSV: only the addresses that may receive each list.
    const csv = await view("/api/admin/subscribers/export");
    check(csv.status === 200 && /^text\/csv/.test(csv.type) && csv.text.startsWith("email,list,confirmed_at\r\n"), `the export -> ${csv.status} ${csv.type}`);
    check(csv.text.includes(`\r\n${ann},newsletter,`) && csv.text.includes(`${tag}-1@page.test,newsletter,`) && !csv.text.includes(`${tag}-0@page.test`) && !csv.text.includes(added) && !csv.text.includes(`${gone},`), "the CSV holds a pending or unsubscribed address, or lacks a confirmed one");
    // Deleting a user still clears their email from the audit log, these entries included.
    const audited = addr("audited");
    await h.makeUser(audited, { password: GATE_PW, base: b, requireSignIn: true });
    seedSubscriber(h, audited);
    check((await act("unsubscribe", { email: audited, scope: "all" })).status === 200 && audits().some((r) => r.target_email === audited.toLowerCase()), "unsubscribing the user's address was not audited");
    check((await h.request("/api/auth/admin/remove-user", { body: { userId: h.idOf(audited) }, cookie: bossCookie, base: b })).ok && !q("SELECT 1 FROM audit_entry WHERE target_email = ? OR actor_email = ?", audited.toLowerCase(), audited.toLowerCase()).length, "deleting the user left their email in the audit log");
    console.log("gate: marketing: the CSV holds only confirmed addresses, one row per list; deleting a user clears their email from the subscriber audit entries");

    await otherSiteChecks(ctx, original, { check, addr, consent });
    await accountConsentChecks(ctx, original); // #117: sign-up and the Account page, on a fresh dev inbox
  } finally {
    writeFileSync(envFile, original);
  }
}

// The subscribe form on another site (#115): the snippet in AGENTS.md, posted the way a browser posts it, from an origin declared in FORM_ORIGINS (the dev server
// is restarted with one). It lands on the fixed page; an unlisted origin and none are refused with nothing written or mailed; no parameter moves the landing;
// no response carries a CORS header. Restores the lists file and restarts before returning.
type OtherSiteKit = {
  check: (ok: unknown, what: string) => void;
  addr: (n: string) => string;
  consent: (email: string) => Record<string, any>[];
};
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX"; // what Cloudflare's always-pass test secret accepts
const OTHER = "https://www.other-site.test";

async function otherSiteChecks({ app, h }: Ctx, env: string, k: OtherSiteKit): Promise<void> {
  const { check } = k;
  const listsFile = join(app, "src/app/lists.ts"), lists = readFileSync(listsFile, "utf8");
  const declared = lists.replace("export const FORM_ORIGINS: ReadonlyArray<string> = [];", `export const FORM_ORIGINS: ReadonlyArray<string> = [${JSON.stringify(OTHER)}];`);
  check(declared !== lists, "src/app/lists.ts has no empty FORM_ORIGINS to declare an origin in");
  // The snippet as the owner pastes it: Cloudflare's script, the widget with the public site key, and a plain form whose fields the gate posts.
  const html = /```html\n([\s\S]*?)```/.exec(readFileSync(join(app, "AGENTS.md"), "utf8"))?.[1] ?? "";
  check(html.includes('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>') && html.includes('<div class="cf-turnstile" data-sitekey="<site key>"></div>'), "the AGENTS.md snippet lacks Cloudflare's Turnstile script tag or the widget with the site key");
  const action = /<form method="post" action="https:\/\/<app-host>(\/[^"]*)">/.exec(html)?.[1];
  check(action === "/api/lists/subscribe", `the AGENTS.md snippet posts to ${action}, not the subscribe route`);
  const inputs = [...html.matchAll(/<input ([^>]*)>/g)].map((m) => [/name="([^"]+)"/.exec(m[1]!)?.[1] ?? "", /value="([^"]*)"/.exec(m[1]!)?.[1] ?? ""] as const);
  check(JSON.stringify(inputs.map(([n]) => n).sort()) === '["email","list"]', `the AGENTS.md snippet's fields are ${JSON.stringify(inputs)}`);
  try {
    writeFileSync(listsFile, declared);
    const b = await h.restart(env, {});
    // The snippet's fields plus the token Cloudflare's script adds, form-encoded, as a browser sends a plain form post.
    const post = (email: string, o: { origin?: string | null; query?: string; extra?: Record<string, string>; token?: boolean } = {}) =>
      fetch(b + action + (o.query ?? ""), {
        method: "POST", redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", ...(o.origin !== null && { origin: o.origin ?? OTHER }) },
        body: new URLSearchParams({ ...Object.fromEntries(inputs), email, ...(o.token !== false && { "cf-turnstile-response": DUMMY_TOKEN }), ...o.extra }),
      });
    const responses: Response[] = [];
    const sent = async (r: Promise<Response>) => { const res = await r; responses.push(res); return res; };
    const landsOnFixedPage = (r: Response) => r.status === 303 && r.headers.get("location") === "/check-inbox";
    const mails = (email: string) => h.mailUrls(SUBJECT, email, b, "/confirm"); // the dev inbox lives on the restarted server

    // Refused: an unlisted origin and none are 403; a listed origin without a token is 400. Nothing is written or mailed for any of them.
    const nobody = k.addr("site-refused");
    for (const [what, o] of [["an unlisted Origin", { origin: "https://evil.example" }], ["a look-alike of the listed Origin", { origin: `${OTHER}.evil.example` }], ["no Origin", { origin: null }]] as const) {
      const r = await sent(post(nobody, o));
      check(r.status === 403, `a post from ${what} -> ${r.status}, expected 403`);
    }
    const noToken = await sent(post(nobody, { token: false }));
    check(noToken.status === 400 && !noToken.headers.get("location"), `a post from the listed origin with no Turnstile token -> ${noToken.status}, expected 400 with no redirect`);
    await Bun.sleep(500);
    check(subscriberCounts(h, nobody).subscribers === 0 && !(await mails(nobody)).length, "a refused post from another site wrote a row or mailed");

    // Accepted: 303 to the fixed page, one ordinary confirmation mail, the row pending with source "site" and the other site as its page.
    const joiner = k.addr("site-joiner");
    const ok = await sent(post(joiner));
    check(landsOnFixedPage(ok), `the snippet's post from ${OTHER} -> ${ok.status} ${ok.headers.get("location")}, expected 303 to /check-inbox`);
    check((await h.waitMails(SUBJECT, joiner, 1, b, "/confirm")).length === 1, "a post from another site mailed no confirmation");
    const [row] = k.consent(joiner);
    check(row?.state === "pending" && row.source === "site" && row.page === OTHER, `the other site's post left ${JSON.stringify(row)}`);
    const page = await fetch(b + "/check-inbox");
    check(page.status === 200 && (await page.text()).includes("Check your inbox to confirm"), `/check-inbox -> ${page.status} without the answer`);

    // Nothing moves the landing: next, redirect and return in the query and in the body; and the answer is the same for an address already pending.
    const moved = "https://evil.example/landing";
    const tries = await Promise.all([
      sent(post(k.addr("site-q"), { query: `?next=${encodeURIComponent(moved)}&redirect=${encodeURIComponent(moved)}&return=${encodeURIComponent(moved)}` })),
      sent(post(k.addr("site-b"), { extra: { next: moved, redirect: moved, return: moved } })),
      sent(post(joiner)),
    ]);
    await Bun.sleep(750);
    check((await mails(joiner)).length === 1, "the address already pending got a second confirmation mail inside ten minutes");
    check(tries.every(landsOnFixedPage), `a next, redirect or return parameter, or an address already pending, changed the answer: ${tries.map((r) => `${r.status} ${r.headers.get("location")}`).join(", ")}`);
    // The app's own origin may post the same plain form to the route too. Not in `responses`: Vite's dev server (server.cors) reflects a localhost Origin.
    const own = await post(k.addr("site-own"), { origin: b });
    check(landsOnFixedPage(own), `a plain form post from the app's own origin -> ${own.status} ${own.headers.get("location")}`);
    check(responses.every((r) => /(^|,\s*)origin(\s*,|$)/i.test(r.headers.get("vary") ?? "")), `a subscribe response lacks Vary: Origin: ${responses.map((r) => `${r.status} ${r.headers.get("vary")}`).join(", ")}`);
    const cors = responses.flatMap((r) => [...r.headers.keys()].filter((n) => n.toLowerCase().startsWith("access-control-")));
    check(!cors.length, `a subscribe response to another site carried CORS headers: ${cors.join(", ")}`);
    // A preflight from the listed origin is never allowed, so a script on that site can never read a response. In dev Vite answers every OPTIONS itself
    // (Allow-Methods and Allow-Headers on any path; the app sends none, and Void has no CORS unless the app adds hono/cors), so the check is the header a
    // browser needs to let the script through.
    const preflight = await fetch(b + action, { method: "OPTIONS", headers: { origin: OTHER, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
    check(!preflight.headers.get("access-control-allow-origin") && !preflight.headers.get("access-control-allow-credentials"), `a preflight from ${OTHER} was allowed: ${preflight.headers.get("access-control-allow-origin")}`);
    console.log(`gate: marketing: the AGENTS.md snippet (Turnstile script, widget, plain form) posted from a listed origin lands 303 on /check-inbox with one confirmation mail (source site); an unlisted, look-alike or missing Origin is 403 and no token is 400, nothing written or mailed; next, redirect and return change nothing; no response to another site carries an Access-Control header and its preflight is not allowed`);
  } finally {
    writeFileSync(listsFile, lists);
  }
  await h.restart(env, {});
}
