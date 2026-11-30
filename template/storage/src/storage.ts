// Per-user object keys and the purge used when an account is deleted. Pure over a bucket so it unit-tests without R2.
export type Bucket = {
  list(o: { prefix: string; cursor?: string; delimiter?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string; delimitedPrefixes?: string[] }>;
  delete(keys: string[]): Promise<void>;
};

export const userPrefix = (userId: string) => `users/${userId}/`;

// The object key for one file name, or null if the name could leave the user's prefix (empty, dot segments, separators, control characters).
export function userKey(userId: string, name: string): string | null {
  if (!name || name === "." || name === ".." || name.length > 200 || /[/\\]/.test(name) || name.split("").some((c) => c < " ")) return null;
  return userPrefix(userId) + name;
}

// Pages through the user's prefix and batch-deletes each page; any error propagates (callers fail closed).
export async function purgeUserFiles(userId: string, bucket?: Bucket): Promise<void> {
  // Imported on use: Void's plugin loads auth.ts at startup (vp test included), where a top-level void/storage import fails.
  const b: Bucket = bucket ?? (await import("void/storage")).storage; // Void's R2Bucket fits Bucket as is
  let cursor: string | undefined;
  do {
    const page = await b.list({ prefix: userPrefix(userId), cursor });
    if (page.objects.length) await b.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

export const SWEEP_PAGES = 10; // listing pages (up to 1,000 users each) read per run
export const SWEEP_USERS = 50; // orphaned users whose files are deleted per run

// The daily orphan sweep (crons/sweep-orphan-files.ts): files under users/<id>/ whose user row is gone (a purge that failed after the delete, or a crash).
// `existing` answers which of the given ids still have a user row; it must throw rather than guess, so a database error deletes nothing. A prefix whose user
// exists is never touched. Idempotent: a rerun finds only what is still orphaned. Returns how many users' files it deleted.
// shortcut: each run starts from the first prefix, so past SWEEP_PAGES * 1,000 users the tail is never reached; upgrade by keeping the list cursor between runs.
export async function sweepOrphanFiles(existing: (ids: string[]) => Promise<Set<string>>, bucket?: Bucket): Promise<number> {
  const b: Bucket = bucket ?? (await import("void/storage")).storage;
  let cursor: string | undefined, swept = 0;
  for (let page = 0; page < SWEEP_PAGES && swept < SWEEP_USERS; page++) {
    const listed = await b.list({ prefix: "users/", delimiter: "/", cursor });
    const ids = (listed.delimitedPrefixes ?? []).map((p) => p.slice("users/".length, -1)).filter(Boolean);
    const alive = ids.length ? await existing(ids) : new Set<string>();
    for (const id of ids.filter((id) => !alive.has(id)).slice(0, SWEEP_USERS - swept)) {
      await purgeUserFiles(id, b);
      swept++;
    }
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }
  return swept;
}
