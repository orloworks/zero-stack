import { defineHandler, defineHead, type InferProps } from "void";
import { PAGE_SIZE, requireAdmin, requireSameOrigin } from "../../src/admin";
import { addSubscriber, findList, LISTS, listSubscribers, unsubscribeByAdmin } from "../../src/consent";
import { type Outcome, stateOf } from "../../src/lib/admin-action";
import { pageOutcome } from "../../src/lib/auth-form";
import { consentState, type ListDecl } from "../../src/lib/consent-core";
import { fields } from "../../src/lib/fields";

export type Props = InferProps<typeof loader>;

// LISTS is `as const`: read as any number of lists, so an emptied list still type-checks.
const lists: readonly ListDecl[] = LISTS;

// "add" for the Add form, "unsubscribe" for the Unsubscribe form. The message is the server's, shown as it said it (D6).
const outcome = pageOutcome<Outcome>();

export const loader = defineHandler(async (c) => {
  requireAdmin(c);
  const q = (c.req.query("q") ?? "").trim().slice(0, 254);
  const list = findList(c.req.query("list"))?.name ?? "";
  const state = consentState(c.req.query("state")) ?? "";
  const page = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
  const base = { q, list, state, page, pageSize: PAGE_SIZE, lists: lists.map(({ name, label }) => ({ name, label })), outcome: outcome.get(c) };
  try {
    return { ...base, ...(await listSubscribers({ q, list, state, page })), loadError: false };
  } catch (e) {
    console.error("admin subscribers load failed", e);
    return { ...base, rows: [], total: 0, loadError: true };
  }
});

// Every action refuses a POST with no Origin (or a foreign one) before anything runs: Void's own check lets a request with no Origin, Sec-Fetch-Site or Referer through.
export const actions = {
  // One address and one list: the ordinary confirmation mail. The consent row and its audit entry are written in one batch.
  add: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const f = await fields(c);
    try {
      const out = await addSubscriber(me, f.email, f.list, new URL(c.req.url).origin);
      outcome.set(c, { key: "add", state: stateOf(out, "Couldn't add the address."), message: out.ok ? out.message : "" });
    } catch (e) {
      console.error("admin add subscriber failed", e);
      outcome.set(c, { key: "add", state: { status: "error", message: "Couldn't request the confirmation mail. Try again." } });
    }
  }),
  // One list, or every list (scope "all"). Takes effect at once; the change and its audit entry are one batch.
  unsubscribe: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const f = await fields(c);
    try {
      const out = await unsubscribeByAdmin(me, f.email, f.scope);
      outcome.set(c, { key: "unsubscribe", state: stateOf(out, "Couldn't unsubscribe the address."), message: out.ok ? out.message : "" });
    } catch (e) {
      console.error("admin unsubscribe failed", e);
      outcome.set(c, { key: "unsubscribe", state: { status: "error", message: "Couldn't unsubscribe the address. Try again." } });
    }
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: Subscribers" }));
