<script lang="ts">
  import { tick } from "svelte";
  import { Link, useForm } from "@void/svelte";
  import type { Props } from "./sign-up.server";

  let { outcome }: Props = $props();

  // The form posts to the page's signUp action: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/sign-up?signUp", { name: "", email: "", password: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error), not a refusal
  let alertEl: HTMLElement | undefined = $state();
  const message = $derived(failed || form.error ? "Something went wrong. Check your connection and try again." : outcome?.error ? outcome.error.message || "Sign up failed" : "");
  const invalid = $derived(!failed && !form.error && !!outcome?.error); // aria-invalid only for server-rejected input, not network failures

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    try {
      await form.post();
    } catch {
      failed = true;
    }
    // Signed up and in: the action redirected to /. Load it as a new document so the whole page starts from the new session.
    if (location.pathname === "/") return location.reload();
    await tick();
    alertEl?.focus();
  }
</script>

<main>
  <h1>Sign up</h1>
  {#if outcome?.sent}
    <p role="status">Check your inbox to finish signing up.</p>
  {:else}
  <form method="post" action="/sign-up?signUp" onsubmit={submit}>
    <label for="name">Name</label>
    <input id="name" bind:value={form.data.name} name="name" autocomplete="name" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
    <label for="email">Email</label>
    <input id="email" bind:value={form.data.email} name="email" type="email" autocomplete="email" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
    <label for="password">Password</label>
    <input id="password" bind:value={form.data.password} name="password" type="password" autocomplete="new-password" minlength="8" required aria-invalid={invalid || undefined} aria-describedby={message ? "password-hint form-error" : "password-hint"} />
    <p id="password-hint">At least 8 characters</p>
    <!-- zero-stack:turnstile -->
    <button type="submit" disabled={form.pending}>{form.pending ? "Creating account…" : "Sign up"}</button>
    {#if message}<p id="form-error" role="alert" tabindex="-1" bind:this={alertEl}>{message}</p>{/if}
  </form>
  {/if}
  <Link href="/sign-in">Already have an account?</Link>
</main>
