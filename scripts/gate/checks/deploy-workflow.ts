// Module 0b: --deploy-workflow (#168). The workflow file exists only with the flag, runs on exactly a push to main and workflow_dispatch, runs
// `bun run verify` before the deploy step in the same job, pins every action to a sha, and passes actionlint when it is on PATH.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEPLOY_WORKFLOW } from "../../../src/installers/deploy-workflow";
import type { Ctx } from "../shared";

type Step = { name?: string; uses?: string; run?: string };
type Workflow = { on?: Record<string, { branches?: string[] } | null>; jobs?: Record<string, { steps?: Step[] }> };

// Every way the workflow breaks the owner's policy; empty when it holds. Also run by tests/unit/deploy-workflow.test.ts on the composer.
export function deployWorkflowProblems(text: string): string[] {
  const wf = Bun.YAML.parse(text) as Workflow;
  const out: string[] = [];
  const triggers = Object.keys(wf.on ?? {});
  if (triggers.length !== 2 || !triggers.includes("push") || !triggers.includes("workflow_dispatch"))
    out.push(`triggers are ${triggers.join(", ")}, not exactly push and workflow_dispatch`);
  const branches = wf.on?.push?.branches ?? [];
  if (branches.length !== 1 || branches[0] !== "main") out.push(`push runs on ${branches.join(", ") || "every branch"}, not main only`);
  const jobs = Object.values(wf.jobs ?? {});
  const job = jobs.find((j) => j.steps?.some((s) => s.run?.includes("void deploy")));
  if (!job) return [...out, "no step runs void deploy"];
  if (jobs.length !== 1) out.push(`${jobs.length} jobs, not one: verify must gate the deploy in the same job`);
  const steps = job.steps ?? [];
  const deploy = steps.findIndex((s) => s.run?.includes("void deploy"));
  const verify = steps.findIndex((s) => s.run?.trim() === "bun run verify");
  if (verify < 0) out.push("no step runs bun run verify");
  else if (verify > deploy) out.push("bun run verify does not run before the deploy step");
  for (const s of steps) if (s.uses && !/@[0-9a-f]{40}$/.test(s.uses)) out.push(`${s.uses} is not pinned to a commit sha`);
  return out;
}

export function deployWorkflowChecks(ctx: Ctx): void {
  const { config, app } = ctx;
  const file = join(app, DEPLOY_WORKFLOW);
  if (!config.deployWorkflow) {
    if (existsSync(join(app, ".github"))) throw new Error("deploy workflow: .github/ exists without --deploy-workflow");
    return;
  }
  if (!existsSync(file)) throw new Error(`deploy workflow: ${DEPLOY_WORKFLOW} is missing`);
  const problems = deployWorkflowProblems(readFileSync(file, "utf8"));
  if (problems.length) throw new Error(`deploy workflow: ${problems.join("; ")}`);
  const lint = Bun.which("actionlint");
  if (lint) {
    const r = Bun.spawnSync([lint, file]);
    if (r.exitCode !== 0) throw new Error(`deploy workflow: actionlint failed:\n${r.stdout.toString()}${r.stderr.toString()}`);
  }
  console.log(`gate: ${DEPLOY_WORKFLOW} runs on a push to main and workflow_dispatch only, verify before the deploy, actions pinned${lint ? ", actionlint clean" : " (actionlint not on PATH)"}`);
}
