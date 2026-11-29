import { defineHandler } from "void";
import { requireSameOrigin } from "../../../src/admin";
import { fields } from "../../../src/lib/fields";
import { resubscribeRequest } from "../../../src/list-requests";

// "Subscribe again": the unsubscribe page's again action makes the same request (src/list-requests.ts). It mails a confirmation and confirms nothing by itself.
export const POST = defineHandler(async (c) => {
  requireSameOrigin(c);
  const out = resubscribeRequest(c, await fields(c));
  return c.json({ message: out.message }, out.ok ? 200 : 400);
});
