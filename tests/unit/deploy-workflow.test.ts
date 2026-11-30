import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { validateFlags } from "../../src/flags";
import { composeDeployWorkflow } from "../../src/installers/deploy-workflow";
import { deployWorkflowProblems } from "../../scripts/gate/checks/deploy-workflow";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const cfg = (o: object = {}) => validateFlags({ name: "app", framework: "svelte", deployWorkflow: true, ...o }).config;

// #168: Void's `void init --github` output at the pin, changed to the owner's policy (push to main and workflow_dispatch only, verify before deploy).
test("the workflow passes the policy check for every flag set it can be made with", () => {
  for (const o of [{}, { turnstile: true }, { email: true }, { marketing: true, payments: true, storage: true, secrets: true }])
    expect(deployWorkflowProblems(composeDeployWorkflow(cfg(o))), JSON.stringify(o)).toEqual([]);
});

test("the policy check refuses another trigger, a deploy before verify, a missing verify and an unpinned action", () => {
  const ok = composeDeployWorkflow(cfg());
  expect(deployWorkflowProblems(ok.replace("  workflow_dispatch:\n", "  workflow_dispatch:\n  pull_request:\n"))).toContain("triggers are push, workflow_dispatch, pull_request, not exactly push and workflow_dispatch");
  expect(deployWorkflowProblems(ok.replace("branches: [main]", "branches: [main, dev]"))).toContain("push runs on main, dev, not main only");
  expect(deployWorkflowProblems(ok.replace("run: bun run verify", "run: echo skipped"))).toContain("no step runs bun run verify");
  const swapped = ok.replace(/( {6}- name: Verify\n.*\n)([\s\S]*)$/, (_, v: string, rest: string) => rest + v);
  expect(deployWorkflowProblems(swapped)).toContain("bun run verify does not run before the deploy step");
  expect(deployWorkflowProblems(ok.replace(/actions\/checkout@[0-9a-f]{40}/, "actions/checkout@v6"))).toContain("actions/checkout@v6 is not pinned to a commit sha");
});

test("Turnstile apps build with the repository's site key and refuse to deploy without it; email apps pass --require-email", () => {
  const bare = composeDeployWorkflow(cfg());
  expect(bare).not.toContain("TURNSTILE");
  expect(bare).not.toContain("--require-email");
  const t = composeDeployWorkflow(cfg({ turnstile: true }));
  expect(t).toContain("VITE_TURNSTILE_SITE_KEY: ${{ vars.VITE_TURNSTILE_SITE_KEY }}");
  expect(t).toContain('[ -n "$VITE_TURNSTILE_SITE_KEY" ] ||');
  expect(composeDeployWorkflow(cfg({ email: true }))).toContain("bunx void deploy --platform cloudflare --require-email");
});

test("actionlint accepts the workflow, when it is on PATH", () => {
  if (!Bun.which("actionlint")) return;
  const dir = mkTmp("zs-actionlint-");
  for (const o of [{}, { turnstile: true, email: true }]) {
    const f = `${dir}/void-deploy.yml`;
    writeFileSync(f, composeDeployWorkflow(cfg(o)));
    const r = Bun.spawnSync(["actionlint", f]);
    expect(r.stdout.toString() + r.stderr.toString()).toBe("");
    expect(r.exitCode).toBe(0);
  }
});
