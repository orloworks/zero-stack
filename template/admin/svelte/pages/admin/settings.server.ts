import { defineHandler, defineHead, type InferProps } from "void";
import { requireAdmin, requireSameOrigin } from "../../src/admin";
import { type Outcome, stateOf } from "../../src/lib/admin-action";
import { pageOutcome } from "../../src/lib/auth-form";
import { fields } from "../../src/lib/fields";
import { showValue } from "../../src/lib/setting-value";
import { adminSettings } from "../../src/settings";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<Outcome>();

export const loader = defineHandler(async (c) => {
  requireAdmin(c);
  try {
    const rows = await adminSettings(c).list();
    return {
      settings: rows.map(({ key, decl, value, invalid, hasRow }) => ({
        key,
        type: decl.type,
        description: decl.description,
        value,
        defaultText: showValue(decl.default),
        defaultValue: decl.default,
        // Reset is offered once a stored value differs from the default or no longer fits.
        canReset: hasRow && (invalid || value !== decl.default),
        invalid,
        min: decl.type === "number" ? (decl.min ?? null) : null,
        max: decl.type === "number" ? (decl.max ?? null) : null,
        values: decl.type === "choice" ? [...decl.values] : [],
      })),
      loadError: false,
      outcome: outcome.get(c),
    };
  } catch (e) {
    console.error("admin settings load failed", e);
    return { settings: [], loadError: true, outcome: outcome.get(c) };
  }
});

// Save parses and validates the value against its declaration; reset goes back to the default. Each writes the change and its audit entry in one batch.
// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  save: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const f = await fields(c);
    outcome.set(c, { key: f.key ?? "", state: stateOf(await adminSettings(c).set(f.key ?? "", f.value), "Couldn't save the setting.") });
  }),
  reset: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const f = await fields(c);
    outcome.set(c, { key: f.key ?? "", state: stateOf(await adminSettings(c).reset(f.key ?? ""), "Couldn't reset the setting.") });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: Settings" }));
