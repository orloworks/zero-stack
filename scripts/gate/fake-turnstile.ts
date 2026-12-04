// The fake Cloudflare siteverify the gate points an app with Turnstile at (TURNSTILE_VERIFY_URL), so no check depends on a live call:
// six ci:full and acceptance reds on 2026-12-03 were that call stalling (#237). No top-level side effects, so a test can import it.
// It answers as Cloudflare does for its documented test secrets (developers.cloudflare.com/turnstile/troubleshooting/testing) and refuses
// any other secret. Better Auth's captcha plugin posts JSON and the subscribe route posts a form; both are read. Every call is recorded.
const ANSWERS: Record<string, object> = {
  "1x0000000000000000000000000000000AA": { success: true, "error-codes": [], hostname: "example.com" }, // always passes
  "2x0000000000000000000000000000000AA": { success: false, "error-codes": ["invalid-input-response"] }, // always fails
  "3x0000000000000000000000000000000AA": { success: false, "error-codes": ["timeout-or-duplicate"] }, // token already spent
};

export function startFakeTurnstile() {
  const calls: { secret: string; response: string }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const text = await req.text();
      let body: Record<string, unknown> = {};
      try {
        body = (req.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
      } catch {
        // unreadable: answered below as a missing secret
      }
      const secret = typeof body.secret === "string" ? body.secret : "", response = typeof body.response === "string" ? body.response : "";
      calls.push({ secret, response });
      if (!response) return Response.json({ success: false, "error-codes": ["missing-input-response"] });
      return Response.json(ANSWERS[secret] ?? { success: false, "error-codes": ["invalid-input-secret"] });
    },
  });
  server.unref(); // the gate's exit does not wait on it
  return { calls, server, url: `http://127.0.0.1:${server.port}/turnstile/v0/siteverify` };
}
