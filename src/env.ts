import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// bun loads .env, .env.local and .env.<mode> from the folder it runs in into process.env before any of our code runs, and `--no-env-file` or a
// bunfig cannot stop that for `bun src/index.ts` run in someone's app. Those files are the owner's secrets (and, in git's GIT_CONFIG_* keys, a
// way to run a command), so drop every key they name before the CLI or a child sees it.
// shortcut: a key the real environment also sets is dropped too (bun would have kept the real value); .env files naming PATH or HOME are not supported.
// The files bun 1.3.14 can open: opening the same path lets the file system fold case (`.ENV`) as it did for bun.
const FILES = [".env", ".env.local", ".env.development", ".env.production", ".env.test", ".env.development.local", ".env.production.local", ".env.test.local"];

export function dropDotenvKeys(dir: string): void {
  // All eight whatever NODE_ENV is now: a NODE_ENV set inside .env itself can change which ones bun chose.
  for (const f of FILES) {
    try {
      for (const k of Object.keys(parseEnv(readFileSync(`${dir}/${f}`, "utf8")))) delete process.env[k];
    } catch {} // missing or not a readable regular file: bun loaded nothing from it either
  }
}
