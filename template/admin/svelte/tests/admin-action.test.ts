import { expect, it } from "vite-plus/test";
import { type Now, run, stateFor, stateOf } from "../src/lib/admin-action";

it("an action's result maps to done, done-unaudited (the change stands but was not recorded) or an error with its message", () => {
  expect(stateOf({ ok: true })).toEqual({ status: "done" });
  expect(stateOf({ ok: false, code: "AUDIT_WRITE_FAILED", message: "x" })).toEqual({ status: "done-unaudited" });
  expect(stateOf({ ok: false, code: "YOU_CANNOT_BAN_YOURSELF", message: "You cannot ban yourself" })).toEqual({ status: "error", message: "You cannot ban yourself" });
  expect(stateOf({ ok: false, message: "" }, "Couldn't ban.")).toEqual({ status: "error", message: "Couldn't ban." });
  expect(stateOf({ ok: false })).toEqual({ status: "error", message: "Something went wrong." });
});

const form = (post: () => Promise<void>, error: unknown = null) => ({ data: { a: "" }, error, post });

it("a form shows pending while it runs, then its action's outcome, and only for its own key", async () => {
  const now: Now = { busy: "", failed: "" };
  let seen = "";
  const f = form(async () => void (seen = stateFor("x", now, null).status));
  await run(now, "x", f, { a: "1" });
  expect([seen, f.data.a, now]).toEqual(["pending", "1", { busy: "", failed: "" }]);
  const outcome = { key: "x", state: { status: "done" as const } };
  expect(stateFor("x", now, outcome)).toEqual({ status: "done" });
  expect(stateFor("y", now, outcome)).toEqual({ status: "idle" });
});

it("a request that throws (offline) or fails (form.error) is the connection error", async () => {
  for (const f of [form(() => Promise.reject(new Error("offline"))), form(async () => {}, new Error("500"))]) {
    const now: Now = { busy: "", failed: "" };
    await run(now, "x", f, { a: "" });
    expect(stateFor("x", now, { key: "x", state: { status: "done" } })).toEqual({ status: "error", message: "Something went wrong. Check your connection and try again." });
  }
});
