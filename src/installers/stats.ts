import { createHash } from "node:crypto";
import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "../../package.json";
import { editFile, replaceAnchor } from "../anchor";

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
export function installStats(dir: string, name: string): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  editFile(dir, "src/stats.ts", (s) => replaceAnchor(s, 'export const ZERO_STACK = "__ZERO_STACK__";', `export const ZERO_STACK = ${JSON.stringify(version)};`, "src/stats.ts"));
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, USERS, `    { href: "/admin/overview", label: "Overview" },\n${USERS}`, LAYOUT));
  const limit = `  "cloudflare": { "ratelimits": [{ "name": "STATS_RATE_LIMIT", "namespace_id": ${JSON.stringify(rateLimitNamespace(name))}, "simple": { "limit": 30, "period": 60 } }] },\n`;
  editFile(dir, "void.config.ts", (s) => replaceAnchor(s, CONFIG_OPEN, CONFIG_OPEN + limit, "void.config.ts"));
}
