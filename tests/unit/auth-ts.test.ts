import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURE_LIST, validateFlags } from "../../src/flags";
import { INVITE_ONLY_PLUGIN, composeAuthTs } from "../../src/installers/auth-ts";

// Every svelte flag combination (implications applied), as the composer sees it.
function* svelteConfigs() {
  const features = FEATURE_LIST.filter((f) => !f.frameworks || f.frameworks.includes("svelte"));
  for (let m = 0; m < 1 << features.length; m++) {
    const input: Record<string, unknown> = { name: "x", framework: "svelte" };
    features.forEach((f, i) => { if (m & (1 << i)) input[f.key] = true; });
    yield validateFlags(input as never).config;
  }
}

// The options object is `defineAuth(({ defaults }) => ({ ...defaults, <key>: ..., }))`; its keys are the two-space-indented `name:` lines.
const topKeys = (src: string) => [...src.matchAll(/^ {2}([A-Za-z]+):/gm)].map((m) => m[1]);

test("composed auth.ts has no duplicate top-level key, and one databaseHooks and one plugins key at most, for every flag combination", () => {
  let n = 0;
  for (const config of svelteConfigs()) {
    if (!config.auth) continue;
    const keys = topKeys(composeAuthTs(config));
    const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect({ config, dup }).toEqual({ config, dup: [] });
    n++;
  }
  expect(n).toBeGreaterThan(100);
});

test("invite-only still gates user creation inside the one databaseHooks object", () => {
  const { config } = validateFlags({ name: "x", framework: "svelte", inviteOnly: true });
  const src = composeAuthTs(config);
  expect(src.match(/databaseHooks:/g)).toHaveLength(1);
  expect(src).toContain('  databaseHooks: {\n    user: {\n      create: {\n        before: async (user) => {');
});

const compose = (o: object) => composeAuthTs(validateFlags({ name: "x", framework: "svelte", ...o }).config);

test("--admin composes the admin plugin, the guard, lastSignInAt and the delete hooks into the single plugins, databaseHooks and user keys", () => {
  const src = compose({ admin: true });
  for (const key of ["plugins", "databaseHooks", "user"]) expect(src.match(new RegExp(`^  ${key}:`, "gm"))).toHaveLength(1);
  for (const t of [
    'import { admin } from "better-auth/plugins";',
    'import { isAdmin, recordAudit, redactAudit } from "./src/admin";',
    'import { adminGuard } from "./src/admin-guard";',
    "{ defaults, env }",
    'admin({ bannedUserMessage: "This account has been blocked. Contact the site owner." })',
    "adminGuard({ isAdmin: (user) => isAdmin(env.ADMIN_EMAILS, user), audit: recordAudit, deleteUserData: deleteUserDataOrRefuse })",
    'import { deleteUserDataOrRefuse } from "./src/user-data";',
    "updateUser(session.userId, { lastSignInAt: new Date() })",
    'additionalFields: { lastSignInAt: { type: "date", required: false, input: false } }',
    "await redactAudit(user.email)",
  ])
    expect(src).toContain(t);
  expect(src).not.toContain("purgeUserFiles"); // no --storage
  expect(compose({})).not.toContain("deleteUserData"); // no deletion path, no hook (#140)
  expect(src).not.toContain("role"); // the guard is the only writer of role (O3): no hook here writes it
});

test("the storage purge is composed when (account deletion or admin) and storage (E8)", () => {
  expect(compose({ admin: true })).not.toContain("purgeUserFiles");
  expect(compose({ storage: true })).not.toContain("purgeUserFiles");
  const adminStorage = compose({ admin: true, storage: true });
  expect(adminStorage).toContain('import { purgeUserFiles } from "./src/storage";');
  expect(adminStorage).toContain("audit: recordAudit, purge: purgeUserFiles, deleteUserData: deleteUserDataOrRefuse })"); // the guard purges, then the app's data, before an admin delete
  expect(adminStorage).toContain("await purgeUserFiles(user.id)"); // the shared resweep
  expect(adminStorage).not.toContain("deleteUser:"); // no --account-deletion
  expect(compose({ accountDeletion: true, storage: true })).toContain('import { purgeUserFiles } from "./src/storage";');
});

test("--admin with account deletion keeps the purge-first beforeDelete and moves the resweep to the shared hook", () => {
  const src = compose({ admin: true, accountDeletion: true, storage: true });
  expect(src).toContain("beforeDelete: async (user)");
  expect(src).not.toContain("afterDelete"); // one resweep, in databaseHooks.user.delete.after
  expect(src.match(/storage resweep failed/g)).toHaveLength(1);
  expect(src.match(/^  user:/gm)).toHaveLength(1);
  // without --admin the self-delete resweep stays where it was
  expect(compose({ accountDeletion: true, storage: true })).toContain("afterDelete: async (user)");
});

test("the reset mail subject is 'Set your password' for an unverified user's server-side request, only with --admin and --invite-only", () => {
  const both = compose({ admin: true, inviteOnly: true });
  expect(both).toContain('({ user, url }, request) => send(user.email, !request && user.emailVerified === false ? "Set your password" : "Reset your password", url)');
  expect(compose({ inviteOnly: true })).toContain('send(user.email, "Reset your password", url)');
  expect(compose({ admin: true })).toContain('send(user.email, "Reset your password", url)');
  expect(both.match(/^  databaseHooks:/gm)).toHaveLength(1);
  expect(both).toContain("SIGNUP_INVITE_ONLY"); // the invite gate and the admin hooks share one databaseHooks object
});

// The plugin source is TypeScript (it is written into auth.ts): strip the types before evaluating it.
const PLUGIN_JS = new Bun.Transpiler({ loader: "ts" }).transformSync(`export default ${INVITE_ONLY_PLUGIN}`).replace(/^export default /, "").replace(/;\s*$/, "");

// D8: the invite-only after-hook, run against an in-memory verification table with the generated source's own free names stubbed.
test("a failed set-password send leaves no unexpired reset-password row, and the next accepted sign-up mails a link", async () => {
  const rows: { identifier: string; value: string; expiresAt: Date }[] = [];
  let failing = true;
  const mails: string[] = [];
  const writes: string[] = [];
  let racer: (typeof rows)[number] | undefined; // a competing row that lands while this request inserts its own
  const user = { id: "u1", email: "a@example.com", emailVerified: false };
  const stubs = {
    createAuthMiddleware: (fn: unknown) => fn,
    isAPIError: () => false,
    signupAllowed: () => true,
    env: {},
    send: async (to: string) => {
      if (failing) throw new Error("mail down");
      mails.push(to);
    },
    APIError: Error,
  };
  const plugin = new Function(...Object.keys(stubs), `return (${PLUGIN_JS});`)(...Object.values(stubs));
  const handler = plugin.hooks.after.find((h: { matcher: (c: unknown) => boolean }) => h.matcher({ path: "/sign-up/email" })).handler;
  const ctx = {
    path: "/sign-up/email",
    body: { email: user.email },
    context: {
      returned: undefined,
      baseURL: "http://x",
      options: {},
      runInBackgroundOrAwait: (p: Promise<unknown>) => p,
      internalAdapter: {
        findUserByEmail: async () => ({ user }),
        createVerificationValue: async (r: (typeof rows)[number]) => void (writes.push("create"), rows.push(r), racer && rows.push(racer)),
        deleteVerificationByIdentifier: async (id: string) => (writes.push("delete"), void rows.splice(0, rows.length, ...rows.filter((r) => r.identifier !== id))),
      },
      adapter: { findMany: async ({ limit }: { limit: number }) => rows.filter((r) => r.identifier.startsWith("reset-password:") && r.expiresAt > new Date()).slice(0, limit) },
    },
  };
  await expect(handler(ctx)).rejects.toThrow("mail down");
  expect(rows.filter((r) => r.expiresAt > new Date())).toEqual([]);
  // A failing delete keeps the send error, not the delete's.
  const del = ctx.context.internalAdapter.deleteVerificationByIdentifier;
  ctx.context.internalAdapter.deleteVerificationByIdentifier = async () => { throw new Error("db down"); };
  const quiet = console.error;
  console.error = () => {};
  try {
    await expect(handler(ctx)).rejects.toThrow("mail down");
  } finally {
    console.error = quiet;
    ctx.context.internalAdapter.deleteVerificationByIdentifier = del;
  }
  rows.length = 0;
  failing = false;
  // A live reset-password row already exists (a link, or Forgot password's): the early exit sends nothing and writes nothing, and the row stays.
  const other = { identifier: "reset-password:other", value: user.id, expiresAt: new Date(Date.now() + 1e6) };
  rows.push(other);
  writes.length = 0;
  await handler(ctx);
  expect(mails).toEqual([]);
  expect(writes).toEqual([]);
  expect(rows).toEqual([other]);
  // Both requests read an empty inbox, then a competing row lands during the insert: the post-insert read sees two, so no send, and this request deletes its own row only.
  rows.length = 0;
  racer = other;
  writes.length = 0;
  await handler(ctx);
  racer = undefined;
  expect(mails).toEqual([]);
  expect(writes).toEqual(["create", "delete"]);
  expect(rows).toEqual([other]);
  rows.length = 0;
  await handler(ctx);
  expect(mails).toEqual([user.email]);
});

// A reset marks the inbox proven only when Better Auth accepted the new password: the before-hook checks the token and the list, the after-hook writes
// emailVerified, and only for a request that succeeded (a too-short password is a 400 that must leave the user unverified).
async function reset(returned: unknown) {
  const user = { id: "u1", email: "a@example.com", emailVerified: false };
  const updates: unknown[] = [];
  const stubs = { createAuthMiddleware: (fn: unknown) => fn, isAPIError: (r: unknown) => r instanceof Error, signupAllowed: () => true, env: {}, send: async () => {}, APIError: Error };
  const plugin = new Function(...Object.keys(stubs), `return (${PLUGIN_JS});`)(...Object.values(stubs));
  const context = {
    returned,
    internalAdapter: {
      findVerificationValue: async () => ({ value: user.id, expiresAt: new Date(Date.now() + 1e6) }),
      findUserById: async () => user,
      updateUser: async (_id: string, data: unknown) => void updates.push(data),
    },
  };
  const ctx = { path: "/reset-password", body: { token: "t", newPassword: "x" }, context };
  const hook = (list: { matcher: (c: unknown) => boolean; handler: (c: unknown) => Promise<unknown> }[]) => list.find((h) => h.matcher(ctx))?.handler(ctx);
  await hook(plugin.hooks.before);
  const beforeWrites = updates.length;
  await hook(plugin.hooks.after);
  return { beforeWrites, updates };
}
test("a reset that Better Auth rejects (too-short password) leaves the user unverified; an accepted one verifies them", async () => {
  const bad = await reset(Object.assign(new Error("short"), { body: { code: "PASSWORD_TOO_SHORT" } }));
  expect(bad).toEqual({ beforeWrites: 0, updates: [] });
  const ok = await reset({ status: true });
  expect(ok).toEqual({ beforeWrites: 0, updates: [{ emailVerified: true }] });
});

// E10: with --admin and --invite-only the three call sites read the env list and the database invites through inviteAllowed; without --admin nothing changes.
test("--admin --invite-only swaps all three signup re-checks to inviteAllowed, and the matcher import goes with them", () => {
  const src = compose({ admin: true, inviteOnly: true });
  expect(src).toContain('import { inviteAllowed } from "./src/invites";');
  expect(src.match(/inviteAllowed\(/g)).toHaveLength(4);
  expect(src.match(/if \(!\(await inviteAllowed\(user\.email, env\.SIGNUP_ALLOWLIST\)\)\)/g)).toHaveLength(2); // user-create hook, and the reset-password re-check
  expect(src).toContain("!user.emailVerified && (await inviteAllowed(user.email, env.SIGNUP_ALLOWLIST))"); // who is unproven: sign-in, account changes, the set-password mail
  expect(src).toContain('(await inviteAllowed(email, env.SIGNUP_ALLOWLIST))) return { context: { query'); // /verify-email
  expect(src).not.toContain("signupAllowed");
  expect(src.match(/^  databaseHooks:/gm)).toHaveLength(1);
  const plain = compose({ inviteOnly: true });
  expect(plain).not.toContain("inviteAllowed");
  expect(plain.match(/signupAllowed\(env\.SIGNUP_ALLOWLIST/g)).toHaveLength(4);
  expect(compose({ admin: true })).not.toContain("inviteAllowed");
});

test("with marketing, payments, storage, account deletion and admin: the subscriber goes first, then the billing cancel, then the file purge, on both delete paths", () => {
  const src = composeAuthTs(validateFlags({ name: "x", framework: "svelte", marketing: true, payments: true, storage: true, accountDeletion: true, admin: true }).config);
  // self-delete: the beforeDelete hook, in this order
  const hook = src.slice(src.indexOf("beforeDelete"));
  const order = ["removeSubscriberOrRefuse(user)", "cancelSubscriptions(env, user.id)", "purgeUserFiles(user.id)"].map((c) => hook.indexOf(c));
  expect(order.every((i) => i >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // the admin guard gets the option, and its own before-hook (template/admin/svelte/src/admin-guard.ts) runs it ahead of the cancel and the purge
  expect(src).toMatch(/adminGuard\(\{[^]*?purge: purgeUserFiles, removeSubscriber: removeSubscriberOrRefuse, cancelBilling:/);
  expect(src).toContain('import { removeSubscriberOrRefuse } from "./src/subscriber-removal";');
  const guard = readFileSync(join(import.meta.dir, "../../template/admin/svelte/src/admin-guard.ts"), "utf8");
  const g = [guard.indexOf("opts.removeSubscriber?.(target)"), guard.indexOf("opts.cancelBilling?.(target.id)"), guard.indexOf("await opts.purge(target.id)")];
  expect(g.every((i) => i >= 0)).toBe(true);
  expect(g).toEqual([...g].sort((a, b) => a - b));
});

// #117: the sign-up consent hook is the after part of the one databaseHooks.user.create key, for every svelte flag combination with --marketing.
test("--marketing composes the sign-up consent hook once, after the invite gate, in the one create key, for every svelte combination", () => {
  // The databaseHooks parts in source order: user/session, create/delete under them, before/after under those.
  const shape = (s: string) => {
    const block = s.slice(s.indexOf("  databaseHooks: {"), s.indexOf("\n  },", s.indexOf("  databaseHooks: {")));
    return [...block.matchAll(/^( {4}(?:user|session)| {6}(?:create|delete)| {8}(?:before|after)): /gm)].map((m) => m[1]!.trim());
  };
  let n = 0;
  for (const config of svelteConfigs()) {
    if (!config.marketing) continue;
    const src = composeAuthTs(config);
    const keys = topKeys(src);
    expect({ config, dup: keys.filter((k, i) => keys.indexOf(k) !== i) }).toEqual({ config, dup: [] });
    expect(src.match(/joinAtSignUp\(/g)).toHaveLength(1);
    expect(src).toContain('if (ctx?.path === "/sign-up/email" && ctx.request && ctx.headers?.get(CONSENT_HEADER) === "yes") await joinAtSignUp(user.email, new URL(ctx.request.url).origin);');
    // The invite gate first, then the consent hook, then the delete hooks, then the session hook: the existing hooks keep their order.
    const deletes = config.admin || (config.payments && config.accountDeletion);
    expect({ config, shape: shape(src) }).toEqual({ config, shape: ["user", "create", ...(config.inviteOnly ? ["before"] : []), "after", ...(deletes ? ["delete", "after"] : []), ...(config.admin ? ["session", "create", "before"] : [])] });
    n++;
  }
  expect(n).toBeGreaterThan(10);
  expect(compose({ inviteOnly: true })).not.toContain("joinAtSignUp");
});

// #153: --admin alone composes the same set-password plugin over ADMIN_EMAILS (its behavior is tested on a real Better Auth instance in the app, tests/admin-signup.test.ts).
test("--admin without --invite-only composes the set-password plugin over ADMIN_EMAILS and keeps the verify mail for unlisted addresses only", () => {
  const src = compose({ admin: true });
  for (const t of [
    'id: "admin-signup"',
    'import { signupAllowed } from "./src/signup-allowlist";',
    'import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";',
    'if (!(typeof body.email === "string" && signupAllowed(env.ADMIN_EMAILS, body.email))) return;', // only a listed sign-up loses its password
    "!user.emailVerified && signupAllowed(env.ADMIN_EMAILS, user.email)",
    'if (!signupAllowed(env.ADMIN_EMAILS, user.email)) return;', // an unlisted reset resets, and verifies nothing
    'sendVerificationEmail: ({ user, url }) => (signupAllowed(env.ADMIN_EMAILS, user.email) ? Promise.resolve() : send(user.email, "Verify your email", url)),',
  ])
    expect(src).toContain(t);
  expect(src).not.toContain("requireEmailVerification");
  expect(src).not.toMatch(/admin-takeover|revokeUnprovenSessions|refuseStaleSignIn|update: \{/);
  expect(src.match(/databaseHooks:/g)).toHaveLength(1);
  for (const o of [{ admin: true, inviteOnly: true }, { inviteOnly: true }, {}]) expect(compose(o)).not.toContain("admin-signup");
});
