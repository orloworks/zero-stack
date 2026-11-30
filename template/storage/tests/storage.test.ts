import { expect, it } from "vite-plus/test";
import { purgeUserFiles, sweepOrphanFiles, SWEEP_PAGES, SWEEP_USERS, userKey, type Bucket } from "../src/storage";

it("userKey keeps names under the user's prefix and rejects anything that could leave it", () => {
  expect(userKey("u1", "a.txt")).toBe("users/u1/a.txt");
  for (const bad of ["", ".", "..", "../u2/a", "a/b", "a\\b", "a\u0000b", "x".repeat(201)]) expect(userKey("u1", bad)).toBeNull();
});

// A bucket of keys that lists two per page; the cursor is the last key seen, like R2's, so deleting while paging is safe.
const fake = (keys: string[], failDelete = false, prefixesPerPage = 2) => {
  const deleted: Array<Array<string>> = [];
  const bucket: Bucket = {
    async list({ prefix, cursor, delimiter }) {
      if (delimiter) { // R2's delimited listing: one entry per sub-prefix, two per page unless told otherwise
        const subs = [...new Set(keys.flatMap((k) => (k.startsWith(prefix) ? [k.slice(0, k.indexOf(delimiter, prefix.length) + 1)] : [])))].sort().filter((p) => !cursor || p > cursor);
        return { objects: [], delimitedPrefixes: subs.slice(0, prefixesPerPage), truncated: subs.length > prefixesPerPage, cursor: subs[prefixesPerPage - 1] };
      }
      const all = keys.filter((k) => k.startsWith(prefix) && (!cursor || k > cursor)).sort();
      const objects = all.slice(0, 2).map((key) => ({ key }));
      return all.length > 2 ? { objects, truncated: true, cursor: objects[1]!.key } : { objects, truncated: false };
    },
    async delete(ks) {
      if (failDelete) throw new Error("r2 down");
      deleted.push(ks);
      for (const k of ks) keys.splice(keys.indexOf(k), 1);
    },
  };
  return { bucket, deleted, keys };
};

it("purgeUserFiles batch-deletes every page of the user's prefix and nothing else", async () => {
  const { bucket, deleted, keys } = fake(["users/u1/a", "users/u1/b", "users/u1/c", "users/u10/a", "users/u2/a"]);
  await purgeUserFiles("u1", bucket);
  expect(deleted.flat().sort()).toEqual(["users/u1/a", "users/u1/b", "users/u1/c"]);
  expect(keys.sort()).toEqual(["users/u10/a", "users/u2/a"]);
});

const users = (...ids: string[]) => async (asked: string[]) => new Set(asked.filter((id) => ids.includes(id)));

it("sweepOrphanFiles deletes the files of a user with no row and never a file whose user row still exists; a rerun deletes nothing", async () => {
  const { bucket, keys } = fake(["users/u1/kept.txt", "users/u10/a", "users/u2/orphan.txt", "users/u2/b", "users/u3/a", "users/u4/orphan"]);
  expect(await sweepOrphanFiles(users("u1", "u10", "u3"), bucket)).toBe(2);
  expect(keys.sort()).toEqual(["users/u1/kept.txt", "users/u10/a", "users/u3/a"]);
  expect(await sweepOrphanFiles(users("u1", "u10", "u3"), bucket)).toBe(0);
});

const gone = (n: number) => Array.from({ length: n }, (_, i) => `users/gone${String(i).padStart(3, "0")}/f`);

it("sweepOrphanFiles deletes at most its batch of users per run", async () => {
  const { bucket, keys } = fake(gone(SWEEP_USERS + 1), false, 1000);
  expect(await sweepOrphanFiles(users(), bucket)).toBe(SWEEP_USERS);
  expect(keys).toHaveLength(1);
  expect(await sweepOrphanFiles(users(), bucket)).toBe(1);
});

it("sweepOrphanFiles reads at most its listing pages per run", async () => {
  const { bucket } = fake(gone(SWEEP_PAGES * 2 + 1)); // two prefixes per page
  expect(await sweepOrphanFiles(users(), bucket)).toBe(SWEEP_PAGES * 2);
  expect(await sweepOrphanFiles(users(), bucket)).toBe(1);
});

it("sweepOrphanFiles deletes nothing when the user lookup fails", async () => {
  const { bucket, deleted } = fake(["users/u2/orphan.txt"]);
  await expect(sweepOrphanFiles(async () => { throw new Error("d1 down"); }, bucket)).rejects.toThrow("d1 down");
  expect(deleted).toEqual([]);
});

it("purgeUserFiles lets a storage error through", async () => {
  await expect(purgeUserFiles("u1", fake(["users/u1/a"], true).bucket)).rejects.toThrow("r2 down");
});
