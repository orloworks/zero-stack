import { expect, it, vi } from "vite-plus/test";
import { safeNext } from "../src/lib/auth-form";

vi.mock("void/auth", () => ({ getAuth: () => ({}) }));

// signInAction's redirect after a sign-in: the posted `next` only when it is a path on this site, so the form can never send a browser to another origin.
it("keeps a same-origin path, with its query and hash", () => {
  for (const p of ["/", "/somewhere", "/a/b?x=1&y=2", "/a#part", "/a/../b"]) expect(safeNext(p)).toBe(new URL(p, "http://h.test").href.slice("http://h.test".length));
});

it("answers / for anything that is not a same-origin path", () => {
  const unsafe = [
    undefined, "", "somewhere", " /somewhere", "https://evil.example", "http:/evil.example", "javascript:alert(1)", "data:text/html,x",
    "//evil.example", "/\\evil.example", "\\\\evil.example", "\\/evil.example", "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\t\\evil.example", "/\t/[",
    // dot segments the parser folds into a protocol-relative //host (#139 /cso)
    "/.//evil.com", "/./\\evil.com", "/a/..//evil.com", "/%2e//evil.com", "/..//evil.com", "/.%2e//evil.com",
  ];
  for (const n of unsafe) expect(safeNext(n), JSON.stringify(n)).toBe("/");
});

it("never puts a line break into the Location header", () => {
  expect(safeNext("/a\r\nSet-Cookie: x=1")).not.toMatch(/[\r\n]/);
});
