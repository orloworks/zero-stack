import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { editFile, replaceAnchor } from "../anchor";
import { MAIL_TS } from "./auth-ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/auth/email");
const PAGE = "pages/sign-in.svelte";
const SERVER = "pages/sign-in.server.ts";

// --email on svelte: the forgot/reset pages and their actions, the generated harness test, and the sign-in edits at the markers installAuth's page leaves.
// The mail callbacks themselves live in composeAuthTs.
export function installEmail(dir: string): void {
  cpSync(join(here, "svelte/pages"), join(dir, "pages"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/mail.ts"), MAIL_TS);
  cpSync(join(here, "tests"), join(dir, "tests"), { recursive: true });
  // Local sends need a sender (the dev inbox has no project slug to default from); replace it with an address on your mail domain.
  const auth = '  "auth": { "providers": ["email"] },';
  editFile(dir, "void.config.ts", (s) => replaceAnchor(s, auth, `${auth}\n  "email": { "from": "noreply@example.com" },`, "void.config.ts"));
  editFile(dir, SERVER, (s) => replaceAnchor(s, "({ error: outcome.get(c) })", '({ error: outcome.get(c), reset: c.req.query("reset") === "1" })', SERVER));
  editFile(dir, PAGE, (s) => {
    s = replaceAnchor(s, "  let { error }: Props = $props();\n", "  let { error, reset }: Props = $props();\n", PAGE);
    s = replaceAnchor(s, "  <!-- zero-stack:sign-in-notice -->\n", '  {#if reset}<p role="status">Password updated. Sign in with your new password.</p>{/if}\n', PAGE);
    return replaceAnchor(s, "    <!-- zero-stack:sign-in-forgot-link -->\n", '    <Link href="/forgot-password">Forgot password?</Link>\n', PAGE);
  });
}
