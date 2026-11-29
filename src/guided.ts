import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./flags";
import { agentHandoff, type DoctorResults } from "./handoff";
import type { Ui } from "./prompts";
import { STEPS, stepsFor } from "./setup";

// Runs a command in the app with the terminal attached, or with its output captured (stdin closed); resolves to the exit code.
export type Term = (cmd: string[], cwd: string, capture?: boolean) => Promise<{ code: number; out: string }>;

export const attached: Term = async (cmd, cwd, capture = false) => {
  // Ctrl-C goes to the whole foreground group: it stops the child, and init goes on to doctor and the handoff.
  const ignore = () => {};
  process.on("SIGINT", ignore);
  try {
    // Not spawnTracked: a detached child sits outside the foreground group and could not read the terminal. void is not on PATH outside package scripts.
    const p = Bun.spawn(cmd, {
      cwd,
      env: { ...process.env, PATH: `${join(cwd, "node_modules/.bin")}:${process.env.PATH}` },
      stdio: capture ? ["ignore", "pipe", "ignore"] : ["inherit", "inherit", "inherit"],
    });
    const out = capture ? await new Response(p.stdout as ReadableStream).text() : "";
    return { code: await p.exited, out };
  } finally {
    process.off("SIGINT", ignore);
  }
};

// Guided init after the scaffold: "Set up now?" (default yes). Yes runs the Cloudflare sign-in, the steps marked beforeWizard, the setup wizard and
// doctor; a step that fails or is stopped skips to doctor. No goes straight to the handoff. Returns the lines to print: doctor's output, then the handoff.
export async function guidedInit(c: Config, dir: string, ui: Pick<Ui, "confirm">, term: Term): Promise<string[]> {
  if (!(await ui.confirm("Set up now?"))) return agentHandoff(c).lines;
  const sh = (cmd: string, capture = false) => term(["bash", "-c", cmd], dir, capture);
  const login = STEPS.find((s) => s.id === "cloudflare-login")!;
  const first = [{ verify: login.verify, cmd: login.exec! }, ...stepsFor(c).flatMap((s) => (s.beforeWizard ? [{ verify: s.verify, cmd: s.beforeWizard }] : []))];
  let stopped = false;
  for (const s of first) {
    if ((await sh(s.verify, true)).code === 0) continue; // already done
    if ((await sh(s.cmd)).code !== 0) { stopped = true; break; }
  }
  if (!stopped && existsSync(join(dir, "scripts/setup-wizard.sh"))) await term(["bash", "scripts/setup-wizard.sh"], dir);
  const { out } = await term(["bash", "scripts/doctor.sh"], dir, true);
  return ["", ...out.trimEnd().split("\n"), ...agentHandoff(c, doctorResults(c, out)).lines];
}

// Doctor's output -> step id -> passed. A step row's label is exactly `<n>. <title>` (composeDoctor); other rows match no step.
export function doctorResults(c: Config, out: string): DoctorResults {
  const byLabel = new Map(stepsFor(c).map((s, i) => [`${i + 1}. ${s.title}`, s.id]));
  const doctor: DoctorResults = {};
  for (const m of out.matchAll(/^(PASS|FAIL|NOT CHECKED) +(.+)$/gm)) {
    const id = byLabel.get(m[2]!);
    if (id) doctor[id] = m[1] === "PASS";
  }
  return doctor;
}

// What index.ts calls: init has made the app, so any error here prints a note and the plain handoff instead of failing (init exits 0).
export async function guidedInitSafe(c: Config, dir: string, ui: Pick<Ui, "confirm">, term: Term): Promise<string[]> {
  try {
    return await guidedInit(c, dir, ui, term);
  } catch (e) {
    return ["", `Guided setup stopped: ${(e as Error).message}. Run bash scripts/setup-wizard.sh and bun run doctor yourself.`, ...agentHandoff(c).lines];
  }
}
