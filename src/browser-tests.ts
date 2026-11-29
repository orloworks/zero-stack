import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./flags";

const part = (name: string) => readFileSync(join(import.meta.dir, "../template/browser-tests", `${name}.md`), "utf8");
const invited = (c: Config) =>
  `\n${c.inviteOnly ? "Sign-up is invite-only, so an invited address" : "An address on `ADMIN_EMAILS`"} gets "Set your password" instead of "Verify your email"; its link lands on \`/reset-password\`, where the spec picks the password.\n`;

// docs/browser-tests.md for svelte apps (#138): a recipe only; no browser dependency or test file ships. Flag sections only with their flag.
export const composeBrowserTestsDoc = (c: Config): string =>
  part("base") +
  (c.auth ? part("auth") : "") +
  (c.turnstile ? part("turnstile") : "") +
  (c.email ? part("email") + (c.inviteOnly || c.admin ? invited(c) : "") : "");
