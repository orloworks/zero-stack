import { type CloudContext, defineHandler, defineHead, type InferProps } from "void";
import { getAuth, getSession } from "void/auth";
import { env } from "void/env";
import { type Href, routeUrl } from "void/routes";
import { adminSwitches, FEATURES } from "../../../src/access";
import { inviteState } from "../../../src/invite-state";
import { progressFor, showOnboarding } from "../../../src/onboarding";
import { deviceLabel, findUser, listSessions, isAdmin, notFound, recordAudit, requireAdmin, requireSameOrigin, setPasswordLink, userStatus } from "../../../src/admin";
import { type Outcome, stateOf } from "../../../src/lib/admin-action";
import { authCall, pageOutcome } from "../../../src/lib/auth-form";
import { fields } from "../../../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<Outcome>();

export const loader = defineHandler(async (c) => {
  const me = requireAdmin(c);
  const user = await findUser(c.req.param("id") ?? "");
  if (!user) throw notFound();
  const sessions = await listSessions(user.id); // the page gets ids, never tokens (CSO-1)
  const currentSession = getSession()?.session.id;
  const admin = isAdmin(env.ADMIN_EMAILS, user);
  // An unverified user whose address is no longer invited can't finish signing up (D5): the status line says so.
  const notInvited = !user.emailVerified && (await inviteState(user.email)) === "not-invited";
  const sw = await adminSwitches(c, user.id);
  // The row this page already read is all progress needs: no second user query.
  const steps = showOnboarding ? ((await progressFor([user])).get(user.id) ?? null) : null;
  return {
    user: { id: user.id, email: user.email, name: user.name, banned: !!user.banned },
    isMe: user.id === me.id,
    isAdmin: admin,
    kind: setPasswordLink(user) ? ("set-password" as const) : ("reset" as const),
    status: userStatus({ ...user, bannedAt: user.updatedAt, admin, notInvited }),
    onboarding: steps && { text: steps.text, steps: steps.steps },
    features: FEATURES.map((name) => ({ name, override: sw.overrides[name] ?? ("default" as const), effective: sw.effective(name).reason })),
    sessions: sessions.map((s) => ({
      id: s.id,
      device: deviceLabel(s.userAgent),
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      current: s.id === currentSession,
    })),
    back: routeUrl("/admin", { query: { q: c.req.query("q") || undefined, page: c.req.query("page") || undefined } }),
    outcome: outcome.get(c),
  };
});

// The page's forms. Each runs as the signed-in admin; ban, unban, the revokes and the delete go through Better Auth's admin endpoints (authCall), so the admin
// guard in src/admin-guard.ts checks the admin and writes the audit entry, as for any other caller.
const target = (c: CloudContext) => c.req.param("id") ?? "";
const admin = (c: CloudContext, key: string, path: string, body: Record<string, string>, fallback?: string) =>
  authCall(c, path, body).then((r) => outcome.set(c, { key, state: stateOf(r, fallback) }));

// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  // One user's override of a feature: "default" | "on" | "off". The change and its audit entry are written in one batch, so it is never unaudited.
  override: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const f = await fields(c);
    const out = await (await adminSwitches(c)).set({ feature: f.feature ?? "", userId: target(c), state: f.state });
    outcome.set(c, { key: `override:${f.feature ?? ""}`, state: stateOf(out, "Couldn't save the override.") });
  }),
  unban: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    await admin(c, "unban", "/admin/unban-user", { userId: target(c) });
  }),
  ban: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const reason = ((await fields(c)).reason ?? "").trim();
    await admin(c, "ban", "/admin/ban-user", { userId: target(c), ...(reason && { banReason: reason }) });
  }),
  // A reset link (a set-password link for an unverified user in an invite-only app). It runs on the server, so Better Auth's captcha, which guards the browser
  // route, is not in the way of an admin's own action. It says "requested", never "sent": Better Auth answers 200 even when the mail fails.
  sendLink: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const user = await findUser(target(c));
    if (!user) throw notFound();
    await getAuth(c).api.requestPasswordReset({ body: { email: user.email, redirectTo: "/reset-password" } });
    try {
      await recordAudit({ actor: me, verb: "send-link", target: user, detail: setPasswordLink(user) ? "set-password" : "reset" });
      outcome.set(c, { key: "link", state: { status: "done" } });
    } catch (e) {
      console.error("audit write failed (send-link)", e);
      outcome.set(c, { key: "link", state: { status: "done-unaudited" } });
    }
  }),
  // One session, by id: the page never sees tokens. The token is looked up here and handed to the plugin (never internalAdapter.deleteSession: it skips the guard).
  revokeSession: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const id = (await fields(c)).sessionId;
    const session = (await listSessions(target(c))).find((s) => s.id === id);
    if (!session) return outcome.set(c, { key: "session", state: { status: "error", message: "That session has already ended." } });
    await admin(c, "session", "/admin/revoke-user-session", { sessionToken: session.token }, "Couldn't revoke the session.");
  }),
  // Revoking your own sessions through the admin endpoint would end this one too, so for yourself it is "other sessions", the account call.
  revokeSessions: defineHandler(async (c) => {
    requireSameOrigin(c);
    const me = requireAdmin(c);
    const mine = target(c) === me.id;
    const current = getSession()?.session.id;
    const count = (await listSessions(target(c))).filter((s) => !mine || s.id !== current).length;
    const r = await authCall(c, mine ? "/revoke-other-sessions" : "/admin/revoke-user-sessions", mine ? {} : { userId: target(c) });
    outcome.set(c, { key: "sessions", state: stateOf(r), count });
  }),
  // The delete goes to the Users page, which says who was deleted.
  remove: defineHandler(async (c) => {
    requireSameOrigin(c);
    requireAdmin(c);
    const user = await findUser(target(c));
    if (!user) throw notFound();
    // The typed email is checked here, so the page needs no script to guard the delete.
    if (((await fields(c)).confirm ?? "").trim().toLowerCase() !== user.email.toLowerCase())
      return outcome.set(c, { key: "delete", state: { status: "error", message: "Type the email to confirm." } });
    const r = await authCall(c, "/admin/remove-user", { userId: user.id });
    const state = stateOf(r, "Couldn't delete the user.");
    if (state.status === "error") return outcome.set(c, { key: "delete", state });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the query string is built at run time; Href lists only the routes the build knows
    return c.redirect(`/admin?deleted=${encodeURIComponent(user.email)}${state.status === "done-unaudited" ? "&unaudited=1" : ""}` as Href, 303);
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Admin: User" }));
