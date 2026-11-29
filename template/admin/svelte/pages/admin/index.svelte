<script lang="ts">
  import { Link } from "@void/svelte";
  import { onMount } from "svelte";
  import { type Href, routeUrl } from "void/routes";
  import { UNAUDITED_WARNING } from "../../src/lib/admin-action";
  import type { Props } from "./index.server";

  let { users, total, q, page, pageSize, deleted, unaudited, loadError, invite, onboarding }: Props = $props();

  let heading = $state<HTMLElement>();
  // After a delete's redirect, focus moves to the heading.
  onMount(() => {
    if (deleted) heading?.focus();
  });

  const query = (p: number) => ({ q: q || undefined, page: p > 1 ? p : undefined });
  const href = (p: number) => routeUrl("/admin", { query: query(p) });
  const detail = (id: string) => routeUrl("/admin/users/[id]", { params: { id }, query: query(page) });
  // The Invites page exists only in an invite-only app, so the route list of an app without it has no /admin/invites; the link is shown only with it.
  const invitePage = (email: string) => `/admin/invites?${new URLSearchParams({ email })}` as Href;
  const date = (d: Date) => d.toISOString().slice(0, 10);
  const from = $derived((page - 1) * pageSize + 1);
  const to = $derived(Math.min(page * pageSize, total));
</script>

<h1 tabindex="-1" bind:this={heading}>Users</h1>
{#if deleted}
  <p role="status">Deleted {deleted} and their files.</p>
  {#if unaudited}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
{/if}

<form method="get" action="/admin" role="search">
  <label for="q">Search email or name</label>
  <!-- svelte-ignore a11y_autofocus -->
  <input id="q" type="search" name="q" value={q} autocomplete="off" autofocus />
  <button type="submit">Search</button>
</form>

{#if loadError}
  <p role="alert">Couldn't load users. <Link href={href(page)}>Retry</Link></p>
{:else if !q && total <= 1}
  <p>Just you so far.</p>
{:else if users.length === 0}
  <p>{q ? `No account for ${q}.` : "No users on this page."}</p>
  {#if invite === "not-invited"}
    <p>{`${q} is not invited.`} <Link href={invitePage(q)}>Invite them</Link></p>
  {:else if invite === "invited"}
    <p>Invited, but hasn't signed up yet.</p>
  {/if}
{:else}
  <table>
    <caption>Users, newest first</caption>
    <thead>
      <tr>
        <th scope="col">Email</th>
        <th scope="col" class="wide">Name</th>
        <th scope="col">Status</th>
        {#if onboarding}<th scope="col" class="wide">Onboarding</th>{/if}
        <th scope="col" class="wide">Signed up</th>
        <th scope="col" class="wide">Last sign-in</th>
      </tr>
    </thead>
    <tbody>
      {#each users as u (u.id)}
        <tr>
          <td><Link href={detail(u.id)}>{u.email}</Link></td>
          <td class="wide">{u.name}</td>
          <td class={`status-${u.status.word.toLowerCase()}`}>{u.status.word}</td>
          {#if onboarding}<td class="wide">{u.onboarding}</td>{/if}
          <td class="wide"><time datetime={u.createdAt.toISOString()}>{date(u.createdAt)}</time></td>
          <td class="wide">{#if u.lastSignInAt}<time datetime={u.lastSignInAt.toISOString()}>{date(u.lastSignInAt)}</time>{:else}Never{/if}</td>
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
