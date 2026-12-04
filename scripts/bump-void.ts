// Keeps the create-void pin on the latest release.
//   bun scripts/bump-void.ts          rewrite src/versions.ts to the latest create-void and print what moved underneath
//   bun scripts/bump-void.ts --check  print one line when a newer create-void is out; never fails, silent when offline
// A bump still needs `bun run ci:full` and a review (plus /security-review when better-auth moved) before it merges.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CREATE_VOID } from "../src/versions";

const VERSIONS = join(import.meta.dir, "../src/versions.ts");
const DEPS_LINE = /export const ADMIN_TEST_DEV_DEPS = \{[^}]*\};/;

const replaceOnce = (s: string, from: string, to: string): string => {
  if (s.split(from).length !== 2) throw new Error(`expected exactly one "${from}" in src/versions.ts`);
  return s.replace(from, to);
};

// The new versions.ts text: the pin, and the --admin test packages on void's own ranges (so one copy installs).
export function bumpVersions(src: string, from: string, to: string, voidDeps: Record<string, string>): string {
  let out = replaceOnce(src, `CREATE_VOID = "${from}"`, `CREATE_VOID = "${to}"`);
  out = replaceOnce(out, `same ranges as void@${from}`, `same ranges as void@${to}`);
  const line = out.match(DEPS_LINE)?.[0];
  if (!line) throw new Error("ADMIN_TEST_DEV_DEPS not found in src/versions.ts");
  const names = [...line.matchAll(/"([^"]+)":/g)].map((m) => m[1]);
  const deps = names.map((n) => {
    if (!voidDeps[n]) throw new Error(`void@${to} no longer depends on ${n}; check the --admin tests`);
    return `${JSON.stringify(n)}: ${JSON.stringify(voidDeps[n])}`;
  });
  return out.replace(DEPS_LINE, `export const ADMIN_TEST_DEV_DEPS = { ${deps.join(", ")} };`);
}

// Dependencies whose range changed between two void releases, better-auth first (it decides whether /security-review runs).
export function depChanges(before: Record<string, string>, after: Record<string, string>): string[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort((a, b) => Number(b === "better-auth") - Number(a === "better-auth") || a.localeCompare(b));
  return names.filter((n) => before[n] !== after[n]).map((n) => `${n}: ${before[n] ?? "(none)"} -> ${after[n] ?? "(removed)"}`);
}

// Plain releases only, and only forward: a prerelease or a `latest` tag that moved backwards never rewrites the pin.
export const isNewer = (latest: string, pinned: string): boolean => {
  if (!/^\d+\.\d+\.\d+$/.test(latest)) return false;
  const [a, b] = [latest, pinned].map((v) => v.split(".").map(Number));
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
};

// Void docs pages added, removed or changed between two releases, as sorted "changed guide/auth.md" lines.
export function docChanges(before: Map<string, string>, after: Map<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((p) =>
    !before.has(p) ? [`added ${p}`] : !after.has(p) ? [`removed ${p}`] : before.get(p) !== after.get(p) ? [`changed ${p}`] : [],
  );
}

// The docs/ folder of one void release (path -> sha256), unpacked with npm pack into a temp folder that is removed afterwards.
function docsOf(version: string): Map<string, string> {
  const dir = mkdtempSync(join(tmpdir(), "bump-void-"));
  try {
    const pack = Bun.spawnSync(["npm", "pack", `void@${version}`, "--silent"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    if (pack.exitCode !== 0) throw new Error(`npm pack void@${version} failed: ${pack.stderr.toString().trim()}`);
    const tgz = pack.stdout.toString().trim().split("\n").at(-1)!;
    if (Bun.spawnSync(["tar", "xzf", tgz, "package/docs"], { cwd: dir }).exitCode !== 0) throw new Error(`could not unpack the docs of void@${version}`);
    const root = join(dir, "package/docs");
    return new Map(
      readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((p) => statSync(join(root, p)).isFile())
        .map((p) => [p, createHash("sha256").update(readFileSync(join(root, p))).digest("hex")]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const get = async (path: string): Promise<any> => {
  const r = await fetch(`https://registry.npmjs.org/${path}`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`npm registry ${path}: ${r.status}`);
  return r.json();
};

if (import.meta.main) {
  const check = process.argv.includes("--check");
  try {
    const latest: string = (await get("create-void/latest")).version;
    if (!isNewer(latest, CREATE_VOID)) {
      if (!check) console.log(`create-void ${CREATE_VOID} is current (npm latest: ${latest}).`);
    } else if (check) {
      console.log(`note: create-void ${latest} is out; the pin is ${CREATE_VOID}. Run: bun scripts/bump-void.ts`);
    } else {
      const [before, after] = await Promise.all([get(`void/${CREATE_VOID}`), get(`void/${latest}`)]);
      writeFileSync(VERSIONS, bumpVersions(readFileSync(VERSIONS, "utf8"), CREATE_VOID, latest, after.dependencies ?? {}));
      console.log(`Pinned create-void ${latest} (was ${CREATE_VOID}).`);
      const changes = depChanges(before.dependencies ?? {}, after.dependencies ?? {});
      console.log(changes.length ? `void dependencies that moved:\n  ${changes.join("\n  ")}` : "No void dependency ranges moved.");
      if (changes.some((c) => c.startsWith("better-auth:"))) console.log("better-auth moved: run /security-review on the bump PR.");
      const stale = Bun.spawnSync(["git", "grep", "-l", "-E", `([vV]oid@|Void )[0-9]+\\.[0-9]+\\.[0-9]+`, "--", "docs/"], { cwd: join(import.meta.dir, "..") }).stdout.toString().trim();
      if (stale) console.log(`Docs that record facts checked against an older void (re-check what the bump touches):\n  ${stale.split("\n").join("\n  ")}`);
      // The pages to read before trusting those facts again: Void ships its docs in the package, so the change set is exact.
      const pages = docChanges(docsOf(CREATE_VOID), docsOf(latest));
      console.log(pages.length ? `Void docs pages that differ from ${CREATE_VOID} (read the ones this repo relies on):\n  ${pages.join("\n  ")}` : "No Void docs page changed.");
      console.log("Next: bun run ci:full, then a PR with a review.");
    }
  } catch (e) {
    if (!check) throw e; // --check never blocks a push: offline or a registry error stays silent
  }
}
