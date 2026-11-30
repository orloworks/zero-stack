import { defineHandler, defineHead, type InferProps } from "void";
import { requireSameOrigin } from "../src/admin";
import { pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";
import { type ListAnswer, subscribeRequest } from "../src/list-requests";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<ListAnswer>();

export const loader = defineHandler((c) => ({ answer: outcome.get(c) }));

// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  // Public: no account needed. The Turnstile check, then the same answer for every address (src/list-requests.ts).
  subscribe: defineHandler(async (c) => {
    requireSameOrigin(c);
    outcome.set(c, await subscribeRequest(c, await fields(c), new URL(c.req.url).origin));
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Subscribe" }));
