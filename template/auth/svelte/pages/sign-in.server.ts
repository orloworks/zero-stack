import { defineHandler, defineHead, type InferProps } from "void";
import { signInAction, signInOutcome } from "../src/lib/auth-form";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler((c) => ({ error: signInOutcome.get(c) }));

// The form is src/lib/SignInForm.svelte; its action is shared with every page that renders it.
export const actions = { signIn: signInAction() };

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Sign in" }));
