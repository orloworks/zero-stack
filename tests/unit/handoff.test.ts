import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeAgentFiles } from "../../src/agent-files";
import { FEATURE_LIST, validateFlags } from "../../src/flags";
import { agentHandoff } from "../../src/handoff";
import { FIRST_DEPLOY_RULE, STEPS, stepsFor } from "../../src/setup";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const cfg = (o: object = {}) => validateFlags({ name: "app", framework: "svelte", ...o }).config;
const ALL = Object.fromEntries(FEATURE_LIST.filter((f) => !f.frameworks || f.frameworks.includes("svelte")).map((f) => [f.key, true]));
const ids = (ss: { id: string }[]) => ss.map((s) => s.id);
const text = (h: { lines: string[] }) => h.lines.join("\n");

test("the listed steps are exactly the registry's steps for the config, split by who, in order", () => {
  for (const o of [{}, { payments: true }, { secrets: true }, ALL, { framework: "react", auth: true }]) {
    const c = cfg(o);
    const h = agentHandoff(c);
    expect(h.done).toEqual([]);
    expect(ids(h.human)).toEqual(ids(stepsFor(c).filter((s) => s.who === "human")));
    expect(ids(h.agent)).toEqual(ids(stepsFor(c).filter((s) => s.who !== "human")));
    for (const s of stepsFor(c)) expect(text(h)).toContain(`${stepsFor(c).indexOf(s) + 1}. ${s.title}`);
    for (const s of STEPS.filter((s) => !s.on(c))) expect(text(h)).not.toContain(`. ${s.title}`);
  }
});

test("human steps: the bare app lists Cloudflare sign-in for the owner and the wizard", () => {
  const h = agentHandoff(cfg());
  expect(ids(h.human)).toEqual(["cloudflare-login"]);
  expect(text(h)).toContain("Human-only steps left (bash scripts/setup-wizard.sh):\n  1. Sign in to Cloudflare");
  expect(text(h)).toContain("App: app (--framework svelte)");
  expect(h.hints).toEqual([]);
});

test("no human steps left: doctor passed every human step", () => {
  const c = cfg({ auth: true });
  const doctor = Object.fromEntries(stepsFor(c).filter((s) => s.who === "human").map((s) => [s.id, true]));
  const h = agentHandoff(c, doctor);
  expect(h.human).toEqual([]);
  expect(text(h)).toContain("Human-only steps left:\n  none");
  expect(text(h)).toContain("No human-only steps are left.");
  expect(text(h)).not.toContain("setup-wizard");
});

test("doctor results: passed steps move to done, failed and missing ones stay left", () => {
  const c = cfg({ email: true });
  const h = agentHandoff(c, { "cloudflare-login": true, "cloudflare-connect": true, "email-from": false });
  expect(ids(h.done)).toEqual(["cloudflare-login", "cloudflare-connect"]);
  expect(ids([...h.done, ...h.human, ...h.agent]).sort()).toEqual(ids(stepsFor(c)).sort());
  expect(ids(h.agent)[0]).toBe("email-from");
  expect(text(h)).toContain("Done (bun run doctor): 1. Sign in to Cloudflare; 2. Connect the app to Cloudflare.");
});

test("payments: live Stripe steps are the owner's, the sandbox step is the agent's, and the Billing hint is folded in", () => {
  const h = agentHandoff(cfg({ payments: true }));
  expect(ids(h.human)).toContain("stripe-live-key");
  expect(ids(h.human)).toContain("stripe-webhook");
  expect(ids(h.agent)).toContain("stripe-sandbox");
  expect(h.hints).toEqual([
    "Account page: /settings (link it from your nav).",
    "Billing page: /billing. Put sandbox Stripe keys in .env, then bun run stripe:seed (docs/setup.md).",
  ]);
  expect(h.flags).toEqual(["--framework", "svelte", "--auth", "--payments"]);
});

test("Infisical: the flag keeps its value and the Infisical steps are listed", () => {
  const h = agentHandoff(cfg({ secrets: true }));
  expect(h.flags).toEqual(["--framework", "svelte", "--auth", "--secrets", "infisical"]);
  expect(ids(h.human)).toContain("infisical-login");
  expect(ids(h.agent)).toContain("infisical-link");
});

test("the admin hint carries over; react gets no Account hint", () => {
  expect(agentHandoff(cfg({ admin: true })).hints.at(-1)).toBe("To use /admin, sign up with an email on ADMIN_EMAILS and set your password from the link mailed to it.");
  expect(agentHandoff(cfg({ framework: "react", auth: true })).hints).toEqual([]);
});

test("the first-deploy rule is word for word in the handoff, its prompt, and AGENTS.md", () => {
  const c = cfg(ALL);
  const h = agentHandoff(c);
  expect(h.lines.filter((l) => l === FIRST_DEPLOY_RULE)).toHaveLength(2);
  expect(h.lines.at(-1)).toBe(FIRST_DEPLOY_RULE);
  const dir = mkTmp("zs-handoff-");
  writeFileSync(join(dir, "AGENTS.md"), "# Void\n");
  writeAgentFiles(dir, c);
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8").split(FIRST_DEPLOY_RULE)).toHaveLength(2);
});

// The rule is its own paragraph in AGENTS.md. This test used to pin a sha256 of the whole file (#173's "only the rule changed" check); every PR
// that edited AGENTS.md prose had to recompute it, which forced unrelated PRs into a stack (#229, #231, #232). Nothing pins the whole file
// now: sections with their own assertions (agent-files.test.ts, agents-ownership.test.ts, scaffold.test.ts) are covered; other prose, such as
// the Setup intro, is not.
test("AGENTS.md carries the first-deploy rule as a paragraph of its own", () => {
  const dir = mkTmp("zs-handoff-");
  writeFileSync(join(dir, "AGENTS.md"), "# Void\n");
  writeAgentFiles(dir, cfg({ ...ALL, deployWorkflow: false }));
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain(`\n\n${FIRST_DEPLOY_RULE}\n`);
});
