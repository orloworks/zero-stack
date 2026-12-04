// The sourcemap-warning check (#223, run in the `--emptied --payments` gate). `vp test` of a --payments app (Vite's transform prints these) must print no
// `Sourcemap for ".../stripe/..." points to missing source files` line (219 of them buried every verify), and must still print the same
// warning for any other module: a planted app module with a real `//# sourceMappingURL` whose map names a source that is not there.
// The control's paths say nothing about the vendor, so a filter on the vendor name cannot swallow it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnTracked } from "../../../src/children";
import type { Ctx } from "../shared";

const WARNING = /Sourcemap for ".*" points to missing source files/;
const CONTROL = "src/lib/zs-gate-control.js";

export async function sourcemapChecks(ctx: Ctx): Promise<void> {
  const { app, vp } = ctx;
  mkdirSync(join(app, "src/lib"), { recursive: true });
  writeFileSync(join(app, CONTROL), "export const control = 1;\n//# sourceMappingURL=zs-gate-control.js.map\n");
  writeFileSync(join(app, `${CONTROL}.map`), JSON.stringify({ version: 3, file: "zs-gate-control.js", sources: ["./zs-gate-original.ts"], names: [], mappings: "AAAA" }));
  writeFileSync(join(app, "src/lib/zs-gate-control.d.ts"), "export const control: number;\n");
  writeFileSync(join(app, "tests/zs-gate-control.test.ts"), 'import { expect, it } from "vite-plus/test";\nimport { control } from "../src/lib/zs-gate-control.js";\n\nit("loads the control module", () => expect(control).toBe(1));\n');

  const p = spawnTracked([vp, "test"], { cwd: app, stdio: ["ignore", "pipe", "pipe"] });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if ((await p.exited) !== 0) throw new Error(`sourcemap warnings: vp test failed:\n${out}${err}`);
  const warnings = `${out}\n${err}`.split("\n").filter((l) => WARNING.test(l));

  const control = warnings.filter((l) => l.includes("zs-gate-control"));
  if (control.length === 0) throw new Error(`sourcemap warnings: the planted app module's warning was swallowed; warnings seen: ${warnings.length}`);
  console.log(`gate: the non-stripe control still prints: ${control[0]!.trim()}`);
  const stripe = warnings.filter((l) => /stripe/i.test(l));
  if (stripe.length) throw new Error(`sourcemap warnings: ${stripe.length} test warnings are for stripe, first: ${stripe[0]}`);
  console.log("gate: no stripe sourcemap warnings");
}
