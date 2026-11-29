<script lang="ts">
  import { useForm } from "@void/svelte";
  import { LISTS } from "../src/app/lists";
  import { mountTurnstile, type Turnstile } from "../src/lib/turnstile";
  import type { ListDecl } from "../src/lib/consent-core";
  import type { Props } from "./subscribe.server";

  // Public: no account needed. Edit the words and the layout freely; keep the Turnstile widget and the post to the page's subscribe action.
  let { answer }: Props = $props();
  // LISTS is `as const`, so its length is a literal type; the page reads it as any number of lists.
  const lists: readonly ListDecl[] = LISTS;

  // Through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/subscribe?subscribe", { email: "", list: lists[0]?.name ?? "", "cf-turnstile-response": "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error), not a refusal
  let token = $state<string | null>(null);
  let checkFailed = $state(false);
  let turnstileEl: HTMLElement | undefined = $state();
  let turnstile: Turnstile | undefined;
  $effect(() => {
    if (!turnstileEl) return;
    const t = (turnstile = mountTurnstile(turnstileEl, { onToken: (v) => (token = v), onError: () => (checkFailed = true) }));
    return () => t.dispose();
  });
  const chosen = $derived(lists.find((l) => l.name === form.data.list));
  const message = $derived(failed || form.error ? "Something went wrong. Check your connection and try again." : (answer?.message ?? ""));

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    failed = false;
    form.data["cf-turnstile-response"] = turnstile?.token() ?? "";
    try {
      await form.post();
    } catch {
      failed = true;
    }
    turnstile?.reset(); // a token is good for one check
  }
</script>

<main>
  <h1>Subscribe</h1>
  {#if lists.length === 0}
    <p>There are no mailing lists yet.</p>
  {:else}
    <form method="post" action="/subscribe?subscribe" onsubmit={submit}>
      {#if lists.length > 1}
        <label for="list">List</label>
        <select id="list" bind:value={form.data.list} name="list">
          {#each lists as l (l.name)}<option value={l.name}>{l.label}</option>{/each}
        </select>
      {/if}
      {#if chosen}<p>{chosen.label}: {chosen.description}</p>{/if}
      <label for="email">Email</label>
      <input id="email" bind:value={form.data.email} name="email" type="email" autocomplete="email" required />
      <div bind:this={turnstileEl}></div>
      {#if checkFailed}<p role="alert">Couldn't load the verification check. Reload the page to try again.</p>{:else if !token}<p role="status">Completing a quick check…</p>{/if}
      <button type="submit" disabled={form.pending || !token}>{form.pending ? "Sending…" : "Subscribe"}</button>
      <p>We will mail you a link to confirm. Nothing else is sent until you do.</p>
      {#if message}<p role={failed || form.error || !answer?.ok ? "alert" : "status"}>{message}</p>{/if}
    </form>
  {/if}
</main>
