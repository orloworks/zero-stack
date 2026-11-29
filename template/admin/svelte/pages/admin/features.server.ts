import { defineHandler, defineHead, type InferProps } from "void";
import { adminSwitches, FEATURES } from "../../src/access";
import { requireAdmin, requireSameOrigin } from "../../src/admin";
import { type Outcome, stateOf } from "../../src/lib/admin-action";
import { pageOutcome } from "../../src/lib/auth-form";
import { fields } from "../../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<Outcome>();

export const loader = defineHandler(async (c) => {
  requireAdmin(c);
  try {
    const { global } = await adminSwitches(c);
    return { features: FEATURES.map((name) => ({ name, state: global[name] ?? ("off" as const) })), loadError: false, outcome: outcome.get(c) };
  } catch (e) {
    console.error("admin features load failed", e);
    return { features: [], loadError: true, outcome: outcome.get(c) };
  }
});

// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  // Sets a feature's global state. The change and its audit entry are written in one batch, so it is never unaudited.
  save: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const f = await fields(c);
    const out = await (await adminSwitches(c)).set({ feature: f.feature ?? "", state: f.state });
    outcome.set(c, { key: f.feature ?? "", state: stateOf(out, "Couldn't save the feature.") });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: Features" }));
