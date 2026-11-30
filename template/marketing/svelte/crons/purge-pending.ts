import { defineScheduled } from "void";
import { purgeUnconfirmed } from "../src/consent";

// Daily: removes up to PURGE_BATCH never-confirmed subscribers whose link has expired. Logs counts only, never an address; a failure is logged, not thrown.
export const cron = "0 4 * * *";

export default defineScheduled(async () => {
  try {
    console.log(`cron purge-pending: removed ${await purgeUnconfirmed()} unconfirmed subscribers`);
  } catch (e) {
    console.error("cron purge-pending: failed", e instanceof Error ? e.message : "unknown error");
  }
});
