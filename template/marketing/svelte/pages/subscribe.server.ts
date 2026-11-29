import { defineHandler, defineHead, type InferProps } from "void";
import { pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";
import { type ListAnswer, subscribeRequest } from "../src/list-requests";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<ListAnswer>();

export const loader = defineHandler((c) => ({ answer: outcome.get(c) }));

export const actions = {
  // Public: no account needed. The Turnstile check, then the same answer for every address (src/list-requests.ts).
  subscribe: defineHandler(async (c) => {
    outcome.set(c, await subscribeRequest(c, await fields(c)));
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Subscribe" }));
