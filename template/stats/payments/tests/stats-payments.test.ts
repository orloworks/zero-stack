import type Sqlite from "better-sqlite3";
import { beforeEach, expect, it, vi } from "vite-plus/test";

// The payments section's real queries on an in-memory SQLite behind the same drizzle calls, with a fake Stripe price list. Never a real Stripe call.
const env = vi.hoisted(() => ({ STRIPE_SECRET_KEY: "sk_test_stats" as string, STRIPE_API_URL: undefined as string | undefined }));
vi.mock("void/env", () => ({ env }));
vi.mock("void/auth", () => ({ requireAuth: () => ({ id: "u" }) }));
vi.mock("void/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const orm = await import("drizzle-orm");
  const sqlite = new Database(":memory:");
  sqlite.exec(`create table user (id text primary key, name text not null, email text not null, emailVerified integer not null, image text, createdAt integer not null,
      updatedAt integer not null, role text, banned integer, banReason text, banExpires integer, lastSignInAt integer, stripeCustomerId text);
    create table subscription (id text primary key, plan text not null, referenceId text not null, stripeCustomerId text, stripeSubscriptionId text, status text not null,
      periodStart integer, periodEnd integer, trialStart integer, trialEnd integer, cancelAtPeriodEnd integer, cancelAt integer, canceledAt integer, endedAt integer,
      seats integer, billingInterval text, stripeScheduleId text);`);
  return { db: drizzle(sqlite), sqlite, ...orm };
});
// The test brings its own plans, so it passes whatever src/app/plans.ts declares. One list, changed in place by the chunking test.
const plans = vi.hoisted(() => [
  { name: "pro", label: "Pro", currency: "usd", monthly: { lookupKey: "pro_monthly", amount: 1000 } },
  { name: "team", label: "Team", currency: "usd", monthly: { lookupKey: "team_yearly", amount: 12000 } },
  { name: "euro", label: "Euro", currency: "eur", monthly: { lookupKey: "euro_quarterly", amount: 3000 } },
  { name: "empty", label: "Empty", currency: "usd", monthly: { lookupKey: "empty_weekly", amount: 100 } },
]);
vi.mock("../src/app/plans", () => ({ PLANS: plans }));

const { paymentsStats } = await import("../src/stats-payments");
const { personProblems, readStats } = await import("../src/stats");
const { sqlite } = (await import("void/db")) as unknown as { sqlite: Sqlite.Database };

const now = new Date("2026-11-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
type Sub = { id: string; plan: string; status: string; seats?: number | null; canceledAt?: number | null; customer?: string; stripeId?: string; user?: string };
const seed = (...subs: Sub[]) => {
  const insert = sqlite.prepare("insert into subscription (id, plan, referenceId, stripeCustomerId, stripeSubscriptionId, status, seats, canceledAt) values (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const s of subs) insert.run(s.id, s.plan, s.user ?? "u1", s.customer ?? "cus_x", s.stripeId ?? `sub_${s.id}`, s.status, s.seats ?? null, s.canceledAt ?? null);
};

type Price = { lookup_key: string; currency: string; unit_amount: number | null; billing_scheme?: string; recurring: { interval: string; interval_count: number } | null };
const PRICES: Price[] = [
  { lookup_key: "pro_monthly", currency: "usd", unit_amount: 1000, recurring: { interval: "month", interval_count: 1 } },
  { lookup_key: "team_yearly", currency: "usd", unit_amount: 12000, recurring: { interval: "year", interval_count: 1 } },
  { lookup_key: "euro_quarterly", currency: "eur", unit_amount: 3000, recurring: { interval: "month", interval_count: 3 } },
  { lookup_key: "empty_weekly", currency: "usd", unit_amount: 100, recurring: { interval: "week", interval_count: 1 } },
];
const asked: Array<{ lookup_keys: string[]; active: true; limit: number }> = [];
const stripe = (prices: Price[] | Error) => ({
  prices: {
    list: async (p: { lookup_keys: string[]; active: true; limit: number }) => {
      asked.push(p);
      if (prices instanceof Error) throw prices;
      return { data: prices.filter((x) => p.lookup_keys.includes(x.lookup_key)) };
    },
  },
});

const errors = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => {
  sqlite.exec("delete from subscription; delete from user");
  asked.length = 0;
  env.STRIPE_SECRET_KEY = "sk_test_stats";
  errors.mockClear();
});

it("counts by declared plan and status; undeclared plans are ignored and declared empty plans are zeros", async () => {
  seed(
    { id: "a1", plan: "pro", status: "active" },
    { id: "a2", plan: "pro", status: "active" },
    { id: "t1", plan: "pro", status: "trialing" },
    { id: "p1", plan: "team", status: "past_due" },
    { id: "t2", plan: "team", status: "trialing" },
    { id: "x1", plan: "legacy", status: "active" }, // not declared
    { id: "x2", plan: "legacy", status: "trialing", canceledAt: now.getTime() - DAY },
    { id: "u1", plan: "pro", status: "unpaid" }, // neither active, trialing nor past due
  );
  const p = await paymentsStats(now, stripe(PRICES));
  expect(p.plans).toEqual({
    pro: { active: 2, trialing: 1, pastDue: 0 },
    team: { active: 0, trialing: 1, pastDue: 1 },
    euro: { active: 0, trialing: 0, pastDue: 0 },
    empty: { active: 0, trialing: 0, pastDue: 0 },
  });
  expect([p.trialing, p.pastDue, p.canceled30d]).toEqual([2, 1, 0]);
});

it("canceled30d counts canceledAt inside the rolling 30 days, one second either side of the edge", async () => {
  seed(
    { id: "in", plan: "pro", status: "canceled", canceledAt: now.getTime() - 30 * DAY + 1000 },
    { id: "out", plan: "pro", status: "canceled", canceledAt: now.getTime() - 30 * DAY - 1000 },
    { id: "ending", plan: "team", status: "active", canceledAt: now.getTime() - DAY }, // cancelled at period end, still active
    { id: "never", plan: "pro", status: "canceled", canceledAt: null },
  );
  expect((await paymentsStats(now, stripe(PRICES))).canceled30d).toBe(2);
});

it("MRR: active and past_due seats times each price per month, per currency in minor units; trials are left out", async () => {
  seed(
    { id: "m1", plan: "pro", status: "active" }, // 1000
    { id: "m2", plan: "pro", status: "past_due", seats: 3 }, // 3000
    { id: "m3", plan: "pro", status: "trialing", seats: 5 }, // trial: 0
    { id: "y1", plan: "team", status: "active", seats: 2 }, // 12000 a year = 1000 a month, x2
    { id: "q1", plan: "euro", status: "active" }, // 3000 a quarter = 1000 a month, in eur
    { id: "c1", plan: "pro", status: "canceled" },
  );
  const p = await paymentsStats(now, stripe(PRICES));
  expect(p.mrr).toEqual([
    { currency: "eur", amount: 1000 },
    { currency: "usd", amount: 6000 },
  ]);
  expect(asked).toEqual([{ lookup_keys: ["pro_monthly", "team_yearly", "euro_quarterly", "empty_weekly"], active: true, limit: 10 }]);
  expect(errors).not.toHaveBeenCalled();
});

it("MRR: a weekly price and a daily one normalise to a month", async () => {
  seed({ id: "w1", plan: "empty", status: "active" });
  const daily = PRICES.map((x) => (x.lookup_key === "pro_monthly" ? { ...x, unit_amount: 100, recurring: { interval: "day", interval_count: 1 } } : x));
  seed({ id: "d1", plan: "pro", status: "active" });
  // 100 a week = 433.33 a month; 100 a day = 3041.67 a month: 3475 in all.
  expect((await paymentsStats(now, stripe(daily))).mrr).toEqual([
    { currency: "eur", amount: 0 },
    { currency: "usd", amount: 3475 },
  ]);
});

it("MRR asks Stripe in chunks of 10 lookup keys", async () => {
  const saved = plans.splice(0, plans.length, ...Array.from({ length: 12 }, (_, i) => ({ name: `p${i}`, label: `P${i}`, currency: "usd", monthly: { lookupKey: `p${i}_monthly`, amount: 100 } })));
  try {
    const prices = Array.from({ length: 12 }, (_, i) => ({ lookup_key: `p${i}_monthly`, currency: "usd", unit_amount: 100, recurring: { interval: "month", interval_count: 1 } }));
    seed({ id: "s", plan: "p11", status: "active" });
    expect((await paymentsStats(now, stripe(prices))).mrr).toEqual([{ currency: "usd", amount: 100 }]);
    expect(asked.map((a) => a.lookup_keys.length)).toEqual([10, 2]);
  } finally {
    plans.splice(0, plans.length, ...saved);
  }
});

it("MRR is null, never 0, on a Stripe error, the placeholder key, a declared plan with no price and a price it can't read per month; the counts still return", async () => {
  seed({ id: "a", plan: "pro", status: "active" });
  const cases: [string, ReturnType<typeof stripe>, string?][] = [
    ["a Stripe error", stripe(Object.assign(new Error("api_error"), { type: "api_error" }))],
    ["the placeholder key", stripe(PRICES), "sk_test_placeholder"],
    ["an unset key", stripe(PRICES), ""],
    ["a declared plan with no price", stripe(PRICES.filter((x) => x.lookup_key !== "empty_weekly"))],
    ["a tiered price", stripe(PRICES.map((x) => (x.lookup_key === "pro_monthly" ? { ...x, unit_amount: null, billing_scheme: "tiered" } : x)))],
    ["a one-off price", stripe(PRICES.map((x) => (x.lookup_key === "pro_monthly" ? { ...x, recurring: null } : x)))],
  ];
  for (const [what, client, key] of cases) {
    if (key !== undefined) env.STRIPE_SECRET_KEY = key;
    asked.length = 0;
    const p = await paymentsStats(now, client);
    expect([what, p.mrr, p.plans.pro]).toEqual([what, null, { active: 1, trialing: 0, pastDue: 0 }]);
    if (key !== undefined) expect([what, asked.length]).toEqual([what, 0]); // no Stripe call without a real key
    env.STRIPE_SECRET_KEY = "sk_test_stats";
  }
  expect(errors).toHaveBeenCalledTimes(cases.length);
});

// ---- no person in the report -------------------------------------------------------------------------------------------------------

it("no customer, subscription or user id, name or email reaches the report, and it passes the no-person walk, with mrr a list and null", async () => {
  const canaries = ["cus_canary7f3a", "sub_canary2b9c", "canary-user-id", "canary.payer@leak.example", "Canary Payer", "canary-row-id"];
  sqlite.prepare("insert into user (id, name, email, emailVerified, createdAt, updatedAt, stripeCustomerId) values (?, ?, ?, 1, ?, ?, ?)").run(canaries[2], canaries[4], canaries[3], now.getTime(), now.getTime(), canaries[0]);
  seed({ id: canaries[5]!, plan: "pro", status: "active", customer: canaries[0], stripeId: canaries[1], user: canaries[2], canceledAt: now.getTime() - DAY });
  // readStats reads prices through the app's own client, so it runs with the placeholder key (mrr null, no Stripe call); the list case swaps in
  // the section read through the fake.
  env.STRIPE_SECRET_KEY = "sk_test_placeholder";
  const report = await readStats(now);
  expect(report.payments.mrr).toBeNull();
  for (const [what, r] of [["mrr null", report], ["mrr a list", { ...report, payments: await paymentsStats(now, stripe(PRICES)) }]] as const) {
    const text = JSON.stringify(r);
    for (const c of [...canaries, "@", "canary", "cus_", "sub_"]) expect([what, c, text.includes(c)]).toEqual([what, c, false]);
    expect([what, personProblems(JSON.parse(text))]).toEqual([what, []]);
  }
  expect(report.payments.plans.pro).toEqual({ active: 1, trialing: 0, pastDue: 0 });
});

it("the walk rejects bad payments examples, so a walk that stops working fails", () => {
  expect(personProblems({ payments: { plans: { pro: { active: 1, customer: 0 } } } })).toEqual(['unknown key "customer" in pro']);
  expect(personProblems({ payments: { plans: { "ann@example.com": { active: 1 } } } })).toEqual(['unknown key "ann@example.com" in plans']);
  expect(personProblems({ payments: { mrr: [{ currency: "USD", amount: 1 }, { currency: "usd", amount: -1 }, "cus_123"] } })).toEqual([
    'currency is not in its fixed shape: "USD"',
    "amount is not a count: -1",
    'mrr[] is not a count: "cus_123"',
  ]);
  expect(personProblems({ payments: { mrr: "cus_123", trialing: "sub_1" } })).toEqual(['mrr is not a count: "cus_123"', 'trialing is not a count: "sub_1"']);
});
