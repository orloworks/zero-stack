
## Signed-in, verified users

Leave `BETTER_AUTH_URL=http://localhost:5173` in `.env` when tests run on another port: auth follows the origin you open (see "Dev server exits right after ready" in AGENTS.md).

Most specs only need to start signed in. `signedIn()` from `tests/signed-in.ts` (see "Tests that need a signed-in user" in AGENTS.md) makes a verified user on the dev server's local database and returns its session cookie in the shape Playwright's `addCookies` takes. Set `DEV_URL` to the test origin first, so the cookie's domain matches; the database must exist, which the readiness wait above guarantees.

```ts
// e2e/account.e2e.ts
import { expect, test } from "@playwright/test";
import { signedIn } from "../tests/signed-in";
import { BASE_URL } from "./port";

process.env.DEV_URL = BASE_URL;

test("a signed-in user sees the account page", async ({ context, page }) => {
  const { cookies } = await signedIn();
  await context.addCookies(cookies);
  await page.goto("/settings");
  await page.locator('#app[data-hydrated="true"]').waitFor();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});
```
