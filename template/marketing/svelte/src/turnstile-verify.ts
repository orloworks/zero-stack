// The server-side Turnstile check for routes that are not Better Auth's (the subscribe route). Fails closed: no token, no secret, a network error, a non-2xx answer,
// anything but `success: true`, or a token solved on a hostname not in `hostnames` is a refusal. An empty token is refused before Cloudflare is called, because
// the always-pass test secret accepts anything.
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare's always-pass test secret reports every token as solved on example.com. turnstileSecret() refuses that secret off localhost.
const TEST_SECRET = "1x0000000000000000000000000000000AA";

// `url` is the test-only TURNSTILE_VERIFY_URL, already checked by turnstileVerifyUrl(); absent, Cloudflare is called.
export async function verifyTurnstile(token: string, secret: string, hostnames: readonly string[], doFetch: typeof fetch = fetch, url: string = SITEVERIFY): Promise<boolean> {
  if (!token || token.length > 2048 || !secret) return false;
  try {
    const res = await doFetch(url, { method: "POST", body: new URLSearchParams({ secret, response: token }) });
    if (!res.ok) return false;
    const out = await res.json<{ success?: unknown; hostname?: unknown }>();
    const host = typeof out.hostname === "string" ? out.hostname : "";
    return out.success === true && (hostnames.includes(host) || (secret === TEST_SECRET && host === "example.com"));
  } catch {
    return false;
  }
}
