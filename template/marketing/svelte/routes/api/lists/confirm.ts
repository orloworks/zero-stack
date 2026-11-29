import { defineHandler } from "void";
import { requireSameOrigin } from "../../../src/admin";
import { confirm } from "../../../src/consent";
import { fields } from "../../../src/lib/fields";

// A Confirm press from a script. The confirm page's button posts to the page's confirm action, which records consent through the same confirm().
export const POST = defineHandler(async (c) => {
  requireSameOrigin(c);
  const out = await confirm((await fields(c)).token);
  return out.status === "confirmed" ? c.json({ status: out.status }) : c.json({ status: out.status }, 400);
});
