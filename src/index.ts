#!/usr/bin/env bun
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { argv, FEATURE_LIST, type FlagInput, parseFeature, validateFlags } from "./flags";
import { agentHandoff } from "./handoff";
import { attached, guidedInitSafe } from "./guided";
import { clackUi, fillPrompts, setupUi } from "./prompts";
import { preflight, scaffold } from "./pipeline";
import { upgrade } from "./upgrade";
import { dropDotenvKeys } from "./env";

const USAGE = `Usage: create-zero-stack <directory> [--framework react|vue|svelte|solid] ${FEATURE_LIST.map((f) => `[${argv(f).join(" ")}]`).join(" ")} [--yes]
       create-zero-stack upgrade [--add <add-on>]...   in a svelte app: move it to this version; --add also turns on ${FEATURE_LIST.map((f) => f.flag).join(", ")}`;

try {
  dropDotenvKeys(process.cwd());
  // Before parsing and the Node preflight: --help must work anywhere, and parseArgs would reject it as unknown.
  if (process.argv.slice(2).some((a) => a === "--help" || a === "-h")) {
    console.log(USAGE);
    process.exit(0);
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      framework: { type: "string" },
      yes: { type: "boolean" },
      add: { type: "string", multiple: true },
      ...Object.fromEntries(FEATURE_LIST.map((f) => [f.flag, { type: f.value ? ("string" as const) : ("boolean" as const) }])),
    },
  });
  if (positionals.length > 1) throw new Error(USAGE);
  preflight();
  if (positionals[0] === "upgrade") {
    const { add, ...rest } = values;
    if (Object.keys(rest).length) throw new Error("upgrade takes only --add <add-on>: run `bunx github:orloworks/zero-stack#v<new> upgrade [--add payments]` in the app.");
    process.exit(await upgrade(process.cwd(), console.log, undefined, add));
  }
  if (values.add) throw new Error("--add works only with upgrade, in an existing app: `upgrade --add payments`. For a new app, pass the flag itself (--payments).");
  // --yes: never prompt, even in a terminal (the same run as without one).
  const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY && !values.yes;
  if (!positionals.length && !interactive) throw new Error(USAGE);
  let input: Partial<FlagInput> = {
    name: positionals[0] && basename(resolve(positionals[0])),
    framework: values.framework ?? (interactive ? undefined : "svelte"), // the prompt defaults to svelte too; every add-on flag is svelte-only
    ...Object.fromEntries(FEATURE_LIST.map((f) => [f.key, parseFeature(f, (values as Record<string, string | boolean | undefined>)[f.flag])])),
  };
  // shortcut: bad flags are only reported after the prompts finish; validate-first if that annoys.
  if (interactive) input = await fillPrompts(input, clackUi);
  const { config, notes } = validateFlags(input as FlagInput);
  for (const n of notes) console.log(n);
  const target = positionals[0] ?? config.name;
  await scaffold(config, resolve(target));
  console.log(`\nDone. cd ${target} && bun dev`);
  const lines = interactive ? await guidedInitSafe(config, resolve(target), setupUi, attached) : agentHandoff(config).lines;
  for (const line of lines) console.log(line);
} catch (e) {
  console.error(`error: ${(e as Error).message}`);
  process.exit(1);
}
