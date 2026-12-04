# create-zero-stack

Scaffold a [Void](https://void.cloud) app for Cloudflare Workers with opinionated extras
(Tailwind, shadcn, zod RPC, auth and auth add-ons, storage). It wraps `create-void` (pinned in
`src/versions.ts`, kept current by `bun scripts/bump-void.ts`) and layers installers on top by anchored string replace. Personal-first
tool, published without support promises.

## Requirements

- [bun](https://bun.sh), required: the CLI is a Bun script, also under `npm create`
- Real Node `^24.22 || >=26.12` on `PATH` (Void needs it even when you run under bun)

## Usage

```sh
bun create zero-stack my-app
```

`bun create zero-stack` runs the `create-zero-stack` package from npm; pin a release with `bun create zero-stack@<version> my-app`. `npm create zero-stack -- my-app --framework svelte` works too, with Bun on `PATH` (npm keeps flags before `--` for itself).

Fallback, straight from this public GitHub repo at a release tag (no npm, and the only way to run releases from before the npm package):

```sh
bunx github:orloworks/zero-stack#v0.7.0 my-app
```

Without `#<tag>` you get whatever is on `main`.

Vite+ (1.8): `vp create create-zero-stack -- my-app --framework svelte`. Everything after `--` reaches zero-stack unchanged (`vp dlx -- create-zero-stack my-app --framework svelte`). Without the `--`, `vp create create-zero-stack my-app` fails with "unexpected argument `my-app`": `vp create` takes only the template name and its own options before `--` (Vite+ `guide/create.md`, "Template Options"; checked against `parseCreateArgs` in vite-plus 1.8.0). Not yet run end to end against the published package; the post-release check in `docs/release-checklist.md` settles it.

Run it without arguments in a terminal for prompts: after the project name it asks for the framework
(default svelte). Without a terminal and without `--framework` it builds svelte too. The target directory
must be new or empty; on any failure, a directory it created is deleted, and a pre-existing empty one
is emptied. The CLI writes only inside that directory.

In a terminal, after the scaffold it asks "Set up now?" (default yes): yes signs you in to Cloudflare, connects
the app, runs the app's setup wizard and `bun run doctor`, then prints the agent handoff; no prints the handoff
straight away. `--yes` turns every prompt off, as if there were no terminal.

| Flag | Values | Notes |
|---|---|---|
| `--framework` | svelte (default), react, vue, solid | passthrough to create-void; every add-on below marked "Svelte only" needs svelte |
| `--tailwind` | bool | Tailwind v4 via `@tailwindcss/vite` |
| `--shadcn` | bool | React only, implies `--tailwind` |
| `--zod-rpc` | bool | Void `defineHandler.withValidator` with a zod body schema and a typed `void/client` call |
| `--auth` | bool | Void built-in Better Auth wiring, sign-in/up pages, migration, `.env` with a random secret |
| `--account-deletion` | bool | Svelte only, implies `--auth`. Delete-account section on the Account page, confirmed with the password (always required server-side) |
| `--email` | bool | Svelte only, implies `--auth`. Password reset and sign-up verification mail, dev inbox locally |
| `--turnstile` | bool | Svelte only, implies `--auth`. Cloudflare Turnstile on sign-up, sign-in and password reset |
| `--invite-only` | bool | Svelte only, implies `--email` and `--auth`. Only emails on the `SIGNUP_ALLOWLIST` secret (exact emails and `@domain` entries) can sign up, and they pick their password through a mailed set-password link, which also verifies the email (sign-in never waits on mail in other apps); a password sent with the sign-up is never kept; empty or missing list refuses everyone |
| `--admin` | bool | Svelte only, implies `--email` and `--auth`. An admin area at `/admin` for the users on the `ADMIN_EMAILS` secret (verified email, checked live on every request; everyone else gets a 404): search users, ban and unban, send a reset link, view and revoke sessions, delete a user with their files, and an audit log of every change; with `--invite-only`, invites live in the database (add an exact email or a whole domain, revoke, send an invite email) and `SIGNUP_ALLOWLIST` becomes optional; onboarding steps you declare in code show per user; feature switches you declare in `src/access.ts` (on, off or kill switch, with a per-user override) gate routes with `requireFeature`; typed runtime settings you declare in `src/settings.ts` (text, number with min and max, on/off, or a fixed set), read with `await setting("key")` and edited, with a reset to the default, on the Settings page |
| `--payments` | bool | Svelte only, implies `--auth`. Stripe subscriptions through Better Auth's Stripe plugin: plans declared by price lookup key in `src/app/plans.ts`, a Billing page (`/billing`) with Stripe Checkout and the Customer Portal, a signed webhook that keeps the subscription table in sync, `requirePlan` for routes, and `bun run stripe:seed` to create the plans in the Stripe sandbox (refuses live keys) |
| `--storage` | bool | Any framework, implies `--auth`. R2 per-user file routes (`/api/files/:name`) behind sign-in, purged on account deletion |
| `--marketing` | bool | Svelte only, implies `--admin` and `--turnstile` (so `--email` and `--auth`). Mailing lists you declare in `src/app/lists.ts`: a public `/subscribe` page (Turnstile-checked) that mails one plain-text confirmation, a `/confirm` page whose Confirm button is the only thing that records consent, an `/unsubscribe` page and a one-click unsubscribe route, and deleting a verified account removes its subscriber first (an unverified account's deletion leaves the address alone). No marketing mail is sent yet |
| `--stats` | bool | Svelte only, implies `--admin` (so `--email` and `--auth`). An admin Overview page (`/admin/overview`, first in the admin nav) with the app's user counts: total, verified, new and signed in during the last 7 and 30 days, and banned. Every number is a count, never a name, an email or an id |
| `--deploy-workflow` | bool | Svelte only. `.github/workflows/void-deploy.yml`, Void's `void init --github` workflow on the owner's CI policy: it runs on a push to main or by hand only, and `bun run verify` must pass before it deploys. The first deploy stays local; a human setup stage stores the Cloudflare token as the GitHub secret `CLOUDFLARE_API_TOKEN` (from stdin, never an argument) |

The starter is fixed to sqlite (D1). `--auth` on react, vue and solid is the same as in
v0.1.x. On svelte it also generates an Account page (`/settings`, change password) and a root
`auth.ts` composed from the add-ons you pick; each add-on documents itself in the generated
`AGENTS.md`.

Apps use Void's own pages and routes. Meta-frameworks (SvelteKit, Nuxt, Astro, TanStack Start,
React Router) are not supported: in that mode the framework owns routing, and Void does not yet run
its managed auth there (Void docs, `integrations/frameworks/overview.md`), which every add-on builds on.

## What gets generated

A `create-void` app (vite-plus toolchain, sqlite starter, git) plus your chosen installers,
`vp check --fix` applied, `trustedDependencies` for esbuild/workerd/sharp, and:

- scripts `verify`, `test`, `db:reset`, and one `vi.mock`-based route test
- `AGENTS.md` with a Cloudflare routing block and the rule to run `verify` before finishing
- `CLAUDE.md` with an `@AGENTS.md` import for Claude Code
- `.mcp.json` with the Cloudflare Docs MCP

## Before you deploy

- `--turnstile`: `void secret put TURNSTILE_SECRET_KEY`, and set `VITE_TURNSTILE_SITE_KEY` in
  the build shell (`VITE_TURNSTILE_SITE_KEY=... void deploy`; builds ignore `.env`). Dev uses
  Cloudflare's test keys, and `auth.ts` refuses a test secret off localhost.
- `--invite-only`: set `SIGNUP_ALLOWLIST` for prod (`void secret put SIGNUP_ALLOWLIST`, or Infisical `prod`).
  Dev uses `@example.com` (a placeholder). A missing or empty list refuses every sign-up.
- `--admin`: set `ADMIN_EMAILS` for prod (`void secret put ADMIN_EMAILS`, or Infisical `prod`). Dev uses `@example.com`
  (a placeholder: replace it before real users arrive). Unset or empty means no admins and `/admin` answers 404. To use
  `/admin`, sign in with an email on `ADMIN_EMAILS` and verify it.
  With `--admin --invite-only`, `SIGNUP_ALLOWLIST` is optional: add invites on the Invites page, no secret change or restart.
- `--payments`: live Stripe is human-only (see the generated `docs/setup.md`): create the plans in live mode with the same lookup
  keys, set failed-payment retries to cancel the subscription, then `void secret put STRIPE_SECRET_KEY` and, after creating the
  live webhook endpoint (`https://<app-host>/api/auth/stripe/webhook`), `void secret put STRIPE_WEBHOOK_SECRET`.
- `--email`: set `email.from` in `void.config.ts` to an address on your mail domain (scaffolded
  as `noreply@example.com`); without a mail domain sends fail and are logged.
- `BETTER_AUTH_SECRET` is created by `void deploy` on first run. Nothing needs `BETTER_AUTH_URL` in production: Void sets the
  auth base URL and trusted origin from the request origin.

Every generated app also gets a setup guide for the flags that are on: a `## Setup` table in `AGENTS.md`, the full steps in
`docs/setup.md`, and `scripts/setup-wizard.sh` for the human-only steps (sign-ins and typed allowlists). Each step says who
can do it (Agent, Agent with browser, Human only) and a verify command. The wizard never prints what you type and can be re-run.

Not included: data export, grace-period deletion, Stripe, orgs/admin/2FA (later waves), #17 referrals, #18 affiliate app.

## `--secrets infisical`

Implies `--auth`. Adds `bun run secrets:push` (one-time seed of the Infisical `dev` environment
from `.env`; overwrites Infisical values; prints only a key count) and `bun run secrets:pull`
(replaces `.env` from `dev`). Link the folder first (`secret-sync` skill or `infisical init
--project-id <id>`). `push` refuses names that break the key naming convention (upper snake
case, no `VITE_` name containing SECRET/PASSWORD/TOKEN/PRIVATE, never `VOID_`/`__VOID_`).
Both accept only a strict line format (blank, `#` comment, `KEY=value` with the value empty,
unquoted without `#`, quotes, backticks, `\` or `$`, or in one `"…"`/`'…'` pair with no quote, `\` or `$`
inside) in `.env` and the export, and refuse any other line by line number. Empty values are
pull-only: `push` refuses them, and whitespace-only quoted values, by line number, because Infisical rejects empty values. Both run under Bun
(`bun --no-env-file scripts/secrets.ts`, so `.env` never reaches the `infisical` CLI). Infisical
output is never printed. The generated `AGENTS.md` documents the production route (`void secret
sync` for server keys, which needs an `env.ts` declaring every synced key, skips `VITE_` and
`BETTER_AUTH_` lines and refuses any export line other than `KEY='…'`; `infisical run --env=prod -- void deploy` for client keys).

Out of scope: any network call from the scaffold CLI, Infisical's Cloudflare Workers sync (its
first sync overwrites Worker secrets), production or preview scripts, other secret managers,
writing `.infisical.yaml` or creating Infisical projects, `infisical run` for dev.

## Cloudflare routing

`docs/cloudflare-routing.md` maps a need to a Cloudflare product, the Void module (or
`cloudflare:` pass-through) and its docs. It is embedded in the generated `AGENTS.md`. To
use it as a user-level Claude skill from a clone of this repo:

```sh
bun run link-skill
```

It symlinks the skill into `~/.claude/skills/cloudflare-routing/`.

## No wrangler

Never create wrangler files. Void generates the Worker config and migrates a root
`wrangler.jsonc` into `void.config.ts` itself; extra bindings go under `cloudflare:`.

## Upgrading

A svelte app made with this version carries a `.zero-stack/` record, and `bunx github:orloworks/zero-stack#v<new> upgrade` (run in the app, clean git tree) moves it to a newer zero-stack and merges every file. `upgrade --add payments` also turns on an add-on the app was made without. `docs/upgrading.md` explains it, how to undo it, and the manual method for older, react, vue and solid apps.

## Development

```sh
bun install
bun run setup-hooks   # pre-push runs `bun run ci`
bun run ci            # fast tier
bun run ci:full       # every permutation, before merge and publish
```

No GitHub workflow runs on push or pull request. Releases: see `docs/release-checklist.md`.

MIT
