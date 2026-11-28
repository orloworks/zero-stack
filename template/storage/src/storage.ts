// Per-user object keys and the purge used when an account is deleted. Pure over a bucket so it unit-tests without R2.
export type Bucket = {
  list(o: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string[]): Promise<void>;
};

export const userPrefix = (userId: string) => `users/${userId}/`;

// The object key for one file name, or null if the name could leave the user's prefix (empty, dot segments, separators, control characters).
export function userKey(userId: string, name: string): string | null {
  if (!name || name === "." || name === ".." || name.length > 200 || /[/\\]/.test(name) || name.split("").some((c) => c < " ")) return null;
  return userPrefix(userId) + name;
}

// Void's R2 binding is typed per framework; this is the one place it is read as the Bucket this file needs.
async function voidBucket(): Promise<Bucket> {
  const { storage } = await import("void/storage");
  /* oxlint-disable typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions */
  return storage as unknown as Bucket;
  /* oxlint-enable typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions */
}

// Pages through the user's prefix and batch-deletes each page; any error propagates (callers fail closed).
export async function purgeUserFiles(userId: string, bucket?: Bucket): Promise<void> {
  // Imported on use: Void's plugin loads auth.ts at startup (vp test included), where a top-level void/storage import fails.
  const b = bucket ?? (await voidBucket());
  let cursor: string | undefined;
  do {
    const page = await b.list({ prefix: userPrefix(userId), cursor });
    if (page.objects.length) await b.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
