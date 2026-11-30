// Module 3b (#144): the svelte auth, Account, admin, invite and marketing forms with JavaScript off. Each form is read from its page's HTML (its action and field names), then
// posted as a browser would without a script: form-encoded, with an Origin header. The answer must carry no submitted field in its URL or redirect, the change must
// happen (or the page must show the expected error), and the same POST from another origin must be refused with 403 and change nothing.
import { cookieOf } from "../harness";
import { type Ctx, GATE_PW } from "../shared";
import { seedSubscriber } from "./marketing";

const FOREIGN = { foreign: "https://evil.example" } as const;
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX"; // what Cloudflare's always-pass test secret accepts

export async function formsChecks(ctx: Ctx, { port }: { port: number }): Promise<void> {
  const { config, h } = ctx;
  if (!config.auth || config.framework !== "svelte") return;
  const base = `http://localhost:${port}`;
  const check = (ok: unknown, what: string) => { if (!ok) throw new Error(`forms: ${what}`); };
  const html = async (path: string, cookie?: string) => {
    const r = await h.request(path, { base, cookie, origin: "none" });
    check(r.status === 200, `GET ${path} -> ${r.status}`);
    const text = await r.text();
    check(/<title>[^<]+ \| [^<]+<\/title>/.test(text), `GET ${path} has no page title with the app's name`); // the page's head() and void.config.ts's titleTemplate
    return text;
  };
  // The form on `path` whose action (or a submit button's formaction) is `?name`, as its page renders it: the action URL, and every field name the post below
  // uses must be one of the page's own.
  const formOf = async (path: string, name: string, fields: string[], cookie?: string) => {
    const page = await html(path, cookie);
    const action = [...page.matchAll(/(?:<form method="post" action|formaction)="([^"]+)"/g)].map((m) => m[1]!).find((a) => a.endsWith(`?${name}`));
    check(action, `${path} has no <form method="post"> for its ${name} action`);
    for (const f of fields) check(page.includes(`name="${f}"`), `${path} has no field named ${f}`);
    return action!;
  };
  // A JavaScript-off submit: urlencoded, no redirect followed. The answer's URL and Location may not carry any field that was sent.
  const post = async (action: string, fields: Record<string, string>, o: { cookie?: string; origin?: "same" | "none" | typeof FOREIGN; echo?: string } = {}) => {
    const res = await fetch(base + action, {
      method: "POST",
      redirect: "manual",
      // "none": no Origin, no Sec-Fetch-Site and no Referer, as a script or an old client sends (fetch here adds none of them).
      headers: { "content-type": "application/x-www-form-urlencoded", ...(o.origin !== "none" && { origin: o.origin === FOREIGN ? FOREIGN.foreign : base }), ...(o.cookie && { cookie: o.cookie }) },
      body: new URLSearchParams(fields),
    });
    for (const url of [res.url, res.headers.get("location")].filter((u): u is string => !!u)) {
      const u = new URL(url, base);
      for (const [k, v] of Object.entries(fields)) if (k !== o.echo) check(!u.searchParams.has(k) && !(v && decodeURIComponent(u.search).includes(v)), `${action}: the field ${k} is in ${url}`);
    }
    return { res, text: await res.text(), cookie: cookieOf(res) };
  };
  // A cross-origin POST is refused with 403 by Void. One with no Origin at all passes Void's check, so each action refuses it itself (requireSameOrigin, 403).
  // `bare` "page": an auth form, where Better Auth's origin check refuses it (MISSING_OR_NULL_ORIGIN) and the page shows the error. Callers check nothing changed.
  // "accepted": Better Auth takes this endpoint's call with no Origin (the caller checks what it did instead).
  const refused = async (action: string, fields: Record<string, string>, cookie?: string, bare: "403" | "page" | "accepted" = "403") => {
    const r = await post(action, fields, { cookie, origin: FOREIGN });
    check(r.res.status === 403 && !r.cookie, `a cross-origin POST to ${action} -> ${r.res.status}${r.cookie ? " with a cookie" : ""}, expected 403`);
    if (bare === "accepted") return;
    const n = await post(action, fields, { cookie, origin: "none" });
    const ok = bare === "403" ? n.res.status === 403 : n.res.status === 200 && n.text.includes('role="alert"');
    check(ok && !n.cookie, `a POST with no Origin to ${action} -> ${n.res.status}${n.cookie ? " with a cookie" : ""}, expected ${bare === "403" ? "403" : "the page's refusal"}`);
  };
  const captcha: Record<string, string> = config.turnstile ? { "cf-turnstile-response": DUMMY_TOKEN } : {};
  const sessionUser = async (cookie: string) => ((await fetch(`${base}/api/auth/get-session`, { headers: { cookie } }).then((r) => r.json())) as { user?: { email?: string } } | null)?.user?.email;
  const ts = Date.now();

  // ---- auth: sign-up, sign-in, forgot and reset password ----
  // With --admin alone the scaffold's ADMIN_EMAILS (@example.com) lists the address, and a listed sign-up gets no session (#153): use an unlisted one.
  const domain = config.admin && !config.inviteOnly ? "unlisted.test" : "example.com";
  const upFields = ["name", "email", ...(config.inviteOnly ? [] : ["password"])];
  const signUp = await formOf("/sign-up", "signUp", upFields);
  const fresh = `form-up-${ts}@${domain}`;
  const upBody: Record<string, string> = { name: "Form", email: fresh, ...(config.inviteOnly ? {} : { password: GATE_PW }), ...captcha };
  await refused(signUp, upBody, undefined, "page");
  check(!h.hasUser(fresh), "a cross-origin sign-up made a user");
  if (config.turnstile) {
    const r = await post(signUp, { ...upBody, "cf-turnstile-response": "" });
    check(r.res.status === 200 && r.text.includes("Missing CAPTCHA response") && !r.cookie && !h.hasUser(fresh), "a sign-up with no Turnstile token was not refused on the page");
  }
  const up = await post(signUp, upBody);
  if (config.inviteOnly) check(up.res.status === 200 && up.text.includes("Check your inbox to finish signing up.") && !up.cookie && h.hasUser(fresh), `invite-only sign-up -> ${up.res.status}, no notice, a cookie, or no user`);
  else check(up.res.status === 303 && up.res.headers.get("location") === "/" && (await sessionUser(up.cookie)) === fresh, `sign-up -> ${up.res.status} ${up.res.headers.get("location")}, or no session for the new user`);

  const signIn = await formOf("/sign-in", "signIn", ["email", "password"]);
  const member = `form-in-${ts}@${domain}`;
  await h.makeUser(member, { password: GATE_PW, base, requireSignIn: true });
  const wrong = await post(signIn, { email: member, password: "not-the-password", ...captcha });
  check(wrong.res.status === 200 && wrong.text.includes('role="alert"') && !wrong.cookie, `a wrong-password sign-in -> ${wrong.res.status}, no alert, or a cookie`);
  await refused(signIn, { email: member, password: GATE_PW, ...captcha }, undefined, "page");
  const inn = await post(signIn, { email: member, password: GATE_PW, ...captcha });
  check(inn.res.status === 303 && inn.res.headers.get("location") === "/" && (await sessionUser(inn.cookie)) === member, `sign-in -> ${inn.res.status} ${inn.res.headers.get("location")}, or no session`);
  // #139: SignInForm on another page (the gate's fixture, next="/somewhere"): a refusal re-renders that page, a sign-in goes to a same-origin next, anything else to /.
  const elsewhere = await formOf("/gate-sign-in", "signIn", ["email", "password", "next"]);
  check(elsewhere === "/gate-sign-in?signIn" && (await html("/gate-sign-in")).includes('name="next" value="/somewhere"'), `/gate-sign-in's form posts to ${elsewhere} or lacks its next field`);
  const there = await post(elsewhere, { email: member, password: "not-the-password", next: "/somewhere", ...captcha }, { echo: "next" });
  check(there.res.status === 200 && there.text.includes("Gate sign-in page") && there.text.includes('role="alert"') && !there.cookie, `a wrong password on /gate-sign-in -> ${there.res.status}, not that page with the error, or a cookie`);
  if (config.turnstile) {
    const r = await post(elsewhere, { email: member, password: GATE_PW, next: "/somewhere", "cf-turnstile-response": "" }, { echo: "next" });
    check(r.res.status === 200 && r.text.includes("Missing CAPTCHA response") && !r.cookie, "a sign-in on /gate-sign-in with no Turnstile token was not refused on the page");
  }
  for (const [next, want] of [["/somewhere", "/somewhere"], ["https://evil.example", "/"], ["//evil.example", "/"], ["/\\evil.example", "/"], ["/a/..//evil.example", "/"]]) {
    const r = await post(elsewhere, { email: member, password: GATE_PW, next, ...captcha }, { echo: "next" });
    check(r.res.status === 303 && r.res.headers.get("location") === want && (await sessionUser(r.cookie)) === member, `a sign-in on /gate-sign-in with next=${next} -> ${r.res.status} ${r.res.headers.get("location")}, expected ${want} signed in`);
  }
  console.log("gate: forms: SignInForm on another page posts to that page's signIn; a refusal re-renders it, a sign-in goes to next=/somewhere; next=https://evil.example, //evil.example, /\\evil.example and /a/..//evil.example go to /");
  let cookie = inn.cookie;
  let password = GATE_PW;
  console.log(`gate: forms: sign-up and sign-in post to their actions with JavaScript off (${config.inviteOnly ? "an invited sign-up shows the inbox notice" : "success is a 303 to / with the session cookie"}); a wrong password shows the error; no field in any URL; cross-origin 403`);

  if (config.email) {
    const forgot = await formOf("/forgot-password", "requestReset", ["email"]);
    await refused(forgot, { email: member, ...captcha }, undefined, "accepted");
    // Better Auth's request-password-reset checks no Origin on a cookie-less call: one with none gets the neutral answer (an unknown address, so no mail).
    const bareForgot = await post(forgot, { email: `form-nobody-${ts}@example.com`, ...captcha }, { origin: "none" });
    check(bareForgot.res.status === 200 && bareForgot.text.includes("If an account exists for that email"), `a reset request with no Origin -> ${bareForgot.res.status}, expected Better Auth's neutral answer`);
    check(!(await h.mailUrl("Reset your password", member, base)), "a cross-origin reset request mailed a link");
    const asked = await post(forgot, { email: member, ...captcha });
    check(asked.res.status === 200 && asked.text.includes("If an account exists for that email"), `forgot-password -> ${asked.res.status} without the neutral answer`);
    const [link] = await h.waitMails("Reset your password", member, 1, base);
    check(link, "no reset mail after the forgot-password form");
    const token = await h.resetToken(link!, "reset", base);
    const resetPath = `/reset-password?token=${token}`;
    const page = await html(resetPath);
    check(page.includes(`name="token" value="${token}"`), "the reset page does not carry the token as a field");
    const reset = await formOf(resetPath, "resetPassword", ["token", "newPassword"]);
    check(!reset.includes(token), "the reset form's action carries the token");
    const next = "gate-form-password-2";
    await refused(reset, { token, newPassword: next }, undefined, "accepted");
    // The same for reset-password: with no Origin the token is judged (an unknown one here, so nothing changes).
    const bareReset = await post(reset, { token: "no-such-token", newPassword: next }, { origin: "none" });
    check(bareReset.res.status === 200 && bareReset.text.includes("This reset link has expired or was already used."), `a reset with no Origin -> ${bareReset.res.status}, expected the expired-link state`);
    const done = await post(reset, { token, newPassword: next });
    check(done.res.status === 303 && done.res.headers.get("location") === "/sign-in?reset=1", `reset-password -> ${done.res.status} ${done.res.headers.get("location")}`);
    const again = await post(reset, { token, newPassword: "gate-form-password-3" });
    check(again.res.status === 200 && again.text.includes("This reset link has expired or was already used."), "a used reset token did not show the expired state");
    check((await h.authPost("/api/auth/sign-in/email", { email: member, password: next }, base)).ok, "the reset password does not sign in");
    password = next;
    cookie = cookieOf(await h.authPost("/api/auth/sign-in/email", { email: member, password }, base)); // the reset ended every session
    console.log("gate: forms: forgot and reset password post to their actions with JavaScript off; the token is a field, never in the action; a used token shows the expired state; cross-origin 403");
  }

  // ---- Account: change password and delete account ----
  const change = await formOf("/settings", "changePassword", ["currentPassword", "newPassword"], cookie);
  const newer = "gate-form-password-4";
  await refused(change, { currentPassword: password, newPassword: newer }, cookie, "page");
  const bad = await post(change, { currentPassword: "not-the-password", newPassword: newer }, { cookie });
  check(bad.res.status === 200 && bad.text.includes("Current password is incorrect."), `a wrong current password -> ${bad.res.status} without its message`);
  check((await h.authPost("/api/auth/sign-in/email", { email: member, password }, base)).ok, "a refused change (cross-origin or wrong password) changed the password");
  const changed = await post(change, { currentPassword: password, newPassword: newer }, { cookie });
  check(changed.res.status === 200 && changed.text.includes("Password updated.") && (await sessionUser(changed.cookie)) === member, `change-password -> ${changed.res.status}, no confirmation, or no new session cookie`);
  check((await h.authPost("/api/auth/sign-in/email", { email: member, password: newer }, base)).ok, "the changed password does not sign in");
  cookie = changed.cookie;
  if (config.accountDeletion) {
    const del = await formOf("/settings", "deleteAccount", ["password"], cookie);
    await refused(del, { password: newer }, cookie, "page");
    const no = await post(del, { password: "not-the-password" }, { cookie });
    check(no.res.status === 200 && no.text.includes("Incorrect password.") && h.hasUser(member), `a wrong deletion password -> ${no.res.status}, no message, or the account is gone`);
    const gone = await post(del, { password: newer }, { cookie });
    check(gone.res.status === 200 && gone.text.includes("Account deleted") && !h.hasUser(member) && !(await sessionUser(cookie)), `delete account -> ${gone.res.status}, no confirmation, or the account or session remains`);
  }
  console.log(`gate: forms: change password${config.accountDeletion ? " and delete account" : ""} post to their actions with JavaScript off; a wrong password shows its message and changes nothing; cross-origin 403`);

  // ---- admin and invites: every action on the admin pages ----
  if (config.admin) {
    const rows = (table: string, sql: string, ...args: string[]) => JSON.stringify(h.withDb(table, (d) => d.query(sql).all(...args), { readonly: true }));
    const audits = (verb: string) => Number(JSON.parse(rows("audit_entry", "SELECT COUNT(*) AS n FROM audit_entry WHERE verb = ?", verb))[0].n);
    // The scaffold's ADMIN_EMAILS is @example.com; the other two are outside it (invited first in an invite-only app).
    const boss = await h.makeUser(`form-admin-${ts}@example.com`, { password: GATE_PW, base, requireSignIn: true });
    const [plain, victim] = [`form-plain-${ts}@forms.test`, `form-victim-${ts}@forms.test`];
    if (config.inviteOnly)
      for (const a of [plain, victim]) check((await h.request("/api/admin/invites", { base, body: { kind: "email", value: a }, cookie: boss })).status === 200, `inviting ${a}`);
    const plainCookie = await h.makeUser(plain, { password: GATE_PW, base, requireSignIn: true });
    await h.makeUser(victim, { password: GATE_PW, base, requireSignIn: true });
    const victimId = h.idOf(victim);
    // A non-admin's post is a 404 and a cross-origin one is refused, both changing nothing; the admin's lands (`state` changes, or `landed` holds) with one
    // audit entry. Void ignores the session cookie on a cross-origin POST, so the admin middleware answers its 404 before the action's own 403 can.
    // `echo`: the one field whose value the answer may carry (the delete's typed email, which the Users page then names as deleted).
    const adminAction = async (path: string, name: string, fields: Record<string, string>, verb: string, state: () => string, landed?: (r: Awaited<ReturnType<typeof post>>) => boolean, echo?: string) => {
      const action = await formOf(path, name, Object.keys(fields), boss);
      const before = state(), n = audits(verb);
      const no = await post(action, fields, { cookie: plainCookie, echo });
      check(no.res.status === 404, `a non-admin POST to ${action} -> ${no.res.status}, expected 404`);
      const evil = await post(action, fields, { cookie: boss, origin: FOREIGN, echo });
      check([403, 404].includes(evil.res.status) && !evil.cookie, `a cross-origin POST to ${action} -> ${evil.res.status}, expected 403 or 404`);
      const bare = await post(action, fields, { cookie: boss, origin: "none", echo });
      check(bare.res.status === 403 && !bare.cookie, `a POST with no Origin to ${action} -> ${bare.res.status}, expected 403`);
      check(state() === before && audits(verb) === n, `a refused POST to ${action} changed something`);
      const ok = await post(action, fields, { cookie: boss, echo });
      check([200, 303].includes(ok.res.status) && audits(verb) === n + 1 && (landed ? landed(ok) : state() !== before), `${action} -> ${ok.res.status}, ${audits(verb) - n} audit entries, or no change`);
      return ok;
    };
    const saved = (r: { text: string }) => r.text.includes("Saved. Applies on the user&#39;s next page load.") || r.text.includes("Saved. Applies on the user's next page load.");
    const F = "example-feature";
    const globalState = () => rows("feature_switch", "SELECT state FROM feature_switch WHERE feature = ?", F);
    check(saved(await adminAction("/admin/features", "save", { feature: F, state: "kill" }, "set-feature", globalState)), "the Features page did not say Saved");
    await post("/admin/features?save", { feature: F, state: "off" }, { cookie: boss }); // back to the default, for the checks after this one
    const textSetting = () => rows("setting", "SELECT value FROM setting WHERE key = ?", "example-text");
    check(saved(await adminAction("/admin/settings", "save", { key: "example-text", value: `gate-form-${ts}` }, "set-setting", textSetting)), "the Settings page did not say Saved");
    await adminAction("/admin/settings", "reset", { key: "example-text" }, "reset-setting", textSetting);

    const user = `/admin/users/${victimId}`;
    const sessions = () => rows("session", "SELECT id FROM session WHERE userId = ? ORDER BY id", victimId);
    await adminAction(user, "override", { feature: F, state: "on" }, "set-override", () => rows("feature_override", "SELECT state FROM feature_override WHERE user_id = ?", victimId));
    await adminAction(user, "sendLink", {}, "send-link", () => "", (r) => r.text.includes(`link requested for ${victim}`));
    await h.authPost("/api/auth/sign-in/email", { email: victim, password: GATE_PW }, base); // a second session, so one is left for Revoke all
    const [first] = JSON.parse(sessions()) as { id: string }[];
    await adminAction(user, "revokeSession", { sessionId: first!.id }, "revoke-session", sessions);
    await adminAction(user, "revokeSessions", {}, "revoke-sessions", sessions, () => sessions() === "[]");
    const banned = () => rows("user", "SELECT banned FROM user WHERE id = ?", victimId);
    await adminAction(user, "ban", { reason: "gate form" }, "ban", banned);
    await adminAction(user, "unban", {}, "unban", banned);
    // Delete works with JavaScript off: the button is enabled in the server's HTML and the action checks the typed email (a wrong or missing one changes nothing).
    const deleteButton = /<button type="submit"[^>]*>\s*Delete user permanently/.exec((await html(user, boss)))?.[0] ?? "";
    check(deleteButton && !/\sdisabled/.test(deleteButton), `the server-rendered Delete button is missing or disabled: ${deleteButton}`);
    const deletes = audits("delete-user");
    for (const confirm of [undefined, "", `not-${victim}`]) {
      const no = await post(`${user}?remove`, confirm === undefined ? {} : { confirm }, { cookie: boss });
      check(no.res.status === 200 && no.text.includes("Type the email to confirm.") && h.hasUser(victim) && audits("delete-user") === deletes, `a delete with confirm=${confirm} -> ${no.res.status}, no message, or the user is gone`);
    }
    await adminAction(user, "remove", { confirm: ` ${victim.toUpperCase()} ` }, "delete-user", () => String(h.hasUser(victim)), (r) => r.res.status === 303 && !!r.res.headers.get("location")?.startsWith("/admin?deleted=") && !h.hasUser(victim), "confirm");

    if (config.inviteOnly) {
      const invitee = `form-invitee-${ts}@forms.test`;
      const invite = () => rows("invite", "SELECT id FROM invite WHERE entry = ?", invitee);
      await adminAction("/admin/invites", "add", { kind: "email", value: invitee }, "invite", invite);
      const id = (JSON.parse(invite()) as { id: string }[])[0]!.id;
      await adminAction("/admin/invites", "send", { id }, "send-invite", () => "", (r) => r.text.includes(`Invite email requested for ${invitee}`));
      await adminAction("/admin/invites", "revoke", { id }, "revoke-invite", invite);
      // The admin checks start from an empty Invites page; revoking leaves the two accounts as they are.
      for (const a of [plain, victim]) {
        const [row] = JSON.parse(rows("invite", "SELECT id FROM invite WHERE entry = ?", a)) as { id: string }[];
        check(row && (await post("/admin/invites?revoke", { id: row.id }, { cookie: boss })).res.status === 200, `revoking the invite for ${a}`);
      }
      check(rows("invite", "SELECT id FROM invite") === "[]", "invites are left after the forms check");
    }
    if (config.marketing) {
      // The Subscribers page's Add (a pending row and one confirmation mail) and Unsubscribe, each with its audit entry.
      const asked = `form-asked-${ts}@forms.test`;
      const subState = () => rows("consent", "SELECT c.list, c.state FROM consent c JOIN subscriber s ON s.id = c.subscriber_id WHERE s.email = ?", asked);
      await adminAction("/admin/subscribers", "add", { email: asked, list: "newsletter" }, "add-subscriber", subState);
      check(subState() === '[{"list":"newsletter","state":"pending"}]', `the Subscribers add left ${subState()}`);
      await adminAction("/admin/subscribers", "unsubscribe", { email: asked, scope: "all" }, "unsubscribe", subState);
      check(subState() === '[{"list":"newsletter","state":"unsubscribed"}]', `the Subscribers unsubscribe left ${subState()}`);
    }
    console.log(`gate: forms: every admin action${config.inviteOnly ? " and invite action" : ""}${config.marketing ? " and subscriber action" : ""} posts to its page with JavaScript off and lands with one audit entry; a non-admin gets 404 and a cross-origin post is refused (403, or the admin middleware's 404), both changing nothing`);
  }

  // ---- marketing: subscribe, confirm, unsubscribe ----
  if (!config.marketing) return;
  const consent = (email: string) => h.withDb("consent", (d) => d.query("SELECT c.list, c.state FROM consent c JOIN subscriber s ON s.id = c.subscriber_id WHERE s.email = ? ORDER BY c.list").all(email) as { list: string; state: string }[], { readonly: true });
  const reader = `form-sub-${ts}@example.com`;
  const subscribe = await formOf("/subscribe", "subscribe", ["email"]);
  await refused(subscribe, { email: reader, "cf-turnstile-response": DUMMY_TOKEN });
  const noCheck = await post(subscribe, { email: reader });
  check(noCheck.res.status === 200 && noCheck.text.includes("The verification check failed.") && !consent(reader).length, "a subscribe with no Turnstile token was not refused on the page");
  const joined = await post(subscribe, { email: reader, "cf-turnstile-response": DUMMY_TOKEN });
  check(joined.res.status === 200 && joined.text.includes("Check your inbox to confirm"), `subscribe -> ${joined.res.status} without the answer`);
  const [link] = await h.waitMails("Confirm your subscription", reader, 1, base, "/confirm");
  check(link && consent(reader)[0]?.state === "pending", "subscribe mailed no confirmation, or the row is not pending");
  const confirmPath = link!.pathname + link!.search;
  const token = link!.searchParams.get("token")!;
  const confirm = await formOf(confirmPath, "confirm", ["token"]);
  check(!confirm.includes(token), "the confirm form's action carries the token");
  await refused(confirm, { token });
  check(consent(reader)[0]?.state === "pending", "a cross-origin Confirm press confirmed");
  const pressed = await post(confirm, { token });
  check(pressed.res.status === 200 && pressed.text.includes("You are subscribed to") && consent(reader)[0]?.state === "confirmed", `the Confirm press -> ${pressed.res.status}, or it did not confirm`);

  const leaver = `form-leave-${ts}@example.com`;
  const leaveToken = seedSubscriber(h, leaver, "confirmed", ["newsletter", "second"]);
  const unsubPath = `/unsubscribe?token=${leaveToken}&list=newsletter`;
  const leave = await formOf(unsubPath, "leave", ["token", "list", "scope"]);
  check(!leave.includes(leaveToken), "the unsubscribe form's action carries the token");
  await refused(leave, { token: leaveToken, list: "newsletter", scope: "list" });
  check(consent(leaver).every((c) => c.state === "confirmed"), "a cross-origin unsubscribe changed a row");
  const left = await post(leave, { token: leaveToken, list: "newsletter", scope: "list" });
  check(left.res.status === 200 && left.text.includes("You are unsubscribed from Newsletter") && consent(leaver).map((c) => `${c.list}:${c.state}`).join() === "newsletter:unsubscribed,second:confirmed", `unsubscribe from this list -> ${left.res.status}, ${JSON.stringify(consent(leaver))}`);
  const ask = /<form method="post" action="([^"]+\?again)"/.exec(left.text)?.[1];
  check(ask, "the unsubscribed page has no Subscribe again form");
  await refused(ask!, { token: leaveToken, list: "newsletter", scope: "list" });
  const back = await post(ask!, { token: leaveToken, list: "newsletter", scope: "list" });
  check(back.res.status === 200 && back.text.includes("Check your inbox to confirm"), `subscribe again -> ${back.res.status} without the answer`);
  check((await h.waitMails("Confirm your subscription", leaver, 1, base, "/confirm")).length === 1 && consent(leaver)[0]?.state === "pending", `subscribe again mailed no confirmation, or confirmed by itself (${JSON.stringify(consent(leaver))})`);
  console.log("gate: forms: subscribe, confirm, unsubscribe and subscribe again post to their actions with JavaScript off; tokens stay out of the action URLs; a missing Turnstile token is refused on the page; cross-origin 403 changes nothing");
}
