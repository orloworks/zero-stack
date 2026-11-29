import { defineHandler, defineHead, type InferProps } from "void";
import { authCall, type AuthError, pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<{ invalid?: true; token?: string; error?: AuthError }>();

// The token arrives in the mailed link's address (Better Auth redirects here with ?token=, or ?error= for a bad one). The form posts it back as a field,
// so the action's address carries none; after a refused password the token comes back from the action.
export const loader = defineHandler((c) => {
  const refused = outcome.get(c);
  const token = refused?.token ?? c.req.query("token") ?? "";
  return { token, invalid: !token || !!c.req.query("error") || !!refused?.invalid, error: refused?.error ?? null };
});

export const actions = {
  // Success goes to sign-in with the "password updated" note; a used or expired token shows the expired state.
  resetPassword: defineHandler(async (c) => {
    const f = await fields(c);
    const token = f.token ?? "";
    const res = await authCall(c, "/reset-password", { newPassword: f.newPassword ?? "", token });
    if (res.ok) return c.redirect("/sign-in?reset=1", 303);
    outcome.set(c, res.code === "INVALID_TOKEN" ? { invalid: true } : { token, error: { code: res.code, message: res.message } });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Choose a new password" }));
