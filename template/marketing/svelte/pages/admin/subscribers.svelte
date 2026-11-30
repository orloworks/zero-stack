<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { routeUrl } from "void/routes";
  import { type Now, run, stateFor, UNAUDITED_WARNING } from "../../src/lib/admin-action";
  import type { Props } from "./subscribers.server";

  let { rows, total, q, list, state: shown, page, pageSize, lists, loadError, outcome }: Props = $props(); // `shown`: a prop named state would turn $state into a store read

  // Each form posts to an action of this page: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const adding = useForm("/admin/subscribers?add", { email: "", list: "" }, { throwOnError: false });
  const leaving = useForm("/admin/subscribers?unsubscribe", { email: "", scope: "" }, { throwOnError: false });
  const now = $state<Now>({ busy: "", failed: "" });
  const add = $derived(stateFor("add", now, outcome));
  const leave = $derived(stateFor("unsubscribe", now, outcome));
  // svelte-ignore state_referenced_locally
  let addTo = $state({ email: "", list: lists[0]?.name ?? "" });
  // svelte-ignore state_referenced_locally
  let leaveFrom = $state({ email: "", scope: lists[0]?.name ?? "all" });
  const pending = (s: { status: string }) => s.status === "pending";

  const label = (name: string) => lists.find((l) => l.name === name)?.label ?? name;
  const sourceOf = (s: string) => (s === "form" ? "the subscribe form" : s === "site" ? "the form on another site" : s === "admin" ? "an admin" : s);
  const STATES = [["pending", "Pending"], ["confirmed", "Confirmed"], ["unsubscribed", "Unsubscribed"]] as const;
  const stateOf = (s: string) => STATES.find(([v]) => v === s)?.[1] ?? s;
  const when = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");
  const href = (p: number) => routeUrl("/admin/subscribers", { query: { q: q || undefined, list: list || undefined, state: shown || undefined, page: p > 1 ? p : undefined } });
  const from = $derived((page - 1) * pageSize + 1);
  const to = $derived(Math.min(page * pageSize, total));

  function submit(e: SubmitEvent, key: "add" | "unsubscribe") {
    e.preventDefault();
    return key === "add" ? run(now, key, adding, { ...addTo }) : run(now, key, leaving, { ...leaveFrom });
  }
  $effect(() => {
    if (outcome?.key === "add" && outcome.state.status === "done") addTo.email = "";
    if (outcome?.key === "unsubscribe" && outcome.state.status === "done") leaveFrom.email = "";
  });
</script>

<h1 tabindex="-1">Subscribers</h1>

<section aria-labelledby="add-title">
  <h2 id="add-title">Add one address</h2>
  <form method="post" action="/admin/subscribers?add" onsubmit={(e) => submit(e, "add")}>
    <label for="add-email">Email address</label>
    <input id="add-email" type="email" name="email" bind:value={addTo.email} autocomplete="off" required />
    <label for="add-list">List</label>
    <select id="add-list" name="list" bind:value={addTo.list}>
      {#each lists as l (l.name)}<option value={l.name}>{l.label}</option>{/each}
    </select>
    <p class="hint">They get the ordinary confirmation mail, and are subscribed only once they press Confirm.</p>
    <p><button type="submit" disabled={pending(add)}>{pending(add) ? "Adding…" : "Add and send confirmation"}</button></p>
  </form>
  {#if add.status === "done" || add.status === "done-unaudited"}<p role="status">{outcome?.message}</p>{/if}
  {#if add.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if add.status === "error"}<p role="alert">{add.message}</p>{/if}
  <p class="hint">There is no import: an imported address has no proof of consent, so everyone confirms from their own inbox.</p>
</section>

<section aria-labelledby="leave-title">
  <h2 id="leave-title">Unsubscribe an address</h2>
  <form method="post" action="/admin/subscribers?unsubscribe" onsubmit={(e) => submit(e, "unsubscribe")}>
    <label for="leave-email">Email address</label>
    <input id="leave-email" type="email" name="email" bind:value={leaveFrom.email} autocomplete="off" required />
    <label for="leave-scope">From</label>
    <select id="leave-scope" name="scope" bind:value={leaveFrom.scope}>
      {#each lists as l (l.name)}<option value={l.name}>{l.label}</option>{/each}
      <option value="all">Every list</option>
    </select>
    <p class="hint">For a request that came by reply or by post. It takes effect at once.</p>
    <p><button type="submit" disabled={pending(leave)}>{pending(leave) ? "Unsubscribing…" : "Unsubscribe"}</button></p>
  </form>
  {#if leave.status === "done" || leave.status === "done-unaudited"}<p role="status">{outcome?.message}</p>{/if}
  {#if leave.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if leave.status === "error"}<p role="alert">{leave.message}</p>{/if}
</section>

<section aria-labelledby="find-title">
  <h2 id="find-title">Find subscribers</h2>
  <form method="get" action="/admin/subscribers" role="search">
    <label for="q">Search email</label>
    <input id="q" type="search" name="q" value={q} autocomplete="off" />
    <label for="list">List</label>
    <select id="list" name="list" value={list}>
      <option value="">Every list</option>
      {#each lists as l (l.name)}<option value={l.name}>{l.label}</option>{/each}
    </select>
    <label for="state">State</label>
    <select id="state" name="state" value={shown}>
      <option value="">Any state</option>
      {#each STATES as [value, word] (value)}<option {value}>{word}</option>{/each}
    </select>
    <p><button type="submit">Search</button></p>
  </form>
  <p><a href="/api/admin/subscribers/export" download>Export CSV</a> <span class="hint">(the confirmed addresses, one row per list: everyone who may receive it)</span></p>

  {#if loadError}
    <p role="alert">Couldn't load subscribers. <Link href={href(page)}>Retry</Link></p>
  {:else if rows.length === 0}
    <p>{q || list || shown ? "No subscribers match." : "No subscribers yet."} People join on the <Link href="/subscribe">subscribe page</Link> and confirm from their own inbox, or you can add one address above.</p>
  {:else}
    <table>
      <caption>Subscribers per list, newest request first</caption>
      <thead>
        <tr>
          <th scope="col">Subscriber</th>
          <th scope="col">Consent</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r (`${r.email} ${r.list}`)}
          <tr>
            <td>{r.email}<br /><span class="hint">{label(r.list)}: {stateOf(r.state)}</span></td>
            <td>
              Asked through {sourceOf(r.source)} on {r.page}, <time datetime={r.requestedAt.toISOString()}>{when(r.requestedAt)}</time> UTC<br />
              <span class="hint">Shown: “{r.wording}”</span>
              {#if r.confirmedAt}<br />Confirmed <time datetime={r.confirmedAt.toISOString()}>{when(r.confirmedAt)}</time>{/if}
              {#if r.withdrawnAt}<br />Unsubscribed <time datetime={r.withdrawnAt.toISOString()}>{when(r.withdrawnAt)}</time>{r.withdrawnHow ? ` (${r.withdrawnHow})` : ""}{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <nav class="paging" aria-label="Pages">
      <span>Showing {from}–{to} of {total}</span>
      {#if page > 1}<Link href={href(page - 1)}>Newer</Link>{/if}
      {#if to < total}<Link href={href(page + 1)}>Older</Link>{/if}
    </nav>
  {/if}
</section>
