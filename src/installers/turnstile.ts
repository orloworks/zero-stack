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
// Runs after installEmail, which also edits the sign-in form and loader (all anchors stay unique).
export function installTurnstile(dir: string, config: Config): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true }); // never overwrite a file the app already has
  // [the form's file, its action's file, the useForm defaults, the action's authCall body, the import line to add the helper's after, the helper's path]
  const page = (name: string): [string, string] => [`pages/${name}.svelte`, `pages/${name}.server.ts`];
  const forms: [string, string, string, string, string, string][] = [
    ["src/lib/SignInForm.svelte", "src/lib/auth-form.ts", '{ email: "", password: "", next }', '{ email: f.email ?? "", password: f.password ?? "" }', '  import type { AuthError } from "./auth-form";\n', "./turnstile"],
    [...page("sign-up"), '{ name: "", email: "", password: "" }', '{ name: f.name ?? "", email: f.email ?? "", password: f.password ?? "" }', IMPORT, "../src/lib/turnstile"],
    ...(config.email ? [[...page("forgot-password"), '{ email: "" }', '{ email: f.email ?? "", redirectTo: "/reset-password" }', IMPORT, "../src/lib/turnstile"] as [string, string, string, string, string, string]] : []),
  ];
  for (const [form, server, defaults, body, imp, helper] of forms) {
    editFile(dir, server, (s) => replaceAnchor(s, `${body})`, `${body}, ${FIELD})`, server));
    editFile(dir, form, (s) => {
      const indent = /^( *)<!-- zero-stack:turnstile -->$/m.exec(s)?.[1] ?? "";
      s = replaceAnchor(s, imp, `${imp}  import { mountTurnstile, type Turnstile } from "${helper}";\n`, form);
      s = replaceAnchor(s, `${defaults}, { throwOnError: false })`, `${defaults.slice(0, -2)}, "cf-turnstile-response": "" }, { throwOnError: false })`, form);
      s = replaceAnchor(s, STATE, `${STATE}  let token = $state<string | null>(null);
  let checkFailed = $state(false);
  let turnstileEl: HTMLElement | undefined = $state();
  let turnstile: Turnstile | undefined;
  $effect(() => {
    if (!turnstileEl) return;
    const t = (turnstile = mountTurnstile(turnstileEl, { onToken: (v) => (token = v), onError: () => (checkFailed = true) }));
    return () => t.dispose();
  });
`, form);
      s = replaceAnchor(s, SUBMIT, `    failed = false;
    form.data["cf-turnstile-response"] = turnstile?.token() ?? "";
    try {
      await form.post();
    } catch {
      failed = true;
    }
    turnstile?.reset(); // a token is good for one check
`, form);
      s = replaceAnchor(s, "disabled={form.pending}", "disabled={form.pending || !token}", form);
      return replaceAnchor(s, MARK, `<div bind:this={turnstileEl}></div>
${indent}{#if checkFailed}<p role="alert">Couldn't load the verification check. Reload the page to try again.</p>{:else if !token}<p role="status">Completing a quick check…</p>{/if}
`, form);
    });
  }
}
