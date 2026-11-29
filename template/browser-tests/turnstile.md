
## Turnstile

Local dev runs on Cloudflare's always-pass test keys (`TURNSTILE_SECRET_KEY` in `.env`, the default `VITE_TURNSTILE_SITE_KEY` in `env.ts`). In the browser the widget loads from `challenges.cloudflare.com` and passes by itself, so browser specs need network; the submit button of each auth form stays disabled until the token arrives. Wait for it instead of clicking early:

```ts
const submit = page.getByRole("button", { name: "Sign up" });
await expect(submit).toBeEnabled({ timeout: 15_000 });
await submit.click();
```

A spec that calls the auth API directly (`page.request` or `fetch`) sends the always-pass test token in the `x-captcha-response` header; Cloudflare's siteverify checks it, so that needs network too:

```ts
await page.request.post("/api/auth/sign-in/email", {
  headers: { origin: BASE_URL, "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX" },
  data: { email, password },
});
```
