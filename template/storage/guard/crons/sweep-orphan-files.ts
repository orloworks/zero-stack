import { defineScheduled } from "void";
import { sweepOrphanFiles } from "../src/storage";

// Daily: deletes the files of users whose user row is gone (src/storage.ts has the rules and the bounds). Logs counts only, never a key or an id;
// a failure is logged, not thrown.
export const cron = "0 4 * * *";

// Which of the ids still have a user row. D1 allows 100 bound parameters per query, so the ids go in chunks; any error propagates and nothing is deleted.
export async function existingUsers(ids: string[]): Promise<Set<string>> {
  const { db, inArray, userTable } = { ...(await import("void/db")), ...(await import("../.void/better-auth-schema")) };
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 100)
    for (const r of await db.select({ id: userTable.id }).from(userTable).where(inArray(userTable.id, ids.slice(i, i + 100)))) found.add(r.id);
  return found;
}

export default defineScheduled(async () => {
  try {
    console.log(`cron sweep-orphan-files: deleted the files of ${await sweepOrphanFiles(existingUsers)} deleted users`);
  } catch (e) {
    console.error("cron sweep-orphan-files: failed", e instanceof Error ? e.message : "unknown error");
  }
});
