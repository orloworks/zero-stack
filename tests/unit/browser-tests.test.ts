import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeAgentFiles } from "../../src/agent-files";
import { composeBrowserTestsDoc } from "../../src/browser-tests";
import { validateFlags } from "../../src/flags";
import { writeSetupFiles } from "../../src/setup";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const cfg = (o: object = {}) => validateFlags({ name: "app", framework: "svelte", ...o }).config;
const doc = (o: object = {}) => composeBrowserTestsDoc(cfg(o));

test("svelte apps get docs/browser-tests.md and an AGENTS.md link to it; react gets neither", () => {
  for (const [framework, want] of [["svelte", true], ["react", false]] as const) {
    const dir = mkTmp("zs-browser-");
    writeFileSync(join(dir, "AGENTS.md"), "# Void\n");
    const c = cfg({ framework });
    writeSetupFiles(dir, c);
    writeAgentFiles(dir, c);
    expect(existsSync(join(dir, "docs/browser-tests.md"))).toBe(want);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8").includes("`docs/browser-tests.md`")).toBe(want);
  }
});

test("every svelte doc covers readiness, process-group teardown, the shared database, ports and hydration", () => {
  const d = doc();
  for (const s of ["several healthy answers in a row", "detached: true", "process.kill(group", "one after the other", "VOID_INSPECTOR_PORT", 'data-hydrated="true"'])
    expect(d).toContain(s);
});

test("the signed-in, Turnstile and dev-inbox sections appear only with their flag", () => {
  const has = (o: object) => {
    const d = doc(o);
    return [d.includes("## Signed-in, verified users"), d.includes("## Turnstile"), d.includes("## Verify a new account through the dev inbox")];
  };
  expect(has({})).toEqual([false, false, false]);
  expect(has({ auth: true })).toEqual([true, false, false]);
  expect(has({ turnstile: true })).toEqual([true, true, false]);
  expect(has({ email: true })).toEqual([true, false, true]);
  expect(has({ email: true, turnstile: true })).toEqual([true, true, true]);
});

test("the set-password note follows who sign-up treats as invited", () => {
  expect(doc({ email: true })).not.toContain("Set your password");
  expect(doc({ inviteOnly: true })).toContain("Sign-up is invite-only, so an invited address");
  expect(doc({ admin: true })).toContain("An address on `ADMIN_EMAILS`");
});
