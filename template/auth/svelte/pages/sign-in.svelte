<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Link, useForm } from "@void/svelte";
  import type { Props } from "./sign-in.server";

  let { error }: Props = $props();

  // The form posts to the page's signIn action: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/sign-in?signIn", { email: "", password: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error), not a refusal
  let alertEl: HTMLElement | undefined = $state();
  const message = $derived(failed || form.error ? "Something went wrong. Check your connection and try again." : error ? error.message || "Sign in failed" : "");
  const invalid = $derived(!failed && !form.error && !!error); // aria-invalid only for server-rejected input, not network failures

  // A refusal re-renders this page in place; success redirects away from it, which unmounts it.
  let left = false;
  onMount(() => () => (left = true));

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    try {
      await form.post();
    } catch {
      failed = true;
    }
    await tick(); // post() awaits the router's visit, which swaps the page store and commits the URL before resolving; tick() renders that swap
    // Signed in: load where the action sent us as a new document, so the whole page starts from the new session.
    if (left) return location.reload();
    alertEl?.focus();
  }
</script>

<main>
  <h1>Sign in</h1>
  <!-- zero-stack:sign-in-notice -->
  <form method="post" action="/sign-in?signIn" onsubmit={submit}>
    <label for="email">Email</label>
    <input id="email" bind:value={form.data.email} name="email" type="email" autocomplete="email" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
    <label for="password">Password</label>
    <input id="password" bind:value={form.data.password} name="password" type="password" autocomplete="current-password" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
    <!-- zero-stack:sign-in-forgot-link -->
    <!-- zero-stack:turnstile -->
    <button type="submit" disabled={form.pending}>{form.pending ? "Signing in…" : "Sign in"}</button>
    {#if message}<p id="form-error" role="alert" tabindex="-1" bind:this={alertEl}>{message}</p>{/if}
  </form>
  <Link href="/sign-up">Create an account</Link>
</main>
