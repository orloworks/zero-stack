<script lang="ts">
  import { useForm } from "@void/svelte";
  import type { Props } from "./confirm.server";

  // The page a confirmation mail opens. Edit the words freely; keep the post to the page's confirm action as the only thing that records consent.
  let { token, status, label }: Props = $props();

  // Through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/confirm?confirm", { token: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error)

  async function press(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    form.data.token = token;
    try {
      await form.post();
    } catch {
      failed = true;
    }
  }
</script>

<main>
  <h1>Confirm your subscription</h1>
  {#if status === "confirmed"}
    <p role="status">You are subscribed to {label}.</p>
  {:else if status === "expired"}
    <p>This link is older than seven days. <a href="/subscribe">Ask for a new one</a>.</p>
  {:else if status === "ready"}
    <p>Press Confirm to get {label} at this address.</p>
    <form method="post" action="/confirm?confirm" onsubmit={press}>
      <input type="hidden" name="token" value={token} />
      <button type="submit" disabled={form.pending}>{form.pending ? "Confirming…" : "Confirm"}</button>
    </form>
    {#if failed || form.error}<p role="alert">Couldn't confirm. <a href="/subscribe">Ask for a new link</a>.</p>{/if}
  {:else}
    <p>This link isn't valid. <a href="/subscribe">Ask for a new one</a>.</p>
  {/if}
</main>
