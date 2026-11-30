import { type CloudContext, defineHandler } from "void";
import { getAuth } from "void/auth";
import type { Href } from "void/routes";
import { fields } from "./fields";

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
// `captcha` is the Turnstile widget's token (its form field), sent as the x-captcha-response header the captcha plugin reads. `extra` are headers the action sets
// itself (they replace the browser's own). Better Auth's cookies go out with the page.
export async function authCall(c: CloudContext, path: string, body: AuthBody, captcha?: string, extra: Record<string, string> = {}): Promise<AuthResult> {
  const headers = new Headers(c.req.raw.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  headers.delete("x-captcha-response");
  if (captcha) headers.set("x-captcha-response", captcha);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  const res = await getAuth(c).handler(new Request(new URL(`/api/auth${path}`, c.req.url), { method: "POST", headers, body: JSON.stringify(body) }));
  for (const cookie of res.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
  const data: unknown = await res.json().catch(() => null);
  const answer = typeof data === "object" && data !== null ? data : {};
  if (res.ok) return { ok: true, token: "token" in answer ? text(answer.token) || null : null };
  return { ok: false, code: "code" in answer ? text(answer.code) : "", message: "message" in answer ? text(answer.message) : "" };
}

// Where a sign-in goes next: `next` when it is a path on this site, otherwise /. The prefix test refuses other origins (//host, /\host) before parsing, the
// parse catches what a browser would read as another host after it drops tabs and line breaks (/<tab>/host), and the output is checked again because the
// parser folds dot segments (/.//host, /a/..//host, /%2e//host) into a protocol-relative //host. Only the parsed path, query and hash go out.
export function safeNext(next: string | undefined): string {
  if (!next?.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  const base = "http://same-origin.invalid";
  try {
    const url = new URL(next, base);
    const out = url.pathname + url.search + url.hash;
    return url.origin === base && !out.startsWith("//") && !out.startsWith("/\\") ? out : "/";
  } catch {
    return "/";
  }
}

// What a sign-in refusal tells the page's loader: `{ error: signInOutcome.get(c) }`.
export const signInOutcome = pageOutcome<AuthError>();

// The signIn page action, on /sign-in or any page that renders SignInForm (`export const actions = { signIn: signInAction() }`). A refusal re-renders the page it
// was posted to with its error. Success sends the browser to the posted `next` (see safeNext); SignInForm reloads it after a script submit, so the new session applies everywhere.
export const signInAction = () =>
  defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/sign-in/email", { email: f.email ?? "", password: f.password ?? "" });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- next is any path on this site, known only at run time; Href lists only the routes the build knows
    if (res.ok) return c.redirect(safeNext(f.next) as Href, 303);
    signInOutcome.set(c, { code: res.code, message: res.message });
  });
