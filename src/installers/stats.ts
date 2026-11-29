import { cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version } from "../../package.json";
import { editFile, replaceAnchor } from "../anchor";

const here = join(dirname(fileURLToPath(import.meta.url)), "../../template/stats/svelte");
const LAYOUT = "pages/admin/layout.svelte";
const USERS = '    { href: "/admin", label: "Users" },\n';

// --stats on svelte (spec #188): the stats module (the users section; the payments and marketing sections fill its anchors), its test, and the
// Overview page and loader. "Overview" goes first in the admin nav. It implies --admin, so it runs after installAdmin.
export function installStats(dir: string): void {
  cpSync(here, dir, { recursive: true, force: false, errorOnExist: true });
  editFile(dir, "src/stats.ts", (s) => replaceAnchor(s, 'export const ZERO_STACK = "__ZERO_STACK__";', `export const ZERO_STACK = ${JSON.stringify(version)};`, "src/stats.ts"));
  editFile(dir, LAYOUT, (s) => replaceAnchor(s, USERS, `    { href: "/admin/overview", label: "Overview" },\n${USERS}`, LAYOUT));
}
