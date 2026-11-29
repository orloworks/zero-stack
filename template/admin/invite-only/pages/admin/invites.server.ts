import { defineHandler, defineHead, type InferProps } from "void";
import { env } from "void/env";
import { requireAdmin, requireSameOrigin } from "../../src/admin";
import { type Outcome, stateOf } from "../../src/lib/admin-action";
import { pageOutcome } from "../../src/lib/auth-form";
import { fields } from "../../src/lib/fields";
import { addInvite, listInvites, revokeInvite, secretEntries, sendInvite } from "../../src/invites";

export type Props = InferProps<typeof loader>;

// "add" for the Invite form, "row" for a row's Send invite and Revoke. The message and notes are the server's, shown as it said them (D6).
const outcome = pageOutcome<Outcome>();

export const loader = defineHandler(async (c) => {
  requireAdmin(c);
  // "[Invite them]" on a no-match search opens this page with the address filled in (D7).
  const prefill = (c.req.query("email") ?? "").trim().slice(0, 254);
  const secret = secretEntries(env.SIGNUP_ALLOWLIST);
  try {
    return { prefill, secret, invites: await listInvites(), loadError: false, outcome: outcome.get(c) };
  } catch (e) {
    console.error("admin invites load failed", e);
    return { prefill, secret, invites: [], loadError: true, outcome: outcome.get(c) };
  }
});

// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  // An exact email or a whole domain. The invite and its audit entry are written in one batch, so it is never unaudited.
  add: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const f = await fields(c);
    const out = f.kind === "email" || f.kind === "domain" ? await addInvite(me, f.kind, f.value ?? "") : { ok: false as const, message: "Choose an exact email or a whole domain, and enter it." };
    outcome.set(c, { key: "add", state: stateOf(out, "Couldn't add the invite."), message: out.ok ? out.message : "" });
  }),
  // Mails an exact-email invitee the sign-up link. It says "requested", never "sent": the mail provider can still fail after we hand it the message.
  send: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const id = (await fields(c)).id ?? "";
    try {
      const out = await sendInvite(me, id, `${new URL(c.req.url).origin}/sign-up`);
      outcome.set(c, { key: "row", state: stateOf(out, "Couldn't request the invite email."), message: out.ok ? out.message : "" });
    } catch (e) {
      console.error("invite email failed", e);
      outcome.set(c, { key: "row", state: { status: "error", message: "Couldn't request the invite email. Try again." } });
    }
  }),
  // Existing accounts are never touched; the notes say whether the secret still invites the address.
  revoke: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const out = await revokeInvite(me, (await fields(c)).id ?? "");
    outcome.set(c, { key: "row", state: stateOf(out, "Couldn't remove the invite."), ...(out.ok && { message: out.message, notes: out.notes }) });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: Invites" }));
