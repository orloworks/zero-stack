import { defineHandler, defineHead, type InferProps } from "void";
import { authCall, type AuthError, pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<{ sent?: true; error?: AuthError }>();

export const loader = defineHandler((c) => ({ outcome: outcome.get(c) }));

export const actions = {
  // A sign-up that signed the browser in goes to / (reloaded after a script submit, like sign-in). One that made no session, because the email has to be
  // proven first, shows the check-your-inbox notice instead. A refusal re-renders the page with its error.
  signUp: defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/sign-up/email", { name: f.name ?? "", email: f.email ?? "", password: f.password ?? "" });
    if (res.ok && res.token) return c.redirect("/", 303);
    outcome.set(c, res.ok ? { sent: true } : { error: { code: res.code, message: res.message } });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Create an account" }));
