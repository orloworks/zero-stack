import { defineHandler, defineHead, type InferProps } from "void";
import { type Confirmation, confirm, readConfirmation } from "../src/consent";
import { requireSameOrigin } from "../src/admin";
import { pageOutcome } from "../src/lib/auth-form";
import { fields } from "../src/lib/fields";

export type Props = InferProps<typeof loader>;

const outcome = pageOutcome<Confirmation & { token: string }>();

// A read: opening the link (or a mail scanner doing it) changes nothing. Only the Confirm button's POST to the confirm action records consent.
export const loader = defineHandler(async (c) => {
  const pressed = outcome.get(c);
  const token = pressed?.token ?? c.req.query("token") ?? "";
  const { status, list } = pressed ?? (await readConfirmation(token));
  return { token, status, label: list?.label ?? "" };
});

// Every action refuses a POST with no Origin (or a foreign one) before anything runs, as the routes do: Void's own check lets a request with no Origin,
// Sec-Fetch-Site or Referer through.
export const actions = {
  confirm: defineHandler(async (c) => {
    requireSameOrigin(c);
    const token = (await fields(c)).token ?? "";
    outcome.set(c, { token, ...(await confirm(token)) });
  }),
};

// The page title; void.config.ts adds the app name (its head.titleTemplate).
export const head = defineHead(() => ({ title: "Confirm your subscription" }));
