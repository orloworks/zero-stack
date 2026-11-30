<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { auth } from "void/client";
  import type { Props } from "./settings.server";

  let { user, outcome }: Props = $props();

  let signOutFailed = $state(false);

  async function signOut() {
    // The client returns an error instead of throwing; only leave the page once the session is really ended.
    const res = await auth.signOut().catch(() => ({ error: true }));
    signOutFailed = !!res.error;
    if (!signOutFailed) window.location.href = "/sign-in";
  }

  // Each form posts to its own action on this page: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const password = useForm("/settings?changePassword", { currentPassword: "", newPassword: "" }, { throwOnError: false });
  let passwordFailed = $state(false);
  const wrongCurrent = $derived(outcome?.passwordError?.code === "INVALID_PASSWORD");
  const passwordMessage = $derived(
    passwordFailed || password.error
      ? "Something went wrong. Check your connection and try again."
      : wrongCurrent
        ? "Current password is incorrect."
        : outcome?.passwordError
          ? outcome.passwordError.message || "Couldn't update the password."
          : "",
  );

  async function changePassword(e: SubmitEvent) {
    e.preventDefault();
    passwordFailed = false;
    try {
      await password.post();
    } catch {
      passwordFailed = true;
    }
  }
  $effect(() => {
    if (outcome?.changed) password.reset({ initial: true });
  });
</script>

<main>
  {#if user}
    <h1 tabindex="-1">Account</h1>
    <p>Signed in as {user.email}</p>
    <p><button type="button" onclick={signOut}>Sign out</button></p>
    {#if signOutFailed}<p role="alert">Couldn't sign out. Check your connection and try again.</p>{/if}
    <section aria-labelledby="change-password-title">
      <h2 id="change-password-title">Change password</h2>
      <form method="post" action="/settings?changePassword" onsubmit={changePassword}>
        <label for="current-password">Current password</label>
        <input
          id="current-password"
          bind:value={password.data.currentPassword}
          name="currentPassword"
          type="password"
          autocomplete="current-password"
          aria-invalid={wrongCurrent || undefined}
          aria-describedby={wrongCurrent ? "change-password-error" : undefined}
          required
        />
        <label for="new-password">New password</label>
        <input
          id="new-password"
          bind:value={password.data.newPassword}
          name="newPassword"
          type="password"
          autocomplete="new-password"
          minlength="8"
          aria-describedby="new-password-hint"
          required
        />
        <p id="new-password-hint">At least 8 characters</p>
        <button type="submit" disabled={password.pending}>{password.pending ? "Updating password…" : "Update password"}</button>
        {#if passwordMessage}<p id="change-password-error" role="alert">{passwordMessage}</p>{/if}
        {#if outcome?.changed && !passwordMessage}<p role="status">Password updated. Other devices have been signed out.</p>{/if}
      </form>
    </section>
    <!-- zero-stack:email-preferences -->
    <!-- zero-stack:account-deletion -->
  {:else}
    <h1 tabindex="-1">Account</h1>
    <p>Sign in to manage your account</p>
    <Link href="/sign-in">Sign in</Link>
  {/if}
</main>
