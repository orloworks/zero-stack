import { Hono } from "hono";
import { expect, it, vi } from "vite-plus/test";
import { afterResponse } from "../src/lib/after-response";
import { fields } from "../src/lib/fields";
import { verifyTurnstile } from "../src/turnstile-verify";

// fields(): one reader for the body encodings a mail app, a plain form and the pages use.
const read = async (init: RequestInit) => {
  const app = new Hono().post("/x", async (c) => c.json(await fields(c)));
  return (await app.request("/x", { method: "POST", ...init })).json();
};

it("reads JSON, urlencoded and multipart bodies, ignores non-strings, and gives {} for an unreadable or missing body", async () => {
  expect(await read({ headers: { "content-type": "application/json" }, body: JSON.stringify({ a: "1", b: 2, c: null, d: ["x"] }) })).toEqual({ a: "1" });
  expect(await read({ headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click&scope=all" })).toEqual({ "List-Unsubscribe": "One-Click", scope: "all" });
  const form = new FormData();
  form.set("scope", "all");
  expect(await read({ body: form })).toEqual({ scope: "all" });
  expect(await read({ headers: { "content-type": "application/json" }, body: "{not json" })).toEqual({});
  expect(await read({ headers: { "content-type": "application/json" }, body: "[1]" })).toEqual({ });
  expect(await read({})).toEqual({});
});

// verifyTurnstile(): fails closed, and an empty token never reaches Cloudflare (the test secret passes anything).
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const HOSTS = ["app.test"];
const solved = (hostname?: string) => answer({ success: true, ...(hostname !== undefined && { hostname }) });

it("refuses an empty token or secret before calling Cloudflare", async () => {
  const f = solved("app.test");
  expect(await verifyTurnstile("", "secret", HOSTS, f)).toBe(false);
  expect(await verifyTurnstile("", "1x0000000000000000000000000000000AA", HOSTS, f)).toBe(false); // the test secret would pass anything
  expect(await verifyTurnstile("token", "", HOSTS, f)).toBe(false);
  expect(await verifyTurnstile("x".repeat(2049), "secret", HOSTS, f)).toBe(false);
  expect(f).not.toHaveBeenCalled();
});

it("passes only on success true, and posts the secret and token to siteverify", async () => {
  const f = solved("app.test");
  expect(await verifyTurnstile("token", "secret", HOSTS, f)).toBe(true);
  const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
  expect(String(init.body)).toBe("secret=secret&response=token");
  // The test-only TURNSTILE_VERIFY_URL (checked by turnstileVerifyUrl) replaces the endpoint; undefined keeps Cloudflare's.
  const fake = solved("app.test");
  expect(await verifyTurnstile("token", "secret", HOSTS, fake, "http://127.0.0.1:8787/siteverify")).toBe(true);
  expect(await verifyTurnstile("token", "secret", HOSTS, fake, undefined)).toBe(true);
  expect(fake.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(["http://127.0.0.1:8787/siteverify", "https://challenges.cloudflare.com/turnstile/v0/siteverify"]);
  expect(await verifyTurnstile("token", "secret", HOSTS, answer({ success: false }))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, answer({ success: "true" }))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, answer({}))).toBe(false);
});

it("afterResponse hands the work to waitUntil, logs a failure instead of throwing, and copes with no execution context", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const held: Promise<unknown>[] = [];
  afterResponse({ executionCtx: { waitUntil: (p) => void held.push(p) } }, Promise.reject(new Error("mail down")), "a send");
  expect(held).toHaveLength(1);
  await held[0];
  expect(error).toHaveBeenCalledWith("a send failed", "mail down");
  const none = { get executionCtx(): never { throw new Error("no execution context"); } };
  afterResponse(none, Promise.resolve(), "nothing"); // runs on its own; no throw
  error.mockRestore();
});

it("fails closed on a non-2xx answer, a body that is not JSON and a network error", async () => {
  expect(await verifyTurnstile("token", "secret", HOSTS, answer({ success: true, hostname: "app.test" }, 500))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, vi.fn(async () => new Response("<html>")))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, vi.fn(async () => { throw new Error("offline"); }))).toBe(false);
});

it("refuses a token solved on a hostname that is not allowed, or with none reported", async () => {
  expect(await verifyTurnstile("token", "secret", HOSTS, solved("evil.example"))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, solved("sub.app.test"))).toBe(false);
  expect(await verifyTurnstile("token", "secret", HOSTS, solved())).toBe(false);
  expect(await verifyTurnstile("token", "secret", ["www.acme.test", "app.test"], solved("www.acme.test"))).toBe(true);
  // Only Cloudflare's always-pass test secret may report example.com for any site (turnstileSecret() refuses it off localhost).
  expect(await verifyTurnstile("token", "secret", HOSTS, solved("example.com"))).toBe(false);
  expect(await verifyTurnstile("token", "1x0000000000000000000000000000000AA", HOSTS, solved("example.com"))).toBe(true);
});
