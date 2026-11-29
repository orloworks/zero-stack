import { argv, FEATURE_LIST, type Config } from "./flags";
import { FIRST_DEPLOY_RULE, type Step, stepsFor } from "./setup";

// A doctor run: step id -> whether its verify passed. A step missing from it counts as not done.
export type DoctorResults = Record<string, boolean>;

export type Handoff = { flags: string[]; done: Step[]; human: Step[]; agent: Step[]; hints: string[]; lines: string[] };

// The agent handoff the CLI prints after the scaffold. Pure: the config and an optional doctor run decide every line.
export function agentHandoff(c: Config, doctor: DoctorResults = {}): Handoff {
  const flags = ["--framework", c.framework, ...FEATURE_LIST.filter((f) => c[f.key]).flatMap(argv)];
  const steps = stepsFor(c);
  const n = (s: Step) => `${steps.indexOf(s) + 1}. ${s.title}`;
  const done = steps.filter((s) => doctor[s.id] === true);
  const left = steps.filter((s) => doctor[s.id] !== true);
  const human = left.filter((s) => s.who === "human");
  const agent = left.filter((s) => s.who !== "human");
  const hints = [
    ...(c.auth && c.framework === "svelte" ? ["Account page: /settings (link it from your nav)."] : []),
    ...(c.payments ? ["Billing page: /billing. Put sandbox Stripe keys in .env, then bun run stripe:seed (docs/setup.md)."] : []),
    ...(c.admin ? ["To use /admin, sign up with an email on ADMIN_EMAILS and set your password from the link mailed to it."] : []),
  ];
  const list = (ss: Step[]) => (ss.length ? ss.map((s) => `  ${n(s)}`) : ["  none"]);
  const app = `${c.name} (${flags.join(" ")})`;
  const prompt = [
    `This is ${app}, a zero-stack Void app. Read AGENTS.md first; its Setup section lists every setup step in order.`,
    done.length ? `Done (bun run doctor): ${done.map(n).join("; ")}.` : "Nothing is checked as done yet: run bun run doctor first.",
    human.length
      ? `Human-only steps left, for the owner (bash scripts/setup-wizard.sh): ${human.map(n).join("; ")}. Never ask for, read or print a secret value.`
      : "No human-only steps are left.",
    agent.length ? `Your steps: ${agent.map(n).join("; ")}. Check each with bun run doctor.` : "No agent steps are left.",
    FIRST_DEPLOY_RULE,
  ];
  const lines = [
    "",
    "Agent handoff",
    `App: ${app}`,
    "Done:",
    ...(done.length ? list(done) : ["  nothing checked yet (bun run doctor)"]),
    `Human-only steps left${human.length ? " (bash scripts/setup-wizard.sh)" : ""}:`,
    ...list(human),
    "Agent steps:",
    ...list(agent),
    FIRST_DEPLOY_RULE,
    ...hints,
    "",
    "Paste this to your coding agent:",
    "",
    ...prompt,
  ];
  return { flags, done, human, agent, hints, lines };
}
