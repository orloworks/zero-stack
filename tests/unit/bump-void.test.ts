import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bumpVersions, depChanges, docChanges, isNewer } from "../../scripts/bump-void";
import { CREATE_VOID } from "../../src/versions";

const src = readFileSync(join(import.meta.dir, "../../src/versions.ts"), "utf8");

test("bumpVersions moves the pin and takes the --admin test packages from void's own ranges", () => {
  const out = bumpVersions(src, CREATE_VOID, "9.9.9", { "better-sqlite3": "^14.0.0", "drizzle-orm": "^0.46.1", vite: "^8.0.0" });
  expect(out).toContain('CREATE_VOID = "9.9.9"');
  expect(out).toContain("same ranges as void@9.9.9");
  expect(out).toContain('export const ADMIN_TEST_DEV_DEPS = { "better-sqlite3": "^14.0.0", "drizzle-orm": "^0.46.1" };');
  expect(out.replace(/CREATE_VOID = "9\.9\.9"|void@9\.9\.9|ADMIN_TEST_DEV_DEPS = \{[^}]*\}/g, "")).toBe(
    src.replace(new RegExp(`CREATE_VOID = "${CREATE_VOID.replaceAll(".", "\\.")}"|void@${CREATE_VOID.replaceAll(".", "\\.")}|ADMIN_TEST_DEV_DEPS = \\{[^}]*\\}`, "g"), ""),
  );
});

test("bumpVersions fails when void drops a package the --admin tests import, or the pin is not where expected", () => {
  expect(() => bumpVersions(src, CREATE_VOID, "9.9.9", { "drizzle-orm": "^0.46.1" })).toThrow(/no longer depends on better-sqlite3/);
  expect(() => bumpVersions(src, "0.0.1", "9.9.9", {})).toThrow(/expected exactly one/);
});

test("depChanges lists moved ranges, better-auth first", () => {
  expect(depChanges({ a: "1", "better-auth": "^1.7.20", z: "1" }, { a: "2", "better-auth": "^1.8.0", z: "1", n: "1" })).toEqual([
    "better-auth: ^1.7.20 -> ^1.8.0",
    "a: 1 -> 2",
    "n: (none) -> 1",
  ]);
});

test("isNewer accepts only a plain release ahead of the pin", () => {
  expect(isNewer("1.12.0", "1.11.0")).toBe(true);
  expect(isNewer("2.0.0", "1.11.9")).toBe(true);
  expect(isNewer("1.11.0", "1.11.0")).toBe(false);
  expect(isNewer("1.10.9", "1.11.0")).toBe(false); // latest moved backwards: never downgrade
  expect(isNewer("1.12.0-rc.1", "1.11.0")).toBe(false);
  expect(isNewer('1.12.0"; evil()', "1.11.0")).toBe(false);
});

test("docChanges lists added, removed and changed pages, sorted, and skips identical ones", () => {
  const before = new Map([["guide/auth.md", "1"], ["guide/jobs.md", "2"], ["reference/old.md", "3"]]);
  const after = new Map([["guide/auth.md", "9"], ["guide/jobs.md", "2"], ["reference/cli/platform-security.md", "4"]]);
  expect(docChanges(before, after)).toEqual(["changed guide/auth.md", "added reference/cli/platform-security.md", "removed reference/old.md"]);
  expect(docChanges(before, before)).toEqual([]);
});
