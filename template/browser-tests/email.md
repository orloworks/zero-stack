
## Verify a new account through the dev inbox

Locally, mail lands in Void's dev inbox at `/__void/inbox`. Every inbox request needs the token from `.void/dev-trigger-token` in the `x-void-dev-trigger` header (no header answers 401). The inbox lives in the dev server's memory: it keeps the last 100 messages and empties when the server restarts, which is one more reason to wait until the server is steady.

A sign-up mails a "Verify your email" message. Find it in the inbox list, open it, and follow the first link in the page:

```ts
// e2e/inbox.ts
import { readFileSync } from "node:fs";
import { BASE_URL } from "./port";

const inbox = async (path = "") => {
  const token = readFileSync(".void/dev-trigger-token", "utf8").trim(); // read each time: a restart may change it
  const res = await fetch(`${BASE_URL}/__void/inbox${path}`, { headers: { "x-void-dev-trigger": token } });
  if (!res.ok) throw new Error(`dev inbox ${path || "/"}: ${res.status}`);
  return res.text();
};

// The first link in the newest mail with this subject to this address; polls, because mail can be sent after the response.
export async function mailedLink(subject: string, to: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const row = (await inbox()).split("<tr>").find((r) => r.includes(`>${subject}</a>`) && r.toLowerCase().includes(to.toLowerCase()));
    const id = row?.match(/href="\/__void\/inbox\/([^/?"]+)\?/)?.[1];
    const link = id && (await inbox(`/${id}`)).match(/https?:\/\/[^\s<"]+/)?.[0]?.replaceAll("&amp;", "&");
    if (link) return link;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no "${subject}" mail to ${to} in the dev inbox`);
}
```

```ts
// in a spec, after submitting the sign-up form with a fresh address
await expect(page.getByText("Check your inbox to finish signing up.")).toBeVisible();
await page.goto(await mailedLink("Verify your email", email));
```

The list and detail pages are Void's HTML, not an API: if a Void bump changes them, fix the two patterns here.
