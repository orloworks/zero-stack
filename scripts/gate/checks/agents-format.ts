// #220: the generated AGENTS.md keeps its markdown tables as written. `vp check --fix` pads every table row to its widest cell (about 28 KB of spaces
// in a full svelte app, read by every agent session), so the app's formatter must skip the file.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { importsAgents } from "../../../src/claude-import";
import { run } from "../../../src/pipeline";
import type { Ctx } from "../shared";

// The table rows of `text` whose cells are padded: a pipe row with a run of 3 or more spaces before a cell boundary. Rows are checked as the formatter
// writes them (`| a   | b   |`); code spans and prose lines that merely hold a pipe do not start with one.
export const paddedRows = (text: string): string[] => text.split("\n").filter((l) => /^\s*\|.*[ ]{3,}\|/.test(l));

export function claudeImportCheck(app: string): void {
  const claude = join(app, "CLAUDE.md");
  if (existsSync(claude) && !importsAgents(readFileSync(claude, "utf8"), app)) {
    throw new Error("CLAUDE.md must import AGENTS.md. Add @AGENTS.md on its own line.");
  }
}

// Right after the scaffold: no table row of AGENTS.md is padded. Every framework gets the file, so every permutation checks it.
export function agentsUnpaddedCheck(ctx: Ctx): void {
  const text = readFileSync(join(ctx.app, "AGENTS.md"), "utf8");
  const padded = paddedRows(text);
  if (padded.length) throw new Error(`AGENTS.md has ${padded.length} padded table rows (${text.length} bytes); the first: ${padded[0]!.slice(0, 120)}`);
  console.log(`gate: AGENTS.md has no padded table row (${text.length} bytes)`);
}

// After the app's own checks: `vp check` passes with AGENTS.md as written, and `vp check --fix` leaves it byte-identical (the formatter skips the file).
export async function agentsFormatCheck(ctx: Ctx): Promise<void> {
  const { app, vp } = ctx;
  const file = join(app, "AGENTS.md");
  const before = readFileSync(file);
  await run([vp, "check"], app);
  await run([vp, "check", "--fix"], app);
  claudeImportCheck(app);
  const after = readFileSync(file);
  if (!before.equals(after)) throw new Error(`vp check --fix changed AGENTS.md (${before.length} -> ${after.length} bytes): the app's formatter must skip it`);
  console.log("gate: vp check passes and vp check --fix leaves AGENTS.md byte-identical");
}
