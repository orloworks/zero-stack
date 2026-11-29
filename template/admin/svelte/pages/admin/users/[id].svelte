<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { onMount } from "svelte";
  import { routeUrl } from "void/routes";
  import { type ActionState, type Now, run, stateFor, UNAUDITED_WARNING } from "../../../src/lib/admin-action";
  import { SAVED } from "../../../src/lib/admin-display";
  import type { Props } from "./[id].server";

  let { user, isMe, isAdmin, kind, status, sessions, outcome, onboarding, features, back }: Props = $props();

  // Every form posts to a named action of this page: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  // svelte-ignore state_referenced_locally
  const params = { id: user.id };
  const o = { params, throwOnError: false };
  const forms = {
    unban: useForm("/admin/users/[id]?unban", {}, o),
    link: useForm("/admin/users/[id]?sendLink", {}, o),
    session: useForm("/admin/users/[id]?revokeSession", { sessionId: "" }, o),
    sessions: useForm("/admin/users/[id]?revokeSessions", {}, o),
    ban: useForm("/admin/users/[id]?ban", { reason: "" }, o),
    delete: useForm("/admin/users/[id]?remove", { confirm: "" }, o),
    override: useForm("/admin/users/[id]?override", { feature: "", state: "" }, o),
  };
  const now = $state<Now>({ busy: "", failed: "" });
  const shown = (key: string): ActionState => stateFor(key, now, outcome);
  const unban = $derived(shown("unban"));
  const link = $derived(shown("link"));
  const sessionsOne = $derived(shown("session"));
  const sessionsAll = $derived(shown("sessions"));
  const ban = $derived(shown("ban"));
  const del = $derived(shown("delete"));
  const revokedCount = $derived(outcome?.key === "sessions" ? (outcome.count ?? 0) : 0);
  let revoking = $state("");
  let reason = $state("");
  let typed = $state("");
  // The button waits for the typed email only once the page runs its script; without one the server checks it.
  let mounted = $state(false);
  onMount(() => (mounted = true));

  // svelte-ignore state_referenced_locally
  let choice = $state<Record<string, string>>(Object.fromEntries(features.map((f) => [f.name, f.override])));
  const overridePending = (name: string) => shown(`override:${name}`).status === "pending";
  const overrideSaved = (name: string) => ["done", "done-unaudited"].includes(shown(`override:${name}`).status);
  const overrideFailure = (name: string) => {
    const r = shown(`override:${name}`);
    return r.status === "error" ? r.message : "";
  };

  const pending = (s: ActionState) => s.status === "pending";
  const others = $derived(sessions.filter((s) => !s.current));
  const day = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";

  // Sends one of the forms above, as `key` (the key its action answers under).
  function go<T extends object>(e: SubmitEvent, key: string, form: { data: T; error: unknown; post(): Promise<void> }, data: T) {
    e.preventDefault();
    return run(now, key, form, data);
  }
  async function revokeOne(e: SubmitEvent, id: string) {
    revoking = id;
    await go(e, "session", forms.session, { sessionId: id });
    revoking = "";
  }
  $effect(() => {
    if (outcome?.key === "ban" && outcome.state.status !== "error") reason = "";
  });
</script>

<p><Link href={back}>Back to users</Link></p>
<h1 tabindex="-1">{user.email}</h1>
<p>{user.name}</p>
<p id="status" class={`status-${status.word.toLowerCase()}`}>{status.line}</p>

<section aria-labelledby="fix-title">
  <h2 id="fix-title">{user.banned ? "Blocked" : kind === "set-password" ? "Set password" : "Password"}</h2>
  {#if user.banned}
    <form method="post" action={`/admin/users/${user.id}?unban`} onsubmit={(e) => go(e, "unban", forms.unban, {})}>
      <button type="submit" disabled={pending(unban)}>{pending(unban) ? "Unbanning…" : "Unban"}</button>
    </form>
  {:else}
    <form method="post" action={`/admin/users/${user.id}?sendLink`} onsubmit={(e) => go(e, "link", forms.link, {})}>
      <button type="submit" disabled={pending(link)}>{pending(link) ? "Sending…" : kind === "set-password" ? "Send set-password link" : "Send reset link"}</button>
    </form>
  {/if}
  {#if unban.status === "done" || unban.status === "done-unaudited"}<p role="status">Unbanned {user.email}. They can sign in again.</p>{/if}
  {#if unban.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if unban.status === "error"}<p role="alert">{unban.message}</p>{/if}
  {#if link.status === "done" || link.status === "done-unaudited"}<p role="status">{kind === "set-password" ? "Set-password" : "Reset"} link requested for {user.email}.</p>{/if}
  {#if link.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if link.status === "error"}<p role="alert">{link.message}</p>{/if}
</section>

<section aria-labelledby="sessions-title">
  <h2 id="sessions-title">Sessions</h2>
  {#if sessions.length === 0}
    <p>No active sessions.</p>
  {:else}
    <table>
      <caption>Active sessions</caption>
      <thead>
        <tr>
          <th scope="col">Device</th>
          <th scope="col">Signed in</th>
          <th scope="col">Expires</th>
          <th scope="col">Action</th>
        </tr>
      </thead>
      <tbody>
        {#each sessions as s (s.id)}
          <tr>
            <td>{s.device}</td>
            <td><time datetime={s.createdAt.toISOString()}>{day(s.createdAt)}</time></td>
            <td><time datetime={s.expiresAt.toISOString()}>{day(s.expiresAt)}</time></td>
            <td>
              {#if s.current}
                This device
              {:else}
                <form method="post" action={`/admin/users/${user.id}?revokeSession`} onsubmit={(e) => revokeOne(e, s.id)}>
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button type="submit" aria-label={`Revoke session on ${s.device}`} disabled={pending(sessionsOne)}>
                    {revoking === s.id ? "Revoking…" : "Revoke"}
                  </button>
                </form>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if (isMe ? others.length : sessions.length) > 0}
      <form method="post" action={`/admin/users/${user.id}?revokeSessions`} onsubmit={(e) => go(e, "sessions", forms.sessions, {})}>
        <p>
          <button type="submit" disabled={pending(sessionsAll)}>
            {pending(sessionsAll) ? "Revoking…" : isMe ? "Revoke all other sessions" : "Revoke all sessions"}
          </button>
        </p>
      </form>
    {/if}
  {/if}
  {#if sessionsOne.status === "done" || sessionsOne.status === "done-unaudited"}<p role="status">Session revoked.</p>{/if}
  {#if sessionsAll.status === "done" || sessionsAll.status === "done-unaudited"}<p role="status">{revokedCount} {revokedCount === 1 ? "session" : "sessions"} revoked. They're signed out.</p>{/if}
  {#if sessionsOne.status === "done-unaudited" || sessionsAll.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if sessionsOne.status === "error"}<p role="alert">{sessionsOne.message}</p>{/if}
  {#if sessionsAll.status === "error"}<p role="alert">{sessionsAll.message}</p>{/if}
</section>

{#if onboarding}
  <section aria-labelledby="onboarding-title">
    <h2 id="onboarding-title">{`Onboarding: ${onboarding.text}`}</h2>
    <ul>
      {#each onboarding.steps as s (s.label)}
        <li>{s.label}: {s.done ? "Done" : "Not yet"}{#if s.at}<span class="hint"> (<time datetime={s.at.toISOString()}>{s.at.toISOString().slice(0, 10)}</time>)</span>{/if}</li>
      {/each}
    </ul>
  </section>
{/if}

<section aria-labelledby="features-title">
  <h2 id="features-title">Feature overrides</h2>
  {#if features.length === 0}
    <p>Nothing declared yet. Add features in <code>src/app/features.ts</code>.</p>
  {:else}
    {#each features as f (f.name)}
      <form method="post" action={`/admin/users/${user.id}?override`} onsubmit={(e) => go(e, `override:${f.name}`, forms.override, { feature: f.name, state: choice[f.name] ?? "" })}>
        <input type="hidden" name="feature" value={f.name} />
        <label for={`override-${f.name}`}>{f.name}</label>
        <select id={`override-${f.name}`} name="state" bind:value={choice[f.name]} aria-describedby={`effective-${f.name}`}>
          <option value="default">Use global</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
        <button type="submit" aria-label={`Save ${f.name} for ${user.email}`} disabled={overridePending(f.name)}>{overridePending(f.name) ? "Saving…" : "Save"}</button>
        <p id={`effective-${f.name}`} class="hint">Effective: {f.effective}</p>
        {#if overrideSaved(f.name)}<p role="status">{SAVED}</p>{/if}
        {#if overrideFailure(f.name)}<p role="alert">{overrideFailure(f.name)}</p>{/if}
      </form>
    {/each}
  {/if}
</section>

<p><Link href={routeUrl("/admin/audit", { query: { user: user.email } })}>View audit log</Link></p>

<section class="danger-zone" aria-labelledby="danger-title">
  <h2 id="danger-title">Danger zone</h2>
  {#if isMe}
    <p>This is you. Use Account settings to delete your own account.</p>
  {:else}
    {#if !user.banned}
      <form method="post" action={`/admin/users/${user.id}?ban`} onsubmit={(e) => go(e, "ban", forms.ban, { reason })}>
        <label for="ban-reason">Reason (optional)</label>
        <input id="ban-reason" type="text" name="reason" bind:value={reason} maxlength="500" aria-describedby="ban-hint" autocomplete="off" />
        <p id="ban-hint" class="hint">Only admins see this.</p>
        {#if isAdmin}<p class="hint">Admin access comes from ADMIN_EMAILS. Banning only blocks their sign-in.</p>{/if}
        <p><button type="submit" aria-label={`Ban ${user.email}`} disabled={pending(ban)}>{pending(ban) ? "Banning…" : "Ban"}</button></p>
      </form>
    {/if}
    {#if ban.status === "done" || ban.status === "done-unaudited"}<p role="status">Banned {user.email}. Their sessions are ended.</p>{/if}
    {#if ban.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
    {#if ban.status === "error"}<p role="alert">{ban.message}</p>{/if}
    <form method="post" action={`/admin/users/${user.id}?remove`} onsubmit={(e) => go(e, "delete", forms.delete, { confirm: typed })}>
      <p>Deletes {user.email}, their sessions and their uploaded files. This can't be undone.</p>
      <label for="delete-confirm">Type {user.email} to confirm</label>
      <input id="delete-confirm" type="text" name="confirm" bind:value={typed} autocomplete="off" aria-describedby={del.status === "error" ? "delete-error" : undefined} aria-invalid={del.status === "error" || undefined} />
      <p>
        <button type="submit" disabled={(mounted && typed.trim().toLowerCase() !== user.email.toLowerCase()) || pending(del)}>
          {pending(del) ? "Deleting…" : "Delete user permanently"}
        </button>
      </p>
      {#if del.status === "error"}<p id="delete-error" role="alert">{del.message}</p>{/if}
    </form>
  {/if}
</section>
