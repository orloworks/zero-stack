import { defineHandler } from "void";
import { requireSameOrigin } from "../../../src/admin";
import { FORM_ORIGINS } from "../../../src/app/lists";
import { fields } from "../../../src/lib/fields";
import { subscribeRequest } from "../../../src/list-requests";

// Public: no account needed. The subscribe page's action makes the same request (src/list-requests.ts): the Turnstile check, then the same answer for every address.
// The app's own origin or one in FORM_ORIGINS (the form on another site); a missing or other Origin is 403. No CORS header is ever sent: the other site's form is
// a plain browser post, which needs none, and a script on another site gets no readable answer.
export const POST = defineHandler(async (c) => {
  c.header("Vary", "Origin"); // the answer depends on Origin, so no cache may share it across origins
  let from: string;
  try {
    from = requireSameOrigin(c, FORM_ORIGINS);
  } catch {
    return c.text("Forbidden", 403); // answered here, not thrown, so the 403 keeps the Vary header
  }
  const out = await subscribeRequest(c, await fields(c), from, c.req.header("x-captcha-response"));
  if (c.req.header("content-type")?.startsWith("application/json")) return c.json({ message: out.message }, out.ok ? 200 : 400);
  // A plain form post lands on the app's own fixed page; nothing in the request can change where.
  return out.ok ? c.redirect("/check-inbox", 303) : c.text(out.message, 400);
});
