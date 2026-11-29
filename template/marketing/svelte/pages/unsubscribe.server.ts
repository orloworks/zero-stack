import { defineHandler, defineHead, type InferProps } from "void";
import { requireSameOrigin } from "../src/admin";
import { findList, unsubscribe } from "../src/consent";
import { pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";
import { resubscribeRequest } from "../src/list-requests";

export type Props = InferProps<typeof loader>;

// What the last press did. The forms post the token and the list back, since an action's address has none.
const outcome = pageOutcome<{ token: string; list: string; done: "list" | "all"; again?: string; error?: string }>();

// No database read at all: opening the link (or a mail scanner doing it) changes nothing, and the page looks the same for any token.
export const loader = defineHandler((c) => {
  const pressed = outcome.get(c);
  const list = findList(pressed ? pressed.list : c.req.query("list"));
  return { token: pressed?.token ?? c.req.query("token") ?? "", list: list?.name ?? "", label: list?.label ?? "", done: pressed?.done ?? "", again: pressed?.again ?? "", error: pressed?.error ?? "" };
});

// Both need no sign-in. The one-click route (POST /api/lists/unsubscribe) stays for mail apps; this is the page's own button.
// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  leave: defineHandler(async (c) => {
    requireSameOrigin(c);
    const f = await fields(c);
    const list = f.list ?? "";
    // No list means every list, as for the one-click route.
    const done = f.scope === "all" || !list ? "all" : "list";
    await unsubscribe(f.token, done === "all" ? "all" : { list }, "link");
    outcome.set(c, { token: f.token ?? "", list, done });
  }),
  // Mails a confirmation and confirms nothing by itself (src/list-requests.ts).
  again: defineHandler(async (c) => {
    requireSameOrigin(c);
    const f = await fields(c);
    const out = resubscribeRequest(c, f);
    outcome.set(c, { token: f.token ?? "", list: f.list ?? "", done: f.scope === "all" ? "all" : "list", ...(out.ok ? { again: out.message } : { error: out.message }) });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Unsubscribe" }));
