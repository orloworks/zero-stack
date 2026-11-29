import { PLANS } from "./app/plans";

// Plans: declare them in src/app/plans.ts (this file never changes for that). This file holds the type of a plan and the helpers that read the list.
export { PLANS };
export type Plan = {
  name: string;
  label: string;
  currency: string;
  monthly: { lookupKey: string; amount: number };
  trialDays?: number; // one trial per user, ever
};

export type PlanName = (typeof PLANS)[number]["name"];

const all: readonly Plan[] = PLANS;
export const planNamed = (name: string): Plan | undefined => all.find((p) => p.name === name.toLowerCase());

// Every lookup key a declared plan uses.
export const lookupKeys = (): string[] => all.map((p) => p.monthly.lookupKey);

// The declared plan a Stripe price belongs to, by its lookup key.
export const planForLookupKey = (key: string | null | undefined): Plan | undefined => (key ? all.find((p) => p.monthly.lookupKey === key) : undefined);

// The price to show for a plan, such as "$10.00 / month", from this list alone: never from Stripe, so a page that shows prices renders while Stripe is down.
// The amount is in the currency's smallest unit, so it is divided by that currency's own number of decimals (none for JPY).
export function displayPrice(plan: Plan, locale = "en-US"): string {
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: plan.currency });
  return `${money.format(plan.monthly.amount / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2))} / month`;
}

// The plans in the shape Better Auth's Stripe plugin takes.
export const stripePlans = () =>
  all.map((p) => ({ name: p.name, lookupKey: p.monthly.lookupKey, ...(p.trialDays && { freeTrial: { days: p.trialDays } }) }));
