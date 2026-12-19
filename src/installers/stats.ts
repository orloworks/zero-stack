import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "../../package.json";
import { editFile, replaceAnchor } from "../anchor";
import { copyNew } from "./shared";
import type { Config } from "../flags";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/stats/svelte");
const paymentsHere = join(dirname(fileURLToPath(import.meta.url)), "../../template/stats/payments");
const LAYOUT = "pages/admin/layout.svelte";
const USERS = '    { href: "/admin", label: "Users" },\n';
const CONFIG_OPEN = "export default defineConfig({\n";

// Bindings that share a namespace_id on one Cloudflare account share counters, across Workers. Each app gets its own, a positive integer from its
// name, so a poller reading several apps from one IP is limited per app.
export const rateLimitNamespace = (name: string): string => String((parseInt(createHash("sha256").update(name).digest("hex").slice(0, 8), 16) % 2_000_000_000) + 1);

// --stats on svelte (spec #188): the stats module (the users section; the payments and marketing sections fill its anchors), its test, the
// Overview page and loader, and GET /api/stats with its secret helper and rate limit binding (Cloudflare's Rate Limiting, 30 per 60 s per IP,
// declared through Void's `cloudflare:` pass-through). "Overview" goes first in the admin nav. It implies --admin, so it runs after installAdmin.
export function installStats(dir: string, name: string, sections: Partial<Pick<Config, "marketing" | "payments">> = {}): void {
  copyNew(here, dir);
  if (sections.marketing) installMarketingSection(dir);
  editFile(dir, "src/stats.ts", (s) => replaceAnchor(s, 'export const ZERO_STACK = "__ZERO_STACK__";', `export const ZERO_STACK = ${JSON.stringify(version)};`, "src/stats.ts"));
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, USERS, `    { href: "/admin/overview", label: "Overview" },\n${USERS}`, LAYOUT));
  const limit = `  "cloudflare": { "ratelimits": [{ "name": "STATS_RATE_LIMIT", "namespace_id": ${JSON.stringify(rateLimitNamespace(name))}, "simple": { "limit": 30, "period": 60 } }] },\n`;
  editFile(dir, "void.config.ts", (s) => replaceAnchor(s, CONFIG_OPEN, CONFIG_OPEN + limit, "void.config.ts"));
  if (sections.payments) installPaymentsSection(dir, !!sections.marketing);
}

const SECTIONS = "    // zero-stack:stats-sections\n";
const KEYS = "// zero-stack:stats-keys\n";
const TABLES = "  <!-- zero-stack:stats-tables -->\n";
const USERS_TEST_IMPORT = 'const { FORMAT, personProblems, readStats } = await import("../src/stats");\n';
const MARKETING_KEYS = `import { LISTS } from "./app/lists";
import type { ListDecl } from "./lib/consent-core";

// The marketing section's keys: fixed names, and each declared list's name.
for (const k of ["marketing", "lists", "confirmed", "pending", "subscribers", "unsubscribed30d", ...(LISTS as readonly ListDecl[]).map((l) => l.name)]) KEYS.add(k);
`;
const MARKETING_TABLES = `  <table>
    <caption>Mailing lists</caption>
    <thead>
      <tr>
        <th scope="col">List</th>
        <th scope="col">Confirmed</th>
        <th scope="col">Pending</th>
      </tr>
    </thead>
    <tbody>
      {#each Object.entries(stats.marketing.lists) as [list, n] (list)}
        <tr><td>{list}</td><td>{n.confirmed}</td><td>{n.pending}</td></tr>
      {/each}
    </tbody>
  </table>
  <table>
    <caption>Subscribers</caption>
    <thead>
      <tr>
        <th scope="col">Count</th>
        <th scope="col">Number</th>
      </tr>
    </thead>
    <tbody>
      <tr><td>Confirmed on at least one list</td><td>{stats.marketing.subscribers}</td></tr>
      <tr><td>Unsubscribed in the last 30 days</td><td>{stats.marketing.unsubscribed30d}</td></tr>
    </tbody>
  </table>
`;

// --stats --marketing (#192): subscribers per list and unsubscribes, read through the consent module's consentStats (never the tables), shown on the Overview.
function installMarketingSection(dir: string): void {
  copyNew(join(here, "../marketing"), dir);
  editFile(dir, "src/stats.ts", (s) => {
    s = replaceAnchor(s, SECTIONS, `    marketing: await (await import("./consent")).consentStats(now),\n${SECTIONS}`, "src/stats.ts");
    return replaceAnchor(s, KEYS, MARKETING_KEYS + KEYS, "src/stats.ts");
  });
  editFile(dir, "pages/admin/overview.svelte", (s) => replaceAnchor(s, TABLES, MARKETING_TABLES + TABLES, "pages/admin/overview.svelte"));
  const mock = `vi.mock("../src/consent", () => ({ consentStats: async () => ({ lists: {}, subscribers: 0, unsubscribed30d: 0 }) })); // tested in tests/stats-marketing.test.ts\n`;
  editFile(dir, "tests/stats.test.ts", (s) => replaceAnchor(s, USERS_TEST_IMPORT, mock + USERS_TEST_IMPORT, "tests/stats.test.ts"));
}
// #191, with --payments: the payments section (src/stats-payments.ts and its test), in readStats, in the no-person walk (its keys, the declared plan
// names and a currency's shape) and on the Overview.
function installPaymentsSection(dir: string, marketing: boolean): void {
  copyNew(paymentsHere, dir);
  const STATS = "src/stats.ts";
  const edits: [string, string][] = [
    ['import type { SQL } from "void/db";\n', 'import type { SQL } from "void/db";\nimport { PAYMENTS_KEYS, PAYMENTS_META, paymentsStats } from "./stats-payments";\n'],
    ["    // zero-stack:stats-sections", "    payments: await paymentsStats(now),\n    // zero-stack:stats-sections"],
    ["// zero-stack:stats-keys\n", "for (const k of PAYMENTS_KEYS) KEYS.add(k);\n// zero-stack:stats-keys\n"],
    ["const META = new Map([", "const META = new Map([...PAYMENTS_META, "],
  ];
  editFile(dir, STATS, (s) => edits.reduce((t, [anchor, to]) => replaceAnchor(t, anchor, to, STATS), s));
  const TEST = "tests/stats.test.ts", IMPORT = 'const { FORMAT, personProblems, readStats } = await import("../src/stats");';
  const stub = '// The payments section has its own test (tests/stats-payments.test.ts), with the subscription table and a fake Stripe.\nvi.mock("../src/stats-payments", () => ({ PAYMENTS_KEYS: [], PAYMENTS_META: [], paymentsStats: async () => undefined }));\n';
  editFile(dir, TEST, (s) => replaceAnchor(s, IMPORT, stub + IMPORT, TEST));
  // With both sections each section's test seeds only its own tables, so it stands in for the other section's reader.
  if (marketing) {
    const M = "tests/stats-marketing.test.ts", M_IMPORT = 'const { consentStats } = await import("../src/consent");';
    editFile(dir, M, (s) => replaceAnchor(s, M_IMPORT, stub + M_IMPORT, M));
    const P = "tests/stats-payments.test.ts", P_IMPORT = 'const { paymentsStats } = await import("../src/stats-payments");';
    const consent = '// The marketing section has its own test (tests/stats-marketing.test.ts), with the consent tables.\nvi.mock("../src/consent", () => ({ consentStats: async () => ({ lists: {}, subscribers: 0, unsubscribed30d: 0 }) }));\n';
    editFile(dir, P, (s) => replaceAnchor(s, P_IMPORT, consent + P_IMPORT, P));
  }
  const PAGE = "pages/admin/overview.svelte", TABLES = "  <!-- zero-stack:stats-tables -->", SCRIPT_END = "</script>\n";
  editFile(dir, PAGE, (s) => replaceAnchor(replaceAnchor(s, SCRIPT_END, MONEY + SCRIPT_END, PAGE), TABLES, BILLING + TABLES, PAGE));
}

// Amounts are minor units; the currency's own digits turn them into money. A function in the script, not a constant declared in the markup:
// Svelte 5.62 warns on `{@const}` (svelte-check fails on warnings) and its replacement, `{const f = $derived(...)}`, does not parse before 5.56,
// which the app's svelte range (create-void's ^5.53.9) allows. See docs/facts.md.
const MONEY = `
  const money = (amount: number, currency: string) => {
    const f = new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() });
    return f.format(amount / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2));
  };
`;

// The Billing tables and the MRR lines.
const BILLING = `  {#if stats.payments}
    <table>
      <caption>Billing</caption>
      <thead>
        <tr>
          <th scope="col">Plan</th>
          <th scope="col">Active</th>
          <th scope="col">Trialing</th>
          <th scope="col">Past due</th>
        </tr>
      </thead>
      <tbody>
        {#each Object.entries(stats.payments.plans) as [plan, n] (plan)}
          <tr><td>{plan}</td><td>{n.active}</td><td>{n.trialing}</td><td>{n.pastDue}</td></tr>
        {/each}
      </tbody>
    </table>
    <table>
      <caption>Subscriptions</caption>
      <thead>
        <tr>
          <th scope="col">Count</th>
          <th scope="col">Number</th>
        </tr>
      </thead>
      <tbody>
        <tr><td>On a trial</td><td>{stats.payments.trialing}</td></tr>
        <tr><td>Past due</td><td>{stats.payments.pastDue}</td></tr>
        <tr><td>Canceled in the last 30 days</td><td>{stats.payments.canceled30d}</td></tr>
      </tbody>
    </table>
    {#if stats.payments.mrr}
      {#each stats.payments.mrr as m (m.currency)}
        <p>Monthly recurring revenue ({m.currency.toUpperCase()}): <data value={m.amount}>{money(m.amount, m.currency)}</data></p>
      {/each}
      <p>Revenue is at list prices: discounts, tax and per-subscription prices are not included, and trials are left out.</p>
    {:else}
      <p role="alert">Couldn't read prices from Stripe, so revenue is not shown.</p>
    {/if}
  {/if}
`;
