<script lang="ts">
  import { tick } from "svelte";
  import { Link, useForm } from "@void/svelte";
  import type { Props } from "./forgot-password.server";

  let { outcome }: Props = $props();

  // The form posts to the page's requestReset action: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/forgot-password?requestReset", { email: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error), not a refusal
  let alertEl: HTMLElement | undefined = $state();
  let sentEl: HTMLElement | undefined = $state();
  const message = $derived(failed || form.error ? "Something went wrong. Check your connection and try again." : outcome?.error ? outcome.error.message || "Couldn't send the reset link. Try again." : "");
  const invalid = $derived(!failed && !form.error && !!outcome?.error); // aria-invalid only for server-rejected input, not network failures

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    try {
      await form.post();
    } catch {
      failed = true;
    }
    await tick();
    (sentEl ?? alertEl)?.focus();
  }
</script>

<main>
  <h1>Reset your password</h1>
  {#if outcome?.sent}
    <p role="status" tabindex="-1" bind:this={sentEl}>If an account exists for that email, we've sent a reset link. Check your spam folder too.</p>
  {:else}
    <form method="post" action="/forgot-password?requestReset" onsubmit={submit}>
      <label for="email">Email</label>
      <input id="email" bind:value={form.data.email} name="email" type="email" autocomplete="email" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
      <!-- zero-stack:turnstile -->
      <button type="submit" disabled={form.pending}>{form.pending ? "Sending link…" : "Send reset link"}</button>
      {#if message}<p id="form-error" role="alert" tabindex="-1" bind:this={alertEl}>{message}</p>{/if}
    </form>
  {/if}
  <Link href="/sign-in">Back to sign in</Link>
</main>
