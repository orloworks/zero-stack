import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { composeEnvTs, renderEnvTs } from "../../src/installers/env-ts";
import { validateFlags } from "../../src/flags";

const cfg = (o: object = {}) => validateFlags({ name: "app", framework: "svelte", ...o }).config;

test("Turnstile-only output is byte-identical to the fixture: the file the template used to copy, plus #237's test-only TURNSTILE_VERIFY_URL", () => {
  expect(composeEnvTs(cfg({ turnstile: true }))).toBe(readFileSync(join(import.meta.dir, "fixtures/turnstile-env.ts.txt"), "utf8"));
});

test("no feature declaring a key means no env.ts", () => {
  for (const o of [{}, { auth: true }, { email: true }, { accountDeletion: true }, { storage: true }, { secrets: true }])
    expect(composeEnvTs(cfg(o))).toBeNull();
});

test("two features' keys compose into one env.ts that declares both", () => {
  const out = renderEnvTs([{ comment: "// a\n", keys: ["A_KEY: string(),"] }, { keys: ["B_KEY: string(),"] }])!;
  expect(out).toContain("// a\nexport default defineEnv({\n  A_KEY: string(),\n  B_KEY: string(),\n});\n");
  expect(out.match(/defineEnv\(/g)).toHaveLength(1);
});

test("--invite-only declares SIGNUP_ALLOWLIST, alone and beside Turnstile's keys", () => {
  expect(composeEnvTs(cfg({ inviteOnly: true }))).toContain("export default defineEnv({\n  SIGNUP_ALLOWLIST: string(),\n});\n");
  const both = composeEnvTs(cfg({ inviteOnly: true, turnstile: true }))!;
  for (const k of ["TURNSTILE_SECRET_KEY", "VITE_TURNSTILE_SITE_KEY", "SIGNUP_ALLOWLIST: string()"]) expect(both).toContain(k);
});

test("--admin declares ADMIN_EMAILS as optional with an empty default, beside the invite-only key", () => {
  expect(composeEnvTs(cfg({ admin: true }))).toContain('export default defineEnv({\n  ADMIN_EMAILS: string().default(""),\n});\n');
  const both = composeEnvTs(cfg({ admin: true, inviteOnly: true }))!;
  // U4: with --admin the invites live in the database too, so the secret is optional (empty admits no one by itself); alone it stays required.
  expect(both).toContain("  SIGNUP_ALLOWLIST: string().default(\"\"),\n  ADMIN_EMAILS: string().default(\"\"),\n");
  expect(composeEnvTs(cfg({ inviteOnly: true }))).toContain("  SIGNUP_ALLOWLIST: string(),\n");
  expect(composeEnvTs(cfg({ inviteOnly: true }))).not.toContain(".default(");
});
