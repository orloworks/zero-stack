<script lang="ts">
  import { useForm } from "@void/svelte";
  import type { Props } from "./unsubscribe.server";

  // The page the unsubscribe link in a marketing mail opens. Edit the words freely; keep the posts to the page's leave action (no sign-in needed) and its again action.
  let { token, list, label, done, again, error }: Props = $props();

  // Through useForm once the page has loaded, as a plain POST before that or without JavaScript (the pressed button sends its scope).
  const leaving = useForm("/unsubscribe?leave", { token: "", list: "", scope: "all" }, { throwOnError: false });
  const asking = useForm("/unsubscribe?again", { token: "", list: "", scope: "" }, { throwOnError: false });
  let failed = $state(false); // the request itself failed (network, server error)
  const pending = $derived(leaving.pending || asking.pending);
  const message = $derived(failed || leaving.error || asking.error ? "Something went wrong. Check your connection and try again." : error);

  async function send(form: typeof leaving, scope: string) {
    failed = false;
    Object.assign(form.data, { token, list, scope });
    try {
      await form.post();
    } catch {
      failed = true;
    }
  }
  const leave = (e: SubmitEvent) => (e.preventDefault(), send(leaving, e.submitter instanceof HTMLButtonElement ? e.submitter.value : "all"));
  const subscribeAgain = (e: SubmitEvent) => (e.preventDefault(), send(asking, done));
</script>

<main>
  <h1>Unsubscribe</h1>
  {#if done}
    <p role="status">You are unsubscribed{done === "all" ? " from everything" : label ? ` from ${label}` : ""}.</p>
    {#if label}
      <p>Changed your mind? We will mail you a link to confirm; nothing is sent until you press it.</p>
      <form method="post" action="/unsubscribe?again" onsubmit={subscribeAgain}>
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="list" value={list} />
        <input type="hidden" name="scope" value={done} />
        <button type="submit" disabled={pending}>Subscribe again</button>
      </form>
    {/if}
    {#if again}<p role="status">{again}</p>{/if}
  {:else}
    <form method="post" action="/unsubscribe?leave" onsubmit={leave}>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="list" value={list} />
      {#if label}<p><button type="submit" name="scope" value="list" disabled={pending}>Unsubscribe from {label}</button></p>{/if}
      <p><button type="submit" name="scope" value="all" disabled={pending}>Unsubscribe from everything</button></p>
    </form>
  {/if}
  {#if message}<p role="alert">{message}</p>{/if}
</main>
