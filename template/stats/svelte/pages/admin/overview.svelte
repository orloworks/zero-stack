<script lang="ts">
  import { Link } from "@void/svelte";
  import type { Props } from "./overview.server";

  let { stats }: Props = $props();

  const asOf = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
</script>

<h1 tabindex="-1">Overview</h1>

{#if !stats}
  <p role="alert">Couldn't load the numbers. <Link href="/admin/overview">Try again.</Link></p>
{:else}
  <p>As of <time datetime={stats.generatedAt}>{asOf(stats.generatedAt)}</time></p>
  <table>
    <caption>Users</caption>
    <thead>
      <tr>
        <th scope="col">Count</th>
        <th scope="col">Number</th>
      </tr>
    </thead>
    <tbody>
      <tr><td>All users</td><td>{stats.users.total}</td></tr>
      <tr><td>Verified email</td><td>{stats.users.verified}</td></tr>
      <tr><td>New in the last 7 days</td><td>{stats.users.new7d}</td></tr>
      <tr><td>New in the last 30 days</td><td>{stats.users.new30d}</td></tr>
      <tr><td>Signed in during the last 7 days</td><td>{stats.users.signedIn7d}</td></tr>
      <tr><td>Signed in during the last 30 days</td><td>{stats.users.signedIn30d}</td></tr>
      <tr><td>Banned</td><td>{stats.users.banned}</td></tr>
    </tbody>
  </table>
  <!-- zero-stack:stats-tables -->
{/if}
