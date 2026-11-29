import type { CloudContext } from "void";
import { getAuth } from "void/auth";

// What a page's action tells its loader. Void runs the loader again on the same request after the action, so the page shows the outcome with or without JavaScript.
export function pageOutcome<T>() {
  const outcomes = new WeakMap<Request, T>();
  return {
    set: (c: CloudContext, outcome: T): void => void outcomes.set(c.req.raw, outcome),
    get: (c: CloudContext): T | null => outcomes.get(c.req.raw) ?? null,
  };
}

export type AuthError = { code: string; message: string };
// `token` is the new session's, when the call signed the browser in.
export type AuthResult = { ok: true; token: string | null } | ({ ok: false } & AuthError);
type AuthBody = Record<string, string | boolean>;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

// A Better Auth endpoint, called as the browser client would call it: through auth.handler, with the request's own headers and a JSON body. auth.api.* would skip the
// router's rate limit, origin check and the captcha plugin (onRequest steps, not hooks); this way every hook, plugin and limit runs as it does for /api/auth.
// `captcha` is the Turnstile widget's token (its form field), sent as the x-captcha-response header the captcha plugin reads. Better Auth's cookies go out with the page.
export async function authCall(c: CloudContext, path: string, body: AuthBody, captcha?: string): Promise<AuthResult> {
  const headers = new Headers(c.req.raw.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  headers.delete("x-captcha-response");
  if (captcha) headers.set("x-captcha-response", captcha);
  const res = await getAuth(c).handler(new Request(new URL(`/api/auth${path}`, c.req.url), { method: "POST", headers, body: JSON.stringify(body) }));
  for (const cookie of res.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
  const data: unknown = await res.json().catch(() => null);
  const answer = typeof data === "object" && data !== null ? data : {};
  if (res.ok) return { ok: true, token: "token" in answer ? text(answer.token) || null : null };
  return { ok: false, code: "code" in answer ? text(answer.code) : "", message: "message" in answer ? text(answer.message) : "" };
}
