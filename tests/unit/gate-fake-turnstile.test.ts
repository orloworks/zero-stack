import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { startFakeTurnstile } from "../../scripts/gate/fake-turnstile";

const fake = startFakeTurnstile();
afterAll(() => fake.server.stop(true));
const PASS = "1x0000000000000000000000000000000AA", FAIL = "2x0000000000000000000000000000000AA", SPENT = "3x0000000000000000000000000000000AA";
// Better Auth's captcha plugin posts JSON; the subscribe route posts a form.
const json = (body: object) => fetch(fake.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const form = (body: Record<string, string>) => fetch(fake.url, { method: "POST", body: new URLSearchParams(body) }).then((r) => r.json());

test("the fake siteverify answers as Cloudflare's test secrets do, for a JSON body and a form body, and records each call", async () => {
  const before = fake.calls.length;
  for (const post of [json, form]) {
    expect(await post({ secret: PASS, response: "any" })).toEqual({ success: true, "error-codes": [], hostname: "example.com" });
    expect(await post({ secret: FAIL, response: "any" })).toEqual({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await post({ secret: SPENT, response: "any" })).toEqual({ success: false, "error-codes": ["timeout-or-duplicate"] });
    expect(await post({ secret: PASS, response: "" })).toEqual({ success: false, "error-codes": ["missing-input-response"] });
    expect(await post({ secret: "0x4AAAAAAAreal", response: "any" })).toEqual({ success: false, "error-codes": ["invalid-input-secret"] });
  }
  expect(fake.calls.slice(before)).toHaveLength(10);
  expect(fake.calls[before]).toEqual({ secret: PASS, response: "any" });
});

test("a body it cannot read is refused, not passed", async () => {
  const res = await fetch(fake.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
  expect(await res.json()).toEqual({ success: false, "error-codes": ["missing-input-response"] });
});

// The contract with the generated app: its own verifier, pointed at the fake, passes with the always-pass secret and fails closed with the others.
test("the generated subscribe verifier accepts the fake's answers exactly as it accepts Cloudflare's", async () => {
  // Imported by a computed path: the template file uses Workers types (`res.json<T>()`), which this repo's tsc run does not have.
  const { verifyTurnstile } = (await import(join(import.meta.dir, "../../template/marketing/svelte/src/turnstile-verify.ts"))) as {
    verifyTurnstile(token: string, secret: string, hostnames: string[], doFetch: typeof fetch, url: string): Promise<boolean>;
  };
  const before = fake.calls.length;
  expect(await verifyTurnstile("token", PASS, ["app.test"], fetch, fake.url)).toBe(true);
  for (const secret of [FAIL, SPENT, "0x4AAAAAAAreal"]) expect(await verifyTurnstile("token", secret, ["app.test"], fetch, fake.url)).toBe(false);
  expect(fake.calls.slice(before)).toHaveLength(4); // the answers came from the fake: Cloudflare gives the same ones online
});
