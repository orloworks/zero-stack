<script lang="ts">
  import { Link } from "@void/svelte";
  import { routeUrl } from "void/routes";
  import { ago } from "../../src/lib/admin-display";
  import type { Props } from "./audit.server";

  let { entries, user, page, pageSize, total, loadError }: Props = $props();

  const href = (p: number) => routeUrl("/admin/audit", { query: { user: user || undefined, page: p > 1 ? p : undefined } });
  const from = $derived((page - 1) * pageSize + 1);
  const to = $derived(Math.min(page * pageSize, total));
</script>

<h1 tabindex="-1">Audit log</h1>

<form method="get" action="/admin/audit" role="search">
  <label for="user">Filter by the affected user's email</label>
  <input id="user" type="search" name="user" value={user} autocomplete="off" />
  <button type="submit">Filter</button>
</form>

{#if loadError}
  <p role="alert">Couldn't load the audit log. <Link href={href(page)}>Retry</Link></p>
{:else if entries.length === 0}
  <p>{user ? `No changes for ${user}.` : "No changes yet."}</p>
{:else}
  <table>
    <caption>Changes admins made, newest first</caption>
    <thead>
      <tr>
        <th scope="col">When</th>
        <th scope="col">Change</th>
      </tr>
    </thead>
    <tbody>
      {#each entries as e (e.id)}
        <tr>
          <td><time datetime={e.createdAt.toISOString()} title={e.createdAt.toISOString()}>{ago(e.createdAt)}</time></td>
          <td>{e.text}</td>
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
