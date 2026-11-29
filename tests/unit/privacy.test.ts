import { expect, test } from "bun:test";
import { FEATURE_LIST, validateFlags } from "../../src/flags";
import { composeInventory, INVENTORY, inventoryFor } from "../../src/privacy";

// The flags whose code stores or passes on personal data (#141), written out here rather than read from INVENTORY, so a new add-on that stores data fails
// this test until it has an entry. tailwind, zod-rpc, account deletion, secrets and stats (counts over existing rows) store none.
const STORES = ["auth", "email", "turnstile", "inviteOnly", "admin", "storage", "payments", "marketing"] as const;

// Every svelte permutation: each subset of the svelte flags, with its implied flags turned on.
const svelteFlags = FEATURE_LIST.filter((f) => !f.frameworks || f.frameworks.includes("svelte"));
const permutations = Array.from({ length: 2 ** svelteFlags.length }, (_, n) =>
  validateFlags({ name: "app", framework: "svelte", ...Object.fromEntries(svelteFlags.map((f, i) => [f.key, !!(n & (1 << i)) || undefined])) }).config,
);

test("for every svelte permutation the inventory lists exactly the enabled add-ons that store data", () => {
  for (const c of permutations) {
    const want = STORES.filter((k) => c[k]).map((k) => INVENTORY[k]!.addOn);
    expect(inventoryFor(c).map((e) => e.addOn)).toEqual(want);
    // The generated module holds the same entries, as data the page renders.
    const json = composeInventory(c).split("export const INVENTORY: readonly InventoryEntry[] = ")[1]!.trim().replace(/;$/, "");
    expect(JSON.parse(json)).toEqual(inventoryFor(c));
  }
  expect(permutations.length).toBe(2 ** svelteFlags.length);
});

test("every entry says what it stores and who processes it, and only flags in STORES have one", () => {
  expect(Object.keys(INVENTORY).sort()).toEqual([...STORES].sort());
  for (const e of Object.values(INVENTORY)) for (const v of [e.addOn, e.label, e.stores, e.processor]) expect(v.trim()).not.toBe("");
});
