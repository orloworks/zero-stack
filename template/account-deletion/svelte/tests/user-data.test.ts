import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { existsSync } from "node:fs";
import { expect, it, vi } from "vite-plus/test";

// The composed auth.ts over an in-memory database: both deletion paths (self-delete, the admin's remove user) as this app has them. The clean-ups that reach
// Stripe, R2 or D1 are replaced by recorders, so the test sees the order they run in; the app's deleteUserData is the one under test.
const t = vi.hoisted(() => ({ calls: [] as string[], fail: false }));
vi.mock("void/auth", () => ({ defineAuth: (fn: unknown) => fn }));
vi.mock("../src/app/user-data", () => ({
  deleteUserData: async (id: string) => {
    t.calls.push(`app ${id}`);
    if (t.fail) throw new Error("d1 down");
  },
}));
vi.mock("../src/subscriber-removal", () => ({ removeSubscriberOrRefuse: async (u: { id: string }) => void t.calls.push(`subscriber ${u.id}`) }));
vi.mock("../src/billing", async (original) => ({
  ...(await original<object>()),
  cancelSubscriptions: async (_env: unknown, id: string) => void t.calls.push(`billing ${id}`),
  deleteSubscriptionRows: async () => {},
}));
vi.mock("../src/storage", async (original) => ({ ...(await original<object>()), purgeUserFiles: async (id: string) => void t.calls.push(`purge ${id}`) }));
vi.mock("../src/admin", async (original) => ({ ...(await original<object>()), recordAudit: async () => {}, redactAudit: async () => {} }));

const SLOW = 30_000; // a cold Better Auth import on a loaded machine
const PW = "correct-horse-battery";
const has = (m: string) => existsSync(new URL(`../src/${m}.ts`, import.meta.url));
const env = {
  BETTER_AUTH_URL: "http://localhost:5173",
  ADMIN_EMAILS: "boss@x.com",
  SIGNUP_ALLOWLIST: "@x.com",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  STRIPE_SECRET_KEY: "sk_test_placeholder",
  STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
};

const { default: define } = (await import("../auth")) as any;
const options = define({ defaults: { trustedOrigins: [env.BETTER_AUTH_URL], baseURL: env.BETTER_AUTH_URL }, env });

function setup() {
  const db: Record<string, any[]> = { user: [], session: [], account: [], verification: [], subscription: [] };
  const auth = betterAuth({
    ...options,
    secret: "test-secret-test-secret-test-secret-123",
    baseURL: env.BETTER_AUTH_URL,
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    // Deletion is under test, not password hashing.
    emailAndPassword: { ...options.emailAndPassword, enabled: true, password: { hash: async (p: string) => p, verify: async ({ hash, password }: { hash: string; password: string }) => hash === password } },
  });
  // A verified user with a password, written straight to the database (no sign-up gate or mail), then signed in.
  const user = async (email: string) => {
    const id = crypto.randomUUID();
    const now = new Date();
    db.user!.push({ id, email, name: email, emailVerified: true, createdAt: now, updatedAt: now });
    db.account!.push({ id: crypto.randomUUID(), userId: id, accountId: id, providerId: "credential", password: PW, createdAt: now, updatedAt: now });
    const { headers } = await auth.api.signInEmail({ body: { email, password: PW }, returnHeaders: true });
    return { id, headers: new Headers({ cookie: headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") }) };
  };
  const left = (id: string) => [db.user!.some((u) => u.id === id), db.session!.some((s) => s.userId === id), db.account!.some((a) => a.userId === id)];
  return { api: auth.api as any, user, left };
}
const failure = async (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => `${(e as { statusCode?: number }).statusCode} ${(e as { body?: { code?: string } }).body?.code}`,
  );
// What runs before Better Auth removes the user, in order: the add-ons this app has, then the app's data, once.
const before = (id: string) => [...(has("subscriber-removal") ? [`subscriber ${id}`] : []), ...(has("billing") ? [`billing ${id}`] : []), ...(has("storage") ? [`purge ${id}`] : []), `app ${id}`];
const upToApp = () => t.calls.slice(0, t.calls.findIndex((c) => c.startsWith("app ")) + 1);

// --admin without --account-deletion has no self-delete; an app without --admin has no remove user.
it.skipIf(!options.user?.deleteUser?.enabled)("self-delete calls deleteUserData once, after the billing cancel and the purge; a throw keeps the user, sessions and sign-in and answers 500", async () => {
  const s = setup();
  const me = await s.user("me@x.com");
  t.calls = [];
  t.fail = true;
  expect(await failure(s.api.deleteUser({ headers: me.headers, body: { password: PW } }))).toBe("500 USER_DATA_DELETE_FAILED");
  expect(s.left(me.id)).toEqual([true, true, true]);
  t.calls = [];
  t.fail = false;
  expect(await failure(s.api.deleteUser({ headers: me.headers, body: { password: PW } }))).toBe("ok");
  expect(upToApp()).toEqual(before(me.id));
  expect(t.calls.filter((c) => c.startsWith("app "))).toHaveLength(1);
  expect(s.left(me.id)).toEqual([false, false, false]);
}, SLOW);

it.skipIf(!has("admin-guard"))("admin remove user calls deleteUserData once, after the billing cancel and the purge; a throw keeps the user, sessions and sign-in and answers 500", async () => {
  const s = setup();
  const boss = await s.user("boss@x.com");
  const victim = await s.user("victim@x.com");
  t.calls = [];
  t.fail = true;
  expect(await failure(s.api.removeUser({ headers: boss.headers, body: { userId: victim.id } }))).toBe("500 USER_DATA_DELETE_FAILED");
  expect(s.left(victim.id)).toEqual([true, true, true]);
  t.calls = [];
  t.fail = false;
  expect(await failure(s.api.removeUser({ headers: boss.headers, body: { userId: victim.id } }))).toBe("ok");
  expect(upToApp()).toEqual(before(victim.id));
  expect(t.calls.filter((c) => c.startsWith("app "))).toHaveLength(1);
  expect(s.left(victim.id)).toEqual([false, false, false]);
}, SLOW);
