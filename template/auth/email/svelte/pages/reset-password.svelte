<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Link, useForm } from "@void/svelte";
  import type { Props } from "./reset-password.server";

  let { token, invalid, error }: Props = $props();

  // The token is in the address once, then dropped from it (history, shared URLs); a reload shows the expired state. The form carries it as a field.
  onMount(() => history.replaceState(null, "", location.pathname));

  // The form posts to the page's resetPassword action: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/reset-password?resetPassword", { newPassword: "", token: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error), not a refusal
  let alertEl: HTMLElement | undefined = $state();
  const message = $derived(failed || form.error ? "Something went wrong. Check your connection and try again." : error ? error.message || "Couldn't update the password." : "");
  const refused = $derived(!failed && !form.error && !!error); // aria-invalid only for server-rejected input, not network failures

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    form.data.token = token;
    try {
      await form.post();
    } catch {
      failed = true;
    }
    await tick();
    alertEl?.focus();
  }
</script>

<svelte:head><meta name="referrer" content="no-referrer" /></svelte:head>

<main>
  {#if invalid}
    <h1>Reset your password</h1>
    <p>This reset link has expired or was already used.</p>
    <Link href="/forgot-password">Request a new link</Link>
  {:else}
    <h1>Choose a new password</h1>
    <form method="post" action="/reset-password?resetPassword" onsubmit={submit}>
      <input type="hidden" name="token" value={token} />
      <label for="new-password">New password</label>
      <input id="new-password" bind:value={form.data.newPassword} name="newPassword" type="password" autocomplete="new-password" minlength="8" required aria-invalid={refused || undefined} aria-describedby={message ? "password-hint form-error" : "password-hint"} />
      <p id="password-hint">At least 8 characters</p>
      <button type="submit" disabled={form.pending}>{form.pending ? "Updating password…" : "Update password"}</button>
      {#if message}<p id="form-error" role="alert" tabindex="-1" bind:this={alertEl}>{message}</p>{/if}
    </form>
  {/if}
</main>
