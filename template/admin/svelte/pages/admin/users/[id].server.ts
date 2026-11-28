import { defineHandler, type InferProps } from "void";
import { getSession } from "void/auth";
import { env } from "void/env";
import { adminSwitches, FEATURES } from "../../../src/access";
import { inviteState } from "../../../src/invite-state";
import { progressFor, showOnboarding } from "../../../src/onboarding";
import { deviceLabel, findUser, listSessions, isAdmin, notFound, requireAdmin, setPasswordLink, userStatus } from "../../../src/admin";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const me = requireAdmin(c);
  const user = await findUser(c.req.param("id") ?? "");
  if (!user) throw notFound();
  const sessions = await listSessions(user.id); // the page gets ids, never tokens (CSO-1)
  const currentSession = getSession()?.session.id;
  const back = new URLSearchParams();
  for (const k of ["q", "page"]) {
    const v = c.req.query(k);
    if (v) back.set(k, v);
  }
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
    back: `/admin${back.size ? `?${back}` : ""}`,
  };
});
