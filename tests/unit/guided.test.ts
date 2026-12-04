import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateFlags } from "../../src/flags";
import { attached, guidedInit, guidedInitSafe, type Term } from "../../src/guided";
import { agentHandoff } from "../../src/handoff";
import { STEPS, stepsFor } from "../../src/setup";
import { tmpMaker } from "./tmp";
const mkTmp = tmpMaker();

const cfg = (o: object = {}) => validateFlags({ name: "app", framework: "svelte", ...o }).config;
const app = () => {
  const dir = mkTmp("zs-guided-");
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts/setup-wizard.sh"), "");
  return dir;
};
// Doctor output with steps 1 and 2 passing and every other step failing.
const doctorOut = (c = cfg()) =>
  ["PASS         Local env (void env check)", ...stepsFor(c).map((s, i) => `${i < 2 ? "PASS" : "FAIL"}         ${i + 1}. ${s.title}`), "", "3 passed, 1 failed, 0 not checked."].join("\n") + "\n";

// A fake runner: every verify fails (nothing done yet), `codes` overrides an exit code by command; records each command in order.
const fake = (codes: Record<string, number> = {}) => {
  const calls: string[] = [];
  const term: Term = async (cmd, _cwd, capture) => {
    const k = cmd[0] === "bash" && cmd[1] === "-c" ? cmd[2]! : cmd.join(" ");
    calls.push(capture ? `capture: ${k}` : k);
    if (k === "bash scripts/doctor.sh") return { code: 1, out: doctorOut() };
    return { code: codes[k] ?? (capture ? 1 : 0), out: "" };
  };
  return { calls, term };
};
const ui = (answer: boolean) => {
  const asked: string[] = [];
  return { asked, ui: { confirm: async (m: string) => (asked.push(m), answer) } };
};
const VERIFY = { login: "capture: void cloudflare status", connect: "capture: grep -q cloudflare .void/project.json" };

test("yes runs the sign-in, connect, the wizard, doctor and the handoff, in that order", async () => {
  const f = fake(), u = ui(true);
  const lines = await guidedInit(cfg(), app(), u.ui, f.term);
  expect(u.asked).toEqual(["Set up now?"]);
  expect(f.calls).toEqual([VERIFY.login, "void cloudflare login", VERIFY.connect, "void connect --platform cloudflare", "bash scripts/setup-wizard.sh", "capture: bash scripts/doctor.sh"]);
  // Doctor's output comes first, then the handoff built from its results.
  const text = lines.join("\n");
  expect(text.indexOf("PASS         1. Sign in to Cloudflare")).toBeLessThan(text.indexOf("Agent handoff"));
  expect(lines.slice(-agentHandoff(cfg()).lines.length)).toEqual(agentHandoff(cfg(), { "cloudflare-login": true, "cloudflare-connect": true, deploy: false }).lines);
  expect(text).toContain("Done:\n  1. Sign in to Cloudflare\n  2. Connect the app to Cloudflare");
});

test("yes skips a step whose verify already passes", async () => {
  const f = fake({ "void cloudflare status": 0, "grep -q cloudflare .void/project.json": 0 });
  await guidedInit(cfg(), app(), ui(true).ui, f.term);
  expect(f.calls).toEqual([VERIFY.login, VERIFY.connect, "bash scripts/setup-wizard.sh", "capture: bash scripts/doctor.sh"]);
});

test("no skips straight to the handoff, the same lines as without a terminal", async () => {
  const f = fake();
  expect(await guidedInit(cfg(), app(), ui(false).ui, f.term)).toEqual(agentHandoff(cfg()).lines);
  expect(f.calls).toEqual([]);
});

test("a wizard that exits 1 with steps left still reaches doctor and the handoff", async () => {
  const f = fake({ "bash scripts/setup-wizard.sh": 1 });
  const lines = await guidedInit(cfg(), app(), ui(true).ui, f.term);
  expect(f.calls.slice(-2)).toEqual(["bash scripts/setup-wizard.sh", "capture: bash scripts/doctor.sh"]);
  expect(lines).toContain("Agent handoff");
});

test("Ctrl-C during the wizard (exit 130) behaves the same", async () => {
  const f = fake({ "bash scripts/setup-wizard.sh": 130 });
  const lines = await guidedInit(cfg(), app(), ui(true).ui, f.term);
  expect(f.calls.slice(-2)).toEqual(["bash scripts/setup-wizard.sh", "capture: bash scripts/doctor.sh"]);
  expect(lines).toContain("Agent handoff");
});

test("a stopped sign-in skips connect and the wizard, and still ends with doctor and the handoff", async () => {
  const f = fake({ "void cloudflare login": 130 });
  const lines = await guidedInit(cfg(), app(), ui(true).ui, f.term);
  expect(f.calls).toEqual([VERIFY.login, "void cloudflare login", "capture: bash scripts/doctor.sh"]);
  expect(lines).toContain("Agent handoff");
});

test("the registry marks only the connect step to run before the wizard", () => {
  expect(STEPS.filter((s) => s.beforeWizard).map((s) => s.id)).toEqual(["cloudflare-connect"]);
  expect(STEPS.find((s) => s.id === "cloudflare-connect")!.beforeWizard).toBe("void connect --platform cloudflare");
});

// The real runner: Ctrl-C reaches the whole foreground group; the child stops and init carries on (exit 0), and the handler is removed after.
test("Ctrl-C during an attached command stops only the command; init carries on", async () => {
  const script = `import { attached } from ${JSON.stringify(join(import.meta.dir, "../../src/guided.ts"))};
const r = await attached(["bash", "-c", "kill -INT 0; sleep 5"], process.cwd());
console.log("code=" + r.code, "listeners=" + process.listenerCount("SIGINT"));`;
  // Its own process group, so `kill -INT 0` hits only the test's child and its bash, like a terminal's Ctrl-C.
  const p = Bun.spawn([process.execPath, "-e", script], { cwd: mkTmp("zs-guided-"), detached: true, stdout: "pipe" });
  expect(await p.exited).toBe(0);
  expect((await new Response(p.stdout).text()).trim()).toBe("code=130 listeners=0");
});

test("the attached runner finds void in node_modules/.bin and captures stdout only when asked", async () => {
  const dir = mkTmp("zs-guided-");
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/void"), "#!/bin/sh\necho fake-void \"$@\"\n", { mode: 0o755 });
  expect(await attached(["bash", "-c", "void status"], dir, true)).toEqual({ code: 0, out: "fake-void status\n" });
});

// In a pseudo-terminal: --yes means no prompt at all (the directory is then required, as without a terminal); without it the CLI prompts.
// Returns when the CLI exits or, with `until`, as soon as that text is on screen (the CLI is then stopped; its code is null).
// The 20s limit is for a loaded machine: a fixed 4s wait put this test within a second of bun's 5s default and failed a push at load 40.
const inPty = async (args: string[], until?: string) => {
  let out = "";
  const p = Bun.spawn([process.execPath, "src/index.ts", ...args], {
    cwd: join(import.meta.dir, "../.."),
    terminal: { cols: 120, rows: 40, data(_t, d) { out += new TextDecoder().decode(d); } },
  });
  const limit = Date.now() + 20_000;
  while (p.exitCode === null && Date.now() < limit && !(until && out.includes(until))) await Bun.sleep(50);
  const code = p.exitCode;
  if (code === null) p.kill();
  await p.exited;
  return { code, out };
};

test("in a terminal, --yes prompts for nothing; without it the CLI asks", async () => {
  const yes = await inPty(["--yes"]);
  expect(yes.code).toBe(1);
  expect(yes.out).toContain("Usage: create-zero-stack");
  expect(yes.out).not.toContain("Project name");
  const asked = await inPty([], "Project name");
  expect(asked.code).toBeNull(); // still waiting on the prompt
  expect(asked.out).toContain("Project name");
}, 45_000);

test("an error inside guided init prints a note and the plain handoff instead of failing", async () => {
  const term: Term = async () => { throw new Error("spawn bash ENOENT"); };
  const lines = await guidedInitSafe(cfg(), app(), ui(true).ui, term);
  expect(lines[1]).toBe("Guided setup stopped: spawn bash ENOENT. Run bash scripts/setup-wizard.sh and bun run doctor yourself.");
  expect(lines.slice(2)).toEqual(agentHandoff(cfg()).lines);
});
