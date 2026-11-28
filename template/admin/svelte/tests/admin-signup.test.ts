import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The app's own auth.ts on a real Better Auth instance over memory (#153): an address on ADMIN_EMAILS gets no session and no password until the inbox owner
// sets one from the mailed set-password link. Tests run in Node without Worker bindings, so defineAuth hands back the options; mail is captured.
const mails = vi.hoisted(() => [] as { to: string; subject: string; url: string }[]);
vi.mock("void/auth", () => ({ defineAuth: (fn: unknown) => fn, requireAuth: () => null }));
vi.mock("void/env", () => ({ env: {} }));
vi.mock("../src/mail", () => ({ send: async (to: string, subject: string, url: string) => void mails.push({ to, subject, url }) }));
const { INVITE_ONLY, isAdmin } = await import("../src/admin");

const SLOW = 30_000;
const OWNER = "owner@x.com", OTHER = "someone@x.com", PW = "squatter-password";
const ENV = { BETTER_AUTH_URL: "http://localhost:5173", TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA", STRIPE_SECRET_KEY: "sk_test_placeholder", STRIPE_WEBHOOK_SECRET: "whsec_placeholder" };
const store = (): Record<string, any[]> => ({ user: [], session: [], account: [], verification: [], subscription: [] });
async function instance(ADMIN_EMAILS: string, db = store()) {
  const { default: define } = (await import("../auth")) as any;
  const options = define({ defaults: { emailAndPassword: { enabled: true } }, env: { ...ENV, ADMIN_EMAILS } });
  // Hashing is not under test (scrypt makes every sign-up slow).
  const password = { hash: async (p: string) => p, verify: async (o: { hash: string; password: string }) => o.hash === o.password };
  const auth = betterAuth({ ...options, emailAndPassword: { ...options.emailAndPassword, password }, secret: "test-secret-test-secret-test-secret-123", baseURL: "http://localhost:5173", database: memoryAdapter(db) });
  return { auth, db };
}
const cookie = (h: Headers) => new Headers({ cookie: h.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
const refusal = (p: Promise<unknown>) => p.then(() => "accepted", (e: unknown) => {
    const { status, body } = e as { status?: unknown; body?: unknown };
    return JSON.stringify({ status, body });
  });
const mailed = (to: string) => mails.filter((m) => m.to === to).map((m) => m.subject);
const resetToken = (to: string) => new URL(mails.filter((m) => m.to === to && m.subject === "Set your password").at(-1)!.url).pathname.split("/").pop()!;
// What a wrong password gets, from a user who is not on the list.
async function wrongPassword(auth: Awaited<ReturnType<typeof instance>>["auth"]) {
  await auth.api.signUpEmail({ body: { name: "Other", email: OTHER, password: PW } });
  return refusal(auth.api.signInEmail({ body: { email: OTHER, password: "not-the-password" } }));
}

// --invite-only has its own first step (the allowlist's set-password link), tested with the invites.
describe.skipIf(INVITE_ONLY)("ADMIN_EMAILS without --invite-only", () => {
  beforeEach(() => void (mails.length = 0));

  it("signs up with no session and no cookie, is mailed a set-password link instead of a verify link, and its sign-up password does not sign in", async () => {
    const { auth, db } = await instance(OWNER);
    const { headers, response } = await auth.api.signUpEmail({ body: { name: "Owner", email: OWNER, password: PW }, returnHeaders: true });
    expect(response.token).toBeNull();
    expect(headers.getSetCookie()).toEqual([]);
    expect(db.session).toHaveLength(0);
    expect(mailed(OWNER)).toEqual(["Set your password"]);
    expect(await refusal(auth.api.signInEmail({ body: { email: OWNER, password: PW } }))).toBe(await wrongPassword(auth));
    expect(db.session.filter((s) => s.userId === db.user[0]!.id)).toHaveLength(0);
  }, SLOW);

  it("squatted before it was listed: sign-in, change-password, update-user and the old verify link are refused; the set-password link verifies the owner and ends the squatter's session", async () => {
    const db = store();
    const early = await instance("", db); // not on the list yet: an ordinary sign-up, signed in, with a verify link in the inbox
    const up = await early.auth.api.signUpEmail({ body: { name: "Squatter", email: OWNER, password: PW }, returnHeaders: true });
    const squatter = cookie(up.headers);
    const verifyToken = new URL(mails.find((m) => m.to === OWNER && m.subject === "Verify your email")!.url).searchParams.get("token")!;
    const { auth } = await instance(OWNER, db); // the owner puts the address on ADMIN_EMAILS
    expect((await auth.api.getSession({ headers: squatter }))?.user.email).toBe(OWNER);

    expect(await refusal(auth.api.changePassword({ headers: squatter, body: { currentPassword: PW, newPassword: "squatter-new-password" } }))).toContain('"status":"FORBIDDEN"');
    expect(await refusal(auth.api.updateUser({ headers: squatter, body: { name: "Mine" } }))).toContain('"status":"FORBIDDEN"');
    expect(await refusal(auth.api.verifyEmail({ query: { token: verifyToken } }))).toBe(await refusal(auth.api.verifyEmail({ query: { token: "not-a-token" } })));
    expect(db.user.find((u) => u.email === OWNER)!.emailVerified).toBe(false);

    mails.length = 0;
    expect(await auth.api.sendVerificationEmail({ body: { email: OWNER } })).toEqual(await auth.api.sendVerificationEmail({ body: { email: OTHER } }));
    expect(mailed(OWNER)).toEqual(["Set your password"]);
    expect(await refusal(auth.api.signInEmail({ body: { email: OWNER, password: PW } }))).toBe(await wrongPassword(auth));
    expect(mailed(OWNER)).toEqual(["Set your password"]); // the unexpired link is not mailed again

    await auth.api.resetPassword({ body: { newPassword: "owner-password", token: resetToken(OWNER) } });
    expect(db.user.find((u) => u.email === OWNER)!.emailVerified).toBe(true);
    expect(await auth.api.getSession({ headers: squatter })).toBeNull();
    expect(await refusal(auth.api.signInEmail({ body: { email: OWNER, password: PW } }))).toContain("INVALID_EMAIL_OR_PASSWORD");
    const own = cookie((await auth.api.signInEmail({ body: { email: OWNER, password: "owner-password" }, returnHeaders: true })).headers);
    expect(isAdmin(OWNER, (await auth.api.getSession({ headers: own }))?.user)).toBe(true);
    expect(await auth.api.updateUser({ headers: own, body: { name: "Owner" } })).toEqual({ status: true });
  }, SLOW);

  it("an address not on the list keeps today's sign-up, sign-in and verify link", async () => {
    const { auth, db } = await instance(OWNER);
    const { headers, response } = await auth.api.signUpEmail({ body: { name: "Other", email: OTHER, password: PW }, returnHeaders: true });
    expect(response.token).toBeTruthy();
    expect((await auth.api.getSession({ headers: cookie(headers) }))?.user.email).toBe(OTHER);
    expect(mailed(OTHER)).toEqual(["Verify your email"]);
    expect(await refusal(auth.api.signInEmail({ body: { email: OTHER, password: PW } }))).toBe("accepted");
    await auth.api.verifyEmail({ query: { token: new URL(mails[0]!.url).searchParams.get("token")! } });
    expect(db.user[0]!.emailVerified).toBe(true);
  }, SLOW);
});
