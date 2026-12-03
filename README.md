# create-zero-stack

zero-stack scaffolds a [Void](https://void.cloud) app for Cloudflare Workers: a svelte app and, as flags you choose, Tailwind, typed zod RPC, auth, email, Turnstile, invite-only sign-up, an admin area, Stripe subscriptions, mailing lists, R2 file storage, a stats page and a GitHub deploy workflow. It wraps `create-void` (pinned in `src/versions.ts`) and layers each flag on top as an installer.

**Who it is for:** a developer who builds Void apps on Cloudflare and wants the same auth, billing and admin pieces in each one without copying them from the last app.

**Why not a boilerplate:** a copied starter drifts from its source the day you edit it. A generated svelte app keeps a `.zero-stack/` record of the version and flags it was made with, so `upgrade` merges a newer zero-stack into your edits, and `upgrade --add <add-on>` turns on an add-on you left off. `bun run ci:full` runs the local gate on a fixed list of permutations: each framework with every flag valid for it, a bare app, single-flag runs, named combinations and upgrade runs. No GitHub workflow runs it. This is a personal-first tool, published without support promises.

## Requirements

- [bun](https://bun.sh). The CLI is a Bun script.
- Real Node `^24.22 || >=26.12` on `PATH` (Void needs it even when you run under bun).
- A Cloudflare account to deploy. The guided setup signs you in.

## Quickstart

The npm package `create-zero-stack` is not published yet. Run it from this repo at a release tag (v1.0.0 below; newer tags are on the [releases](https://github.com/orloworks/zero-stack/tags) page):

```sh
bunx github:orloworks/zero-stack#v1.0.0 my-app
cd my-app
bun dev
```

Without `#<tag>` you get whatever is on `main`. Once the package is published, `bun create zero-stack my-app` will run the same CLI (`docs/release-checklist.md`).

Pass flags to choose add-ons. Without a terminal, and with `--yes`, the framework is svelte unless you pass `--framework`. Most add-ons are svelte only (see the table), so leave `--framework` off for them:

```sh
bunx github:orloworks/zero-stack#v1.0.0 my-app --auth --email --admin --yes
```

Run it with no flags in a terminal and it prompts for the framework (default svelte) and each add-on. The target directory must be new or empty; on any failure a directory it created is deleted, and a pre-existing empty one is emptied. The CLI writes only inside that directory.

In a terminal, after the scaffold it asks "Set up now?" (default yes): yes signs you in to Cloudflare, connects the app, runs the app's setup wizard (if it has one) and `bun run doctor`, then prints the agent handoff; no prints the handoff straight away. `--yes` turns every prompt off, as if there were no terminal.

## Flags

`--framework` takes `svelte` (default), `react`, `vue` or `solid`. Svelte is the supported target: new features land there first, and react, vue and solid stay frozen at v0.1 (Tailwind, zod RPC, auth, storage, secrets, and shadcn on react only). A flag marked "svelte only" is refused with another framework. The starter is fixed to sqlite (D1).

A flag's prerequisites are turned on for you and the CLI prints a note for each (`--admin implies --email; ...`).

| Flag | Needs | Frameworks | What it adds |
|---|---|---|---|
| `--tailwind` | | any | Tailwind v4 via `@tailwindcss/vite` |
| `--shadcn` | `--tailwind` | react only | shadcn/ui components |
| `--zod-rpc` | | any | A Void handler with a zod body schema and a typed `void/client` call |
| `--auth` | | any | Void's built-in Better Auth: sign-in and sign-up pages, a migration, `.env` with a random secret. On svelte also an Account page (`/settings`, change password) |
| `--account-deletion` | `--auth` | svelte only | Delete-account section on the Account page, confirmed with the password |
| `--email` | `--auth` | svelte only | Password reset and sign-up verification mail; a dev inbox locally |
| `--turnstile` | `--auth` | svelte only | Cloudflare Turnstile on sign-up, sign-in and password reset |
| `--invite-only` | `--email` | svelte only | Only emails on the `SIGNUP_ALLOWLIST` secret (exact emails or `@domain`) can sign up, via a mailed set-password link |
| `--admin` | `--email` | svelte only | `/admin` for the emails on `ADMIN_EMAILS`: user search, ban, reset links, sessions, delete, an audit log, invites (with `--invite-only`), onboarding steps, feature switches and typed runtime settings |
| `--payments` | `--auth` | svelte only | Stripe subscriptions through Better Auth's Stripe plugin: plans in `src/app/plans.ts`, a `/billing` page, a signed webhook, `requirePlan`, and `bun run stripe:seed` (sandbox only; refuses live keys) |
| `--storage` | `--auth` | any | R2 per-user file routes (`/api/files/:name`) behind sign-in, purged on account deletion |
| `--secrets infisical` | `--auth` | any | `bun run secrets:push` and `secrets:pull` between `.env` and the Infisical `dev` environment (see below) |
| `--marketing` | `--admin`, `--turnstile` | svelte only | Mailing lists in `src/app/lists.ts`: a Turnstile-checked `/subscribe` page, a mailed link to `/confirm`, where only the Confirm button records consent, `/unsubscribe` and a one-click unsubscribe route. No marketing mail is sent yet |
| `--stats` | `--admin` | svelte only | An admin Overview page (`/admin/overview`) with counts about the app (users, plus subscribers with `--marketing` and subscriptions with list-price monthly recurring revenue with `--payments`), never names, emails or ids; and `GET /api/stats`, which needs the `STATS_SECRET` secret |
| `--deploy-workflow` | | svelte only | `.github/workflows/void-deploy.yml`: runs on a push to main or by hand, and `bun run verify` must pass before it deploys. The first deploy stays local |

Other options: `--yes` (no prompts), and for `upgrade`, `--add <add-on>`. Each add-on documents itself in the generated `AGENTS.md`.

Apps use Void's own pages and routes. Meta-frameworks (SvelteKit, Nuxt, Astro, TanStack Start, React Router) are not supported: in that mode the framework owns routing, and Void does not yet run its managed auth there (Void docs, `integrations/frameworks/overview.md`), which every add-on builds on.

## What gets generated

A `create-void` app (vite-plus toolchain, sqlite starter, git) plus your chosen installers, `vp check --fix` applied, `trustedDependencies` for esbuild/workerd/sharp, and:

- scripts `verify`, `test`, `db:reset`, `doctor`, and one `vi.mock`-based route test
- `AGENTS.md` with a Cloudflare routing block and the rule to run `verify` before finishing
- `.mcp.json` with the Cloudflare Docs MCP
- `.zero-stack/` (svelte apps only), the record `upgrade` reads (commit it)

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
`docs/setup.md`, and, when a step is human-only (sign-ins and typed allowlists), `scripts/setup-wizard.sh`. Each step says who
can do it (Agent, Agent with browser, Human only) and a verify command. The wizard never prints what you type and can be re-run.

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

A svelte app made with this version carries a `.zero-stack/` record. In the app, with a clean git tree and `bun install` run:

```sh
bunx github:orloworks/zero-stack#v1.0.0 upgrade
bunx github:orloworks/zero-stack#v1.0.0 upgrade --add payments
```

The first moves the app to a newer zero-stack and replaces files you did not edit and merges upstream changes into files you did, leaving conflict markers where you and zero-stack changed the same line. The second also turns on an add-on the app was made without. `docs/upgrading.md` has the details, how to undo it, and the manual method for older, react, vue and solid apps.

## Development

```sh
bun install
bun run setup-hooks   # pre-push runs `bun run ci`
bun run ci            # fast tier
bun run ci:full       # every permutation, before merge and publish
```

No GitHub workflow runs on push or pull request. Releases: see `docs/release-checklist.md`.

MIT
