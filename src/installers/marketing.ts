import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { editFile, replaceAnchor } from "../anchor";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/marketing/svelte");
const SCHEMA = "db/schema.ts";
const DECLARATIONS = "tests/declarations.test.ts";
const LAYOUT = "pages/admin/layout.svelte";

// The lists file's checks, added to the admin declarations test: unique lower-case names, and a label and description to show. They run on the app's file and on bad examples.
const LIST_CHECKS = `// Names are what the database and the unsubscribe link keep, always lowercase; the label and description are what a subscriber is shown and agrees to.
function listProblems(lists: readonly { name: string; label: string; description: string }[]): string[] {
  const out = duplicates(lists.map((l) => l.name)).map((n) => \`the list "\${n}" is declared twice\`);
  for (const l of lists) {
    if (!l.name.trim()) out.push("a list needs a name");
    else if (l.name !== l.name.toLowerCase()) out.push(\`the list name "\${l.name}" must be lowercase\`);
    if (!l.label.trim() || !l.description.trim()) out.push(\`the list "\${l.name}" needs a label and a description\`);
  }
  return out;
}

// The other sites allowed to post the subscribe form: each exactly what a browser sends as Origin (scheme and host, no path), so the route compares like with like.
function originProblems(origins: readonly string[]): string[] {
  const out = duplicates(origins).map((o) => \`the origin "\${o}" is listed twice\`);
  for (const o of origins) {
    let url: URL | null = null;
    try {
      url = new URL(o);
    } catch {
      // not a URL: reported below
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.origin !== o) out.push(\`"\${o}" is not an origin: scheme and host only, such as https://www.acme.com\`);
  }
  return out;
}

it("the mailing lists are unique and lowercase, and the other form origins are origins", async () => {
  const { LISTS, FORM_ORIGINS } = await import("../src/app/lists");
  expect(listProblems(LISTS)).toEqual([]);
  expect(originProblems(FORM_ORIGINS)).toEqual([]);
});

it("the form origins check fails with the reason", () => {
  expect(originProblems(["https://www.acme.com", "http://localhost:4321", "https://www.acme.com", "https://www.acme.com/", "https://acme.com/join", "www.acme.com", "ftp://acme.com", "https://Acme.com"])).toEqual([
    'the origin "https://www.acme.com" is listed twice',
    '"https://www.acme.com/" is not an origin: scheme and host only, such as https://www.acme.com',
    '"https://acme.com/join" is not an origin: scheme and host only, such as https://www.acme.com',
    '"www.acme.com" is not an origin: scheme and host only, such as https://www.acme.com',
    '"ftp://acme.com" is not an origin: scheme and host only, such as https://www.acme.com',
    '"https://Acme.com" is not an origin: scheme and host only, such as https://www.acme.com',
  ]);
});

it("the lists check fails with the reason", () => {
  const list = (name: string, label = "L", description = "D") => ({ name, label, description });
  expect(listProblems([list("news"), list("news"), list("Daily"), list(" "), list("tips", "", "D")])).toEqual([
    'the list "news" is declared twice',
    'the list name "Daily" must be lowercase',
    "a list needs a name",
    'the list "tips" needs a label and a description',
  ]);
});

`;

// --marketing on svelte (#113): the lists file, the consent module and its pure core, the schema, the subscribe, confirm and unsubscribe pages and their routes, and their tests.
// #114: the admin Subscribers page and its CSV export route, and its entry in the admin navigation after Invites (or Users, without --invite-only).
// #117: the sign-up page's unticked checkbox (its action sends the answer as CONSENT_HEADER) and the Account page's Email preferences section and its action.
// It implies --admin and --turnstile (so --email and --auth), which supply the sender, the Turnstile secret guard and widget helper, the same-origin check and the declarations test.
// The auth.ts parts (the two deletion paths, the sign-up consent hook) come from the composer. Runs after installAdmin and installPayments, and so after the
// Turnstile and invite-only edits to the sign-up page and the admin edit to the Account page's loader.
export function installMarketing(dir: string): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  signUpConsent(dir);
  emailPreferences(dir);
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, '    { href: "/admin/features", label: "Features" },\n', '    { href: "/admin/subscribers", label: "Subscribers" },\n    { href: "/admin/features", label: "Features" },\n', LAYOUT));
  editFile(dir, SCHEMA, (s) => replaceAnchor(s, 'export * from "./schema/admin";\n', 'export * from "./schema/admin";\nexport * from "./schema/marketing";\n', SCHEMA));
  editFile(dir, DECLARATIONS, (s) => {
    s = replaceAnchor(s, 'const LISTS = ["features", "settings", "onboarding", "plans"];', 'const LISTS = ["features", "settings", "onboarding", "plans", "lists"];', DECLARATIONS);
    return replaceAnchor(s, 'it("the checks fail with the reason", () => {', `${LIST_CHECKS}it("the checks fail with the reason", () => {`, DECLARATIONS);
  });
}

const SIGN_UP = "pages/sign-up.svelte";
const SIGN_UP_SERVER = "pages/sign-up.server.ts";
const ACCOUNT = "pages/settings.svelte";
const ACCOUNT_SERVER = "pages/settings.server.ts";

// The checkbox at its own marker, unticked. With JavaScript the page posts it as "on" or "", without it the browser sends "on" only when ticked; the action
// always sets the header, so a header the browser sent itself never reaches Better Auth.
function signUpConsent(dir: string): void {
  editFile(dir, SIGN_UP, (s) => {
    s = replaceAnchor(s, '  import type { Props } from "./sign-up.server";\n', '  import type { Props } from "./sign-up.server";\n  import { SIGN_UP_CONSENT } from "../src/lib/consent-core";\n', SIGN_UP);
    s = replaceAnchor(s, '"cf-turnstile-response": "" }, { throwOnError: false })', '"cf-turnstile-response": "", emailConsent: "" }, { throwOnError: false })', SIGN_UP);
    return replaceAnchor(s, "    <!-- zero-stack:sign-up-consent -->\n", `    <p>
      <input id="email-consent" name="emailConsent" type="checkbox" checked={form.data.emailConsent === "on"} onchange={(e) => (form.data.emailConsent = e.currentTarget.checked ? "on" : "")} />
      <label for="email-consent">{SIGN_UP_CONSENT}</label>
    </p>
`, SIGN_UP);
  });
  editFile(dir, SIGN_UP_SERVER, (s) => {
    s = replaceAnchor(s, 'import { fields } from "../src/lib/fields";\n', 'import { fields } from "../src/lib/fields";\nimport { CONSENT_HEADER } from "../src/lib/consent-core";\n', SIGN_UP_SERVER);
    return replaceAnchor(s, ', f["cf-turnstile-response"])', ', f["cf-turnstile-response"], { [CONSENT_HEADER]: f.emailConsent === "on" ? "yes" : "no" })', SIGN_UP_SERVER);
  });
}

// The Email preferences section: a checkbox per declared list for a verified user, saved at once; the verify message for an unverified one.
function emailPreferences(dir: string): void {
  editFile(dir, ACCOUNT_SERVER, (s) => {
    s = replaceAnchor(s, 'import { adminAccess } from "../src/admin";\n', 'import { adminAccess, requireSameOrigin } from "../src/admin";\nimport { emailPreferences, saveEmailPreferences } from "../src/consent";\n', ACCOUNT_SERVER);
    s = replaceAnchor(s, "pageOutcome<{ changed?: true;", "pageOutcome<{ preferencesSaved?: true; changed?: true;", ACCOUNT_SERVER);
    s = replaceAnchor(
      s,
      "defineHandler((c) => {\n  const user = getUser();\n  return { user, admin: adminAccess(user), outcome: outcome.get(c) };",
      "defineHandler(async (c) => {\n  const user = getUser();\n  return { user, admin: adminAccess(user), preferences: await emailPreferences(user), outcome: outcome.get(c) };",
      ACCOUNT_SERVER,
    );
    return replaceAnchor(s, "export const actions = {\n", `export const actions = {
  // Email preferences: every declared list, ticked ("on") or not, at once and with no mail. Only for the signed-in user's own verified address (401, 403).
  saveEmailPreferences: defineHandler(async (c) => {
    requireSameOrigin(c);
    const f = await fields(c);
    await saveEmailPreferences(getUser(), (list) => f[\`list-\${list}\`] === "on");
    outcome.set(c, { preferencesSaved: true });
  }),
`, ACCOUNT_SERVER);
  });
  editFile(dir, ACCOUNT, (s) => {
    s = replaceAnchor(s, "  let { user, admin, outcome }: Props = $props();\n", `  let { user, admin, preferences, outcome }: Props = $props();

  // The form starts from the saved choices; after a save the page keeps what was ticked.
  // svelte-ignore state_referenced_locally
  const saving = useForm("/settings?saveEmailPreferences", Object.fromEntries((preferences ?? []).map((l): [string, string] => [\`list-\${l.name}\`, l.subscribed ? "on" : ""])), { throwOnError: false });
  let savingFailed = $state(false);
  async function savePreferences(e: SubmitEvent) {
    e.preventDefault();
    savingFailed = false;
    try {
      await saving.post();
    } catch {
      savingFailed = true;
    }
  }
`, ACCOUNT);
    return replaceAnchor(s, "    <!-- zero-stack:email-preferences -->\n", `    <section aria-labelledby="email-preferences-title">
      <h2 id="email-preferences-title">Email preferences</h2>
      {#if !preferences}
        <p>Verify your email to manage email preferences.</p>
      {:else}
        <form method="post" action="/settings?saveEmailPreferences" onsubmit={savePreferences}>
          {#each preferences as list (list.name)}
            <p>
              <input id="list-{list.name}" name="list-{list.name}" type="checkbox" checked={saving.data[\`list-\${list.name}\`] === "on"} onchange={(e) => (saving.data[\`list-\${list.name}\`] = e.currentTarget.checked ? "on" : "")} />
              <label for="list-{list.name}">{list.label}: {list.description}</label>
            </p>
          {/each}
          <button type="submit" disabled={saving.pending}>{saving.pending ? "Saving…" : "Save email preferences"}</button>
          {#if savingFailed || saving.error}<p role="alert">Something went wrong. Check your connection and try again.</p>
          {:else if outcome?.preferencesSaved}<p role="status">Email preferences saved.</p>{/if}
        </form>
      {/if}
    </section>
`, ACCOUNT);
  });
}
