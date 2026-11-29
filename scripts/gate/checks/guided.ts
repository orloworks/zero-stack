// Module 9: guided init through a pseudo-terminal (`--guided`, entry `svelte-guided`), which replaces the scaffold and the HTTP checks. It runs
// `src/index.ts` from this working tree in a PTY, answers every prompt "n" ("Set up now?" included), and checks the handoff and the app's verify.
import { join } from "node:path";
import { spawnTracked } from "../../../src/children";
import { FEATURE_LIST } from "../../../src/flags";
import { run } from "../../../src/pipeline";
import type { Ctx } from "../shared";

const CLI = join(import.meta.dir, "../../../src/index.ts");
const SETUP = "Set up now?";

export async function guidedGate(ctx: Ctx): Promise<void> {
  const { app, root, name } = ctx;
  let out = "";
  const answered = new Set<string>();
  // Each prompt is answered once, when its message first shows (clack redraws it on submit). "n" submits a confirm as no.
  const p = spawnTracked([process.execPath, CLI, name, "--framework", "svelte"], {
    cwd: root,
    terminal: {
      cols: 200, rows: 50,
      data(t, d) {
        out += new TextDecoder().decode(d);
        for (const m of [...FEATURE_LIST.map((f) => f.prompt), SETUP]) if (!answered.has(m) && out.includes(m)) { answered.add(m); t.write("n"); }
      },
    },
  });
  const code = await p.exited;
  const text = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
  console.log(`gate: guided init transcript:\n${text}`);
  if (code !== 0) throw new Error(`guided init exited ${code}`);
  if (!answered.has(SETUP)) throw new Error(`guided init never asked "${SETUP}"`);
  for (const want of ["Agent handoff", "Paste this to your coding agent:"]) if (!text.includes(want)) throw new Error(`guided init output has no "${want}"`);
  // No: doctor never ran.
  if (/^(PASS|FAIL) {2,}/m.test(text)) throw new Error("guided init ran doctor after a no");
  await run([process.execPath, "run", "verify"], app);
  console.log("gate: guided init (no) printed the handoff; bun run verify passed");
}
