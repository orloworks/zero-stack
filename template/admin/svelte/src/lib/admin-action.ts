// One shape for every admin form (D6, D8): pending while the call runs, then done, done-unaudited (the change stands but its audit entry failed) or error.
// Each form posts to a named action of its page. The action says what happened in the page's `outcome` prop, so the page shows it with or without JavaScript.
export type ActionState =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "done" }
  | { status: "done-unaudited" }
  | { status: "error"; message: string };

// What an action tells its page: which form (`key`) and how it went, plus what the server said, shown as it said it (D6).
export type Outcome = { key: string; state: ActionState; message?: string; notes?: string[]; count?: number };

export const UNAUDITED_WARNING = "Warning: this change was not recorded in the audit log.";
const NETWORK = "Something went wrong. Check your connection and try again.";

// An action's state from its result: a shared helper's Result, or authCall's for a Better Auth admin endpoint (AUDIT_WRITE_FAILED: the change stands).
export const stateOf = (r: { ok: true } | { ok: false; code?: string; message?: string }, fallback = "Something went wrong."): ActionState =>
  r.ok ? { status: "done" } : r.code === "AUDIT_WRITE_FAILED" ? { status: "done-unaudited" } : { status: "error", message: r.message || fallback };

// Which form's request is running, and which one's failed (network, server error). A page keeps one in $state and passes it here.
export type Now = { busy: string; failed: string };

// Sends a useForm with these values, as form `key`. The outcome arrives in the page's props, as it does for a plain POST without JavaScript.
export async function run<T extends object>(now: Now, key: string, form: { data: T; error: unknown; post(): Promise<void> }, data: T): Promise<void> {
  Object.assign(form.data, data);
  now.busy = key;
  now.failed = "";
  let ok: boolean;
  try {
    await form.post();
    ok = !form.error;
  } catch {
    ok = false;
  }
  now.busy = "";
  if (!ok) now.failed = key;
}

// What one form shows: pending while its request runs, the connection error if the request failed, otherwise what its action said.
export function stateFor(key: string, now: Now, outcome: Outcome | null): ActionState {
  if (now.busy === key) return { status: "pending" };
  if (now.failed === key) return { status: "error", message: NETWORK };
  return outcome?.key === key ? outcome.state : { status: "idle" };
}
