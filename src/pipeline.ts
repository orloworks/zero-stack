import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAgentFiles } from "./agent-files";
import type { Config } from "./flags";
import { installAdmin } from "./installers/admin";
import { installAuth } from "./installers/auth";
import { installDeployWorkflow } from "./installers/deploy-workflow";
import { installLint } from "./installers/lint";
import { installMarketing } from "./installers/marketing";
import { installPayments } from "./installers/payments";
import { ignoreLine } from "./installers/shared";
import { addNotices } from "./ownership";
import { UPGRADE_TMP, writeRecord } from "./manifest";
import { writeSetupFiles } from "./setup";
import { installStorage } from "./installers/storage";
import { installShadcn } from "./installers/shadcn";
import { installStats } from "./installers/stats";
import { installTailwind } from "./installers/tailwind";
import { installZodRpc } from "./installers/zod-rpc";
import { CREATE_VOID, NODE_RANGE, OVERRIDES, SVELTE_CHECK, TRUSTED_DEPENDENCIES } from "./versions";
import { anchorError, editJson, needKey } from "./anchor";
import { onTerminate, spawnTracked, terminating } from "./children";

export type Run = (cmd: string[], cwd: string) => Promise<void>;

export const run: Run = async (cmd, cwd) => {
  // stdin is closed: a detached child in the background process group would stop on a TTY read.
  const code = await spawnTracked(cmd, { cwd, stdio: ["ignore", "inherit", "inherit"] }).exited;
  if (terminating()) await new Promise(() => {}); // the signal handler is cleaning up and will exit
  if (code !== 0) throw new Error(`${cmd.join(" ")} failed`);
};

// Void needs real Node on PATH even under bun; process.versions.node is unreliable under bun.
export function preflight(): void {
  const r = Bun.spawnSync(["node", "--version"]);
  const m = r.exitCode === 0 && /^v(\d+)\.(\d+)/.exec(r.stdout.toString());
  const ok = m && (+m[1] === 24 ? +m[2] >= 22 : +m[1] === 26 ? +m[2] >= 12 : +m[1] > 26);
  if (!ok) throw new Error(`Node ${NODE_RANGE} required on PATH (found ${m ? m[0] : "none"}).`);
}

const VERIFY_BLOCK = `
<!-- zero-stack:verify -->
Run \`bun run verify\` before finishing any task; it must pass.
<!-- /zero-stack:verify -->
`;

// Anchored edits to the pinned create-void output; a missing anchor is a hard error.
function addAppScripts(targetDir: string, config: Config): void {
  editJson(targetDir, "package.json", (pkg) => {
    if (!pkg.scripts?.postinstall) throw anchorError("scripts.postinstall", "package.json");
    const svelte = config.framework === "svelte";
    // svelte-check type-checks the .ts files in the tsconfig too, so it replaces tsc rather than running beside it.
    const typeCheck = svelte ? "svelte-check --tsconfig ./tsconfig.json --fail-on-warnings" : "tsc --noEmit";
    if (svelte) Object.assign(needKey(pkg, "devDependencies", "package.json"), { "svelte-check": SVELTE_CHECK.svelteCheck, typescript: SVELTE_CHECK.typescript });
    Object.assign(pkg.scripts, {
      verify: `void prepare && vp check && ${typeCheck} && vp build && vp test`,
      test: "vp test",
      "db:reset": "void db reset --yes",
      doctor: "bash scripts/doctor.sh",
      ...(config.secrets && { "secrets:pull": "bun --no-env-file scripts/secrets.ts pull", "secrets:push": "bun --no-env-file scripts/secrets.ts push" }),
    });
    // Void does not handle bun script approvals.
    // create-void writes `engines` only for an app that is not inside a repository, so `upgrade` (and a scaffold in a monorepo) would differ without this.
    pkg.engines = { node: NODE_RANGE };
    pkg.trustedDependencies = TRUSTED_DEPENDENCIES;
    pkg.overrides = { ...pkg.overrides, ...OVERRIDES };
    // bun leaves a direct dependency's own spec in place (the `vite` alias), so set those too.
    for (const deps of [pkg.dependencies, pkg.devDependencies]) for (const [name, v] of Object.entries(OVERRIDES)) if (deps?.[name]) deps[name] = v;
  });
  // @void/svelte ships .ts source that imports with .ts extensions; svelte-check reports those unless the app allows them (which needs noEmit).
  if (config.framework === "svelte")
    editJson(targetDir, "tsconfig.json", (ts) => Object.assign(needKey(ts, "compilerOptions", "tsconfig.json"), { allowImportingTsExtensions: true, noEmit: true }));
  const agents = join(targetDir, "AGENTS.md");
  if (!readFileSync(agents, "utf8").includes("<!--/injected-by-void-->")) throw anchorError("<!--/injected-by-void-->", "AGENTS.md");
  appendFileSync(agents, VERIFY_BLOCK);
  const template = join(dirname(fileURLToPath(import.meta.url)), "../template");
  cpSync(join(template, "tests"), join(targetDir, "tests"), { recursive: true });
  // #167: the example test-only route (react, vue and solid stay as v0.1).
  if (config.framework === "svelte") cpSync(join(template, "test-routes"), join(targetDir, "routes"), { recursive: true });
  if (config.secrets) {
    cpSync(join(template, "secrets/scripts"), join(targetDir, "scripts"), { recursive: true });
    // create-void's tsconfig `include` lists directories, so `tsc --noEmit` (verify) skips scripts/ unless it is added.
    editJson(targetDir, "tsconfig.json", (ts) => {
      if (!Array.isArray(ts.include)) throw anchorError("include", "tsconfig.json");
      if (!ts.include.includes("scripts")) ts.include.push("scripts"); // --payments may have added it
    });
    // The pull's temp file sits beside .env; .env itself is ignored by installAuth (secrets implies auth).
    ignoreLine(targetDir, ".env.pull-tmp");
  }
}

export async function scaffold(config: Config, targetDir: string, exec: Run = run): Promise<void> {
  const existed = existsSync(targetDir);
  if (existed && readdirSync(targetDir).length > 0) throw new Error(`Target directory ${targetDir} is not empty.`);
  // Delete only what zero-stack created: a target that existed (empty) is emptied, not removed.
  const cleanup = () => {
    if (!existed) return rmSync(targetDir, { recursive: true, force: true });
    for (const e of readdirSync(targetDir)) rmSync(join(targetDir, e), { recursive: true, force: true });
  };
  const dispose = onTerminate(cleanup);
  try {
    await exec(
      [process.execPath, "x", `create-void@${CREATE_VOID}`, config.name, "--toolchain", "vite-plus",
        "--framework", config.framework, "--starter", "sqlite", "--deploy", "none", "--git"],
      dirname(targetDir),
    );
    // Also catches a pre-existing target (`create-zero-stack .`) where create-void wrote elsewhere.
    if (!existsSync(join(targetDir, "package.json")))
      throw new Error(`create-void did not produce ${join(targetDir, "package.json")}; it works in ${join(dirname(targetDir), config.name)}, the target directory is ${targetDir}.`);
    // Installers edit deps; the single `bun install` below picks them up.
    installLint(targetDir);
    if (config.tailwind) installTailwind(targetDir);
    if (config.zodRpc) installZodRpc(targetDir);
    if (config.shadcn) installShadcn(targetDir);
    if (config.auth) installAuth(targetDir, config);
    if (config.storage) installStorage(targetDir, config);
    if (config.admin) installAdmin(targetDir, config);
    if (config.payments) installPayments(targetDir, config);
    if (config.marketing) installMarketing(targetDir); // after admin: it edits the admin schema line and declarations test
    if (config.stats) installStats(targetDir, config.name, config); // after admin: it edits the admin nav
    if (config.deployWorkflow) installDeployWorkflow(targetDir, config);
    addAppScripts(targetDir, config);
    await exec([process.execPath, "install"], targetDir);
    // Leaves the auth migration generated, not applied to any database.
    if (config.auth) await exec([join(targetDir, "node_modules/.bin/void"), "db", "generate"], targetDir);
    writeAgentFiles(targetDir, config); // before vp check so the block gets formatted too
    writeSetupFiles(targetDir, config);
    // Svelte apps record what they were made from (react, vue and solid stay as v0.1): the notice goes on before formatting, the record after it.
    const record = config.framework === "svelte";
    if (record) {
      ignoreLine(targetDir, UPGRADE_TMP);
      addNotices(targetDir);
    }
    // create-void output fails its own `vp check` on formatting (docs/facts.md).
    // Lint fixes go in a pass of their own first: in a single `vp check --fix`, fixes that add lines (split type imports) leave the
    // type-aware rules reporting against the old lines, so every disable comment below a split reads as unused (Vite+ 1.8.0).
    // That pass's exit is ignored; the check after it is the gate.
    await exec([join(targetDir, "node_modules/.bin/vp"), "lint", "--fix"], targetDir).catch(() => undefined);
    await exec([join(targetDir, "node_modules/.bin/vp"), "check", "--fix"], targetDir);
    if (record) writeRecord(targetDir, config);
  } catch (e) {
    cleanup();
    throw e;
  } finally {
    dispose();
  }
}
