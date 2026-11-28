import { defineHandler } from "void";
import { requireSameOrigin } from "../../../src/admin";
import { fields } from "../../../src/lib/fields";
import { subscribeRequest } from "../../../src/list-requests";

// Public: no account needed. The subscribe page's action makes the same request (src/list-requests.ts): the Turnstile check, then the same answer for every address.
export const POST = defineHandler(async (c) => {
  requireSameOrigin(c);
  const out = await subscribeRequest(c, await fields(c), c.req.header("x-captcha-response"));
  return c.json({ message: out.message }, out.ok ? 200 : 400);
});
