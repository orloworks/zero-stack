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
// It implies --admin and --turnstile (so --email and --auth), which supply the sender, the Turnstile secret guard and widget helper, the same-origin check and the declarations test.
// The auth.ts parts (the two deletion paths) come from the composer. Runs after installAdmin and installPayments.
export function installMarketing(dir: string): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, '    { href: "/admin/features", label: "Features" },\n', '    { href: "/admin/subscribers", label: "Subscribers" },\n    { href: "/admin/features", label: "Features" },\n', LAYOUT));
  editFile(dir, SCHEMA, (s) => replaceAnchor(s, 'export * from "./schema/admin";\n', 'export * from "./schema/admin";\nexport * from "./schema/marketing";\n', SCHEMA));
  editFile(dir, DECLARATIONS, (s) => {
    s = replaceAnchor(s, 'const LISTS = ["features", "settings", "onboarding", "plans"];', 'const LISTS = ["features", "settings", "onboarding", "plans", "lists"];', DECLARATIONS);
    return replaceAnchor(s, 'it("the checks fail with the reason", () => {', `${LIST_CHECKS}it("the checks fail with the reason", () => {`, DECLARATIONS);
  });
}
