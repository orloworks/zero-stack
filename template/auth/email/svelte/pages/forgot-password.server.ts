import { defineHandler, defineHead, type InferProps } from "void";
import { authCall, type AuthError, pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<{ sent?: true; error?: AuthError }>();

export const loader = defineHandler((c) => ({ outcome: outcome.get(c) }));

export const actions = {
  // The neutral "check your inbox" copy only when Better Auth accepted the request; a refusal (captcha, rate limit) keeps the form with its error.
  requestReset: defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/request-password-reset", { email: f.email ?? "", redirectTo: "/reset-password" });
    outcome.set(c, res.ok ? { sent: true } : { error: { code: res.code, message: res.message } });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Forgot password" }));
