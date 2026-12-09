# zero-stack — Spec V4 (wave 1: auth add-ons and storage; wave 2: admin)

`create-zero-stack` scaffolds a Void (Cloudflare Workers) app by wrapping the official
`create-void` and layering opinionated extras on top. Personal-first tool, published
publicly without support promises. Replaces the V3 blueprint.

## Repo

Single package, bun. No monorepo. MIT license.

```
src/
  index.ts          # entry: preflight, flags/prompts, run pipeline
  flags.ts          # flag parsing + fail-fast validation
  prompts.ts        # @clack/prompts, fills the same config object
  guided.ts         # guided init after the scaffold: "Set up now?", sign-in, connect, wizard, doctor, handoff
  pipeline.ts       # create-void run, installers, install, failure cleanup
  versions.ts       # pinned create-void / void / dep versions (hand-bumped)
  installers/       # tailwind, shadcn, zodRpc, auth, auth-ts (composes auth.ts), account-deletion,
                    # email, turnstile, invite-only, admin, storage (anchored string replace)
template/           # file slices copied by installers
docs/cloudflare-routing.md   # single source, see Routing docs
tests/
```

## Pipeline

1. Preflight: spawn `node --version`, require `^24.22 || >=26.12` (Void needs real Node
   on PATH even under bun; `process.versions.node` is unreliable under bun).
2. Target dir must be new or empty. On any failure, delete a directory zero-stack created; a pre-existing empty target is emptied, not removed.
3. Validate flags, fail fast with a one-line fix. Implied flags are declared once in
   `FEATURES` (`src/flags.ts`) and each is announced: `--shadcn` enables `--tailwind`;
   `--account-deletion`, `--email`, `--turnstile`, `--storage` and `--secrets` enable `--auth`;
   `--invite-only` and `--admin` enable `--email` (and so `--auth`); `--marketing` enables `--admin` and `--turnstile` (and so `--email` and `--auth`): the `requires` field of
   a `FEATURES` row is one key or a list of keys, and the prompts and the optional config key follow every one.
   `--shadcn` requires `--framework react`; `--account-deletion`, `--email`,
   `--turnstile`, `--invite-only`, `--admin`, `--payments` and `--marketing` require `--framework svelte` (D33).
4. Run pinned `bunx create-void@<pin> <name> --toolchain vite-plus --framework <fw>
   --starter sqlite --deploy none --git`. It always installs and cannot be prevented.
5. Apply installers by anchored string replace against the known generated output of the
   pinned version. A missing anchor is a hard error (caught by tests on every pin bump).
6. Run `vp check --fix` in the new app: untouched `create-void` output fails its own
   `vp check` on formatting in 11 files (see `docs/facts.md`). Re-test on every pin bump.
7. Add `trustedDependencies: ["esbuild","workerd","sharp"]` to package.json (Void does
   not handle bun script approvals). Verified by the scaffold gate. Also write the `overrides`
   in `src/versions.ts` (empty since create-void 1.11.0; see `docs/facts.md`).
8. Write the routing block into `AGENTS.md` and a `.mcp.json` with the Cloudflare Docs
   MCP (`https://docs.mcp.cloudflare.com/mcp`). Re-run `bun install` if deps changed.
9. Svelte only (react, vue and solid output is unchanged, byte for byte, with three exceptions: #156, the `--shadcn` alias fix, which changes react's `vite.config.ts` (`--shadcn` is react only); create-void 1.12's lint config, which forced small edits to the react, vue and solid templates so their apps lint clean; and #144, a security fix that gives their sign-in and sign-up forms `method="post"`, so a submit before the page has loaded its script never puts the password in the URL). The formatting run of step 6 happens last, after step 8 and the setup files; around it:
   before it, add the notice to every scaffold-owned file (`src/ownership.ts`: one path rule; a comment on line 1, on line 2 under a shebang, an HTML comment in a svelte or markdown file; none in JSON)
   and add `.zero-stack/upgrade-tmp` to the app's `.gitignore`; after it, write `.zero-stack/manifest.json` and `.zero-stack/base.json` (`src/manifest.ts`).

## Upgrade seam (svelte; spec #100, ADR 0001 and 0002)

- **Manifest** (`.zero-stack/manifest.json`): `formatVersion` (1), `zeroStack` (the version), `config` (exactly what `scaffold()` takes: name, framework, every flag) and
  `migrations` (sha256 of `db/migrations/*.sql` in name order, null with none). The SQL is byte-identical between two scaffolds; names, timestamps and the journal differ, so only the SQL is hashed (`docs/facts.md`).
- **Base copy** (`.zero-stack/base.json`): every generated file by path as `{ mode, encoding, content }` (`utf8`, or `base64` for binary), as zero-stack wrote it after formatting.
  One fixed skip list (`skipped` in `src/manifest.ts`): `.env` and `.env.*`, `node_modules`, `.git`, `dist`, `.void`, `.void-wrangler.jsonc`, `.wrangler`, `.cloudflare`,
  `bun.lock`, `db/migrations`, `*.tsbuildinfo`, `.DS_Store`, and `.zero-stack/` itself. Both files are `JSON.stringify(_, null, 2)` so `vp check` (which scans the folder) passes.
- **Ownership** (`scaffoldOwned` in `src/ownership.ts`): scaffold-owned are `auth.ts`, `src/` except `src/app/`, `pages/admin/` except `layout.svelte`, `routes/admin/`,
  `routes/api/admin/`, `routes/api/lists/`, `routes/api/files/[name].ts`, `routes/api/stats.ts`, `middleware/10.admin.ts`, `db/schema/`, `tests/`, `scripts/` and `docs/setup.md`. Everything else is app-owned.
  Ownership is a label (the notice, `AGENTS.md`, the report); it does not decide what an upgrade overwrites.
- **`upgrade`** (`bunx github:orloworks/zero-stack#v<new> upgrade`, in the app; `upgrade` is not a valid app name; its only option is `--add`, below). Refuses, changing nothing, with no manifest, outside a git
  work tree, or with uncommitted or untracked changes. Scaffolds the running version with the manifest's configuration into `.zero-stack/upgrade-tmp/<name>` (removed first if
  left over, and always after), decides every file from (the app's file, the base copy, the new version's copy), then writes: untouched, replaced (new file mode); unchanged upstream, left; both changed,
  `git merge-file` with labels `your app` / `zero-stack <old> (your last upgrade)` / `zero-stack <new> (new)`, conflicts left as markers, listed, exit 1; new, written when the path is free and merged against an empty base when not;
  removed upstream, deleted when untouched and kept when edited; deleted by the app, stays deleted; binary changed on both sides, a file/folder clash, or a path through a symlinked folder: kept, listed and counted as a conflict (exit 1). Refuses `core.autocrlf=true`, a symlinked `.zero-stack` or record file, and, before scaffolding, any recorded path on the skip list (compared without regard to case), with a backslash, a NUL or a part ending in a dot or space. Any symlink at a path or on its way makes the path "kept (outside your app)" or "not a file in your app". Modes recorded are only the executable bit; only replaced and added files are chmodded. A merge error aborts before any write.
  It then replaces the manifest and base copy with the new scaffold's and prints one line per changed file, then a summary: `Summary: n replaced, n added, n removed, n merged, n kept, n in conflict.`; a line `You edited <path>, which zero-stack owns.` plus the app-owned file where the change belongs (`src/app/settings.ts`, `src/app/onboarding.ts`, `src/app/features.ts`, `src/app/plans.ts`, `src/app/auth.ts`, else a pointer to `AGENTS.md`) for every merged, conflicted or kept scaffold-owned file the app edited; `package.json changed: run \`bun install\`.` (or, with `package.json` in conflict, `package.json is in conflict: resolve it, then run \`bun install\`.`); the `void db generate` reminder when the migration hash changed; and last, whenever anything was written, the two undo commands (`git checkout .`, `git clean -fd`). An app already current prints `Nothing to do: your app is already current.` and exits 0, with no undo commands. The record files are rewritten only when their bytes differ: when only they changed, it prints `No file of yours changed; .zero-stack/ now records the new version.` and the undo commands. Two recorded paths that differ only by case are refused with their own message.
  It never commits, never touches `.env` or migrations, and writes only inside the app (a recorded path with `..` or an absolute path is refused).
- **Gate** (`svelte-upgrade` in `scripts/matrix.ts`; the gate-only flag `--upgrade`; logic in `scripts/gate/checks/upgrade.ts`, so the `ci:full` hash covers it, as it does `scripts/gate.ts` and every file under `scripts/gate/`, nested folders included): scaffold, edit `src/app/onboarding.ts`, a setting in `src/app/settings.ts` (dropping `routes/api/example-settings.ts`, which that orphans), a feature in `src/app/features.ts` (dropping `routes/api/example-feature.ts`) and, in the `svelte-upgrade-payments` entry, a plan added to `src/app/plans.ts` (#105), age the app four ways,
  run the upgrade, assert exit 0, no conflict, scaffold-owned files and `.zero-stack/` equal to a fresh scaffold's, the edit intact, and `bun run verify` green.
- **`upgrade --add <add-on>`** (#162; repeatable; the name is a flag from `FEATURES` without the dashes, `secrets` meaning `--secrets infisical`). The recorded configuration plus the
  added flags goes through `validateFlags` (implied flags come along and are printed; an unknown name or one the app's framework lacks is refused before anything is scaffolded, naming the add-ons that framework has; a manifest value that is not a boolean is refused first, as in a plain upgrade), and the same merge runs.
  Output, before the per-file lines: `--<flag> is already on.` for each flag that was, the implied-flag notes, `Added: --a, --b.`; after the schema line: a pointer to `docs/setup.md` and `bun run doctor`.
  Every upgrade also prints `Your .env lacks A, B: …` for key names (never values) that the new scaffold's `.env` has and the app's has not (`export KEY=`, leading spaces and `KEY = v` count; a `.env` that is not a regular file is not read); `.env` is never written. Run from a newer version it upgrades and adds in one merge.
  `--add` without `upgrade` is refused; there is no `--remove`.
  Gate (`svelte-upgrade-add`; the gate-only form `--admin --add payments --add marketing`): scaffolds the starting flags, runs `upgrade --add`, asserts no conflict, an untouched `.env` and `db/migrations`, the report lines,
  and that every file equals the new base copy (so the app equals a fresh scaffold of both sets); then appends the lacking `.env` keys, runs `bun install` and `void db generate` (exactly one new migration), and runs every ordinary check module on the result.
- **Cross-version gate** (`svelte-upgrade-baseline`; gate-only flag `--baseline`): scaffolds `UPGRADE_BASELINE` (`src/versions.ts`, so the `ci:full` hash covers it; a commit sha until a release tag writes a manifest, then that tag)
  from GitHub with `bun x github:orloworks/zero-stack#<baseline>`, edits `src/app/onboarding.ts`, upgrades with the working tree's code, and asserts at least one replaced, added, removed or merged line (a baseline equal to this tree fails as "too new"), exit 0, no conflict, the edit intact and `bun run verify` green. It needs the network: a failed fetch or scaffold fails the run with a clear message, never a pass.
- **Auth extension** (svelte with auth; `src/app/auth.ts`, app-owned, written once; guards in `src/auth-extension.ts`, scaffold-owned; test `tests/auth-extension.test.ts`; #104). The app adds Better Auth plugins and trusted origins
  without editing `auth.ts`. `src/app/auth.ts` exports a function of the env that returns exactly `{ plugins, trustedOrigins }`, both empty when scaffolded; its opening comment states the lazy-import rule (database, mail and
  storage modules are imported inside functions, never at the top), that hooks go in a plugin of the app's own, and the known limits. The composed `auth.ts` imports it, calls it once, passes zero-stack's plugin list and the result to
  `extendAuth`, and uses the returned `plugins` (the app's after all of zero-stack's, so captcha stays first) and `[...defaults.trustedOrigins, ...app origins]`. The app's object is never spread into the options, so no option
  zero-stack sets (hooks, database hooks, `user`, email and password, `rateLimit`) can be replaced. React, vue and solid keep today's `auth.ts` byte for byte, and have no extension.
  `extendAuth` throws, naming the plugin and the reason (at startup and at build, where `defineAuth`'s function runs), when: the extension returns any other key (or a non-array); an app plugin's id equals one of zero-stack's;
  an app plugin defines an endpoint whose key or path (compared without case, trailing slash or parameter names) is taken by Better Auth's core or by one of zero-stack's plugins (pinned Better Auth 1.7.28: `getEndpoints`
  spreads `plugin.endpoints` over the core table, and a later plugin over an earlier one, so a same-key endpoint replaces `deleteUser`, skipping the cancel-before-delete and the purge; `checkEndpointConflicts` only logs a path clash);
  or an app plugin's `init` returns a context, or any option but `databaseHooks` and `trustedOrigins` (`runPluginInit` merges the rest with `defu(options, rest)`, filling what zero-stack left unset, such as the email-verification
  settings invite-only leaves out on purpose; a returned `context` is `Object.assign`ed over the real one, replacing the password hasher or the adapter). The `init` check runs when Better Auth builds its context, so a refusal
  fails the first auth request (and every one after) with the message; it does not run at build. The taken keys and paths are read at startup from Better Auth's own endpoint table (`getEndpoints` from `better-auth/api`), never a list
  kept here. Only the app's plugins are wrapped (a copy, so what is checked is what runs; `init` returns a fresh object holding only the allowed options) and checked.
  Also guarded (#104 fix round): every app origin, from the extension and from an `init`, must be a plain origin (`new URL(o).origin === o`, no `*` or `?`; a list, never a function), so a typo fails at startup instead of never
  matching; Void's default `trustedOrigins`, when present, must be a list of strings, and `extendAuth` returns defaults plus the app's; a plugin `schema` may add fields and models but not a field its model already has in Better Auth
  (`getAuthTables` from `better-auth/db`, read once at load) or in a zero-stack plugin; a plugin's `rateLimit` rules are wrapped so they never match a path Better Auth or zero-stack owns (`dist/api/rate-limiter/index.mjs`,
  `resolveRateLimitConfig`: a matching plugin rule beats the default rule, then `customRules` apply, so the Stripe webhook exemption holds); an `init` that changes `ctx.password`, `ctx.adapter` or the option names of its argument is
  refused; repeated slashes are collapsed when comparing paths. Better Auth's table is built once at module load; zero-stack's plugins are added per call.
  A field counts as taken under its key and under the column it writes (`fieldName`), and a plugin may not set `modelName` or `disableMigration` on a table
  Better Auth or zero-stack already has (the last plugin to set them wins, which would leave zero-stack's checks reading an empty table). An `init`'s
  options are read once, so what was checked is what is used. A refused origin that only differs in spelling says what was meant.
  Decision: an origin with a custom scheme (`myapp://`, `capacitor://localhost`) is refused for now, because its origin is not a plain web origin; open
  this up with the mobile app (#79), which will need it.
  Known limits, in the extension file's comment and in `AGENTS.md`: the guards stop replacement by declaration, not a plugin whose `hooks`, `onRequest` or `middlewares` deliberately answer or rewrite a request, and not an `init` that
  changes something inside its argument that the guard does not compare (it compares, nested, rate limiting, trusted origins, the secret, the session config, the context's `secretConfig`, `skipOriginCheck`, `skipCSRFCheck`, `oauthConfig`, `trustedProviders` and `authCookies`, and the `emailAndPassword`, `emailVerification`, `advanced`, `session`, `user`, `account` and `rateLimit` options before and after) or an endpoint list changed after startup. A plugin may not add to a zero-stack table stored under a custom name (an entry without `modelName` would reset it). App database hooks run first, so zero-stack's checks (invite-only) see the final data. A plugin that needs a refused `init` waits until an app asks.
  Gate: in every svelte permutation with auth the gate gives the app a plugin with an allowed `init` and one hook, and asserts the hook, the database hook and the trusted origin work over HTTP; the full permutation's existing
  checks (invite-only refusals, cancel-before-delete, the admin guard) run with it present. The `svelte-upgrade` honesty scenario also adds a trusted origin to the extension and expects no conflict.

### Signed-in test user (svelte, with auth; #132)

`tests/signed-in.ts` (scaffold-owned) exports `signedIn({ admin?, email? })`, which returns `{ headers, cookie, cookies, user }` for a verified user the running dev
server accepts. It is a test-only Better Auth instance with the library's `testUtils` plugin (`better-auth/plugins`), built on `drizzleAdapter` with the app's own
`.void/better-auth-schema` over the dev server's local database (the miniflare `.sqlite` file under `.void/` that has a `user` table; the same file the gate opens),
signed with `BETTER_AUTH_SECRET` from `.env`. `saveUser` writes the user (`emailVerified: true`) and `login({ userId })` writes a session row and builds the signed cookie, so
no captcha, mail or network call is involved and Turnstile makes no difference. Spike result (2026-11-25, Void 1.11.0, better-auth 1.7.28): yes, a second process can share
the dev server's local database, the cookie is accepted, and no seed fallback was needed. The drizzle adapter, not Kysely, is used so dates are written as the app's
`timestamp_ms` integers. `admin: true` uses the first `ADMIN_EMAILS` entry (an exact address, or a fresh `admin-<id>` address on a listed `@domain`); the same address again
returns the same user. It bypasses the sign-up allowlist because it writes the user itself, skips the app's own sign-in checks (a ban, the last-sign-in stamp) and marks an existing address verified. It reads `.env` values without one pair of surrounding quotes (`secrets:pull` writes `KEY='value'`), and refuses to run when more than one local database under `.void/` has a `user` table. `installAuth` declares `better-sqlite3` and `drizzle-orm` (`ADMIN_TEST_DEV_DEPS`) in devDependencies.

- It is reachable nowhere in a deployed Worker: the app never imports it, `auth.ts` and `src/app/auth.ts` never name `testUtils`, and `testUtils` registers no HTTP route.
- `tests/signed-in.test.ts` uses it against `DEV_URL` (the dev server's origin) and is skipped without it, so `bun run verify` stays offline. `AGENTS.md` documents it, and that the
  Turnstile test secret is checked by Cloudflare's siteverify, so a test through the real sign-in needs network.
- Gate: after the build, some built file names `gate-whoami` (so the scan saw the Worker bundle) and none mentions `testUtils`, `test-utils` or `tests/signed-in`, and the auth config does not; then, in every svelte permutation with auth (with and
  without `--turnstile`), `tests/signed-in.test.ts` and a gate test run against the dev server: the helper's user gets 200 and `emailVerified: true` from a `requireAuth` route
  the gate adds (`routes/api/gate-whoami.ts`), a request without the cookie gets 401, and with `--admin` an ordinary helper user gets 404 and an admin one 200 on `/admin`.

### Dev server exit (svelte; #133)

`AGENTS.md` of every svelte app has a "Dev server exits right after ready" note: `vp dev` can exit with an `AssertionError` in miniflare's `#handleLoopback` when something on the
machine (usually a browser tab from another app) holds a WebSocket to the port on a path the app does not route; close that tab or run `vp dev --port <n> --strictPort`. The default
port stays 5173. Checked by hand on Void 1.11.0 (not a guarantee, no gate step): another port needs no `BETTER_AUTH_URL` change, since sign-up, sign-in and the mailed verification link follow the request's origin.
React, vue and solid get no note (their output is unchanged). Reporting the assertion to miniflare is for the owner.

### Postgres-ready SQL guidance (svelte; #143)

`AGENTS.md` of every svelte app has a "Keep SQL Postgres-ready" section (guidance only, no helper and no template change): Drizzle's builder, no SQLite-only raw SQL, `lower(col)` for case-insensitive
search, Drizzle column modes for dates and booleans, `db.batch` is D1-only so keep each atomic write in one function, and the move itself per Void 1.11.0 (`database: 'pg'`, `void/schema-pg`,
`void db connect --provider neon`, regenerated migrations, data copied by hand). A `--database pg` flag and a proven conversion are not planned.

### Test-only routes are `.dev` routes (svelte; #167)

Void 1.12 (`guide/server-routing.md`): "`.dev` routes run only in development", and a resource only they use is not provisioned for production. `AGENTS.md` of every svelte app has a
"Test-only routes" section: a route that exists only for tests is a `*.dev.ts` route under `routes/` (for example `routes/api/test/<name>.dev.ts`), never a runtime env check, and never in
`middleware/`, `crons/` or `queues/`, which ignore the suffix. The ticket's `routes/api/__test/` is not used: Void ignores every path segment that starts with `_`
(`reference/structure.md`), so such a route 404s even in dev; AGENTS.md says so. Every svelte app gets the app-owned example `routes/api/test/ping.dev.ts` (`GET /api/test/ping`, `{ ok: true }`). The gate,
in every svelte permutation that builds: the route answers 200 `{"ok":true}` on `vp dev`, and after `vp build` no file under `dist/` contains `/api/test/ping` and `dist/ssr/.vite/manifest.json`
lists `routes/` modules but none under `routes/api/test/`. React, vue and solid get neither (their output is frozen at v0.1).

## Flags

| Flag | Values | Notes |
|---|---|---|
| `--framework` | svelte (default, with or without a terminal), react, vue, solid | passthrough to create-void |
| `--tailwind` | bool | Tailwind v4 via `@tailwindcss/vite` (Void has no guidance) |
| `--shadcn` | bool | React only, implies `--tailwind` |
| `--zod-rpc` | bool | Void `defineHandler.withValidator` with a zod body schema + typed `void/client` call (no `@hono/zod-validator`: Void takes Standard Schema and feeds the client types) |
| `--auth` | bool | Void built-in Better Auth wiring, see below |
| `--account-deletion` | bool | Svelte only, implies `--auth`. Delete-account section on the Account page |
| `--email` | bool | Svelte only, implies `--auth`. Password reset and sign-up verification mail |
| `--turnstile` | bool | Svelte only, implies `--auth`. Cloudflare Turnstile on sign-up, sign-in and password reset |
| `--invite-only` | bool | Svelte only, implies `--email` and `--auth`. Sign-up limited to the `SIGNUP_ALLOWLIST` secret, with a verified email |
| `--admin` | bool | Svelte only, implies `--email` and `--auth`. Admin area at `/admin`, see below |
| `--payments` | bool | Svelte only, implies `--auth`. Stripe subscriptions through Better Auth's Stripe plugin (spec #81), see below |
| `--marketing` | bool | Svelte only, implies `--admin` and `--turnstile` (so `--email` and `--auth`). Mailing lists: join, confirm, leave, and deletion with the account, see below. No marketing mail is sent yet (spec #109, ticket #113) |
| `--stats` | bool | Svelte only, implies `--admin` (so `--email` and `--auth`). An admin Overview page with the app's counts, read through one stats module, see below (spec #188, ticket #189) |
| `--deploy-workflow` | bool | Svelte only. A GitHub Actions deploy workflow (Void's `void init --github` output at the pin) triggered only by a push to main and `workflow_dispatch`, with `bun run verify` before the deploy step in the same job; its token is the human setup step `deploy-token`, after the first deploy (#168) |
| `--storage` | bool | Any framework, implies `--auth`. R2 per-user file routes and helper |
| `--secrets` | `infisical` (the only value) | Any framework, implies `--auth`. `secrets:pull` / `secrets:push` against Infisical `dev`, see below |
| `--yes` | bool | No prompts, even in a terminal: the same run as without one (the directory is then required) |

Guided init (#174, `src/guided.ts`): in a terminal without `--yes`, after the scaffold the CLI asks "Set up now?" (default yes). Yes runs the
Cloudflare sign-in, then every step marked `beforeWizard` in `STEPS` (only connect), each skipped when its verify passes, then
`scripts/setup-wizard.sh` with the terminal attached, then `scripts/doctor.sh`, and prints the agent handoff built from doctor's results. A
step that fails or is stopped (Ctrl-C) skips to doctor; a cancel or no goes straight to the handoff. Init exits 0 either way. Gate:
`scripts/gate/checks/guided.ts` (matrix entry `svelte-guided`) answers no in a pseudo-terminal.

Starter is fixed to sqlite (D1). The add-ons are the wave 1 and 1b flags; each CLI flag has a
matching prompt. `--auth` on react, vue and solid is unchanged from v0.1.x (D34) except the shared rate limit: the
sign-in/sign-up pages, `void.config.ts` entry, alias, migration and `.env` below, plus a root
`auth.ts` that only sets `rateLimit: { storage: "database" }` (a shared limit across Worker instances, #58 D3, one D1 write per auth request; the migration gains the rate-limit table). On svelte, `--auth` also gains an Account page, a fuller composed `auth.ts`, and the `/privacy` and `/terms` drafts (#141): app-owned pages that open with a "Draft: not reviewed" banner and carry no legal wording, the data controller in `src/app/legal.ts` (app-owned; a placeholder `doctor` fails on), and `/privacy`'s data inventory `src/privacy-inventory.ts` (scaffold-owned, composed from the flags by `src/privacy.ts`: one entry per enabled add-on that stores data, saying what it stores and who processes it). With `--payments`, `/terms` lists each plan's price through `displayPrice(plan)` in `src/plans.ts`, which reads the plan list and never calls Stripe. No `--ui none`; no API-only mode exists upstream.

## Auth installer

Add `auth` to `void.config.ts`, a minimal sign-in/sign-up page for the chosen framework,
the `@auth-schema` tsconfig alias, run `void db generate` so the migration is in the generated tree, ready for the user's first commit (create-void `--git` only runs `git init`),
and write a gitignored root `.env` with a random `BETTER_AUTH_SECRET` and
`BETTER_AUTH_URL=http://localhost:5173` (mode 0600; plus the Turnstile test secret with `--turnstile` and `SIGNUP_ALLOWLIST=@example.com` with `--invite-only`). No `.env.example`: Void refuses
to start when one exists (`env.ts` is the key list). Void reads one
root `.env`; `.dev.vars` is unsupported. Social providers are out of scope.

## Wave 1 add-ons

Svelte `--auth` adds, beyond the sign-in/sign-up pages: the Account page `/settings`
(`pages/settings.svelte`, user from `pages/settings.server.ts`; change password, revokes other
sessions; no home-page link, `AGENTS.md` says to link it from the nav) and a root `auth.ts`
written whole by `composeAuthTs` (`src/installers/auth-ts.ts`) from the enabled features. Add-ons
contribute parts to that one file and edit pages at HTML-comment markers the svelte pages leave
(`zero-stack:sign-in-notice`, `sign-in-forgot-link`, `turnstile`, `account-deletion`); a missing
marker is a hard error like any anchor. Each add-on also appends a section to the routing block
in `AGENTS.md`.

Every svelte auth, Account, marketing, admin and invite form is a plain `<form method="post" action="/<page>?<name>">`
posting to a named action in the page's `.server.ts` (#144), submitted through `useForm` once the
page has loaded and natively before that, so no field ever lands in a URL. Auth actions call Better
Auth through `authCall` (`src/lib/auth-form.ts`), which goes through `auth.handler` rather than
`auth.api.*` so the rate limit, origin check and captcha plugin run (they are router steps, not
hooks); the Turnstile widget's `cf-turnstile-response` field becomes the `x-captcha-response`
header. The action's outcome reaches the re-run loader on the same request (`pageOutcome`), so a
refusal shows on the page with or without JavaScript. Sign-in and sign-up redirect to `/` (303)
and reload it after a script submit. Admin and marketing actions start with `requireSameOrigin` (Void's own check refuses a foreign
Origin but passes a request with no Origin, Sec-Fetch-Site or Referer; auth actions rely on Better
Auth's, which accepts such a request for request-password-reset and reset-password). Admin actions
then call `requireAdmin` and answer through the
same outcome (`stateOf` in `src/lib/admin-action.ts`). In-app links are Void's `<Link>` (with
`routeUrl()` for built URLs); a full document load is kept only for sign-in, sign-up, sign-out and
the Stripe redirects. Every scaffold page exports `head()` with its title, and the svelte
`void.config.ts` gets `head.titleTemplate` `"%s | <app name>"`. Gate: `scripts/gate/checks/forms.ts`.

- `--account-deletion` (svelte): Delete-account section on `/settings`, confirmed with the
  current password; the server always requires it (an `auth.ts` `before` hook returns 400 without
  one, since Better Auth skips the password for fresh sessions). `auth.ts` enables Better Auth `deleteUser`. `AGENTS.md` tells agents that
  every user-owned table must reference `user.id` with `onDelete: "cascade"`. Known limit: a
  social-only account has no password and cannot delete itself there.
- `--email` (svelte): `/forgot-password` and `/reset-password` pages, a "Forgot password?" link
  and "Password updated" notice on sign-in, reset (revokes other sessions) and sign-up
  verification mail. Sign-in does not wait on verification. Both mail callbacks call `send()` in
  generated `src/mail.ts` (Void `sendEmail`), which logs the error code and throws on failure;
  Better Auth swallows the throw, so the request still succeeds. It lives under `src/` because
  Void infers the email binding and the dev inbox only from scanned dirs, not root `auth.ts`.
  `void.config.ts` gets `email.from` = `noreply@example.com`. Dev mail lands in the inbox at
  `/__void/inbox`. Ships `tests/auth-email.test.ts` (asserts the failure path).
- `--turnstile` (svelte): Better Auth `captcha` plugin (Cloudflare Turnstile) in `auth.ts`
  guarding sign-up, sign-in and request-password-reset; `env.ts` (`TURNSTILE_SECRET_KEY`,
  `VITE_TURNSTILE_SITE_KEY`, default Cloudflare's always-pass test key); `src/lib/turnstile.ts`
  (`mountTurnstile`) widget helper; submit stays disabled until a token arrives; token sent in
  the `x-captcha-response` header. `src/turnstile-guard.ts` makes `auth.ts` refuse a test secret
  when `BETTER_AUTH_URL` is not localhost, and returns an empty secret when none is set so the
  build-time schema pass does not throw (captcha then fails closed). Local `.env` gets the test
  secret. `env.ts` also declares the optional, test-only `TURNSTILE_VERIFY_URL` (#237): unset,
  both Turnstile checks call Cloudflare's siteverify; set, `turnstileVerifyUrl()` in the same
  guard throws unless its host is `localhost`, `127.0.0.1` or `[::1]` and the
  secret is a Cloudflare test secret, and `auth.ts` passes it to the captcha plugin as
  `siteVerifyURLOverride`. A refused value does not stop a build or a deploy (the build has no
  server env): every request to the app then errors, which fails closed. A real secret is
  therefore only ever sent to Cloudflare. No setup step puts the variable in production.
- `--invite-only` (svelte): `auth.ts` gains a Better Auth `databaseHooks.user.create.before` part
  that throws `APIError("FORBIDDEN", { code: "SIGNUP_INVITE_ONLY", message: "Signups are
  invite-only right now." })` unless `signupAllowed(env.SIGNUP_ALLOWLIST, user.email)`. The
  page, the raw API and any later sign-in method are all gated; a refused sign-up creates no
  user and sends no mail; existing users sign in as before. The gate checks a proven email, so
  it implies `--email` and sets `emailAndPassword.requireEmailVerification: true`: sign-up
  creates no session and an unverified user cannot sign in. This overrides D8 (sign-in never
  waits on mail) for invite-only apps only; others are unchanged. The sign-up page shows "Check
  your inbox to finish signing up." after an invited sign-up and after a refused one, so it never
  reveals who is on the list (with verification on, Better Auth answers a refused sign-up with a
  200 and a placeholder user, and the page also maps a 403 `SIGNUP_INVITE_ONLY` to the same
  copy). Password after verification: the inbox owner picks the password. The sign-up page asks
  for name and email only; an `invite-only` plugin in `auth.ts` (after the captcha plugin)
  replaces any sign-up password with a random one nobody sees, so a password sent before the
  inbox is proven (say, by a raw-API squatter) never signs in. On sign-up, a repeat sign-up and a
  sign-in for an unverified user, the plugin can mail a "Set your password" link, a Better Auth
  reset token for the existing `/reset-password` page. It mails the link only if the new token is
  the user's sole unexpired reset token, including any issued by Forgot password. Concurrent
  requests may all skip mail, in which case the user can try again or use Forgot password. There is no
  `emailVerification` config, so no plain verify link is ever minted. A successful reset with a
  valid token marks the email verified (a plugin after-hook on `/reset-password`; a rejected reset
  leaves the user unverified), and the reset replaces the random password. A repeat sign-up leaves the existing account and links intact. Verified users are
  never touched. Unused links
  stay valid until they expire (an hour) and only ever reach the inbox. The sign-in page
  shows one message for `EMAIL_NOT_VERIFIED` and `INVALID_EMAIL_OR_PASSWORD`, so sign-in doesn't
  reveal list membership. The matcher refuses any email without exactly one `@`, with an empty
  local part, or with any non-ASCII character in the raw input (tested before trimming or
  lowercasing). `SIGNUP_ALLOWLIST` is a required (optional with `--admin`, see below)
  server secret (`string()` in the composed `env.ts`): exact emails and `@domain` entries
  separated by commas or whitespace, case-insensitive; `@x.com` matches exactly that domain
  (not `sub.x.com` or `evilx.com`); a missing or empty list refuses everyone (Void's required-env check turns an unset or empty value into a 500 on every request; a list with no entries refuses every sign-up). Matcher
  `src/signup-allowlist.ts` ships with `tests/signup-allowlist.test.ts`. Local `.env` gets
  `SIGNUP_ALLOWLIST=@example.com`. `env.ts` is composed from the enabled features
  (`src/installers/env-ts.ts`); no feature copies one. Going public means scaffolding or
  editing without the gate, never emptying the list.
- `--storage` (any framework): `src/storage.ts` (per-user keys `users/<id>/<name>` that reject
  escaping names, `purgeUserFiles`) and `tests/storage.test.ts`. With auth (always, via the
  implied flag) `routes/api/files/[name].ts` adds PUT (streamed, needs Content-Length, 413 over `MAX_BYTES` = 10 MB), GET
  and DELETE of the signed-in user's own files, each behind `requireAuth`. No route ships
  without auth. With `--account-deletion`, `auth.ts` purges the user's files in `beforeDelete`
  (fail closed: a storage error aborts the deletion, code `STORAGE_PURGE_FAILED`, shown by the
  page as partial-purge copy) and sweeps again in `afterDelete`. With `--account-deletion` or `--admin` (both svelte-only) the PUT also checks the user row after the put and
  discards the object when the user is gone (`src/upload-guard.ts`: `discardIfUserGone`, `userExists`; `tests/upload-guard.test.ts`); `--storage` alone and react/vue/solid are unchanged.

- `--admin` (svelte): an admin area at `/admin` in the same app (spec #51; tickets #52: guard, Users,
  User detail, Audit log, #53: invites and onboarding, #54: feature switches, and #55: settings). An **admin** is a signed-in
  user with a verified email on the `ADMIN_EMAILS` secret (the invite-only matcher, `src/signup-allowlist.ts`, copied when
  `--invite-only` did not). It is optional with an empty default in the composed `env.ts` (unset or empty means no admins and
  `/admin` 404s while the app serves); the local `.env` gets `ADMIN_EMAILS=@example.com`. There is no promote button.
  - Every `/admin` page and `/api/admin/*` route is 404 for everyone else, signed out included: a global `middleware/10.admin.ts`
    gates the paths, and each loader and route also calls `requireAdmin`.
  - `auth.ts` gains Better Auth's `admin()` plugin (ban message "This account has been blocked. Contact the site owner.") and
    an `admin-guard` plugin (`src/admin-guard.ts`): on `/admin/*` it 404s unless the path is on an allowlist (`list-users`,
    `get-user`, `ban-user`, `unban-user`, `revoke-user-session`, `revoke-user-sessions`, `remove-user`;
    `set-role`, `create-user`, `update-user`, `set-user-password`, `impersonate-user`, `stop-impersonating`, `has-permission`,
    `list-user-sessions` (it returns raw session tokens; pages read sessions server-side and revoke by id through
    `POST /api/admin/users/:id/sessions/:sessionId/revoke`) and any future endpoint are refused) and the session user passes `isAdmin` right now; it is the only writer of
    `user.role`, so a listed user who verifies after signing in, or an address added to the list, is admitted on the same
    session, and a de-listed admin is refused at once. Void 1.8 does not cache sessions (probe P7), so the guard reads the
    session fresh; `adminClient` works through `void/client/svelte` (P6). See `docs/facts.md`.
  - **Audit.** `db/schema/admin.ts` (re-exported from `db/schema.ts`) holds `audit_entry`, whose user ids are `set null`
    (history outlives the user; the one exception to the cascade rule). The guard's after-hook writes one entry for every
    successful ban, unban, session revoke and delete (a repeat ban or unban included; the old value is the effective state, and a ban with `banExpiresIn` is refused 400), server-side; a failed write answers 500 `AUDIT_WRITE_FAILED` (the
    change stands; the page shows "Warning: this change was not recorded in the audit log."). `src/admin.ts` owns the row
    shape (`auditRow`). Viewing is never recorded.
  - **Delete** (U1, O1, E8, E16). With `--storage` the guard purges the user's files in its before-hook, after the admin and
    not-self checks, and refuses the delete (500 `STORAGE_PURGE_FAILED`, user intact) if the purge fails; self-delete keeps
    its `beforeDelete` purge. A shared `databaseHooks.user.delete.after` sweeps the files again and clears the deleted
    user's email (and ban-reason text) from the audit log; the delete's own entry has no target id, email or free text. The
    purge is composed when `(--account-deletion || --admin) && --storage`. The upload route deletes the object when the user
    row is gone after the `put` (installed by the storage installer; see `--storage`).
  - **Pages** (`pages/admin/`, one `admin.css`, no framework): Users (search by email or name through one read-only
    `void/db` query, the U2 departure; 50 a page, newest first, "Showing 51–100 of 128"), User detail (status line from
    `userStatus`, the fixing action, sessions with "This device", ban with an optional admin-only reason, delete with a typed
    email, "View audit log"), Audit log (`?user=` filter). The Account page gets an Admin link for admins and shows nobody
    anything about the list. Without `--invite-only`, a listed address gets no session first (#153, the `admin-signup` plugin in
    `auth.ts`: the invite-only plugin with `ADMIN_EMAILS` as its list). Its sign-up password is replaced by a random one, no session
    or cookie is made, and the page shows "Check your inbox to finish signing up." The address is eligible for a set-password link
    instead of "Verify your email", under the same issuance rule as invite-only. While the user is listed and unverified (read fresh
    at the start of each request), sign-in is refused with the wrong-password error, `/change-password` and `/update-user` are refused
    (an account squatted before the address was listed), `/verify-email` answers as for an invalid token, and
    `/send-verification-email` can mail a set-password link without changing the usual response. A successful reset marks the user verified and ends every session (`revokeSessionsOnPasswordReset`), so only the inbox
    owner gets in. Unlisted addresses keep today's sign-up, sign-in and verify link. Limit: a provider you add that marks an email
    verified (social sign-in, magic link, OTP) must apply the same rules, or the app must use `--invite-only`. Second limit: these rules cover only accounts that are unverified when their address is on the list. Before you add an address (or an `@domain` entry, which lists every account at that domain) that already has a verified account, have its inbox owner run Forgot password (the reset replaces the password and ends every session) or delete the account; otherwise whoever signed it up keeps their password and sessions, now as an admin. Success copy says
    "requested", never "sent". Every form posts to a page action (pending, done, done-unaudited, error: `src/lib/admin-action.ts`).
  - **Send link**: the user page's `sendLink` action (and `POST /api/admin/users/:id/send-link`) calls `requestPasswordReset` on the server (no Turnstile token
    needed) and audits it, and refuses a missing or foreign `Origin` with 403; with `--invite-only` an unverified user's link is mailed as "Set your password".
  - **Invites** (`--admin --invite-only`, #53; U4, E10). Invites live in the database: `db/schema/invites.ts` (`invite`: an exact
    email or `@domain`, lower case, unique; who added it, `set null`; when; when its email was last requested) and `src/invites.ts`.
    `inviteAllowed(email, SIGNUP_ALLOWLIST)` is the env list OR the rows for the address or its `@domain`, through the same matcher
    (`signupAllowed`), and the composer swaps all three call sites in `auth.ts` (the user-create hook and both plugin re-checks) to it;
    `void/db` is imported on use. `SIGNUP_ALLOWLIST` becomes `string().default("")` in the composed `env.ts`: empty plus no database
    invite refuses every sign-up, so the app fails closed. It stays required for `--invite-only` alone. The Invites page (`pages/admin/invites.svelte`,
    nav entry after Users) adds an exact email or a whole domain with inline validation and the "Anyone at @x.com can sign up" preview, lists
    "Added here" with Revoke and, for exact emails, Send invite, and the secret's entries read-only. Routes: `POST /api/admin/invites`,
    `POST /api/admin/invites/:id/revoke` and `/send` (admin, same-origin). Add and revoke write the change and their audit entry in one `db.batch`;
    send mails the sign-up link (`send()`, subject "Your invitation to <host>", body naming the host and saying to sign up with that email) and then writes `last_sent_at` and its audit entry in one batch. One entry per change that happened (spec #51, PR #67 review): the audit insert in the batch selects from the invite row, so a revoke or send that lost a race writes nothing and
    answers 404; a concurrent duplicate add hits UNIQUE(entry) and answers 409; a resend within 60 seconds of `last_sent_at` is 429 "An invite was just sent. Try again in a minute." Copy: "Invited x@y.com." /
    "Invited anyone at @x.com." / "Invite removed." / "Invite email requested for x@y.com."; a revoke also says "Still invited through SIGNUP_ALLOWLIST."
    when the secret covers the entry and "Still invited through @x.com." when a remaining domain invite admits the address, and always "Existing accounts are not affected. Ban the user to block them." (an existing account is never touched).
    A Users search with no account in an invite-only app adds "x@y.com is not invited. Invite them" (opening Invites with the email filled in) or "Invited, but hasn't signed up
    yet."; an unverified user's status line says "Not invited (removed from the list)" when no source covers them. Generated tests: `tests/invites.test.ts`
    (`inviteAllowed`: env hit, database exact, database domain, lookalike refused, miss; entry parsing; the D6 copy) `tests/invites-db.test.ts` (the real queries on in-memory SQLite: concurrent revokes and adds, a send racing a revoke, the 60-second resend, the domain note) and `tests/invites-pages.test.ts`.
  - **Onboarding** (`--admin`, #53; E14, D20). `STEPS` is declared in `src/app/onboarding.ts` (the scaffold ships `example-step`; a data-only declaration file) and re-exported from `src/onboarding.ts`, which also has `markStep(userId, step)` (first time only;
    an undeclared name throws) and `progressFor(users)` (from rows the page already has); `onboarding_step` (user id `cascade`, step, reached at; primary key user and step). "Signed up" and
    "Email verified" come from the user row and are never stored. The Users list shows "n of m" in an Onboarding column and user detail the steps; both are
    hidden when `STEPS` is empty. Test: `tests/onboarding.test.ts`.
  - **Feature switches** (`--admin`, #54; D15, E3, story 75-80; #105). `FEATURES` is declared in the app-owned declaration file `src/app/features.ts` (data only; the
    scaffold ships `example-feature`); `src/access.ts` imports and re-exports it and takes `Feature` from it. `src/access.ts` exports exactly `FEATURES`, `Feature`,
    `features(c)`, `requireFeature(c, f)`, `adminSwitches(c, userId?)` and `decide(f, snapshot)`. Precedence, in one pure `decide()`: kill switch > per-user override
    (both directions) > plan > global > off; the pages get the result and its reason ("On: user override", "Off: kill switch applies to everyone") from
    `adminSwitches(c, userId).effective(f)`, built on the same rule. One snapshot per request, memoised on the raw request; an empty `sources` list for the plan layer
    (`--payments` appends to it); undeclared rows, unknown states and undeclared overrides are dropped. `requireFeature` is 401 signed out, 403 when off and 500 when
    the database fails; `features(c)` never throws (signed out or an error: the empty set, logged). `feature_switch` (feature, state) and `feature_override` (user id
    `cascade`, feature, state) live in `db/schema/admin.ts`; `set()` is bound to the admin who called `adminSwitches` and writes the change and its audit entry
    (`set-feature`, `set-override`, old and new value) in one `db.batch`. Routes: `POST /api/admin/features/:feature` (`{ state: on | off | kill }`) and
    `POST /api/admin/users/:id/features/:feature` (`{ state: default | on | off }`), admin and same-origin. The Features page (nav: Users, Invites, Features, Audit
    log) is a `<fieldset>` radio group per feature with its own Save; user detail has a select per feature and the effective result. Copy: "Saved. Applies on the
    user's next page load." and "Nothing declared yet. Add features in `src/app/features.ts`." An undeclared feature answers "That feature is not declared in src/app/features.ts." `routes/api/example-feature.ts` is the gated example the gate drives.
    Tests: `tests/access.test.ts` (exports, precedence table over every combination, fail-closed; it mocks `src/app/features.ts` with its own feature, so it passes whatever the app declares, the list emptied included) and `tests/access-pages.test.ts`.
  - **Settings** (`--admin`, #55; D16, E3, story 81-82, 54-56, 73). `src/settings.ts` exports exactly `SETTINGS`, `setting(key)` and `adminSettings(c)`; `SETTINGS` is declared in the app-owned declaration file `src/app/settings.ts` (data only, types imported
    from `src/lib/setting-value.ts`) and re-exported. A setting is declared in
    `SETTINGS` as a key, a `type` (`text`, `number` with optional `min` and `max`, `boolean`, `choice` with `values`), a `default` and a `description` (the scaffold ships four
    examples and `routes/api/example-settings.ts` that reads them). `await setting("key")` is typed from the declaration and returns the stored value, or the default when
    nothing is stored or the stored text no longer fits (wrong type, out of range, not in the set: the Settings page says "Stored value is invalid; using the default.");
    a database failure throws. The pure parse and validate (`src/lib/setting-value.ts`: text up to 1000 characters, number with inclusive bounds, boolean, choice, undeclared key
    refused) is shared by the getter, the admin saves and the page's display. `setting` (key primary, value as text, updated at) lives in `db/schema/admin.ts`; rows for
    undeclared keys are ignored. `adminSettings(c)` is admin only and bound to the admin: `set(key, value)` parses against the declaration (400 with the message, 400 for an
    undeclared key) and upserts the row with its audit entry (`set-setting`, old value then new) in one `db.batch`; `reset(key)` deletes the row with its audit entry
    (`reset-setting`, old value then the default) in one `db.batch` whose audit insert only runs while the row it describes still exists, so a reset that finds no row or loses a race
    to another request writes nothing and answers 404. Routes: `POST /api/admin/settings/:key` (`{ value }`) and `DELETE /api/admin/settings/:key`, admin and same-origin. The
    Settings page (nav: Users, Invites, Features, Settings, Audit log) is one form per setting with its label, description, "Default: X" and its own Save: a checkbox plus Save for
    on/off (never save-on-tap), `type="number"` with `min` and `max`, a `<select>` for a choice, and "Reset to default" once a stored value differs; the form is `novalidate`, so the
    server's message ("Enter a number from 1 to 100.") is the inline error. Copy: "Saved. Applies on the user's next page load." and "Nothing declared yet. Add settings in
    `src/app/settings.ts`." An undeclared key answers "That setting is not declared in src/app/settings.ts." A setting is never a secret (AGENTS.md says so). Tests: `tests/settings.test.ts` (exports, defaults valid, text, number bounds, boolean, choice, undeclared
    key, stale value; it mocks `src/app/settings.ts` with its own setting, so it passes whatever the app declares), `tests/settings-pages.test.ts` and the scaffold-owned
    `tests/declarations.test.ts`, which checks every declaration file the app has in `src/app/`: no runtime imports (only `import type`), each setting declared once with a default
    that fits its type, onboarding steps unique and non-empty, features unique and non-empty, plans unique, lowercase and with unique lookup keys, and (with `--payments`) each
    `PLAN_FEATURES` entry naming a declared feature and declared plans, each failure naming its reason; it also feeds itself bad examples so a check that stops working fails.
  - `session.create.before` writes `lastSignInAt` (a `user.additionalFields` column) and nothing else.
  - The CLI closes with "To use /admin, sign up with an email on ADMIN_EMAILS and set your password from the link mailed to it." (with and without `--invite-only`); `AGENTS.md` gets an Admin
    section. Generated tests: `tests/admin*.test.ts` (matcher, `userStatus`, the guard over a real Better Auth, the action
    helper, D14 page checks).

- `--payments` (svelte, spec #81; #82 is subscriptions, #84 is deletion; one-off purchases and the admin view are #83 and #85): `@better-auth/stripe`,
  `stripe` and `better-auth` pinned in `PAYMENTS_DEPS` (one better-auth copy, gate-asserted). `PLANS` is declared in the app-owned declaration file `src/app/plans.ts` (data only; #105)
  and `src/plans.ts` imports and re-exports it, with the `Plan` type and the helpers; a plan has a Stripe price lookup
  key (monthly price, optional trial days); `src/stripe.ts` builds the client and refuses `STRIPE_API_URL` off localhost;
  `src/billing.ts` holds `requirePlan` / `currentPlan` (active, trialing or past_due; read from the app's copy, never Stripe), `billingPlugins(env)`
  (the plugin plus the guard, spread into `auth.ts`), `billingGuard` (on upgrade, billing-portal, cancel and restore: 503 `STRIPE_NOT_CONFIGURED`
  while `.env` has the placeholder key, 400 `SUBSCRIPTION_NEEDS_CARD` on upgrade while a past_due, unpaid or paused row exists; before every other upgrade it creates the user's Stripe customer itself (idempotency key from the user id, `metadata.userId`) and expires the customer's open Checkout sessions, 500 `BILLING_PREPARE_FAILED` when Stripe fails; the webhook answers 400
  `STRIPE_WEBHOOK_NOT_CONFIGURED` while the secret is the placeholder) and `syncStripeEvent`, the plugin's `onEvent`: for a subscription event on
  a declared price whose customer a user holds, `created` throws (a retried 400) when the row is missing (only for an event under an hour old; an older one is logged and answers 200), and `updated` / `deleted` read the live
  subscription from Stripe and write its plan (from the lookup key of the live item that is a declared plan, wherever it sits in the list), status, cancel-at-period-end, cancel-at and period when the row
  differs (so an older event retried late can't win), only to a row whose `referenceId` is that user; a failed read or write throws. No such
  user or a subscription Stripe no longer has (`resource_missing`) answers 200. An `updated` or `deleted` event that carries no declared
  price is still synced when that user already has a row for the subscription (it was moved to an undeclared price in the dashboard); one
  with no row is ignored. A live subscription with no declared plan keeps the row's plan and still gets the live status, cancel fields and
  period, so a canceled one can't stay active. `auth.ts` exempts
  `/stripe/webhook` from rate limiting. The Billing page `/billing` (linked from the Account page) reads the subscription table directly and
  shows none, active, trialing, cancelling with its end date, past_due and unpaid (portal button, no Subscribe), canceled. `scripts/stripe-seed.ts`
  (`bun run stripe:seed`) creates the declared prices by lookup key, skips existing ones and refuses live keys. `env.ts` declares
  `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (required; `.env` ships `sk_test_placeholder` and `whsec_placeholder`) and optional
  `STRIPE_API_URL`. Setup: a sandbox agent step, and human steps for live Stripe plus its key and the live webhook endpoint plus its secret.
  Gate: a fake Stripe over HTTP and webhooks signed with Web Crypto HMAC; generated test `tests/billing.test.ts`.
  - **Deleting a user** (#84). `cancelSubscriptions(env, userId)` in `src/billing.ts` runs first on both paths, ahead of the storage purge:
    in `deleteUser.beforeDelete` (`--account-deletion`) and, as the guard's `cancelBilling` option, in the admin guard's remove-user before-hook
    (`--admin`, after the admin and not-self checks). Better Auth's database delete hooks run after the purge, so the cancel is not there. It reads
    the user's `stripeCustomerId` (none: nothing to do, no Stripe call), expires the customer's open Checkout sessions (one paid after the
    deletion would start a subscription nobody owns), then lists that customer's subscriptions in Stripe (any status, not the table, so a
    past_due one or one whose webhook hasn't arrived ends too) and cancels each that is not `canceled` or `incomplete_expired`. Sessions go
    first, so a Checkout completed meanwhile is caught: its expire fails (retry), or its subscription is already in the list. A customer Stripe
    doesn't have (`resource_missing` on `customer`: sandbox ids after a move to live keys, or deleted in Stripe) leaves nothing to cancel, and
    the deletion goes ahead. That is "this key's Stripe account has no such customer", not proof nothing is billing: a key swapped to a
    different live account leaves the old account's subscriptions running. When only the cancel fails, the sessions are already expired.
    Fail closed: any error (the database, Stripe unreachable, a refused cancel or expire) stops the deletion with 500 `BILLING_CANCEL_FAILED` and the
    message "Couldn't cancel the subscription in Stripe, so the account was not deleted. Try again.", which the Account page and the admin
    user page show as it is; the user, their rows and their files are intact (subscriptions cancelled before the failing one stay cancelled,
    and a retry skips them). After the delete, the one `databaseHooks.user.delete.after` (composed for `--admin`, or `--payments` with
    `--account-deletion`) calls `deleteSubscriptionRows(userId)`: the plugin's rows have no foreign key; a failure there is logged, not thrown.
    The cancel comes before the delete, so if the delete itself then fails the user remains with their subscriptions cancelled (the safe
    direction, as with the purge). Stripe's `customer.subscription.deleted` for the cancellation then finds no user and answers 200. No `payment` table exists yet (#83).
  - **With `--admin`** (#85). `PLAN_FEATURES` (feature to plan names, lowercase, each a plan declared in `src/app/plans.ts`; the
    scaffold ships `example-feature` for `pro`) is written by anchored edit into the declaration file `src/app/features.ts` below `FEATURES` (#105), and one more anchored edit
    fills the empty `sources` slot of `src/access.ts` (which re-exports `PLAN_FEATURES`) with `featuresForPlan(plan)`, fed by `currentPlan`. Precedence is unchanged (kill switch, per-user override, plan,
    global). The Features page says "Also on for users on the pro plan" for such a feature, and the user page shows why ("On: included in the user's plan").
    The admin user page gets a read-only Billing section: plan, status, renewal or end date (the Billing page's `billingView`), and a link to the customer in
    the Stripe dashboard, test mode unless the key starts `sk_live_` or `rk_live_` (derived on the server; the key never reaches the page); "No subscription." and
    "No Stripe customer yet" when there is none. No refund or plan-change buttons and no audit rows for plan changes (they happen in Stripe). Without `--payments`
    none of this exists. Test: `tests/plan-features.test.ts`; the gate covers the plan-only feature (off without the plan, on with it, off under the kill
    switch, on for a comped user) and the Billing section.
  - Billing notices (#112, spec #109): Stripe sends them and the app sends none, so nothing is ever sent twice. The human-only Stripe production step (`stripe-live-key`) lists the
    dashboard settings to switch on: successful-payment receipts, upcoming-renewal reminders, trial-ending reminders, the hosted link for payments that need the customer's confirmation, failed card payment emails, expiring-card emails, the
    Billing automation for a canceled subscription (cancellation confirmation), and Stripe's custom email domain, and says a Stripe sandbox sends no customer emails. For expiring-card emails Stripe documents two
    dashboard paths; the guide gives only the Revenue recovery one. No flag, no webhook events, no app mail, no new wizard stage, and the step's secret and doctor row are unchanged.
    The step's why says no Stripe API or CLI command we found reads these settings, so the doctor cannot report them. Appears in `docs/setup.md`, the `AGENTS.md` setup table and the wizard stage only with `--payments`.

Void imports `void/email` and `void/storage` lazily in generated helpers: its plugin loads
`auth.ts` at startup and at build time, where a top-level import fails under `vp test`.

### Before you deploy

- `--turnstile`: `void secret put TURNSTILE_SECRET_KEY` (real secret), and set
  `VITE_TURNSTILE_SITE_KEY` in the build shell (`VITE_TURNSTILE_SITE_KEY=... void deploy`;
  builds ignore `.env`). Shipping the default site key is a test key.
- `--invite-only`: set `SIGNUP_ALLOWLIST` for prod (`void secret put SIGNUP_ALLOWLIST`, or Infisical
  `prod` through the production route); dev uses the `@example.com` placeholder.
- `--email`: set `email.from` in `void.config.ts` to an address on your mail domain; production
  delivery needs that domain (or Workers Paid on your Cloudflare account). Without it sends
  fail, are logged, and the user gets no mail.
- `--admin`: set `ADMIN_EMAILS` for prod (`void secret put ADMIN_EMAILS`, or Infisical `prod` through the production route); dev uses the
  `@example.com` placeholder. Unset or empty: no admins, `/admin` is a 404. The first admin signs in with a listed address and verifies it. With
  `--admin --invite-only`, `SIGNUP_ALLOWLIST` is optional: invites can live in the database only.
- Always: `BETTER_AUTH_SECRET` (`void deploy` creates it). Nothing needs `BETTER_AUTH_URL` in production: Void sets the auth base URL and trusted origin from the request origin.

## `--secrets infisical`

Implies `--auth`. The scaffold never calls Infisical and works offline. It copies a
dependency-free `scripts/secrets.ts` (`node:` APIs only) and adds `secrets:pull` and
`secrets:push`; `.env` and `.env.pull-tmp` are gitignored. Both commands need a link file
(`.infisical.yaml`, or legacy `.infisical.json`), which the owner's `secret-sync` skill or
`infisical init --project-id <id>` creates; the scaffold writes neither.

- `secrets:push`: `infisical secrets set --file .env --env=dev --silent`, a one-time seed that
  overwrites Infisical values. Prints only the key count, on exit 0. Refuses before calling
  Infisical when a `.env` name breaks key naming rule 1, 5 or 6. On failure: exit 1,
  `infisical exited <code>`, a note that some keys may already be set, and the command to rerun.
- `secrets:pull`: replaces `.env` with the `dev` environment, verbatim, mode 0600; refuses an
  export lacking any key the current `.env` has.
- Infisical's stdout and stderr are captured and never printed.
- Key naming convention: upper snake case `^[A-Z][A-Z0-9_]*$`; one name in `env.ts`, `.env`,
  every environment and the Worker; provider prefix first; `VITE_` names are public and never
  contain SECRET, PASSWORD, TOKEN or PRIVATE; never `__VOID_` or `VOID_`; `env.ts` lists every
  app key except Void-owned `BETTER_AUTH_*`.
- Production (documentation in AGENTS.md, no script): server keys via `infisical export
  --env=prod` minus `VITE_` and `BETTER_AUTH_` lines (Void creates `BETTER_AUTH_SECRET` on deploy)
  into a private `mktemp` file, then `void secret sync "$f" --yes`, skipped when the filtered file
  is empty; every step exits 1 on failure so a failed export never deploys; client keys via
  `infisical run --env=prod -- void deploy`. `void secret sync` needs an `env.ts` declaring
  every synced key (AGENTS.md says so).
- Strict line format, no dotenv parser: push (`.env`) and pull (the export and the local `.env`)
  accept only blank lines, `#` comments and `KEY=value` with no spaces around `=`, the value
  empty, unquoted (no `#`, quote, backtick, `\` or `$`, no edge whitespace) or one `"…"` or `'…'` pair
  with no quote, `\` or `$` inside (Void dev expands `$` in `.env`, even in single quotes). Any other line (multi-line values, `export `, inline comments,
  escapes, CRLF, a lone carriage return in a value) is refused as `line <n>` (`export line <n>`, `.env line <n>` for pull), never its
  text. Names come only from accepted lines. Empty values are pull-only: push refuses `K=`, `K=""`,
  `K=''` and whitespace-only quoted values (`K=" "`, which Infisical trims) by line number before any `infisical` call ("Infisical rejects empty values; remove the
  line or give it a value"), because `infisical secrets set --file` rejects the whole file. The scripts run under Bun with `--no-env-file` (`bun --no-env-file scripts/secrets.ts`), so `.env` never reaches the `infisical` child (an `INFISICAL_*` key there would redirect it).
- The production route refuses (exit 1, before sync and deploy) a prod export with any line other
  than `KEY='…'` with no `'`, `\`, `$` or carriage return inside. Pull and the route also refuse an export with a blank, `#` or repeated-name line: Infisical's export does not escape values, so a value holding `'` and a newline can add a line that overrides another key.
- Out of scope: any network call from the scaffold CLI, Infisical's Cloudflare Workers sync (its
  first sync overwrites Worker secrets), production or preview scripts, other secret managers,
  writing `.infisical.yaml` or creating Infisical projects, `infisical run` for dev.

## Generated app

Scripts: `verify` (`void prepare && vp check && tsc --noEmit && vp build && vp test`; svelte apps run
`svelte-check --tsconfig ./tsconfig.json --fail-on-warnings` in place of `tsc --noEmit`, so `.svelte` files are type-checked too, on TypeScript 6 because
svelte-check 4.7 refuses 7 alone, with `allowImportingTsExtensions` and `noEmit` in `tsconfig.json` for `@void/svelte`'s source), `test`,
`db:reset` (`void db reset --yes`), `doctor` (`bash scripts/doctor.sh`, see Setup guide). Ships one `vi.mock`-based route test (Void tests run
in Node; bindings are unavailable). `AGENTS.md` tells agents to run `verify` before
finishing. No wrangler files, ever (Void migrates a root `wrangler.jsonc` itself).

## `--marketing` (svelte; spec #109, ticket #113)

The tracer for marketing mail: a person with no account joins a list, confirms from their inbox, and leaves again, and deleting an account takes its subscriber with it.
**No marketing mail is sent**: the only mail is the one plain-text confirmation, through the transactional sender (`send()` in `src/mail.ts`, which stays for sign-in mail
and this). Marketing mail never goes through it (ADR 0004). The marketing sender, templates and campaigns are later tickets. The admin Subscribers page is #114,
the form on another site #115 and the sign-up checkbox and the Account page's Email preferences #117 (below).

- **Lists** are declared in `src/app/lists.ts` (app-owned, data only; type-only imports): `LISTS`, each `{ name, label, description }`, shipping `newsletter`. `src/consent.ts` (scaffold-owned) imports and
  re-exports it. It also declares `FORM_ORIGINS` (`ReadonlyArray<string>`, empty by default, last in the file): the other sites allowed to post the subscribe form (#115). The declarations test checks the file (unique, lower-case names; a label and a description; each origin unique and exactly an origin, scheme `http` or `https` and host, no path). Rows for an undeclared list are ignored.
- **Records** (`db/schema/marketing.ts`, re-exported from `db/schema.ts`; migration from `void db generate`). `subscriber`: one row per address, lower case, unique, a random 256-bit
  unsubscribe token (unique, never expires, not signed), created time, and the time the last confirmation mail to it was requested (the per-address throttle); no user id. `mail_ceiling`: one row per clock hour with the count of confirmation mails sent in it. `consent`: one row per subscriber and list (primary key), the current state only (`pending`, `confirmed`,
  `unsubscribed`), source, page, the exact wording shown (`label: description`), requested, confirmed and withdrawn times, how it was withdrawn (`link`, `one-click`, `admin` or `account`), a random confirm
  token (unique, valid seven days from the request, cleared on withdrawal). Asking again overwrites the row.
- **The consent module** (`src/consent.ts`; pages and routes call its named entry points, never the tables): `requestJoin` (the form), `requestAgain` ("Subscribe again", found by
  unsubscribe token), `readConfirmation` (a read that never writes), `confirm` (the Confirm press), `unsubscribe` (one list or everything), `removeSubscriber` (throws on failure).
  The rules are pure, with no database or clock, in `src/lib/consent-core.ts`: `nextConsent(state, event, facts)` and `mayReceive(state)`. Only a Confirm press with a valid token, or a
  verified user's own choice (the Account page, #117), reaches `confirmed`; a request for a confirmed address changes and mails nothing; only `confirmed` may
  receive. Invariant, in the module and tested: every way of adding an address needs a confirmation from that inbox before any marketing mail goes to it.
- **Joining.** `pages/subscribe.svelte` posts to `POST /api/lists/subscribe` (a route handler: the app's own origin or one in `FORM_ORIGINS`; a missing or other Origin is 403, through `requireSameOrigin(c, also)`). The server checks the Turnstile token itself (`src/turnstile-verify.ts`: header `x-captcha-response` or the form field `cf-turnstile-response`; an empty token is refused before Cloudflare is
  called, because the test secret passes anything; no secret, a network error, anything but `success: true`, or a reported `hostname` other than the posting origin's fails closed; only the always-pass test secret, which reports `example.com` for every token and is refused off localhost, may report that host; the endpoint is Cloudflare's unless the test-only `TURNSTILE_VERIFY_URL` passes `turnstileVerifyUrl()`). After the Turnstile and input checks the answer is always an immediate 200 "Check your inbox to confirm"
  for any address (400 for a bad address, an unknown list or a failed check); the claim and the mail run after the response (`waitUntil`, through `src/lib/after-response.ts`), so neither the status nor the timing depends on who is
  subscribed, and a send failure is logged, not answered. The address (lower-cased; no `<>,;"`) gets one mail per ten minutes whichever list it is for, and the app at most 100 an hour. Both are claimed with conditional
  writes before mailing, in this order: `subscriber.last_mail_at`, then a slot in `mail_ceiling` (a counter per clock hour, so the ceiling counts real sends, and a hit is logged), then the consent row; a claim that fails gives back
  the ones before it, and a mail that fails gives back all three (the invites pattern). The link opens `/confirm?token=`: the GET changes nothing, the
  Confirm button posts to `POST /api/lists/confirm` (same origin), a link older than seven days says to ask again.
- **Leaving.** `/unsubscribe?token=&list=` shows "Unsubscribe from <list>" and "Unsubscribe from everything" and reads nothing from the database. `POST /api/lists/unsubscribe?token=&list=` is the one-click route
  (RFC 8058; the `List-Unsubscribe` header of a later marketing mail points here): no sign-in, cookie or Origin, JSON, form or multipart body (`scope=all`, or no `list`, for everything), 200 with no redirect,
  repeatable, the same answer for an unknown token. **Its exemption is scoped to this one route**: Void applies no origin check to route handlers (page actions get one, Better Auth's covers
  `/api/auth`), so every other route under `/api/lists/` and every `/api/admin/` route calls `requireSameOrigin`, and this one does not and never reads a session or cookie, acting only on the
  secret token in its address. "Subscribe again" (`POST /api/lists/resubscribe`, same origin) is a new request: it mails a confirmation and confirms nothing by itself.
- **Purge.** The daily job `crons/purge-pending.ts` (#164) deletes up to 100 subscribers whose consent rows are all `pending` and whose newest request is older than the seven-day link lifetime (consent rows go by the cascade). A request that finds its subscriber gone mid-way answers as for any address, and a failed consent write gives back the ceiling and address slots.
- **Account deletion.** For a **verified** account, the subscriber and consent rows for the user's email are removed first (an unverified account does not own its address: sign-up does not wait for verification, so deleting a squatter's account must not wipe the real owner's subscription, and it leaves them alone), ahead of the subscription cancel and the file purge, on both paths: in `deleteUser.beforeDelete`
  (`--account-deletion`) and as the admin guard's `removeSubscriber` option (the remove-user before-hook), both through `removeSubscriberOrRefuse` (`src/subscriber-removal.ts`). A failed removal
  refuses the deletion with 500 `SUBSCRIBER_REMOVAL_FAILED` ("Couldn't remove the account's email subscriptions, so the account was not deleted. Try again."), which the Account page and the
  admin user page already show. No record is kept: the same address subscribing again is pending until confirmed.
- **Tests** (generated): `tests/consent-core.test.ts` (a table over state, event and facts, and the property that nothing reaches `confirmed` without a Confirm press or a verified user's choice),
  `tests/consent-db.test.ts` (in-memory SQLite: a double submit mails once, a failed mail frees the slot, reads never write, removal clears both tables and throws when the database fails, a confirmed
  address changes and mails nothing), `tests/request-helpers.test.ts`, the admin guard test's removal case, and the lists cases in `tests/declarations.test.ts`.
- **Gate** (`scripts/gate/checks/marketing.ts`, after the payments checks; entries `svelte-marketing` and the full svelte permutation): the pages; no Turnstile token, no Origin and a foreign Origin refused
  with nothing written; the same answer for a new, pending, confirmed and unsubscribed address; exactly one plain-text confirmation mail (read raw), none inside ten minutes (the throttle and the
  seven-day expiry are tested by backdating rows), none for a confirmed address; the confirm GET changes nothing, an expired or unknown link and a press with no Origin do not confirm, the press does;
  the unsubscribe GET changes nothing and the POST with no cookie and no Origin unsubscribes from urlencoded, multipart and JSON bodies, never redirects, repeats and answers an unknown token the
  same; this list leaves the other alone and everything covers all; "Subscribe again" mails and does not confirm; both deletion paths remove the subscriber and consent rows, and with an aborting
  trigger on `subscriber` (added and dropped by the gate) the account is not deleted; an unverified account's deletion leaves the address's confirmed subscription alone. With `--payments` the payments checks also prove that failing removal leaves the subscription uncancelled and the
  files intact. `svelte-upgrade-marketing` edits the lists file and upgrades with no conflict.
- **Form on another site** (#115). The same `POST /api/lists/subscribe` serves a plain HTML form pasted on the owner's other site (the snippet in the generated `AGENTS.md`, Marketing mail:
  Cloudflare's Turnstile script tag, a `cf-turnstile` widget with the public site key, a form posting `email` and a hidden `list`). A form post (any body but JSON) answers 303 to the app's own fixed
  page `/check-inbox` (`pages/check-inbox.svelte` and `.server.ts`, app-owned) for every address; no query or body parameter changes the location, and a refusal is 400 with the reason as text. A JSON call
  keeps the JSON answer. No `Access-Control-*` header is ever sent: the plain form needs none, and a script on another site gets no readable answer. The consent row records source `site` and the
  posting origin as its page (the admin page shows "the form on another site"), and the address gets the ordinary confirmation mail. Setup step `turnstile-other-site` (agent, after
  `turnstile-widget`, only with `--marketing`): add each declared origin's hostname to the widget (`cf turnstile widgets update <site key> ... --domains`, which replaces the list); its verify
  reads `FORM_ORIGINS` from `src/app/lists.ts`, passes with none declared (nothing to do), and otherwise needs every hostname as a whole token in `cf turnstile widgets list`. Generated tests: `tests/request-helpers.test.ts`
  (an empty token refused without calling Cloudflare, a token solved on a hostname not allowed refused), `tests/admin.test.ts` (`requireSameOrigin` with listed origins) and the origins cases in
  `tests/declarations.test.ts`. Gate: the marketing module's last step reads the snippet from `AGENTS.md`, restarts the dev server with one origin declared, and posts the snippet's fields
  form-encoded: from the listed origin 303 to `/check-inbox` with one mail and source `site`; an unlisted, look-alike or missing Origin 403 and no token 400 with nothing written or mailed;
  `next`, `redirect` and `return` in the query or the body change nothing; no response or preflight carries an `Access-Control-*` header. The same-origin page form is the forms module's.
- **Admin Subscribers page** (#114; `pages/admin/subscribers.svelte` and `.server.ts`, `routes/api/admin/subscribers/export.ts`, all scaffold-owned; the admin layout, app-owned, gains
  "Subscribers" after Invites, or after Users without `--invite-only`, by an anchored edit). Search by email (any case; `%` and `_` are literal), filter by list and state, 50 a page, newest request first;
  each row shows the list and state, the source and page, the wording shown, and the requested, confirmed and withdrawn times. **Add** (one address and one list) is a request through the same
  claims as the form (source `admin`, page `/admin/subscribers`) and mails the ordinary confirmation: the address is pending until its owner presses Confirm; an add for a confirmed address, inside
  the ten minutes or over the hourly ceiling says so and mails nothing. **Unsubscribe** (one list or every list) takes effect at once (`withdrawn_how` `admin`). Both are consent-module entry
  points bound to the admin (`addSubscriber`, `unsubscribeByAdmin`) that write the change and its audit entry in one batch (the entry is an insert-select that lands only when the change
  matched a row; a failed mail takes the add's entry out again). New audit verbs `add-subscriber` and `unsubscribe` (list name, or `all`, in `detail`) are declared in
  `src/lib/admin-display.ts` with the others, so the audit page renders them; deleting a user clears their email from these entries as from every other. **Export CSV**
  (`GET /api/admin/subscribers/export`, a download) holds `email,list,confirmed_at`, one row per confirmed address and declared list; a cell starting with `=`, `+`, `-`, `@`, a tab or a
  carriage return gets a leading `'`, and a cell with a comma, quote or line break is quoted (`src/lib/csv.ts`). There is no import, and the page says why. The page, the export and both actions answer 404
  to anyone but an admin; each action calls `requireSameOrigin` first. Generated test `tests/subscribers-db.test.ts`: the entry points refuse a non-admin; add and unsubscribe land with their
  audit entry or not at all; two adds at once mail once; the CSV holds only receivable addresses and escapes. Gate: the marketing module's step 9 (404s, Origin, search, filters, paging, add and
  the Confirm press, unsubscribe, the audit page, the CSV, the empty state, audit redaction on deletion) and the forms module's two Subscribers actions with JavaScript off.
- **Sign-up checkbox** (#117). `pages/sign-up.svelte` (app-owned) gets an unticked checkbox at its own marker (`zero-stack:sign-up-consent`, before the Turnstile widget): `SIGN_UP_CONSENT`
  from `src/lib/consent-core.ts`, "Send me product news by email. You can unsubscribe at any time.", field `emailConsent`. The sign-up action always passes `CONSENT_HEADER` (`x-email-consent`, `yes`
  when ticked, otherwise `no`) to `authCall`, whose new `extra` headers replace the browser's own, so a header the browser sent never reaches Better Auth. The composer adds an `after` part to the
  one `databaseHooks.user.create` key (after the invite gate's `before`): on `/sign-up/email` only, with the header `yes`, it calls `joinAtSignUp(email, origin)` in `src/consent.ts`, the ordinary
  confirmation request for the first declared list (source `sign-up`, page `/sign-up`, wording the checkbox's words). Being an after-create hook, a refused sign-up (invite-only), a repeat sign-up over an
  address that has an account, and the header on any other request or user-creating path ask nothing; a failed mail is logged and the account stands. Verifying or setting the password confirms nothing.
  A direct `POST /api/auth/sign-up/email` with the header is the same as a tick: it only asks for a confirmation.
- **Account page: Email preferences** (#117). `pages/settings.svelte` gets an "Email preferences" section at its own marker (`zero-stack:email-preferences`, before Delete account): for a verified user a
  checkbox per declared list (ticked when confirmed; pending is not) and one Save posting every list to the `saveEmailPreferences` action, which calls `requireSameOrigin` and then
  `saveEmailPreferences(getUser(), ticked)`; each list takes effect at once in both directions with no mail (the core's own-choice event: `confirmed` with source `account` and page `/settings`, or
  `unsubscribed` with `withdrawn_how` `account`; a list whose state would not change is not written). Signed out 401, unverified 403 (the page shows "Verify your email to manage email preferences."), a
  missing or foreign Origin 403. It acts only on the session's address, so a form subscriber with the same address is the one subscriber. `role="status"` "Email preferences saved." after a save.
  Generated tests (`tests/consent-db.test.ts`): the sign-up request and its wording, a failed mail not thrown, tick and untick, no row from an untick, 401 and 403. Gate
  (`scripts/gate/checks/account-consent.ts`, the marketing module's last step, on a fresh dev inbox; in `svelte-marketing`, `svelte-stats` and `svelte-all`, which has `--invite-only`): the page's
  unticked labelled checkbox; a ticked sign-up mails one confirmation naming the list, and verifying (or setting the password) leaves it pending until the Confirm press; unticked, unticked with the browser's
  own header, a repeat over a verified and an unverified account, an uninvited sign-up, and the header on sign-in, reset, update-user and resend write and mail nothing; the Account page's tick and untick,
  its 401 and 403s, only the user's own address, a form subscriber signing up is one subscriber shown ticked, and deletion after an Account page tick removes the subscriber. The pages carry no
  stylesheet: browser default focus rings and native controls, no fixed width.
- `AGENTS.md` gets a Marketing mail section: where lists are declared, the confirmation invariant, no marketing mail through the transactional sender, the sign-up checkbox, the Account page's Email preferences, and the Subscribers page.

## `--stats` (svelte; spec #188, ticket #189)

The tracer for stats: the counts an app reports about itself, never about a person. It implies `--admin`; an app without the flag has none of what follows, and every other permutation's output is unchanged.

- **The stats module** (`src/stats.ts`, scaffold-owned): `readStats(now?)` returns the whole report, `{ format: 1, zeroStack, generatedAt, users }`, with
  `users = { total, verified, new7d, new30d, signedIn7d, signedIn30d, banned }`. `format` is bumped only on a breaking change (adding a field is not one); `zeroStack` is the
  release that made the file, written at scaffold time (an upgrade replaces it). Windows are rolling (now minus 7 or 30 days, UTC; a user created 7 days and 1 second ago is not in `new7d`);
  "signed in" is `lastSignInAt` in the window (`--admin` writes it on every session create). Counts come from the user table through the module; no new table. The module carries
  anchors where the payments and marketing sections go (later tickets); a section for an add-on the app does not have is absent, never zeros.
- **The Overview** (`/admin/overview`, `pages/admin/overview.svelte` and its loader, scaffold-owned): `requireAdmin`, then `readStats`; no form, no action. An "As of" line, a Users table in plain
  words, and on a failed load `role="alert"` "Couldn't load the numbers. Try again." Head title "Admin: Overview". "Overview" is the first entry of the app-owned admin layout's `NAV`, added by anchored edit;
  `/admin` stays the Users page. The admin middleware 404s it for everyone but an admin.
- **No person in the report**: every value is a count, a date or a version, never a name, an email or an id.
- **Tests** (generated, `tests/stats.test.ts`, in-memory SQLite): each users count with each window's edge one second either side, banned and unverified users; the no-person test seeds canary names,
  emails, ids and a ban reason, asserts none appears in the serialised report, and walks it (every key a fixed name, every leaf a non-negative integer except `zeroStack` and `generatedAt` in their fixed
  shapes), and the walk rejects its own bad examples (an email-shaped string, an unknown key).
- **Gate** (`scripts/gate/checks/stats.ts`, entry `svelte-stats` and the full svelte permutation): `/admin/overview` 404 signed out and for a non-admin, 200 for an admin, and every number on the page
  matches the gate's own count of the user rows (after it adds users on each side of the windows, verified, banned and never signed in).
- `AGENTS.md` gets a Stats section: what `readStats` returns, the no-person rule, and how to add a count.
- **The stats route** (ticket #190; `routes/api/stats.ts`, scaffold-owned, GET only, outside `/api/admin/`): the rate limit, then the secret, then `readStats`, returned as JSON with
  `Cache-Control: no-store`. The rate limit is Cloudflare's Rate Limiting binding `STATS_RATE_LIMIT`, declared by the installer in `void.config.ts` (`cloudflare.ratelimits`, 30 per 60 s,
  keyed by `cf-connecting-ip`; over it is 429 for everyone). Its `namespace_id` is a positive integer from the app's name (`rateLimitNamespace` in `src/installers/stats.ts`), because bindings that
  share one on an account share counters across Workers. The binding runs under `vp dev` and lands in the build's Worker config (`docs/facts.md`). The secret is `STATS_SECRET` (`env.ts`, optional,
  empty default; the scaffold writes a random 64-hex dev value to `.env`), sent as `Authorization: Bearer`; `statsSecretMatches` (`src/stats-secret.ts`) hashes both values with SHA-256 and
  compares the digests in a fixed-length XOR loop. Unset, empty or under 32 characters, or a missing header, another scheme or a wrong value: Void's own 404 (a short secret is logged once per
  isolate). A database error after a valid secret is 500 `{ "error": "stats_unavailable" }`. No session, cookie or Origin is read and no cookie set. The no-person walk (`personProblems`) moves
  into `src/stats.ts`, so the generated test and the gate run the same one. Setup step `stats-secret` (human, `capture: "STATS_SECRET"`) follows `admin-emails`.
  Generated tests: the secret helper (right value; first and last character, prefix, longer, empty, no header, wrong scheme, unset, empty and 31-character secrets). Gate: Void's own 404 with no header,
  a wrong secret, a wrong scheme and after a restart with `STATS_SECRET` empty; 200, no-store and no cookie with the secret; the body passes the walk and holds no user's id or email; 429 within 31 requests.
- **The marketing section** (ticket #192, with `--marketing`): `marketing: { lists: { <list>: { confirmed, pending } }, subscribers, unsubscribed30d }`, from `consentStats(now?)`, a new
  read-only entry point in `src/consent.ts` (the stats module never reads the consent tables). Every declared list appears, with zeros if empty; rows for an undeclared list are ignored;
  `subscribers` is distinct addresses with a confirmed consent on a declared list; `unsubscribed30d` is consent rows withdrawn in the last 30 days; a pending row past its link's lifetime counts until
  the purge removes it. The stats installer copies `tests/stats-marketing.test.ts` and fills the `stats-sections`, `stats-keys` (the walk takes the fixed keys and the declared list names) and
  `stats-tables` anchors (a Mailing lists table and a Subscribers table on the Overview); the marketing installer is unchanged. Generated tests: each count and the 30-day edge, a declared empty
  list, an undeclared list ignored, no write, and no address, unsubscribe or confirm token in the report. Gate (`svelte-stats`, now with `--marketing`, and `svelte-all`): a subscribe, a confirm and an
  unsubscribe each move the counts by one, the same over the route and on the Overview.
- **Payments** (ticket #191, with `--payments`; the stats installer copies `src/stats-payments.ts` and `tests/stats-payments.test.ts` and fills the anchors, the payments installer is
  unchanged): `payments = { plans: { <declared plan>: { active, trialing, pastDue } }, trialing, pastDue, canceled30d, mrr }`. Counts come from the subscription table through
  `subscriptionTotals` in `src/billing.ts`; rows of an undeclared plan are not counted, a declared plan with none is zeros. `canceled30d` counts rows whose `canceledAt` is in the last 30 days.
  The pinned `@better-auth/stripe` 1.7.29 writes `canceledAt` from each event's snapshot (`dist/index.mjs`: checkout completed line 303, subscription updated 473, deleted 537, and the
  cancel, restore and success endpoints 1313, 1409, 1557); `syncStripeEvent` now also writes it from the live subscription, so a retried older event cannot leave it stale. `mrr` is
  list-price MRR: one `prices.list` by lookup key (chunks of 10, active only) through the app's Stripe client; `active` + `past_due` seats (unset is 1) of each declared plan times its
  `unit_amount` per month (from `recurring.interval` and `interval_count`), summed per currency in minor units and rounded once. `null`, logged, on any Stripe error, the placeholder key,
  a declared plan with no price, or a price that is not per-unit recurring; the counts still return. The walk takes the section's keys (at the shared `zero-stack:stats-keys` anchor), the declared plan names and a three-letter currency;
  `personProblems` itself now accepts `null` (a number the app could not read) and walks a list's items. Overview: a Billing table per plan, a Subscriptions table (trials, past due, canceled in 30 days), an MRR line per currency with the list-price note, or
  `role="alert"` "Couldn't read prices from Stripe, so revenue is not shown.". Gate (`svelte-stats` with `--payments`, and the full permutation): the fake Stripe serves the prices; the
  counts and MRR over the route and on the Overview match the gate's own sums over the rows; placeholder key and the fake Stripe down give `mrr: null` with the counts intact.

## Scheduled cleanup jobs (svelte; ticket #164)

Void runs every `crons/**/*.ts` that exports `cron` and a `defineScheduled` default (`void/docs/guide/jobs.md`); the handler runs inside `withRuntimeEnv`, so `void/db`
and `void/storage` work there. Each job runs daily at `0 4 * * *` (one expression, so it counts once against Void's limit), is idempotent (one conditional delete, or
a re-check), bounded per run, logs counts only and catches its own error.

- No job for expired `verification` rows: Better Auth 1.7.29 deletes every expired row itself on a token lookup, at most once a minute per isolate
  (`findVerificationValue`, `dist/db/internal-adapter.mjs:835-850`; the issue brief's "expired rows stay" is out of date).
- `--marketing`: `crons/purge-pending.ts` calls `purgeUnconfirmed` in `src/consent.ts` (the purge moved out of the subscribe path).
- `--storage` where a user can be deleted (`--account-deletion` or `--admin`): `crons/sweep-orphan-files.ts` lists `users/` by delimiter, asks the user table which ids
  still exist (chunks of 100, an error deletes nothing) and purges up to 50 orphaned users' prefixes a run, reading at most 10 listing pages.
- Those two files are scaffold-owned by exact path; any other file in `crons/` is app-owned. `AGENTS.md` (Scheduled jobs) gives the dev trigger:
  `POST /__void/scheduled` with `x-void-dev-trigger` from `.void/dev-trigger-token`. The gate (`checks/crons.ts`) seeds a stale and a fresh pending subscriber, an orphaned and a referenced file, triggers the
  expression once and checks what is left.

## Setup guide

`src/setup.ts` holds one typed step list (`STEPS`): title, why, who (`agent`, `agent-browser`, `human`), action, a verify
command (exit 0 = done) and the env names the step covers. A step has a flag predicate, so a step that does not apply is never
shown. Three composers read it: the `## Setup` table in `AGENTS.md`, `docs/setup.md`, and `scripts/setup-wizard.sh` (one stage per
`human` step; a done step is detected by its verify command and skipped; typed values are read hidden, never printed, and go to
`void secret put` by stdin, plus Infisical `prod` by stdin (`--file /dev/stdin` fed `NAME=value`, never a file on disk) with `--secrets`; `void` is found through `node_modules/.bin`; a failed put is reported, not fatal). The wizard never opens a browser: it prints links. A unit test fails when a flag adds an env name in `authEnv`
or `env.ts` that no step covers. A fourth composer writes `scripts/doctor.sh` (`bun run doctor`, every framework): rows are `void env check`, local
migrations (`void db status`, fail closed on unrecognised output), each step's verify with the guide's number and title (`<app-host>` and `<app-name>`
become `APP_HOST`, which must be set or the Deploy row FAILs, and `APP_NAME`, default the scaffolded name), then `void env check --remote`. Each prints PASS, FAIL
(one fix line) or NOT CHECKED (every row after a failed sign-in step, the steps with an interactive `exec`); output is discarded, stdin closed,
a time limit applies; exit 0 only when every row passed. The gate runs it under an isolated HOME and asserts each row. With `--payments`, the human-only production Stripe step also lists the Stripe emails to switch on (Stripe sends billing notices, the app sends none; the toggles cannot be checked by any command, so no doctor row covers them). The gate checks the steps against the flags and runs `bash -n` on the wizard. Commands are the pinned Void's, `cf` and `infisical` only, never wrangler; Void-side browser driving stays in the agent's harness, not in the app.

## Routing docs

One source, `docs/cloudflare-routing.md`: need -> product -> Void module or `cloudflare:`
pass-through -> docs URL, with a status column (`verified` / `unverified — read docs
first`) and the Void version it was checked against (in its header). Hand-regenerated on pin
bump; `bun scripts/bump-void.ts` lists docs checked against an older Void. Preamble rules: check `node_modules/void/docs/` and the table before raw Wrangler
config; for Containers requests look at `void/sandbox` first (needs Workers Paid and
Docker); brownfield apps use Void's `migrate-vite-cloudflare-to-void` skill.
Destinations: fenced block in generated `AGENTS.md`, and a user-level skill symlinked by
`bun run link-skill` into `~/.claude/skills/cloudflare-routing/` (the CLI never writes
outside the target directory).

## Testing and CI

Local is the gate. No GitHub workflow on push or PR; the only workflow is a
`workflow_dispatch` release.

- `bun run ci` (fast, pre-push, ~30s): flag-validation unit tests, plus one scaffold of
  the full react permutation with `vp check`, `vp build`, and `GET /` against `vp dev`
  (the starter page reads D1). The svelte paths are not in it; run
  `bun scripts/gate.ts --framework svelte <flags>` for them.
- `bun run ci:full` (before merge and publish): all permutations, at most 2 at once under
  `nice`, shared bun cache, scaffolds skipped when the hash of pins + template is
  unchanged. The matrix (`scripts/matrix.ts`) is every framework with all its valid flags,
  bare, and solo runs per add-on: `svelte-auth`, `svelte-account-deletion`, `svelte-email`,
  `svelte-turnstile`, `svelte-invite-only`, `svelte-admin`, `svelte-admin-storage`, `svelte-admin-invite-only`, `svelte-marketing` (with `--account-deletion`), `svelte-upgrade-marketing` (the upgrade honesty scenario with the lists file edited), `svelte-upgrade-add` (add-ons turned on later with `upgrade --add`, #162), `svelte-payments` (with `--account-deletion`), `svelte-payments-admin`, `storage`, `svelte-storage-deletion`, `tailwind`, `zod-rpc`.
- The gate is a harness plus check modules. `scripts/gate.ts` reads the arguments, scaffolds the app and runs a fixed, ordered list of check modules (`scripts/gate/checks/`, cut
  along the gate's blocks, not strictly per flag, because auth, admin and payments each walk one sequence with other flags' steps in it); the harness (`scripts/gate/harness.ts`) owns the
  app under test (dev server, one restart with `.env` edits, one request function, the dev inbox, the local databases, one way to make a user) and holds no test data. What one module
  leaves for a later one (the first dev server's port; the auth checks' two invite-only users and mailed link) is returned to `gate.ts` and passed on. The order is load-bearing and modules are not order-independent.
- Gate checks per flag (`scripts/gate/checks/`, HTTP against `vp dev`): `--auth` sign-up, sign-in,
  session, `/settings` signed in and out, wrong then right change-password, other session
  revoked, migration present, `.env` gitignored; `--email` reset mail in the dev inbox, link,
  new password signs in, bad or used token rejected, earlier sessions revoked;
  `--turnstile` sign-up, sign-in (and reset) refused without a token, accepted with the dummy
  token. The gate makes no live Turnstile call (#237): the harness starts a local fake siteverify
  (`scripts/gate/fake-turnstile.ts`, which answers as Cloudflare does for its three test secrets,
  for the captcha plugin's JSON body and the subscribe route's form body) and writes
  `TURNSTILE_VERIFY_URL` into `.env` before every dev-server start; after the auth checks the
  gate fails unless the fake received a call, and the marketing checks fail unless a subscribe
  with a token reached it and one without did not, so an app that ignored the variable cannot pass;
  `--invite-only` @example.com admitted (any case) with no session and no kept password
  until the dev-inbox set-password link is followed; in both orders (attacker first, owner
  first) a raw-API attacker's password P is refused, each address gets one set-password
  mail while its link is live (wrong-password, cross-origin and no-name requests add none),
  the owner sets Q through a link, then P gets 401 and Q 200, no verify link is ever
  mailed, a later sign-up over the verified user changes nothing; a pending user removed
  from the list gets no mail and their old link neither verifies nor resets, while a
  verified user removed from the list still resets and signs in; lookalike domain
  and subdomain leave no user row and no mail, an exact entry admits and a
  same-domain address is refused, an empty list refuses everyone, existing users still sign
  in (the list is changed by restarting the dev server on a new `.env`); `--admin` 404 for signed out, a non-admin, a listed but
  unverified user, case and encoding variants of `/admin`, and the 7 refused endpoints (even for an admin), 200 for an admin; a listed user who verifies after
  signing in, and a newly listed one, reach `list-users` on their existing session, a de-listed live session is 404 on pages and API, and an empty
  `ADMIN_EMAILS` is 404 while `GET /` is 200; search by email (any case) and by name, the no-match copy, `%` not a wildcard, paging; ban ends sessions and sign-in
  shows the blocked copy, unban restores it; revoke one then all sessions; send-link lands in the dev inbox and sets a password (with no Turnstile token, and as a
  set-password link for an unverified invite-only user); self-ban and self-delete 400; delete removes the row, sessions and files and leaves no audit entry
  holding the deleted email; the audit page newest first and `?user=`; onboarding "n of m" in the list and the steps on user detail, and onboarding rows gone with the user; feature switches: nothing set is off (401 signed out, 403 signed in), global on and off, an override in both directions, the kill switch beats an override on, the pages show the effective result and reason, an undeclared row is dropped, refused changes write no audit entry and every change is audited; settings: the getters return the declared defaults, a save of each type is read back and audited with the old and new value, an out-of-range number, a wrong type, a value outside the set, an undeclared key, a non-admin and a missing or foreign Origin are refused with no audit entry, reset restores the default with one entry, a reset at the default and the loser of two concurrent resets write nothing, an invalid stored value reads as the default and is flagged, an undeclared row is dropped; `--admin --invite-only` with no `SIGNUP_ALLOWLIST`: a database invite (exact and domain) admits at once with no restart, a lookalike and no source are refused, revoke refuses again and leaves the existing account, the reset-password re-check reads the database, send-invite lands in the dev inbox, every change is audited, a search with no account says not invited or invited, and with a secret the secret still admits, shows read-only and a revoke of a covered entry says "Still invited through SIGNUP_ALLOWLIST."; `--account-deletion` missing/empty password 400, wrong password rejected, right password deletes; `--storage` 401
  without a session, upload and download under `users/<id>/`, escaping names rejected, exactly 10 MB stored and 10 MB + 1 byte refused 413 with nothing stored (keys
  read back from the local R2 state), object gone after account deletion; `--payments` with `--account-deletion` and with `--admin`: while the fake Stripe is down (every call, or only the cancel) the deletion answers 500 `BILLING_CANCEL_FAILED` with the user, their subscription rows and (with `--storage`) their files intact, then it cancels the past_due and active subscriptions (ended ones are left alone) and expires the open Checkout session in the fake Stripe, the user, files and subscription rows go, and a late `customer.subscription.deleted` answers 200. The
  `STORAGE_PURGE_FAILED` path is covered by string tests only, not over HTTP.
  `--marketing` (#113, entry `svelte-marketing`, module `scripts/gate/checks/marketing.ts`, and the payments checks): the list is in the `--marketing` section above; the dev-inbox helper can match a link by path and read the raw message.
- Each wave also gets one manual svelte `/qa-only` browser pass (gstack browse) on the
  generated app, run by the controller before merge, not by the gate.
- No Playwright in the gate. gstack browse may be recommended in generated `AGENTS.md` for agents to
  eyeball UI changes, never in the gate.

## Milestones

- M1: pipeline, preflight, flag validation, cleanup, `create-void` invocation, `ci`.
- M2: tailwind, shadcn, zod-rpc, auth installers, generated scripts and test, `ci:full`.
- M3: routing doc, `AGENTS.md` block, `.mcp.json`, `link-skill`. Manual `npm publish`
  of `create-zero-stack` v0.1.0 only after `ci:full` is green.

## Non-goals for v0.1.0 (revisit in v0.2)

AI / Durable Object installers (R2 storage and Turnstile shipped in wave 1), `add` and brownfield `migrate`
commands (Void already ships `void init` for existing apps and a migration skill),
`--json`, MCP server, telemetry, docs site, vendored skills, Renovate/Changesets,
pnpm/npm support, Playwright, magicast, rollback tracker, `void-stack.json`.

## Non-goals for wave 1

Data export, grace-period (soft) deletion, Stripe/billing, add-ons for react/vue/solid (D33:
only `--storage` and `--secrets` are framework-agnostic), social providers, and the rest of the roadmap: wave 2
(orgs, admin, 2FA), #17 referrals, #18 affiliate.

## Open facts to verify during build

Bun script trust for workerd/esbuild; `vp install` behaviour with `bun.lock`; whether
`bun create` sets the bun user agent; `cloudflare:` pass-through deploys; custom Worker
exports (Workflows, Agents SDK, Containers) under Void.
