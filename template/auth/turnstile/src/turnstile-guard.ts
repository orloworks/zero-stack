// Cloudflare's documented test secrets (developers.cloudflare.com/turnstile/troubleshooting/testing): always pass, always fail, token already spent.
const TEST_SECRETS = new Set(["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"]);
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// Returns the secret, or throws at startup when a test secret would guard a non-local deployment (a test secret accepts any token).
// An absent secret passes through as "": Void evaluates auth.ts at build time with no server env, and env.ts (required, no default)
// is what stops a deploy without it; at runtime the captcha plugin answers an empty secret with a 500, never a pass.
export function turnstileSecret(secret: unknown, authUrl: unknown): string {
  if (typeof secret !== "string" || !secret) return "";
  if (!TEST_SECRETS.has(secret)) return secret;
  let host = "";
  try {
    host = new URL(String(authUrl ?? "")).hostname;
  } catch {
    // not a URL: the host stays empty and is refused below
  }
  if (!LOCAL_HOSTS.includes(host))
    throw new Error("TURNSTILE_SECRET_KEY is a Cloudflare test secret but BETTER_AUTH_URL is not localhost. Set the real secret: void secret put TURNSTILE_SECRET_KEY.");
  return secret;
}

// TURNSTILE_VERIFY_URL points both Turnstile checks (the captcha plugin and the subscribe route) at a fake siteverify in tests. Unset, it is
// undefined and Cloudflare's endpoint is used. Set, it throws unless it is on this machine and the secret is a test secret, so a real secret
// is only ever sent to Cloudflare and no other host can answer for it. Void builds the auth config for each request, so a refused value does
// not stop a deploy: every request to the app then errors, which fails closed.
export function turnstileVerifyUrl(url: unknown, secret: unknown): string | undefined {
  if (typeof url !== "string" || !url) return undefined;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    // not a URL: the host stays empty and is refused below
  }
  if (!LOCAL_HOSTS.includes(host) || typeof secret !== "string" || !TEST_SECRETS.has(secret))
    throw new Error("TURNSTILE_VERIFY_URL is for tests only: it must point at localhost and TURNSTILE_SECRET_KEY must be a Cloudflare test secret. Remove it to use Cloudflare.");
  return url;
}
