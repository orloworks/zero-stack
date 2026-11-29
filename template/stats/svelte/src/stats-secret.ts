// The stats route's one credential: STATS_SECRET, sent as `Authorization: Bearer <secret>`. Unset, empty or shorter than MIN_SECRET, nothing matches.
// Both values are hashed and the two SHA-256 digests compared with a fixed-length loop, so the time taken does not depend on where they differ or on
// the length of the guess. (crypto.subtle.timingSafeEqual is Workers-only and absent under `vp test` in Node; the loop runs in both.)

export const MIN_SECRET = 32;

let warned = false;
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

export async function statsSecretMatches(authorization: string | undefined, secret: string | undefined): Promise<boolean> {
  if (!secret || secret.length < MIN_SECRET) {
    if (secret && !warned) {
      warned = true; // once per isolate
      console.error(`STATS_SECRET is shorter than ${MIN_SECRET} characters, so /api/stats answers 404 to every request. Run the stats-secret setup stage again.`);
    }
    return false;
  }
  const guess = /^Bearer (.+)$/i.exec(authorization ?? "")?.[1] ?? "";
  const [a, b] = await Promise.all([digest(guess), digest(secret)]);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}
