import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config, FeatureKey } from "./flags";

// One line of the privacy data inventory: the add-on (its flag), what it stores, and who processes that data for the app.
export type InventoryEntry = { addOn: string; label: string; stores: string; processor: string };

// Each add-on that stores or passes on personal data, keyed by its flag. The other flags (tailwind, zod-rpc, account deletion, secrets, stats) store none.
// Keep each line true to what the add-on's code does: the generated /privacy page shows exactly these lines for the enabled flags.
export const INVENTORY: Partial<Record<FeatureKey, InventoryEntry>> = {
  auth: {
    addOn: "auth", label: "Accounts",
    stores: "Name, email address, whether it is verified, a hash of the password (never the password), and sign-in sessions with the IP address and browser they came from.",
    processor: "Cloudflare (hosting and the D1 database)",
  },
  email: {
    addOn: "email", label: "Account email",
    stores: "Sends account mail (email verification, password reset, or with invites a set-password link) to the account's email address; each mail holds a one-time link.",
    processor: "Cloudflare Email Service",
  },
  turnstile: {
    addOn: "turnstile", label: "Bot check",
    stores: "Nothing in the app. The sign-up, sign-in and password-reset forms run Cloudflare Turnstile, which reads signals from the visitor's browser.",
    processor: "Cloudflare Turnstile",
  },
  inviteOnly: {
    addOn: "invite-only", label: "Invites",
    stores: "The email addresses and domains allowed to sign up (a server secret, and with the admin area also an invite list with who added each invite and when).",
    processor: "Cloudflare (hosting and the D1 database)",
  },
  admin: {
    addOn: "admin", label: "Admin area",
    stores: "Each account's last sign-in time, and an audit log of admin changes with the admin's and the affected user's email. Deleting an account clears its email from the audit log.",
    processor: "Cloudflare (D1 database)",
  },
  storage: {
    addOn: "storage", label: "Files",
    stores: "Files a user uploads, stored under users/<user id>/ and deleted with the account.",
    processor: "Cloudflare R2",
  },
  payments: {
    addOn: "payments", label: "Payments",
    stores: "The Stripe customer id and each subscription's plan and status. Stripe gets the account's name and email address; card details go to Stripe only and never reach the app.",
    processor: "Stripe",
  },
  marketing: {
    addOn: "marketing", label: "Mailing lists",
    stores: "Each subscriber's email address and unsubscribe token, and per list: whether they confirmed or left, where and with what wording they were asked, and when. Confirmation mail goes to that address.",
    processor: "Cloudflare (D1 database) and Cloudflare Email Service",
  },
};

// The entries for the enabled flags, in INVENTORY's order.
export const inventoryFor = (c: Config): InventoryEntry[] =>
  (Object.keys(INVENTORY) as FeatureKey[]).filter((k) => c[k]).map((k) => INVENTORY[k]!);

// src/privacy-inventory.ts (scaffold-owned): the data pages/privacy.svelte renders. Written whole from the flags, so it changes when they do.
export const composeInventory = (c: Config): string => `// What this app's zero-stack add-ons store and who processes it, one entry per enabled add-on. pages/privacy.svelte shows it.
// It covers zero-stack's code only: list what your own code stores on the privacy page itself.
export type InventoryEntry = { addOn: string; label: string; stores: string; processor: string };

export const INVENTORY: readonly InventoryEntry[] = ${JSON.stringify(inventoryFor(c), null, 2)};
`;

// --auth on svelte (#141): the /privacy and /terms drafts (app-owned pages), the data controller (src/app/legal.ts, app-owned) and the inventory.
export function installLegal(dir: string, c: Config): void {
  cpSync(join(import.meta.dir, "../template/legal/svelte"), dir, { recursive: true, force: false, errorOnExist: true });
  writeFileSync(join(dir, "src/privacy-inventory.ts"), composeInventory(c));
}
