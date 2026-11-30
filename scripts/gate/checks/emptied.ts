// The emptied-lists check (`--emptied`, run by `bun run ci`). An owner may empty every declared list. `as const` then types each element as `never`, so
// scaffold-owned code must read a list through a typed readonly array. A slip here failed three ci:full runs 20 minutes in (#169, #178, #141); this
// catches it on every push.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../../src/pipeline";
import type { Ctx } from "../shared";

// file, the declaration, its emptied form, and the text that proves the edit landed. A file the app doesn't have is skipped.
const LISTS: [string, RegExp, string, string][] = [
  ["src/app/features.ts", /export const FEATURES = \[[^\]]*\] as const;/, "export const FEATURES = [] as const;", "FEATURES = [] as const"],
  ["src/app/features.ts", /(export const PLAN_FEATURES[^=]*= )\{[^]*?\};/, "$1{};", "PLAN_FEATURES"],
  ["src/app/plans.ts", /export const PLANS = \[[^]*?\] as const/, "export const PLANS = [] as const", "PLANS = [] as const"],
  ["src/app/lists.ts", /export const LISTS = \[[^]*?\] as const/, "export const LISTS = [] as const", "LISTS = [] as const"],
];

// Empties every list the app declares and returns their names. A declaration the edit can't find throws: a silent no-op would pass for nothing.
export function emptyLists(app: string): string[] {
  const done: string[] = [];
  for (const [file, decl, emptied, want] of LISTS) {
    const path = join(app, file);
    if (!existsSync(path)) continue;
    const before = readFileSync(path, "utf8");
    if (want === "PLAN_FEATURES" && !before.includes("PLAN_FEATURES")) continue; // only with --payments and --admin
    const after = before.replace(decl, emptied);
    if (after === before || !after.includes(want === "PLAN_FEATURES" ? "= {};" : want)) throw new Error(`the gate could not empty ${want} in ${file}`);
    writeFileSync(path, after);
    done.push(want.split(" ")[0]!);
  }
  return done;
}

export async function emptiedGate(ctx: Ctx): Promise<void> {
  const { app } = ctx;
  const emptied = emptyLists(app);
  if (emptied.length === 0) throw new Error("--emptied needs a flag that declares a list (--admin, --payments or --marketing)");
  // The example routes gate on the example feature and plan, so an owner who empties the lists deletes them (the files' own comments say so).
  for (const r of ["routes/api/example-feature.ts", "routes/api/example-plan.ts"]) rmSync(join(app, r), { force: true });
  await run([process.execPath, "x", "vp", "check", "--fix"], app); // formatting only; the empty lists are what verify must accept
  await run([process.execPath, "run", "verify"], app);
  console.log(`gate: with ${emptied.join(", ")} emptied, verify passes`);
}
