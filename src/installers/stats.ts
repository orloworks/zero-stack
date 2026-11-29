import { createHash } from "node:crypto";
import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "../../package.json";
import { editFile, replaceAnchor } from "../anchor";
import type { Config } from "../flags";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/stats/svelte");
const LAYOUT = "pages/admin/layout.svelte";
const USERS = '    { href: "/admin", label: "Users" },\n';
const CONFIG_OPEN = "export default defineConfig({\n";

// Bindings that share a namespace_id on one Cloudflare account share counters, across Workers. Each app gets its own, a positive integer from its
// name, so a poller reading several apps from one IP is limited per app.
export const rateLimitNamespace = (name: string): string => String((parseInt(createHash("sha256").update(name).digest("hex").slice(0, 8), 16) % 2_000_000_000) + 1);

// --stats on svelte (spec #188): the stats module (the users section; the payments and marketing sections fill its anchors), its test, the
// Overview page and loader, and GET /api/stats with its secret helper and rate limit binding (Cloudflare's Rate Limiting, 30 per 60 s per IP,
// declared through Void's `cloudflare:` pass-through). "Overview" goes first in the admin nav. It implies --admin, so it runs after installAdmin.
export function installStats(dir: string, name: string, sections: Partial<Pick<Config, "marketing">> = {}): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  if (sections.marketing) installMarketingSection(dir);
  editFile(dir, "src/stats.ts", (s) => replaceAnchor(s, 'export const ZERO_STACK = "__ZERO_STACK__";', `export const ZERO_STACK = ${JSON.stringify(version)};`, "src/stats.ts"));
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, USERS, `    { href: "/admin/overview", label: "Overview" },\n${USERS}`, LAYOUT));
  const limit = `  "cloudflare": { "ratelimits": [{ "name": "STATS_RATE_LIMIT", "namespace_id": ${JSON.stringify(rateLimitNamespace(name))}, "simple": { "limit": 30, "period": 60 } }] },\n`;
  editFile(dir, "void.config.ts", (s) => replaceAnchor(s, CONFIG_OPEN, CONFIG_OPEN + limit, "void.config.ts"));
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
  cpSync(join(here, "../marketing"), dir, { recursive: true, force: false, errorOnExist: true });
  editFile(dir, "src/stats.ts", (s) => {
    s = replaceAnchor(s, SECTIONS, `    marketing: await (await import("./consent")).consentStats(now),\n${SECTIONS}`, "src/stats.ts");
    return replaceAnchor(s, KEYS, MARKETING_KEYS + KEYS, "src/stats.ts");
  });
  editFile(dir, "pages/admin/overview.svelte", (s) => replaceAnchor(s, TABLES, MARKETING_TABLES + TABLES, "pages/admin/overview.svelte"));
  const mock = `vi.mock("../src/consent", () => ({ consentStats: async () => ({ lists: {}, subscribers: 0, unsubscribed30d: 0 }) })); // tested in tests/stats-marketing.test.ts\n`;
  editFile(dir, "tests/stats.test.ts", (s) => replaceAnchor(s, USERS_TEST_IMPORT, mock + USERS_TEST_IMPORT, "tests/stats.test.ts"));
}