import type { Config } from "../flags";

// src/mail.ts: the one send() behind both Better Auth mail callbacks. Better Auth catches and logs whatever they throw, so the request
// still succeeds (D7); throwing after logging the code is what makes a failed send visible. Checks both failure shapes of sendEmail.
// It lives under src/ because Void infers the email binding (and the dev inbox) only from files in its scanned dirs, not the root auth.ts;
// void/email is imported on use because Void's plugin loads auth.ts at startup (vp test included), where a top-level import fails on a CJS dependency.
export const MAIL_TS = `export async function send(to: string, subject: string, url: string, intro = subject) {
  const { sendEmail } = await import("void/email");
  const result = await sendEmail({ to, subject, text: \`\${intro}\\n\\n\${url}\\n\` });
  if (result.ok) return;
  const codes = "error" in result ? [result.error.code] : result.deliveries.flatMap((d) => (d.ok ? [] : [d.error.code]));
  console.error(\`email send failed (\${subject}): \${codes.join(", ")}\`);
  throw new Error(\`email send failed: \${codes.join(", ")}\`);
}
`;

// deleteUser with --storage (D7, D13): purge before deleting the user, and fail closed (the error aborts the deletion before any row is removed);
// sweep again after, for an upload that raced the deletion. The thrown code is what the Account page maps to its partial-purge copy.
const STORAGE_BEFORE_DELETE = `        try {
          await purgeUserFiles(user.id);
        } catch (e) {
          console.error(\`storage purge failed for \${user.id}\`, e);
          throw APIError.from("INTERNAL_SERVER_ERROR", { code: "STORAGE_PURGE_FAILED", message: "Could not delete the account's files." });
        }`;
// deleteUser with --marketing (#113): remove the user's subscriber and consent first, ahead of the billing cancel and the purge; a failure refuses the deletion
// with its own code and message (removeSubscriberOrRefuse in src/subscriber-removal.ts), so nothing else has been touched.
const SUBSCRIBER_BEFORE_DELETE = "        await removeSubscriberOrRefuse(user);";
// deleteUser with --payments (#84): cancel the user's Stripe subscriptions first, ahead of the purge; it throws 500 BILLING_CANCEL_FAILED, so nothing is purged or deleted.
const BILLING_BEFORE_DELETE = "        await cancelSubscriptions(env, user.id);";
// Every deleteUser (#140): the app's own per-user data, last before Better Auth removes a row; it throws 500 USER_DATA_DELETE_FAILED (src/user-data.ts).
const USER_DATA_BEFORE_DELETE = "        await deleteUserDataOrRefuse(user.id);";
const STORAGE_AFTER_DELETE = `      afterDelete: async (user) => {
        try {
          await purgeUserFiles(user.id);
        } catch (e) {
          console.error(\`storage resweep failed for \${user.id}\`, e);
        }
      },`;
// With --admin the resweep after any delete (self or admin) lives in databaseHooks.user.delete.after, so deleteUser keeps only the before hook (U1).
function deleteUser(config: Config): string {
  const before = [config.marketing && SUBSCRIBER_BEFORE_DELETE, config.payments && BILLING_BEFORE_DELETE, config.storage && STORAGE_BEFORE_DELETE, USER_DATA_BEFORE_DELETE].filter(Boolean);
  return `    deleteUser: {
      enabled: true,
      beforeDelete: async (user) => {
${before.join("\n")}
      },${config.storage && !config.admin ? `\n${STORAGE_AFTER_DELETE}` : ""}
    },`;
}

const DELETE_PASSWORD_HOOK = `  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const body: unknown = ctx.body;
      if (ctx.path === "/delete-user" && !(typeof body === "object" && body !== null && "password" in body && typeof body.password === "string" && body.password.length > 0)) {
        throw new APIError("BAD_REQUEST", { message: "Password required" });
      }
    }),
  },`;

// Gate on user creation: every sign-up path goes through it. No row is written and no mail is sent when it throws.
// With --admin the list is the env secret OR the invites in the database (E10): every call site asks inviteAllowed (given the secret from defineAuth's env, as ADMIN_EMAILS is) instead of the bare matcher.
const allowed = (db: boolean, email: string) => (db ? `(await inviteAllowed(${email}, env.SIGNUP_ALLOWLIST))` : `signupAllowed(env.SIGNUP_ALLOWLIST, ${email})`);
const inviteOnlyBefore = (db: boolean) => `        before: async (user) => {
          if (!${allowed(db, "user.email")})
            throw new APIError("FORBIDDEN", { code: "SIGNUP_INVITE_ONLY", message: "Signups are invite-only right now." });
        },`;
// --marketing (#117): the sign-up page's tick, the header its action sets, asks for the ordinary confirmation mail. After the row is made, so a sign-up Better Auth
// refuses (invite-only, an address that has an account) asks nothing; only on /sign-up/email, so the header on any other request (or user-creating path) does nothing.
const SIGN_UP_CONSENT_AFTER = `        after: async (user, ctx) => {
          if (ctx?.path === "/sign-up/email" && ctx.request && ctx.headers?.get(CONSENT_HEADER) === "yes") await joinAtSignUp(user.email, new URL(ctx.request.url).origin);
        },`;
// The one create key under databaseHooks.user: the invite gate before, the sign-up consent after.
function userCreate(config: Config): string[] {
  const parts = [config.inviteOnly && inviteOnlyBefore(!!config.admin), config.marketing && SIGN_UP_CONSENT_AFTER].filter(Boolean);
  return parts.length ? [`      create: {\n${parts.join("\n")}\n      },`] : [];
}

// --admin (src/admin.ts, src/admin-guard.ts). Better Auth's admin plugin supplies the endpoints, bans and sessions; the guard refuses and audits (E1, E3).
const BANNED_MESSAGE = "This account has been blocked. Contact the site owner.";
const lastSignIn = `    additionalFields: { lastSignInAt: { type: "date", required: false, input: false } },`;
// The only write at sign-in (E9): the guard is the only writer of role (O3).
const ADMIN_SESSION_CREATE = `      create: {
        before: async (session, ctx) => {
          await ctx?.context.internalAdapter.updateUser(session.userId, { lastSignInAt: new Date() });
        },
      },`;
// After any user is deleted (self-delete or the admin plugin's remove-user). --admin: sweep the files once more (an upload that raced the delete), then clear
// the user's email from the audit log. --payments: delete the Stripe plugin's subscription rows, which have no foreign key to cascade (it logs its own failure).
const userDelete = (config: Config) => `      delete: {
        after: async (user) => {${config.admin && config.storage ? `
          try {
            await purgeUserFiles(user.id);
          } catch (e) {
            console.error(\`storage resweep failed for \${user.id}\`, e);
          }` : ""}${config.admin ? `
          try {
            await redactAudit(user.email);
          } catch (e) {
            console.error(\`audit redaction failed for \${user.id}\`, e);
          }` : ""}${config.payments ? `
          await deleteSubscriptionRows(user.id);` : ""}
        },
      },`;

// databaseHooks is one object: each add-on contributes a part under user or session (already indented), and this is the only place the property is
// written, so two add-ons can never emit a second databaseHooks key (a duplicate property: the last one wins at runtime).
type DatabaseHookParts = { user: string[]; session: string[] };
function databaseHooks(parts: DatabaseHookParts): string[] {
  const section = (name: string, p: string[]) => (p.length ? `    ${name}: {\n${p.join("\n")}\n    },\n` : "");
  const body = section("user", parts.user) + section("session", parts.session);
  return body ? [`  databaseHooks: {\n${body}  },`] : [];
}

// Password after verification: the inbox owner picks the password, so a password chosen before the inbox is proven never signs in and never gets a session.
// It covers the invite-only allowlist (every sign-up) and, with --admin alone, an address on ADMIN_EMAILS (#153): `listed` is the generated check for either list.
// A plugin, so its hooks run after the captcha plugin and coexist with the account-deletion hook. "Unproven" is a listed, unverified user, read fresh at the start of
// each request, so no request that started before the reset verified the user can outlive it.
// - sign-up: the body's password is replaced by a random one nobody sees (before Better Auth validates the body; with --invite-only every sign-up, which the user-create
//   hook gates). A sign-up that signed an unproven user in loses its session and cookie before the response leaves (--invite-only never makes one: requireEmailVerification).
// - sign-in for an unproven user: the body's password is replaced by a random one, so Better Auth refuses it as a wrong password (after its origin check), and a probe
//   cannot tell the address is listed.
// - sign-up, sign-in and /send-verification-email for an unproven user: mail a set-password link, a Better Auth reset token, only for a request Better Auth accepted
//   (sign-in: only the wrong-password refusal) and only if the new token is the user's sole unexpired reset token.
//   Concurrent requests may all skip mail. Without --invite-only the plain verify mail is never sent to a listed address (sendVerificationEmail).
// - /change-password and /update-user are refused for an unproven session user (an account squatted before the address was listed). /set-password is server-only.
// - /verify-email: a token for a listed address is answered as an invalid token (Better Auth's own answer, origin check included), so only the set-password link verifies.
// - reset-password: a valid token proves the inbox, so the reset marks an unproven user verified once Better Auth accepted the new password (after-hook); it also ends every
//   session (revokeSessionsOnPasswordReset). With --invite-only an unverified user the list no longer holds is refused with Better Auth's invalid-token error.
const setPasswordPlugin = (id: string, listed: (email: string) => string, inviteOnly: boolean) => `(() => {
  // The helpers stay beside the hooks that use them: the plugin reads as one unit.
  /* oxlint-disable unicorn/consistent-function-scoping */
  // ctx.body, ctx.query and a parsed token are typed any; this reads one as the few fields used here, each still unknown until checked.
  const fieldsOf = (v: unknown): { email?: unknown; token?: unknown; updateTo?: unknown } => (typeof v === "object" && v !== null ? v : {});
  // The user a valid set-password token belongs to, from the before-hook to the after-hook of the same request (both see one context object).
  const proven = new WeakMap<object, string>(); // context -> user id
  const unproven = async (user: { email: string; emailVerified: boolean } | null | undefined) => !!user && !user.emailVerified && ${listed("user.email")};
  const mailSetPassword = async (context: AuthContext, user: { id: string; email: string }) => {
    // The user's unexpired reset tokens (set-password and Forgot password share the namespace); two are enough to decide.
    const live = () =>
      context.adapter.findMany<{ identifier: string }>({
        model: "verification",
        where: [
          { field: "value", value: user.id },
          { field: "identifier", operator: "starts_with", value: "reset-password:" },
          { field: "expiresAt", operator: "gt", value: new Date() },
        ],
        select: ["identifier"],
        limit: 2,
      });
    // Cheap exit while a link is live, so a repeat request writes nothing; the check after the insert settles requests that pass this one together.
    if ((await live()).length > 0) return;
    const token = crypto.randomUUID().replaceAll("-", "");
    const expiresIn = context.options.emailAndPassword?.resetPasswordTokenExpiresIn ?? 3600;
    await context.runInBackgroundOrAwait(
      (async () => {
        const identifier = \`reset-password:\${token}\`;
        await context.internalAdapter.createVerificationValue({ value: user.id, identifier, expiresAt: new Date(Date.now() + expiresIn * 1000) });
        try {
          // Read after inserting: mail only if this token is the only live one.
          const unexpired = await live();
          if (unexpired.length === 1 && unexpired[0]?.identifier === identifier) {
            await send(user.email, "Set your password", \`\${context.baseURL}/reset-password/\${token}?callbackURL=%2Freset-password\`);
            return;
          }
        } catch (e) {
          // An unsent link would block the next one until expiry. Keep the original read or send error if cleanup fails too.
          await context.internalAdapter.deleteVerificationByIdentifier(identifier).catch((error_: unknown) => console.error("could not delete the unsent set-password link:", error_ instanceof Error ? error_.name : "unknown error"));
          throw e;
        }
        await context.internalAdapter.deleteVerificationByIdentifier(identifier);
      })(),
    );
  };
  const byEmail = async (context: AuthContext, email: unknown) => (typeof email === "string" ? (await context.internalAdapter.findUserByEmail(email.toLowerCase()))?.user : undefined);
  /* oxlint-enable unicorn/consistent-function-scoping */
  return {
      id: "${id}",
      hooks: {
        before: [
          {
            matcher: (ctx) => ctx.path === "/sign-up/email",
            handler: createAuthMiddleware(async (ctx) => {
              const body = fieldsOf(ctx.body);${inviteOnly ? "" : `
              if (!(typeof body.email === "string" && ${listed("body.email")})) return;`}
              return { context: { body: { ...body, password: crypto.randomUUID() + crypto.randomUUID() } } };
            }),
          },
          {
            matcher: (ctx) => ctx.path === "/sign-in/email",
            handler: createAuthMiddleware(async (ctx) => {
              // A password nobody knows: Better Auth runs its origin check and refuses with its own wrong-password error and timing.
              const body = fieldsOf(ctx.body);
              if (await unproven(await byEmail(ctx.context, body.email))) return { context: { body: { ...body, password: crypto.randomUUID() + crypto.randomUUID() } } };
            }),
          },
          {
            matcher: (ctx) => ctx.path === "/change-password" || ctx.path === "/update-user",
            handler: createAuthMiddleware(async (ctx) => {
              const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
              if (session && (await unproven(await ctx.context.internalAdapter.findUserById(session.user.id))))
                throw APIError.from("FORBIDDEN", { code: "SET_PASSWORD_FIRST", message: "Set your password from the link mailed to you first." });
            }),
          },
          {
            matcher: (ctx) => ctx.path === "/verify-email",
            handler: createAuthMiddleware(async (ctx) => {
              let claims: ReturnType<typeof fieldsOf>; // read, not trusted: a forged token can only make its own request fail
              try {
                claims = fieldsOf(JSON.parse(atob(String(fieldsOf(ctx.query).token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))));
              } catch {
                return; // not a token Better Auth would accept either
              }
              for (const email of [claims.email, claims.updateTo]) if (typeof email === "string" && ${listed("email")}) return { context: { query: { ...fieldsOf(ctx.query), token: "listed" } } };
            }),
          },
          {
            matcher: (ctx) => ctx.path === "/reset-password",
            handler: createAuthMiddleware(async (ctx) => {
              const token = fieldsOf(ctx.body).token || fieldsOf(ctx.query).token;
              const found = typeof token === "string" && (await ctx.context.internalAdapter.findVerificationValue(\`reset-password:\${token}\`));
              if (!found || found.expiresAt <= new Date()) return;
              const user = await ctx.context.internalAdapter.findUserById(found.value);
              if (!user || user.emailVerified) return;
              if (!${listed("user.email")}) ${inviteOnly ? 'throw new APIError("BAD_REQUEST", { code: "INVALID_TOKEN", message: "Invalid token" });' : "return;"}
              proven.set(ctx.context, user.id);
            }),
          },
        ],
        after: [
          {
            matcher: (ctx) => ctx.path === "/reset-password",
            handler: createAuthMiddleware(async (ctx) => {
              const id = proven.get(ctx.context);
              if (!id || isAPIError(ctx.context.returned)) return; // a rejected reset (a too-short password) proves nothing
              await ctx.context.internalAdapter.updateUser(id, { emailVerified: true });
            }),
          },
          {
            matcher: (ctx) => ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email" || ctx.path === "/send-verification-email",
            handler: createAuthMiddleware(async (ctx) => {
              const returned = ctx.context.returned;
              if (isAPIError(returned) && !(ctx.path === "/sign-in/email" && returned.body?.code === "INVALID_EMAIL_OR_PASSWORD")) return;
              const user = await byEmail(ctx.context, fieldsOf(ctx.body).email);
              if (!user || !(await unproven(user))) return;
              const token = fieldsOf(returned).token;
              if (typeof token === "string") {
                // Sign-up signed the unproven user in: take the cookie off the response first, then end the session.
                ctx.context.responseHeaders?.delete("set-cookie");
                await ctx.context.internalAdapter.deleteSession(token);
              }
              await mailSetPassword(ctx.context, user);
              if (typeof token === "string") return ctx.json({ ...fieldsOf(returned), token: null });
            }),
          },
        ],
      },
    };
})()`;
const invitePlugin = (db: boolean) => setPasswordPlugin("invite-only", (email) => allowed(db, email), true);
// --admin without --invite-only: the same plugin for ADMIN_EMAILS (src/signup-allowlist.ts is the matcher behind isAdmin too).
const ADMIN_SIGNUP_PLUGIN = setPasswordPlugin("admin-signup", (email) => `signupAllowed(env.ADMIN_EMAILS, ${email})`, false);
export const INVITE_ONLY_PLUGIN = invitePlugin(false);

// --payments (src/plans.ts, src/stripe.ts, src/billing.ts). Better Auth's Stripe plugin owns checkout, the portal, the webhook and the subscription table;
// a Stripe customer is made at first checkout, not at sign-up. billingPlugins (src/billing.ts) builds the plugin, its onEvent sync and the billing guard.
// Where a user can be deleted (#84): cancelSubscriptions runs first on both paths, and deleteSubscriptionRows after the delete.
const paymentsImports = (deletes: boolean) => `import { billingPlugins${deletes ? ", cancelSubscriptions, deleteSubscriptionRows" : ""} } from "./src/billing";\n`;

// With --admin and --invite-only, a link requested on the server (the admin's send-link route has no browser request behind it) for an unverified user is mailed
// as "Set your password", matching the admin page's copy; a user's own "Forgot password" keeps the reset subject.
// The root auth.ts, written whole from the enabled features (one owner; add-ons contribute parts here, never patch the file).
// react, vue and solid get only the shared rate limit (#58 D3); every add-on is svelte only.
// The one top-level user option: deleteUser (--account-deletion) and additionalFields (--admin) are parts of it, never two keys.
function userOption(config: Config): string[] {
  const del = config.accountDeletion ? deleteUser(config) : "";
  if (!config.admin) return del ? [`  user: {\n${del}\n  },`] : [];
  return [`  user: {\n${[lastSignIn, del].filter(Boolean).join("\n")}\n  },`];
}

// svelte: the app's extra plugins and trusted origins (src/app/auth.ts) go through extendAuth (src/auth-extension.ts), which appends them after zero-stack's plugins and
// refuses what could replace one of zero-stack's protections. The app's object is never spread into the options. The formatter indents the returned object.
const EXTENSION_IMPORTS = 'import authExtension from "./src/app/auth";\nimport { extendAuth } from "./src/auth-extension";\n';

export function composeAuthTs(config: Config): string {
  const svelte = config.framework === "svelte";
  // Better Auth's captcha plugin guards its default endpoints (sign-up, sign-in, request-password-reset); the guard refuses a test secret off localhost (D14).
  // siteVerifyURLOverride is undefined (Cloudflare's endpoint) unless the test-only TURNSTILE_VERIFY_URL is set; the guard refuses it off localhost or with a real secret (#237).
  const zeroPlugins = [
    config.turnstile && 'captcha({ provider: "cloudflare-turnstile", secretKey: turnstileSecret(env.TURNSTILE_SECRET_KEY, env.BETTER_AUTH_URL), siteVerifyURLOverride: turnstileVerifyUrl(env.TURNSTILE_VERIFY_URL, env.TURNSTILE_SECRET_KEY) })',
    config.inviteOnly && invitePlugin(!!config.admin),
    config.admin && !config.inviteOnly && ADMIN_SIGNUP_PLUGIN,
    config.admin && `admin({ bannedUserMessage: "${BANNED_MESSAGE}" })`,
    config.admin && `adminGuard({ isAdmin: (user) => isAdmin(env.ADMIN_EMAILS, user), audit: recordAudit${config.storage ? ", purge: purgeUserFiles" : ""}${config.marketing ? ", removeSubscriber: removeSubscriberOrRefuse" : ""}${config.payments ? ", cancelBilling: (id) => cancelSubscriptions(env, id)" : ""}, deleteUserData: deleteUserDataOrRefuse })`,
    config.payments && "...billingPlugins(env)",
  ].filter(Boolean) as string[];
  const options = [
    // One count across Worker instances (D3, Void docs/guide/auth.md); costs one D1 write per auth request. Off in dev, on for deployed Cloudflare requests.
    // --payments: Stripe sends webhook bursts from shared IPs, so its endpoint is never rate limited (it is signature-checked instead).
    config.payments ? '  rateLimit: { storage: "database", customRules: { "/stripe/webhook": false } },' : '  rateLimit: { storage: "database" },',
    // Sign-in never waits on mail (D8), except --invite-only: the allowlist must see a proven address, so verification is required (sign-up creates no session)
    // and is proven by the set-password link (INVITE_ONLY_PLUGIN). Reset revokes every other session (D30).
    ...(config.email
      ? [
          `  emailAndPassword: {
    ...defaults.emailAndPassword,
    enabled: true,
    revokeSessionsOnPasswordReset: true,${config.inviteOnly ? "\n    requireEmailVerification: true," : ""}
    sendResetPassword: ${config.admin && config.inviteOnly ? '({ user, url }, request) => send(user.email, !request && user.emailVerified === false ? "Set your password" : "Reset your password", url)' : '({ user, url }) => send(user.email, "Reset your password", url)'},
  },${config.inviteOnly ? "" : `
  emailVerification: {
    sendOnSignUp: true,
    sendVerificationEmail: ${config.admin ? '({ user, url }) => (signupAllowed(env.ADMIN_EMAILS, user.email) ? Promise.resolve() : send(user.email, "Verify your email", url)), // a listed address gets the set-password link instead (#153)' : '({ user, url }) => send(user.email, "Verify your email", url),'}
  },`}`,
        ]
      : []),
    // svelte: the one plugins and trustedOrigins keys come from the auth extension (below); react, vue and solid keep their file byte for byte.
    ...(svelte ? ["  plugins: app.plugins,", "  trustedOrigins: app.trustedOrigins,"] : zeroPlugins.length ? [`  plugins: [${zeroPlugins.join(", ")}],`] : []),
    ...databaseHooks({
      user: [...userCreate(config), ...(config.admin || (config.payments && config.accountDeletion) ? [userDelete(config)] : [])],
      session: config.admin ? [ADMIN_SESSION_CREATE] : [],
    }),
    ...userOption(config),
    // Better Auth skips the password for sessions under freshAge, so this hook requires it.
    ...(config.accountDeletion ? [DELETE_PASSWORD_HOOK] : []),
  ];
  const del = (config.accountDeletion || config.admin) && config.storage;
  const plugin = config.inviteOnly || config.admin; // the set-password plugin
  const ba = config.accountDeletion || plugin ? `${plugin ? 'import type { AuthContext } from "better-auth";\n' : ""}import { APIError, createAuthMiddleware${plugin ? ", getSessionFromCtx, isAPIError" : ""} } from "better-auth/api";\n` : "";
  return `import { defineAuth } from "void/auth";
${ba}${config.turnstile || config.admin ? `import { ${[config.admin && "admin", config.turnstile && "captcha"].filter(Boolean).join(", ")} } from "better-auth/plugins";\n` : ""}${config.email ? 'import { send } from "./src/mail";\n' : ""}${config.turnstile ? 'import { turnstileSecret, turnstileVerifyUrl } from "./src/turnstile-guard";\n' : ""}${config.admin ? 'import { isAdmin, recordAudit, redactAudit } from "./src/admin";\nimport { adminGuard } from "./src/admin-guard";\n' : ""}${config.admin && config.inviteOnly ? 'import { inviteAllowed } from "./src/invites";\n' : plugin ? 'import { signupAllowed } from "./src/signup-allowlist";\n' : ""}${del ? 'import { purgeUserFiles } from "./src/storage";\n' : ""}${config.marketing ? 'import { CONSENT_HEADER, joinAtSignUp } from "./src/consent";\nimport { removeSubscriberOrRefuse } from "./src/subscriber-removal";\n' : ""}${config.accountDeletion || config.admin ? 'import { deleteUserDataOrRefuse } from "./src/user-data";\n' : ""}${config.payments ? paymentsImports(!!(config.accountDeletion || config.admin)) : ""}${svelte ? EXTENSION_IMPORTS : ""}
export default defineAuth(({ defaults${svelte || zeroPlugins.length ? ", env" : ""} }) => ${svelte ? `{
  const app = extendAuth([${zeroPlugins.join(", ")}], authExtension(env), defaults.trustedOrigins);
  return {` : "({"}
  ...defaults,
${options.map((o) => o + "\n").join("")}${svelte ? "};\n});" : "}));"}
`;
}
