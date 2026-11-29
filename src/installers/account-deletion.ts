import { editFile, replaceAnchor } from "../anchor";
import type { Config } from "../flags";

const PAGE = "pages/settings.svelte";
const SERVER = "pages/settings.server.ts";

// Adds the Delete account section to the svelte Account page (marker left by installAuth) and its deleteAccount action. Svelte only (D33).
// The copy is built from `files` so --storage can add its clause; --storage maps its partial-purge code to the D14 copy.
export function installAccountDeletion(dir: string, config: Config): void {
  const files = config.storage ? " and uploaded files" : "";
  // The purge runs before the user is deleted and aborts on any error, so some files may be gone while the account remains (D7, D14).
  const partial = config.storage
    ? '\n        : outcome?.deleteError?.code === "STORAGE_PURGE_FAILED"\n          ? "Your account was not deleted, but some of your files may already have been removed. Try again to finish deleting your account."'
    : "";
  editFile(dir, SERVER, (s) => {
    s = replaceAnchor(s, "pageOutcome<{ changed?: true; passwordError?: AuthError }>()", "pageOutcome<{ changed?: true; passwordError?: AuthError; deleted?: true; deleteError?: AuthError }>()", SERVER);
    return replaceAnchor(s, "export const actions = {\n", `export const actions = {
  // Better Auth runs the deletion hooks (the password check, then each add-on's clean-up) and clears the session cookie on the page's response.
  deleteAccount: defineHandler(async (c) => {
    const f = await fields(c);
    const res = await authCall(c, "/delete-user", { password: f.password ?? "" });
    outcome.set(c, res.ok ? { deleted: true } : { deleteError: { code: res.code, message: res.message } });
  }),
`, SERVER);
  });
  editFile(dir, PAGE, (s) => {
    s = replaceAnchor(s, "  $effect(() => {\n    if (outcome?.changed) password.reset({ initial: true });\n  });\n", `  $effect(() => {
    if (outcome?.changed) password.reset({ initial: true });
  });

  const deletion = useForm("/settings?deleteAccount", { password: "" }, { throwOnError: false });
  let deleteFailed = $state(false);
  const wrongPassword = $derived(outcome?.deleteError?.code === "INVALID_PASSWORD");
  const deleteMessage = $derived(
    deleteFailed || deletion.error
      ? "Something went wrong. Check your connection and try again."
      : wrongPassword
        ? "Incorrect password."${partial}
        : outcome?.deleteError
          ? outcome.deleteError.message || "Couldn't delete the account."
          : "",
  );
  let endingHeading = $state<HTMLElement>();
  $effect(() => endingHeading?.focus());

  async function deleteAccount(e: SubmitEvent) {
    e.preventDefault();
    deleteFailed = false;
    try {
      await deletion.post();
    } catch {
      deleteFailed = true;
    }
  }
`, PAGE);
    s = replaceAnchor(s, "  {#if user}\n", `  {#if outcome?.deleted}
    <h1 tabindex="-1" bind:this={endingHeading}>Account deleted</h1>
    <p>Your account and its data${files} have been permanently deleted.</p>
    <Link href="/">Back to home</Link>
  {:else if user}
`, PAGE);
    return replaceAnchor(s, "    <!-- zero-stack:account-deletion -->\n", `    <section aria-labelledby="delete-account-title">
      <h2 id="delete-account-title">Delete account</h2>
      <p>This permanently deletes your account and all its data${files}. It can't be undone.</p>
      <form method="post" action="/settings?deleteAccount" onsubmit={deleteAccount}>
        <label for="delete-password">Current password</label>
        <input
          id="delete-password"
          bind:value={deletion.data.password}
          name="password"
          type="password"
          autocomplete="current-password"
          aria-invalid={wrongPassword || undefined}
          aria-describedby={wrongPassword ? "delete-account-error" : undefined}
          required
        />
        <button type="submit" disabled={deletion.pending}>{deletion.pending ? "Deleting account…" : "Delete account permanently"}</button>
        {#if deleteMessage}<p id="delete-account-error" role="alert">{deleteMessage}</p>{/if}
      </form>
    </section>
`, PAGE);
  });
}
