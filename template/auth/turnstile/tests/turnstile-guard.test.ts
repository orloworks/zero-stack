import { expect, it } from "vite-plus/test";
import { turnstileSecret, turnstileVerifyUrl } from "../src/turnstile-guard";

const TEST = "1x0000000000000000000000000000000AA";

it("a test secret is allowed on localhost", () => {
  expect(turnstileSecret(TEST, "http://localhost:5173")).toBe(TEST);
});

it("a test secret is rejected for any other URL, or none", () => {
  for (const url of ["https://app.example.com", "http://localhost.evil.com", "", undefined])
    expect(() => turnstileSecret(TEST, url)).toThrow(/test secret/);
});

it("a real secret is allowed anywhere; an absent one stays empty so the plugin fails closed", () => {
  expect(turnstileSecret("0x4AAAAAAAreal", "https://app.example.com")).toBe("0x4AAAAAAAreal");
  expect(turnstileSecret(undefined, "https://app.example.com")).toBe("");
});

it("no verify URL means Cloudflare's endpoint, whatever the secret", () => {
  for (const url of [undefined, ""]) for (const secret of [TEST, "0x4AAAAAAAreal", undefined]) expect(turnstileVerifyUrl(url, secret)).toBeUndefined();
});

it("a verify URL is allowed only on this machine with a test secret", () => {
  for (const url of ["http://127.0.0.1:8787/siteverify", "http://localhost:8787/siteverify", "http://[::1]:8787/siteverify"]) expect(turnstileVerifyUrl(url, TEST)).toBe(url);
  for (const url of ["https://verify.example.com/siteverify", "http://localhost.evil.com/siteverify", "http://evil.com/?localhost", "not a url"])
    expect(() => turnstileVerifyUrl(url, TEST)).toThrow(/tests only/);
  // A real secret, or none, never goes to another endpoint, local or not.
  for (const secret of ["0x4AAAAAAAreal", "", undefined]) expect(() => turnstileVerifyUrl("http://127.0.0.1:8787/siteverify", secret)).toThrow(/tests only/);
});
