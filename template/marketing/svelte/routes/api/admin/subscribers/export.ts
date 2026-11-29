import { defineHandler } from "void";
import { requireAdmin } from "../../../../src/admin";
import { receivableCsv } from "../../../../src/consent";

// "Export CSV" on the Subscribers page: the addresses that may receive each list (confirmed only), as a download. A read, so it needs no Origin check.
export const GET = defineHandler(async (c) => {
  requireAdmin(c);
  return new Response(await receivableCsv(), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="subscribers.csv"', "cache-control": "no-store" },
  });
});
