import { readdirSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// bun loads .env, .env.local and .env.<mode> from the folder it runs in into process.env before any of our code runs, and `--no-env-file` or a
// bunfig cannot stop that for `bun src/index.ts` run in someone's app. Those files are the owner's secrets (and, in git's GIT_CONFIG_* keys, a
// way to run a command), so drop every key they name before the CLI or a child sees it.
// shortcut: a key the real environment also sets is dropped too (bun would have kept the real value); .env files naming PATH or HOME are not supported.
export function dropDotenvKeys(dir: string): void {
  for (const f of readdirSync(dir)) {
    if (f !== ".env" && !f.startsWith(".env.")) continue;
    try {
      for (const k of Object.keys(parseEnv(readFileSync(`${dir}/${f}`, "utf8")))) delete process.env[k];
    } catch {} // not a readable regular file: bun loaded nothing from it either
  }
}
