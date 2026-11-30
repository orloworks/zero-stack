// Module 6c (#117): account consent over HTTP with the dev inbox. The sign-up page's unticked checkbox (posted to its action as a browser does, JavaScript off)
// asks for the ordinary confirmation mail only when a user row is made; verifying or setting the password confirms nothing, the Confirm press does. The Account
// page's Email preferences are a verified user's own choice, at once both ways, with no mail. Runs in each --marketing permutation (plain email and invite-only).
import { cookieOf, SET_PASSWORD_SUBJECT } from "../harness";
import { type Ctx, GATE_PW } from "../shared";
import { seedSubscriber, subscriberCounts } from "./marketing";

const SUBJECT = "Confirm your subscription";
const HEADER = "x-email-consent"; // CONSENT_HEADER in the app's src/lib/consent-core.ts
const WORDING = "Send me product news by email. You can unsubscribe at any time.";
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const LIST = { name: "newsletter", label: "Newsletter" }; // the scaffold's one list (the lists file is not edited in this permutation)

// `env` is the scaffold's .env as the marketing module read it. The dev server is restarted first, so the inbox starts empty (it keeps 100 messages).
export async function accountConsentChecks(ctx: Ctx, env: string): Promise<void> {
  const { config, h } = ctx;
  const check = (ok: unknown, what: string) => { if (!ok) throw new Error(`account consent: ${what}`); };
  const b = await h.restart(env, {});
  const ts = Date.now();
  // Not on the scaffold's ADMIN_EMAILS (@example.com): a listed sign-up takes the set-password path (#153), which is not what these checks are about.
  const addr = (n: string) => `ac-${n}-${ts}@squat.test`;
  const strip = (t: string) => t.replace(/<!--[^]*?-->/g, ""); // Svelte's SSR markers
  const q = <T,>(sql: string, ...args: (string | number)[]) => h.withDb("consent", (d) => d.query(sql).all(...args) as T[], { readonly: true });
  const consent = (email: string) => q<Record<string, any>>("SELECT c.* FROM consent c JOIN subscriber s ON s.id = c.subscriber_id WHERE s.email = ? ORDER BY c.list", email.toLowerCase());
  const rowsOf = (email: string) => JSON.stringify([subscriberCounts(h, email), consent(email)]);
  const verified = (email: string) => h.withDb("user", (d) => (d.query("SELECT emailVerified AS v FROM user WHERE lower(email) = ?").get(email.toLowerCase()) as { v: number } | null)?.v === 1, { readonly: true });
  const confirmations = (email: string) => h.mailUrls(SUBJECT, email, b, "/confirm");
  // Nothing was written for the address and no confirmation mail came, after a wait long enough for a wrong one to land.
  const nothing = async (email: string, what: string) => {
    await Bun.sleep(750);
    check(subscriberCounts(h, email).subscribers === 0 && !(await confirmations(email)).length, `${what} wrote a subscriber or mailed a confirmation (${rowsOf(email)})`);
  };
  const boss = await h.makeUser(`ac-boss-${ts}@example.com`, { password: GATE_PW, base: b, requireSignIn: true });
  const invite = async (email: string) => {
    if (config.inviteOnly) check((await h.request("/api/admin/invites", { body: { kind: "email", value: email }, cookie: boss, base: b })).ok, `inviting ${email}`);
  };
  // The sign-up form posted as a browser does with JavaScript off: the checkbox is in the body only when ticked. `header`: the browser also sends the consent header itself.
  const signUpPage = (email: string, o: { tick?: boolean; header?: boolean } = {}) =>
    fetch(`${b}/sign-up?signUp`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: b, ...(o.header && { [HEADER]: "yes" }) },
      body: new URLSearchParams({ name: "Gate", email, password: GATE_PW, "cf-turnstile-response": DUMMY_TOKEN, ...(o.tick && { emailConsent: "on" }) }),
    });
  const signedUp = async (email: string, o: { tick?: boolean; header?: boolean } = {}) => {
    const r = await signUpPage(email, o);
    check([200, 303].includes(r.status) && h.hasUser(email), `the sign-up page for ${email} -> ${r.status}, user ${h.hasUser(email)}`);
  };
  // Proves the inbox the way the app asks: the set-password link (invite-only) or the verify link. Then signs in.
  const prove = async (email: string) => {
    if (config.inviteOnly) {
      const [link] = await h.waitMails(SET_PASSWORD_SUBJECT, email, 1, b);
      check(link && (await h.setPassword(link, GATE_PW, b)).ok, `setting the password for ${email}`);
    } else {
      const [link] = await h.waitMails("Verify your email", email, 1, b);
      check(link, `no verify mail for ${email}`);
      await h.follow(link!, b);
    }
    check(verified(email), `${email} is not verified after ${config.inviteOnly ? "setting the password" : "the verify link"}`);
    const inn = await h.authPost("/api/auth/sign-in/email", { email, password: GATE_PW }, b);
    check(inn.ok, `signing in ${email} -> ${inn.status}`);
    return cookieOf(inn);
  };

  // 1. The page: an unticked, labelled checkbox before the submit button.
  const upPage = strip(await (await h.request("/sign-up", { origin: "none", base: b })).text());
  check(/<input id="email-consent" name="emailConsent" type="checkbox"(?![^>]*checked)[^>]*>/.test(upPage) && upPage.includes(`<label for="email-consent">${WORDING}</label>`), "the sign-up page lacks the unticked, labelled checkbox");
  check(upPage.indexOf('id="email-consent"') < upPage.indexOf('type="submit"'), "the checkbox is not before the submit button");

  // 2. Ticked: one confirmation mail naming the list, pending with the checkbox's words; proving the inbox leaves it pending; the Confirm press confirms.
  const ticked = addr("ticked");
  await invite(ticked);
  await signedUp(ticked, { tick: true });
  check((await h.waitMails(SUBJECT, ticked, 1, b, "/confirm")).length === 1, "a ticked sign-up mailed no confirmation");
  const [raw] = await h.rawMails(SUBJECT, ticked, b);
  check(raw?.includes(LIST.label), "the confirmation mail does not name the list");
  const [row] = consent(ticked);
  check(consent(ticked).length === 1 && row?.list === LIST.name && row.state === "pending" && row.source === "sign-up" && row.page === "/sign-up" && row.wording === WORDING, `a ticked sign-up left ${JSON.stringify(consent(ticked))}`);
  const tickedCookie = await prove(ticked);
  await Bun.sleep(500);
  check(consent(ticked)[0]!.state === "pending" && (await confirmations(ticked)).length === 1, `${config.inviteOnly ? "setting the password" : "verifying"} changed the consent or mailed again (${rowsOf(ticked)})`);
  const [link] = await confirmations(ticked);
  check((await h.request("/api/lists/confirm", { body: { token: link!.searchParams.get("token")! }, base: b })).status === 200 && consent(ticked)[0]!.state === "confirmed", "the Confirm press did not confirm the sign-up's consent");
  console.log(`gate: account consent: a ticked sign-up mails one confirmation naming the list and is pending with the checkbox's words; ${config.inviteOnly ? "setting the password" : "verifying the email"} leaves it pending; the Confirm press confirms`);

  // 3. Unticked, and unticked with the header sent by the browser itself (the action sets its own): nothing written, nothing mailed.
  for (const [name, what, o] of [["unticked", "an unticked sign-up", {}], ["sneaky", "an unticked sign-up whose browser sent the consent header", { header: true }]] as const) {
    const who = addr(name);
    await invite(who);
    await signedUp(who, o);
    await nothing(who, what);
  }
  // 4. A repeat sign-up, ticked, over an address that already has an account (verified, then unverified): nothing.
  const member = addr("member");
  await invite(member);
  const memberCookie = await h.makeUser(member, { password: GATE_PW, base: b, requireSignIn: true });
  const unproven = addr("unproven");
  await invite(unproven);
  await h.makeUser(unproven, { password: GATE_PW, base: b, inviteLink: false, markVerified: false });
  check(verified(member) && !verified(unproven), "the repeat sign-up's accounts are not one verified and one unverified");
  for (const who of [member, unproven]) {
    const r = await signUpPage(who, { tick: true });
    check([200, 303, 422].includes(r.status), `a repeat sign-up for ${who} -> ${r.status}`);
    await nothing(who, `a repeat ticked sign-up over ${who === member ? "a verified" : "an unverified"} account`);
  }
  // 5. Invite-only: an uninvited sign-up, ticked, is refused and writes and mails nothing.
  if (config.inviteOnly) {
    const stranger = addr("stranger");
    await signUpPage(stranger, { tick: true });
    check(!h.hasUser(stranger), "an uninvited sign-up made a user");
    await nothing(stranger, "a refused (uninvited) ticked sign-up");
  }
  // 6. The header on any other auth request does nothing: sign-in, a reset request, an account update, a verification resend.
  const others: [string, object, string?][] = [
    ["/api/auth/sign-in/email", { email: member, password: GATE_PW }],
    ["/api/auth/request-password-reset", { email: member, redirectTo: "/reset-password" }],
    ["/api/auth/update-user", { name: "Renamed" }, memberCookie],
    ["/api/auth/send-verification-email", { email: unproven }],
  ];
  for (const [path, body, cookie] of others) await h.request(path, { body, cookie, captcha: true, base: b, headers: { [HEADER]: "yes" } });
  await nothing(member, "the consent header on sign-in, a reset request and an account update");
  await nothing(unproven, "the consent header on a verification resend");
  console.log(`gate: account consent: an unticked sign-up (even with the header from the browser), a repeat sign-up over a verified and an unverified account${config.inviteOnly ? ", an uninvited sign-up" : ""}, and the header on sign-in, reset, update-user and resend write and mail nothing`);

  // 7. The Account page: a verified user ticks (confirmed at once, no mail) and unticks (unsubscribed at once).
  const account = async (cookie: string) => strip(await (await h.request("/settings", { origin: "none", cookie, base: b })).text());
  const save = (fields: Record<string, string>, o: { cookie?: string; origin?: string | null } = {}) =>
    fetch(`${b}/settings?saveEmailPreferences`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", ...(o.origin !== null && { origin: o.origin ?? b }), ...(o.cookie && { cookie: o.cookie }) },
      body: new URLSearchParams(fields),
    });
  const box = (html: string) => /<input id="list-newsletter" name="list-newsletter" type="checkbox"[^>]*>/.exec(html)?.[0] ?? "";
  const page = await account(memberCookie);
  check(page.includes("Email preferences") && box(page) && !/checked/.test(box(page)) && page.includes(`<label for="list-${LIST.name}">${LIST.label}:`), "the Account page lacks the unticked, labelled list checkbox");
  const tick = await save({ [`list-${LIST.name}`]: "on" }, { cookie: memberCookie });
  const tickText = strip(await tick.text());
  check(tick.status === 200 && tickText.includes('role="status">Email preferences saved.') && /checked/.test(box(tickText)), `ticking on the Account page -> ${tick.status}, without the saved status or the ticked box`);
  check(consent(member).length === 1 && consent(member)[0]!.state === "confirmed" && consent(member)[0]!.source === "account" && consent(member)[0]!.confirmed_at > 0, `ticking left ${rowsOf(member)}`);
  await Bun.sleep(500);
  check(!(await confirmations(member)).length, "ticking on the Account page mailed a confirmation");
  check((await save({}, { cookie: memberCookie })).status === 200 && consent(member)[0]!.state === "unsubscribed" && consent(member)[0]!.withdrawn_how === "account", `unticking left ${rowsOf(member)}`);
  console.log("gate: account consent: on the Account page a verified user's tick is confirmed at once with no mail, and the untick unsubscribes at once");

  // 8. Refused: signed out (401), a foreign Origin and none (403), an unverified user (403, and the page says to verify). Nothing changes.
  const before = rowsOf(member);
  check((await save({ [`list-${LIST.name}`]: "on" })).status === 401, "a signed-out save was not 401");
  check((await save({ [`list-${LIST.name}`]: "on" }, { cookie: memberCookie, origin: "https://evil.example" })).status === 403, "a save from a foreign Origin was not 403");
  check((await save({ [`list-${LIST.name}`]: "on" }, { cookie: memberCookie, origin: null })).status === 403, "a save with no Origin was not 403");
  check(rowsOf(member) === before, "a refused save changed the consent");
  // Invite-only never gives an unverified user a session (sign-in needs the set-password link), so only the plain permutation has one to try.
  if (!config.inviteOnly) {
    const unsure = addr("unsure");
    const unsureCookie = await h.makeUser(unsure, { password: GATE_PW, base: b, markVerified: false, requireSignIn: true });
    check((await account(unsureCookie)).includes("Verify your email to manage email preferences."), "the Account page does not tell an unverified user to verify");
    check((await save({ [`list-${LIST.name}`]: "on" }, { cookie: unsureCookie })).status === 403, "an unverified user's save was not 403");
    await nothing(unsure, "an unverified user's save");
  }
  // Only the user's own address: an email field in the post is ignored, and another address's subscription is untouched.
  const other = addr("other");
  seedSubscriber(h, other, "confirmed");
  const otherBefore = rowsOf(other);
  check((await save({ email: other }, { cookie: tickedCookie })).status === 200 && rowsOf(other) === otherBefore && consent(ticked)[0]!.state === "unsubscribed", "a save with another address changed that address, or not the user's own");
  console.log(`gate: account consent: a save signed out is 401, from a foreign Origin or none 403${config.inviteOnly ? "" : ", from an unverified user 403 (the page says to verify)"}; a save changes only the user's own address`);

  // 9. A form subscriber who then signs up with the same address is one subscriber, and the Account page shows that consent.
  const joined = addr("joined");
  seedSubscriber(h, joined, "confirmed");
  await invite(joined);
  await signedUp(joined, { tick: true });
  await Bun.sleep(500);
  check(subscriberCounts(h, joined).subscribers === 1 && consent(joined)[0]!.state === "confirmed" && !(await confirmations(joined)).length, `a form subscriber signing up ticked left ${rowsOf(joined)} or mailed`);
  check(/checked/.test(box(await account(await prove(joined)))), "the Account page does not show the form subscriber's consent");
  console.log("gate: account consent: a form subscriber who signs up with the same address is one subscriber, and the Account page shows the consent ticked");

  // 10. Deleting the account still removes the subscriber, with the consent made on the Account page.
  const leaver = addr("leaver");
  await invite(leaver);
  const leaverCookie = await h.makeUser(leaver, { password: GATE_PW, base: b, requireSignIn: true });
  check((await save({ [`list-${LIST.name}`]: "on" }, { cookie: leaverCookie })).status === 200 && consent(leaver)[0]?.state === "confirmed", "the leaver's tick did not confirm");
  const gone = config.accountDeletion
    ? await h.authPost("/api/auth/delete-user", { password: GATE_PW }, b, leaverCookie)
    : await h.request("/api/auth/admin/remove-user", { body: { userId: h.idOf(leaver) }, cookie: boss, base: b });
  check(gone.ok && !h.hasUser(leaver) && subscriberCounts(h, leaver).subscribers === 0 && subscriberCounts(h, leaver).consents === 0, `${config.accountDeletion ? "self-service deletion" : "admin removal"} after an Account page tick -> ${gone.status}, left ${rowsOf(leaver)}`);
  console.log(`gate: account consent: ${config.accountDeletion ? "self-service deletion" : "admin removal"} removes the subscriber whose consent was made on the Account page`);
}
