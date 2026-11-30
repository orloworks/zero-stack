<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { useForm } from "@void/svelte";
  import type { ActionUrl } from "void/routes";
  import type { AuthError } from "./auth-form";

  // `action`: the signIn action of the page it is on, e.g. "/sign-in?signIn" (signInAction in that page's .server.ts; a bare "?signIn" would post to /).
  // `error`: that page loader's signInOutcome.get(c). `next`: where a sign-in goes, a path on this site (default /; anything else goes to /, see safeNext).
  let { action, error, next }: { action: ActionUrl; error: AuthError | null; next?: string } = $props();

  // The form posts to the signIn action: through useForm once the page has loaded, as a plain POST before that or without JavaScript. Its target is set once, when it mounts.
  const form = untrack(() => useForm(action, { email: "", password: "", next }, { throwOnError: false }));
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

<form method="post" action={action} onsubmit={submit}>
  {#if next}<input type="hidden" name="next" value={next} />{/if}
  <label for="email">Email</label>
  <input id="email" bind:value={form.data.email} name="email" type="email" autocomplete="email" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
  <label for="password">Password</label>
  <input id="password" bind:value={form.data.password} name="password" type="password" autocomplete="current-password" required aria-invalid={invalid || undefined} aria-describedby={message ? "form-error" : undefined} />
  <!-- zero-stack:sign-in-forgot-link -->
  <!-- zero-stack:turnstile -->
  <button type="submit" disabled={form.pending}>{form.pending ? "Signing in…" : "Sign in"}</button>
  {#if message}<p id="form-error" role="alert" tabindex="-1" bind:this={alertEl}>{message}</p>{/if}
</form>
