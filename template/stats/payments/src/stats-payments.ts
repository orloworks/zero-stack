// The payments section of the stats (src/stats.ts): subscriptions by declared plan and status, cancellations in 30 days and list-price MRR.
// Counts come from the subscription table through src/billing.ts; MRR multiplies them by each plan's current Stripe price. Never a customer, an id or a name.

import { subscriptionTotals } from "./billing";
import { type Plan, PLANS as DECLARED } from "./plans";
import { stripeClient, stripeConfigured } from "./stripe";

const DAY = 24 * 60 * 60 * 1000;
// Read through a typed list: an emptied src/app/plans.ts is still a list of plans, not `never`.
const PLANS: readonly Plan[] = DECLARED;

// The no-person walk's fixed names for this section, plus every declared plan's name (the keys under `plans`), and the shape of a currency.
export const PAYMENTS_KEYS = ["payments", "plans", "active", "trialing", "pastDue", "canceled30d", "mrr", "currency", "amount", ...PLANS.map((p) => p.name)];
export const PAYMENTS_META: Array<[string, RegExp]> = [["currency", /^[a-z]{3}$/]];

type Price = { lookup_key: string | null; currency: string; unit_amount: number | null; billing_scheme?: string; recurring: { interval: string; interval_count: number } | null };
// The one Stripe call: prices by lookup key, read only. A fake in a test answers the same shape.
export type PriceSource = { prices: { list: (p: { lookup_keys: string[]; active: true; limit: number }) => Promise<{ data: Price[] }> } };

// How many of each interval fit in a month: a price per interval times this, divided by interval_count, is its price per month.
const PER_MONTH = new Map([["day", 365 / 12], ["week", 52 / 12], ["month", 1], ["year", 1 / 12]]);

// The Stripe price per month of one seat, in minor units, or undefined when the price can't be read that way (no recurring interval, tiered, no amount).
const monthly = (p: Price | undefined): number | undefined => {
  const per = p?.recurring && PER_MONTH.get(p.recurring.interval);
  if (!p?.recurring || !per || p.unit_amount === null || (p.billing_scheme ?? "per_unit") !== "per_unit") return undefined;
  return (p.unit_amount * per) / (p.recurring.interval_count || 1);
};

// List-price MRR per currency: active and past_due seats of each declared plan times its current price per month. Trials, discounts, tax and
// per-subscription prices are left out. null, logged, on any Stripe error, the placeholder key or a declared plan Stripe has no price for: never 0 for unknown.
async function listPriceMrr(paying: Map<string, number>, client?: PriceSource) {
  try {
    const { env } = await import("void/env");
    if (!stripeConfigured(env.STRIPE_SECRET_KEY)) throw new Error("STRIPE_SECRET_KEY is the placeholder");
    const stripe: PriceSource = client ?? stripeClient(env.STRIPE_SECRET_KEY, env.STRIPE_API_URL);
    const keys = PLANS.map((p) => p.monthly.lookupKey);
    const prices: Price[] = [];
    for (let i = 0; i < keys.length; i += 10) prices.push(...(await stripe.prices.list({ lookup_keys: keys.slice(i, i + 10), active: true, limit: 10 })).data);
    const totals = new Map<string, number>();
    for (const plan of PLANS) {
      const price = prices.find((p) => p.lookup_key === plan.monthly.lookupKey);
      const each = monthly(price);
      if (!price || each === undefined) throw new Error(`no monthly-readable Stripe price for plan ${plan.name} (${plan.monthly.lookupKey})`);
      const currency = price.currency.toLowerCase();
      totals.set(currency, (totals.get(currency) ?? 0) + each * (paying.get(plan.name) ?? 0));
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount: Math.round(amount) }));
  } catch (e) {
    console.error("stats: couldn't read prices from Stripe, so mrr is null", e);
    return null;
  }
}

const STATUS = new Map<string, "active" | "trialing" | "pastDue">([["active", "active"], ["trialing", "trialing"], ["past_due", "pastDue"]]);

// `client` is for tests; the app reads prices through its one Stripe client (src/stripe.ts, with the STRIPE_API_URL rule).
export async function paymentsStats(now: Date, client?: PriceSource) {
  const rows = await subscriptionTotals(new Date(now.getTime() - 30 * DAY));
  const plans: Record<string, { active: number; trialing: number; pastDue: number }> = {};
  for (const p of PLANS) plans[p.name] = { active: 0, trialing: 0, pastDue: 0 };
  const paying = new Map<string, number>();
  let canceled30d = 0;
  // Rows of a plan that is not declared are not counted, as elsewhere.
  for (const r of rows) {
    const name = r.plan.toLowerCase();
    const plan = Object.hasOwn(plans, name) ? plans[name] : undefined;
    if (!plan) continue;
    canceled30d += r.canceled;
    const field = STATUS.get(r.status);
    if (!field) continue;
    plan[field] += r.rows;
    if (field !== "trialing") paying.set(name, (paying.get(name) ?? 0) + r.seats);
  }
  const sum = (k: "trialing" | "pastDue") => Object.values(plans).reduce((n, p) => n + p[k], 0);
  return { plans, trialing: sum("trialing"), pastDue: sum("pastDue"), canceled30d, mrr: await listPriceMrr(paying, client) };
}
