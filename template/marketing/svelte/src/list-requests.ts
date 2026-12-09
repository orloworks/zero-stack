import { env } from "void/env";
import { CHECK_INBOX, findList, LISTS, parseJoin, requestAgain, requestJoin } from "./consent";
import { afterResponse } from "./lib/after-response";
import { turnstileSecret, turnstileVerifyUrl } from "./turnstile-guard";
import { verifyTurnstile } from "./turnstile-verify";
import type { ListDecl } from "./lib/consent-core";

// LISTS is `as const`: read as any number of lists, so an emptied list still type-checks.
const lists: readonly ListDecl[] = LISTS;

// The two requests that mail a confirmation, each shared by its page action and its /api/lists route, so both follow the same consent rules.
type Ctx = { req: { url: string }; executionCtx: { waitUntil(p: Promise<unknown>): void } };
export type ListAnswer = { ok: boolean; message: string };

// Subscribe: the Turnstile token first (the widget's form field, or a header from a script), then "Check your inbox to confirm" at once for every address, new,
// pending, confirmed or unsubscribed: the claim and the mail happen after the response, so neither the answer nor its timing says who subscribes.
// `from` is the request's Origin, already checked: the app's own, or one of FORM_ORIGINS (the form on another site). The token must have been solved on that
// origin's hostname, and the consent row records which site asked.
export async function subscribeRequest(c: Ctx, f: Record<string, string>, from: string, captcha?: string): Promise<ListAnswer> {
  const token = captcha ?? f["cf-turnstile-response"] ?? "";
  const verifyUrl = turnstileVerifyUrl(env.TURNSTILE_VERIFY_URL, env.TURNSTILE_SECRET_KEY);
  if (!(await verifyTurnstile(token, turnstileSecret(env.TURNSTILE_SECRET_KEY, env.BETTER_AUTH_URL), [new URL(from).hostname], fetch, verifyUrl)))
    return { ok: false, message: "The verification check failed. Reload the page and try again." };
  const join = parseJoin(f.email, f.list ?? lists[0]?.name);
  if (join === "bad-email") return { ok: false, message: "Enter a valid email address." };
  if (join === "bad-list") return { ok: false, message: "That list doesn't exist." };
  const own = new URL(c.req.url).origin;
  const ask = from === own ? { origin: own, page: "/subscribe" } : { origin: own, page: from, source: "site" as const };
  afterResponse(c, requestJoin(join.email, join.list.name, ask), "subscribe confirmation mail");
  return { ok: true, message: CHECK_INBOX };
}

// Subscribe again, from the unsubscribe page: mails a confirmation and confirms nothing by itself. The token only says whose address to mail; the answer is the same
// for a known and an unknown token, because the lookup and the mail happen after the response.
export function resubscribeRequest(c: Ctx, f: Record<string, string>): ListAnswer {
  if (!findList(f.list)) return { ok: false, message: "That list doesn't exist." };
  afterResponse(c, requestAgain(f.token, f.list, { origin: new URL(c.req.url).origin, page: "/unsubscribe" }), "resubscribe confirmation mail");
  return { ok: true, message: CHECK_INBOX };
}
