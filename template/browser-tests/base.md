# Browser tests

This app ships no browser tests and no browser dependency: `bun run verify` (checks, build, `vp test`) never starts a browser. If the app needs browser tests, add Playwright yourself (`bun add -d @playwright/test`, then `bunx playwright install chromium`) and follow this recipe. Each section is a trap a zero-stack app hits on the way.

## Ports

Never hard-code a port another app on this machine may use: two apps that both default to 5199 fail each other's runs under `--strictPort`. Take the port from env, with a default derived from the app name. The dev server also opens a Cloudflare inspector port, 9229 by default, which collides across runs; Void reads `VOID_INSPECTOR_PORT` for it.

```ts
// e2e/port.ts
import { readFileSync } from "node:fs";

const name: string = JSON.parse(readFileSync("package.json", "utf8")).name;
const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
export const PORT = Number(process.env.E2E_PORT ?? 20000 + (hash % 20000) * 2); // even, so PORT + 1 is free for the inspector
export const BASE_URL = `http://localhost:${PORT}`;
```

## Start the dev server and wait until it is steady

A cold `vp dev` can restart after its first healthy answer. A runner that calls the first 2xx ready, as Playwright's `webServer` does, starts specs against a restarting server, and a restart also empties the dev inbox. Wait for several healthy answers in a row, with a timeout, and fail fast if the server exits.

Start it in its own process group (`detached: true`): `vp dev` spawns workerd, and killing only the parent leaves workerd running and holding the port.

```ts
// e2e/dev-server.ts
import { type ChildProcess, spawn } from "node:child_process";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startDev(port: number): Promise<ChildProcess> {
  const dev = spawn("node_modules/.bin/vp", ["dev", "--port", String(port), "--strictPort"], {
    detached: true, // its own process group, so stopDev reaches workerd too
    stdio: "inherit",
    env: { ...process.env, VOID_INSPECTOR_PORT: String(port + 1) },
  });
  const deadline = Date.now() + 240_000; // a cold start on a loaded machine can take minutes
  for (let healthy = 0; healthy < 6; ) {
    if (dev.exitCode !== null || dev.signalCode !== null) throw new Error("vp dev exited before it was ready");
    if (Date.now() > deadline) {
      await stopDev(dev);
      throw new Error("vp dev was not steady within 4 minutes");
    }
    await sleep(500);
    const status = await fetch(`http://localhost:${port}/`).then((r) => r.status, () => 0);
    healthy = status === 200 ? healthy + 1 : 0;
  }
  return dev;
}
```

## Stop the whole process group

Signal the group (a negative pid), not the child, then kill whatever is left after a grace period. Stop the server even when a spec or the setup fails.

```ts
// e2e/dev-server.ts (continued)
export async function stopDev(dev: ChildProcess): Promise<void> {
  const group = -dev.pid!;
  const exited = new Promise<void>((r) => (dev.exitCode !== null || dev.signalCode !== null ? r() : dev.once("exit", () => r())));
  try {
    process.kill(group, "SIGTERM");
  } catch {
    return; // the group is already gone
  }
  await Promise.race([exited, sleep(5000)]);
  try {
    process.kill(group, "SIGKILL"); // workerd that outlived the leader
  } catch {}
}
```

Wire both into Playwright's global setup instead of `webServer`. A function returned from global setup is Playwright's global teardown:

```ts
// e2e/global-setup.ts
import { startDev, stopDev } from "./dev-server";
import { PORT } from "./port";

export default async function globalSetup() {
  const dev = await startDev(PORT);
  return () => stopDev(dev);
}
```

```ts
// playwright.config.ts
import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./e2e/port";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: BASE_URL },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
```

`vp test` collects every `*.test.ts` and `*.spec.ts` file, Playwright's own default too, so name the browser specs `e2e/*.e2e.ts` and add `testMatch: "**/*.e2e.ts"` to the config. Add `test-results/` and `playwright-report/` to `.gitignore`.

## One local database: run suites one after the other

The dev server's D1 database is a local SQLite file under `.void/`. API tests against the dev server (`vp test` with `DEV_URL` set) and browser tests read and write that same file, and a reseed wipes it. Run the suites one after the other, never in parallel. Inside one suite, give every spec its own email address so parallel workers never share a user.

Reseed before you start the dev server, not while it runs: `node_modules/.bin/void db seed --yes` resets the local database, re-applies the migrations and runs `db/seed.ts` (`bun run db:reset` resets without seeding).

```sh
node_modules/.bin/void db seed --yes && vp test && bunx playwright test
```

## Wait for hydration before you interact

A page is server-rendered first and becomes interactive once Svelte hydrates it. Void's Svelte client sets `data-hydrated="true"` on the `#app` element after the first render commits (islands set it on their own `[data-island]` element). Wait for it after every `page.goto`, before you click or type:

```ts
await page.goto("/sign-in");
await page.locator('#app[data-hydrated="true"]').waitFor();
```

Forms here are Void page actions that work without JavaScript, so a click that lands before hydration still submits, as a plain form post with a full reload. The spec may pass while it tests the no-JavaScript path instead of the one you meant. The marker comes from `@void/svelte`'s client entry, not from Void's docs: check it still exists after a Void bump (`grep -n data-hydrated node_modules/@void/svelte/dist/plugin.mjs`).
