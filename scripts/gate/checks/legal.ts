// The /privacy and /terms drafts (#141), on the first dev server before any user exists: both render with their title and the draft banner, /privacy lists exactly
// the inventory entries for this permutation's flags (tests/unit/privacy.test.ts proves that list is exactly the enabled add-ons), and with --payments /terms
// shows the example plan's price from the plan list.
import { inventoryFor } from "../../../src/privacy";
import type { Ctx } from "../shared";

export async function legalChecks(ctx: Ctx, { port }: { port: number }): Promise<void> {
  const { config } = ctx;
  if (!config.auth || config.framework !== "svelte") return;
  const page = async (path: string) => {
    const r = await fetch(`http://localhost:${port}${path}`);
    const text = await r.text();
    if (r.status !== 200) throw new Error(`GET ${path} -> ${r.status}`);
    if (!/<title>[^<]+ \| [^<]+<\/title>/.test(text)) throw new Error(`GET ${path} has no page title with the app's name`);
    if (!text.includes("<strong>Draft: not reviewed.</strong>")) throw new Error(`GET ${path} has no draft banner`);
    return text;
  };
  const listed = [...(await page("/privacy")).matchAll(/data-add-on="([^"]+)"/g)].map((m) => m[1]);
  const want = inventoryFor(config).map((e) => e.addOn);
  if (JSON.stringify(listed) !== JSON.stringify(want)) throw new Error(`/privacy lists ${JSON.stringify(listed)}, expected ${JSON.stringify(want)}`);
  const terms = await page("/terms");
  // The scaffold's example plan (src/app/plans.ts): the gate's app is freshly scaffolded, so the list is still the shipped one.
  if (config.payments && !terms.includes("Pro: $10.00 / month")) throw new Error("/terms does not show the example plan's price");
  console.log(`gate: /privacy and /terms render as drafts; /privacy lists ${want.join(", ")}`);
}
