import { defineHandler, defineHead, type InferProps } from "void";
import { authCall, type AuthError, pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<AuthError>();

export const loader = defineHandler((c) => ({ error: outcome.get(c) }));

export const actions = {
  // A refusal re-renders the page with its error. Success sends the browser to / (the page reloads it after a script submit, so the new session applies everywhere).
  signIn: defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/sign-in/email", { email: f.email ?? "", password: f.password ?? "" });
    if (res.ok) return c.redirect("/", 303);
    outcome.set(c, { code: res.code, message: res.message });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Sign in" }));
