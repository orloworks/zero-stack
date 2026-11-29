import { expect, test } from "bun:test";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpMaker } from "./tmp";

const root = join(import.meta.dir, "../..");
const wizard = join(root, "scripts/release-wizard.sh");
const tmp = tmpMaker();

test("npm pack ships src, template, the routing doc and skills, and nothing else", () => {
  // npm writes node-compile-cache into TMPDIR: give it a folder this file removes.
  const r = Bun.spawnSync(["npm", "pack", "--dry-run", "--json"], { cwd: root, env: { ...process.env, TMPDIR: tmp("npm-pack-") } });
  expect(r.exitCode).toBe(0);
  const files: string[] = JSON.parse(r.stdout.toString())[0].files.map((f: { path: string }) => f.path);
  expect(files).toContain("src/index.ts");
  expect(files).toContain("docs/cloudflare-routing.md");
  expect(files.some((f) => f.startsWith("template/"))).toBe(true);
  expect(files.some((f) => f.startsWith("skills/"))).toBe(true);
  // Everything else (tests/, scripts/, other docs, scratch files) stays out.
  const allowed = /^(src\/|template\/|skills\/|docs\/cloudflare-routing\.md$|package\.json$|README\.md$|LICENSE$)/;
  expect(files.filter((f) => !allowed.test(f))).toEqual([]);
}, 30_000);

test("bash -n accepts the release wizard", () => {
  expect(Bun.spawnSync(["bash", "-n", wizard]).exitCode).toBe(0);
});

function run(args: string[], input: string, npmrc?: string) {
  const dir = tmp("release-wizard-");
  const bin = join(dir, "fakebin");
  Bun.spawnSync(["mkdir", bin]);
  // Openers and npm only log: the wizard must never reach a browser or the owner's npm account.
  for (const n of ["open", "xdg-open", "wslview", "npm"]) { writeFileSync(join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${dir}/calls.log"\n`); chmodSync(join(bin, n), 0o755); }
  const rc = join(dir, "home/.npmrc");
  Bun.spawnSync(["mkdir", join(dir, "home")]);
  if (npmrc !== undefined) writeFileSync(rc, npmrc);
  const r = Bun.spawnSync(["bash", wizard, ...args], {
    cwd: dir, stdin: new TextEncoder().encode(input),
    env: { ...process.env, HOME: join(dir, "home"), NPM_CONFIG_USERCONFIG: rc, RELEASE_WIZARD_NO_OPEN: "1", PATH: `${bin}:${process.env.PATH}` },
  });
  const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), rc, npmrc: read(rc), calls: read(join(dir, "calls.log")) };
}

test("npm-token stores the token in the user npmrc at 0600 without printing it", () => {
  const r = run(["npm-token"], "\nnpm_sentinel123\n");
  expect(r.code).toBe(0);
  expect(r.npmrc).toBe("//registry.npmjs.org/:_authToken=npm_sentinel123\n");
  expect(statSync(r.rc).mode & 0o777).toBe(0o600);
  expect(r.out).not.toContain("sentinel123");
  expect(r.calls).toBe("");
});

test("npm-token replaces only the old token line, on a yes", () => {
  const r = run(["npm-token"], "\ny\nnpm_new456\n", "save-exact=true\n//registry.npmjs.org/:_authToken=npm_old\n");
  expect(r.code).toBe(0);
  expect(r.npmrc).toBe("save-exact=true\n//registry.npmjs.org/:_authToken=npm_new456\n");
  expect(r.out).not.toContain("new456");
});

test("npm-token keeps the existing token on a no, and writes nothing on empty input", () => {
  const kept = run(["npm-token"], "\nn\n", "//registry.npmjs.org/:_authToken=npm_old\n");
  expect(kept.code).toBe(0);
  expect(kept.npmrc).toBe("//registry.npmjs.org/:_authToken=npm_old\n");
  const empty = run(["npm-token"], "\n\n");
  expect(empty.code).toBe(1);
  expect(empty.npmrc).toBe("");
});

test("the wizard refuses a missing or unknown entry", () => {
  expect(run([], "").code).toBe(2);
  expect(run(["nope"], "").code).toBe(2);
});
