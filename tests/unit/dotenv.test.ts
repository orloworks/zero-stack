import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateFlags } from "../../src/flags";
import { writeRecord } from "../../src/manifest";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

// bun loads .env, .env.local and .env.<mode> from the folder it runs in; for `upgrade` and for a new app that is the owner's folder, so the CLI
// and everything it starts (git, node, create-void, install scripts) must not see those keys. Most tests run the real entry point; the last two read src/.
const CLI = join(import.meta.dir, "../../src/index.ts");
// `bun test` sets NODE_ENV=test, which changes the files bun loads, so a child never inherits it: a test that wants a mode passes NODE_ENV itself.
const childEnv = (env: Record<string, string>) => {
  const e: Record<string, string | undefined> = { ...process.env };
  delete e.NODE_ENV;
  delete e.BUN_ENV;
  return { ...e, ...env } as Record<string, string>;
};
const cli = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  Bun.spawnSync(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe", env: childEnv(env) });
// Positive control: the names of the keys starting with `prefix` that bun itself loaded from the files in `cwd` under this environment.
const loaded = (cwd: string, env: Record<string, string>, prefix: string) =>
  Bun.spawnSync(["bun", "-e", `console.log(JSON.stringify(Object.keys(process.env).filter((k) => k.startsWith(${JSON.stringify(prefix)})).sort()))`], { cwd, stdout: "pipe", stderr: "pipe", env: childEnv(env) })
    .stdout.toString().trim();
// A fake `node` first on PATH: the first program a scaffold starts is `node --version`; this one records its environment and reports no Node, so nothing else runs.
function fakeNode(root: string) {
  const out = join(root, "seen");
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin/node"), `#!/bin/sh\nenv > "${out}"\n`);
  chmodSync(join(root, "bin/node"), 0o755);
  return { out, PATH: `${join(root, "bin")}:${process.env.PATH}` };
}

// git runs this as core.fsmonitor on `git status`; it records what a child of the CLI sees (into the test's own temp dir), then reports no changes.
function hook(dir: string, out: string) {
  const sh = join(dir, "hook.sh");
  writeFileSync(sh, `#!/bin/sh\nenv > "${out}"\n`);
  chmodSync(sh, 0o755);
  return { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: sh, ZS_SECRET_MARKER: "leaked" };
}
const dotenv = (e: Record<string, string>) => Object.entries(e).map(([k, v]) => `${k}=${v}\n`).join("");

function app() {
  const root = mkTmp("zs-env-");
  const dir = join(root, "app");
  mkdirSync(dir);
  writeRecord(dir, validateFlags({ name: "app", framework: "svelte" }).config);
  writeFileSync(join(dir, ".gitignore"), ".env*\n");
  for (const a of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "app"]]) expect(Bun.spawnSync(["git", ...a], { cwd: dir }).exitCode).toBe(0);
  return { root, dir };
}

test("upgrade: keys in the app's .env files never reach git or its hooks", () => {
  for (const file of [".env", ".env.local", ".env.development"]) {
    const { root, dir } = app();
    const out = join(root, "seen");
    writeFileSync(join(dir, file), dotenv(hook(root, out)));
    expect(JSON.parse(loaded(dir, {}, "GIT_CONFIG_"))).toContain("GIT_CONFIG_KEY_0"); // bun did load the planted file
    const r = cli(dir, ["upgrade"]);
    expect(r.stderr.toString()).toContain("no node_modules"); // got past `git status`, so the hook had its chance
    expect(existsSync(out)).toBe(false);
  }
}, 60_000);

// Each case: NODE_ENV (undefined = unset), the files planted in one folder, and which of them bun loads in that mode (docs/facts.md).
const modes = [undefined, "production", "test"];
type Plan = { mode: string | undefined; files: string[] };
function check(prefix: string, plans: Plan[], expected: (p: Plan) => string[]) {
  const wasLoaded = new Set<string>();
  for (const p of plans) {
    const root = mkTmp("zs-env-");
    const key = (f: string) => `${prefix}${p.files.indexOf(f)}`;
    p.files.forEach((f, i) => writeFileSync(join(root, f), `${prefix}${i}=leaked\n`));
    const env: Record<string, string> = p.mode ? { NODE_ENV: p.mode } : {};
    // bun loaded exactly the files this mode names, so a removed FILES entry would leak its own marker
    const want = expected(p).map(key).sort();
    expect(JSON.parse(loaded(root, env, prefix)), `bun in mode ${p.mode}`).toEqual(want);
    want.forEach((k) => wasLoaded.add(k));
    const rec = fakeNode(root);
    cli(root, ["fresh", "--yes"], { ...env, PATH: rec.PATH });
    const seen = readFileSync(rec.out, "utf8");
    expect(seen).toContain("PATH="); // the recorder ran and saw the real environment
    expect(seen.includes(prefix), `mode ${p.mode}: ${seen.split("\n").filter((l) => l.startsWith(prefix))}`).toBe(false);
  }
  return wasLoaded.size;
}

// All eight lowercase names in one folder, under each mode: every file bun loads in a mode must stay out of the child.
const FILES8 = [".env", ".env.local", ".env.development", ".env.production", ".env.test", ".env.development.local", ".env.production.local", ".env.test.local"];
const LOADED: Record<string, string[]> = {
  unset: [".env", ".env.local", ".env.development", ".env.development.local"],
  production: [".env", ".env.local", ".env.production", ".env.production.local"],
  test: [".env", ".env.test", ".env.test.local"],
};
test("a new app: every dotenv file bun loads, in each mode, stays out of the child", () => {
  // the three mode sets together cover all eight files, so the test cannot go vacuous for one entry
  expect(new Set(Object.values(LOADED).flat()).size).toBe(8);
  const n = check("ZS_F_", modes.map((mode) => ({ mode, files: FILES8 })), (p) => LOADED[p.mode ?? "unset"]);
  expect(n).toBe(8);
}, 60_000);

// On a case-insensitive file system (macOS, Windows) bun opens `.env` and loads a file named `.ENV`; on a case-sensitive one these names mean nothing, so skip.
const caseInsensitive = (() => { const d = mkTmp("zs-case-"); writeFileSync(join(d, ".ENV"), ""); return existsSync(join(d, ".env")); })();
test.skipIf(!caseInsensitive)("a new app: odd-case dotenv names (loaded by bun on this file system), in each mode, stay out of the child", () => {
  const odd: Plan[] = [
    { mode: undefined, files: [".ENV", ".Env.Local", ".ENV.development", ".env.Development.LOCAL"] },
    { mode: "production", files: [".ENV.PRODUCTION", ".Env.Production.Local"] },
    { mode: "test", files: [".ENV.TEST", ".env.test.LOCAL"] },
  ];
  // each folder holds only its mode's files, so bun loads all of them; the key index restarts per folder, so count loaded keys per mode
  let total = 0;
  for (const p of odd) total += check(`ZS_O${odd.indexOf(p)}_`, [p], (q) => q.files);
  expect(total).toBe(8);
}, 60_000);

test("upgrade: keys named only in .env.example are not dropped from the real environment (bun never loads that file)", () => {
  const { root, dir } = app();
  const out = join(root, "seen");
  const keys = hook(root, out);
  writeFileSync(join(dir, ".env.example"), dotenv(keys));
  const r = cli(dir, ["upgrade"], keys);
  expect(r.stderr.toString()).toContain("no node_modules");
  expect(readFileSync(out, "utf8")).toContain("ZS_SECRET_MARKER=leaked");
}, 60_000);

test("upgrade: the same keys in the real environment do reach git (the check above can see a leak)", () => {
  const { root, dir } = app();
  const out = join(root, "seen");
  const r = cli(dir, ["upgrade"], hook(root, out));
  expect(r.stderr.toString()).toContain("no node_modules");
  expect(readFileSync(out, "utf8")).toContain("ZS_SECRET_MARKER=leaked");
}, 60_000);

test("a new app: keys in the current folder's .env never reach the programs the scaffold starts", () => {
  for (const real of [false, true]) {
    const root = mkTmp("zs-env-");
    const rec = fakeNode(root);
    const env = { ZS_SECRET_MARKER: "leaked" };
    if (!real) writeFileSync(join(root, ".env"), dotenv(env));
    cli(root, ["fresh", "--yes"], { PATH: rec.PATH, ...(real ? env : {}) });
    const seen = readFileSync(rec.out, "utf8");
    // real: positive control, the marker in the real environment is passed on. .env: it is not.
    expect(seen.includes("ZS_SECRET_MARKER=leaked")).toBe(real);
  }
}, 60_000);

// The fix drops what node's parseEnv names; this pins that bun loads no key parseEnv misses, in the odd forms a hand-edited .env can hold.
test("a new app: odd .env forms (export, colon, spaces, multi-line quotes, CRLF, lowercase) all stay out of the child", () => {
  const root = mkTmp("zs-env-");
  const rec = fakeNode(root);
  const keys = ["ZS_EXPORT", "ZS_COLON", "ZS_SPACED", "ZS_MULTI", "ZS_AFTER_MULTI", "ZS_CRLF", "zs_lower", "ZS_BACKTICK", "ZS_INSIDE"];
  writeFileSync(join(root, ".env"),
    'export ZS_EXPORT=1\nZS_COLON: 1\n ZS_SPACED = 1\nZS_MULTI="a\nZS_INSIDE=1\nb"\nZS_AFTER_MULTI=1\nzs_lower=1\nZS_BACKTICK=`x\ny`\nZS_CRLF=1\r\n');
  cli(root, ["fresh", "--yes"], { PATH: rec.PATH });
  const seen = readFileSync(rec.out, "utf8");
  expect(seen).toContain("PATH="); // the recorder ran and saw the real environment
  for (const k of keys) expect(seen.includes(`${k}=`)).toBe(false);
}, 60_000);

// bun children inherit the process's startup environment, not process.env, unless `env` is passed. A fresh bun gets the marker at startup, deletes it
// (as dropDotenvKeys does) and starts `env` through spawnTracked: the child must not see it, and a key left in process.env must still arrive.
test("spawnTracked: a child sees process.env, not the startup environment", () => {
  const script = `import { spawnTracked } from ${JSON.stringify(join(import.meta.dir, "../../src/children"))};
    delete process.env.ZS_STARTUP_ONLY;
    console.log(await new Response(spawnTracked(["env"], { stdout: "pipe" }).stdout).text());`;
  const r = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", env: { ...process.env, ZS_STARTUP_ONLY: "leaked", ZS_KEPT: "kept" } });
  const seen = r.stdout.toString();
  expect(seen).toContain("ZS_KEPT=kept"); // positive control: the child ran and got process.env
  expect(seen.includes("ZS_STARTUP_ONLY")).toBe(false);
}, 60_000);

// Guard: a spawn that forgets `env` silently brings the leak back (`ps` once did). Reads src/ as text, so it checks that the call's own arguments say
// `env:`; it does not see a spawn built from a spread options object, an `env` that is `undefined`, or any other API (Bun.$, node:child_process are banned outright).
test("src/: every Bun.spawn / Bun.spawnSync call passes env; no child_process, no Bun.$", () => {
  for (const f of readdirSync(join(import.meta.dir, "../../src"), { recursive: true }) as string[]) {
    if (!f.endsWith(".ts")) continue;
    const text = readFileSync(join(import.meta.dir, "../../src", f), "utf8");
    expect(text.includes("child_process"), `${f} imports child_process`).toBe(false);
    expect(text.includes("Bun.$"), `${f} uses Bun.$`).toBe(false);
    for (const m of text.matchAll(/Bun\.spawn(?:Sync)?\(/g)) {
      let depth = 1, i = m.index! + m[0].length;
      while (depth && i < text.length) depth += text[i] === "(" ? 1 : text[i] === ")" ? -1 : 0, i++;
      expect(/\benv:/.test(text.slice(m.index!, i)), `${f}: ${text.slice(m.index!, m.index! + 40)} has no env:`).toBe(true);
    }
  }
});
