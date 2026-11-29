import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { editFile, replaceAnchor } from "../anchor";
import type { Config } from "../flags";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/auth/turnstile");
const MARK = "<!-- zero-stack:turnstile -->\n";
const IMPORT = '  import { Link, useForm } from "@void/svelte";\n';
const STATE = "  let alertEl: HTMLElement | undefined = $state();\n";
const SUBMIT = "    failed = false;\n    try {\n      await form.post();\n    } catch {\n      failed = true;\n    }\n";
// The widget's form field: Cloudflare's widget adds it to the form for a plain POST, and the page copies the token into it for a script submit.
const FIELD = 'f["cf-turnstile-response"]';

// --turnstile on svelte: the helper, the startup guard and their tests (env.ts comes from the composer), plus the widget at each page's marker.
// Each page's action passes the widget's field to authCall, which sends it to the captcha plugin as x-captcha-response.
// Runs after installEmail, which also edits sign-in's page and loader (all anchors stay unique).
export function installTurnstile(dir: string, config: Config): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true }); // never overwrite a file the app already has
  // [page, the useForm defaults, the action's authCall body]
  const pages: [string, string, string][] = [
    ["sign-in", '{ email: "", password: "" }', '{ email: f.email ?? "", password: f.password ?? "" }'],
    ["sign-up", '{ name: "", email: "", password: "" }', '{ name: f.name ?? "", email: f.email ?? "", password: f.password ?? "" }'],
    ...(config.email ? [["forgot-password", '{ email: "" }', '{ email: f.email ?? "", redirectTo: "/reset-password" }'] as [string, string, string]] : []),
  ];
  for (const [name, defaults, body] of pages) {
    const server = `pages/${name}.server.ts`, page = `pages/${name}.svelte`;
    editFile(dir, server, (s) => replaceAnchor(s, `${body})`, `${body}, ${FIELD})`, server));
    editFile(dir, page, (s) => {
      s = replaceAnchor(s, IMPORT, `${IMPORT}  import { mountTurnstile, type Turnstile } from "../src/lib/turnstile";\n`, page);
      s = replaceAnchor(s, `${defaults}, { throwOnError: false })`, `${defaults.slice(0, -2)}, "cf-turnstile-response": "" }, { throwOnError: false })`, page);
      s = replaceAnchor(s, STATE, `${STATE}  let token = $state<string | null>(null);
  let checkFailed = $state(false);
  let turnstileEl: HTMLElement | undefined = $state();
  let turnstile: Turnstile | undefined;
  $effect(() => {
    if (!turnstileEl) return;
    const t = (turnstile = mountTurnstile(turnstileEl, { onToken: (v) => (token = v), onError: () => (checkFailed = true) }));
    return () => t.dispose();
  });
`, page);
      s = replaceAnchor(s, SUBMIT, `    failed = false;
    form.data["cf-turnstile-response"] = turnstile?.token() ?? "";
    try {
      await form.post();
    } catch {
      failed = true;
    }
    turnstile?.reset(); // a token is good for one check
`, page);
      s = replaceAnchor(s, "disabled={form.pending}", "disabled={form.pending || !token}", page);
      return replaceAnchor(s, MARK, `<div bind:this={turnstileEl}></div>
    {#if checkFailed}<p role="alert">Couldn't load the verification check. Reload the page to try again.</p>{:else if !token}<p role="status">Completing a quick check…</p>{/if}
`, page);
    });
  }
}
