import { defineHandler, defineHead, type InferProps } from "void";
import { getUser } from "void/auth";
import { authCall, type AuthError, pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

// What the last action on this page did, read by the section that sent it.
const outcome = pageOutcome<{ changed?: true; passwordError?: AuthError }>();

export const loader = defineHandler((c) => ({ user: getUser(), outcome: outcome.get(c) }));

export const actions = {
  // Revoking the other sessions also replaces this one: Better Auth's new session cookie goes out with the page.
  changePassword: defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/change-password", { currentPassword: f.currentPassword ?? "", newPassword: f.newPassword ?? "", revokeOtherSessions: true });
    outcome.set(c, res.ok ? { changed: true } : { passwordError: { code: res.code, message: res.message } });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Account" }));
