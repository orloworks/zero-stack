import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeAgentFiles } from "../../src/agent-files";
import { scaffoldOwned } from "../../src/ownership";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

// The "Scaffold-owned files: ..." sentence of the generated AGENTS.md, as the code spans an agent reads (#219).
const listed = (): string[] => {
  const dir = mkTmp("zs-agents-own-");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "AGENTS.md"), "# Void\n");
  writeAgentFiles(dir, { name: "app", framework: "svelte", tailwind: false, shadcn: false, zodRpc: false, auth: true, marketing: true });
  const text = readFileSync(join(dir, "AGENTS.md"), "utf8");
  const start = text.indexOf("Scaffold-owned files:");
  const end = text.indexOf("Everything else is yours", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const prose = text
    .slice(start + "Scaffold-owned files:".length, end)
    .replace(/\([^)]*\)/g, "") // "(any other file in `crons/` is yours)"
    .replace(/except `[^`]+`/g, ""); // the carve-outs: `src/app/`, `layout.svelte`
  return [...prose.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
};

// One path from every folder or file scaffoldOwned matches, written out by hand (an independent source, not derived from the rule).
const SAMPLES = [
  "auth.ts", "docs/setup.md", "docs/browser-tests.md", "middleware/10.admin.ts", "routes/api/files/[name].ts", "routes/api/stats.ts",
  "crons/purge-pending.ts", "crons/sweep-orphan-files.ts", "src/mail.ts", "scripts/doctor.sh", "tests/hello.test.ts", "db/schema/admin.ts",
  "pages/admin/index.svelte", "routes/admin/users.ts", "routes/api/admin/invites.ts", "routes/api/lists/subscribe.ts",
];
const covers = (entry: string, p: string) => (entry.endsWith("/") ? p.startsWith(entry) : p === entry);

test("every path the generated AGENTS.md lists as scaffold-owned is scaffold-owned (#219)", () => {
  const entries = listed();
  expect(entries.length).toBeGreaterThan(10);
  for (const e of entries) {
    const probe = e.endsWith("/") ? `${e}x.ts` : e;
    expect([e, scaffoldOwned(probe)]).toEqual([e, true]);
  }
});

test("every folder or file the ownership rule matches is named in the generated AGENTS.md (#219)", () => {
  const entries = listed();
  for (const p of SAMPLES) {
    expect([p, scaffoldOwned(p)]).toEqual([p, true]);
    expect([p, entries.some((e) => covers(e, p))]).toEqual([p, true]);
  }
});
