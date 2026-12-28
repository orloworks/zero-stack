// Bumped by `bun scripts/bump-void.ts`; bumping requires `bun run ci:full`.
export const CREATE_VOID = "1.21.1";
export const NODE_RANGE = "^24.22 || >=26.12";
export const TAILWIND = "4.3.5"; // tailwindcss and @tailwindcss/vite share a version
export const ZOD = "4.6.7"; // Void's own dev pin; zod is an optional peer of void
// The --admin and --payments tests and the svelte --auth signed-in test helper import these directly; same ranges as void@1.21.1 so one copy installs.
export const ADMIN_TEST_DEV_DEPS = { "better-sqlite3": "^13.2.0", "drizzle-orm": "^0.45.4" };
// void does not ship better-sqlite3's types; the type check in `vp check` reads the tests that import it. Installed beside ADMIN_TEST_DEV_DEPS.
export const SQLITE_TYPES = { "@types/better-sqlite3": "^9.6.0" };
// --payments: Better Auth's Stripe plugin and the stripe SDK (inside the plugin's peer range). better-auth is pinned to the version void's
// own range (^1.7.31) resolves, which the plugin peers (^1.7.32), so exactly one copy installs; the gate asserts it. Bump all three together.
export const PAYMENTS_DEPS = { "@better-auth/stripe": "1.7.32", "better-auth": "1.7.32", stripe: "23.2.0" };
// Svelte apps' verify: svelte-check type-checks .svelte files (tsc skips them). svelte-check 4.7 loads `typescript` and refuses 7 (its TS 7 path, --tsgo,
// needs 6 installed too), so svelte apps run TypeScript 6 in place of create-void's 7. Move both when svelte-check supports TS 7 alone.
export const SVELTE_CHECK = { svelteCheck: "4.7.8", typescript: "6.0.3" };
export const CLASS_VARIANCE_AUTHORITY = "0.7.1";
export const CLSX = "2.1.1";
export const TAILWIND_MERGE = "3.7.0";

// Void does not handle bun script approvals; the generated package.json trusts these (gate asserts it).
export const TRUSTED_DEPENDENCIES = ["esbuild", "workerd", "sharp"];

// Version pins forced on the generated app when an upstream release breaks a fresh scaffold; empty while none is needed.
// better-auth: one version for every app, PAYMENTS_DEPS's, so void's own range cannot install a second copy beside --payments (1.7.30 did,
// 2026-12-07); move both together when the Stripe plugin is bumped.
// svelte 5.62.0 (2026-12-19) deprecates `{@const}`, which the --stats admin page uses, so `svelte-check --fail-on-warnings` fails. Drop on the next
// void pin (PR #250 moves the page off `{@const}`).
// vite-plus 1.12.0 (2026-12-24, oxfmt 0.84) starts formatting .svelte files: the scaffold's `vp check --fix` then rewraps the template pages and the
// app's source-reading tests (tests/settings-pages.test.ts) fail. 1.11.1 does not. vite is its matching core. Drop on the next void pin.
export const OVERRIDES: Record<string, string> = {
  "better-auth": PAYMENTS_DEPS["better-auth"],
  svelte: "5.61.1",
  "vite-plus": "1.11.1",
  vite: "npm:@voidzero-dev/vite-plus-core@8.4.4001",
};

// The zero-stack the cross-version upgrade gate (matrix entry svelte-upgrade-baseline) scaffolds first: the previous release, v0.7.0 (its commit).
// Release step: move it to the release before the one being cut (docs/release-checklist.md step 6); the gate fetches it from GitHub.
export const UPGRADE_BASELINE = "c1b174e06957705f7240771dcf20115cf1a875d0";
