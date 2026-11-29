<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { type Now, run, stateFor, UNAUDITED_WARNING } from "../../src/lib/admin-action";
  import { type InviteKind, parseInvite, previewDomain } from "../../src/lib/invite-entry";
  import type { Props } from "./invites.server";

  let { prefill, secret, invites, loadError, outcome }: Props = $props();

  let kind = $state<InviteKind>("email");
  // svelte-ignore state_referenced_locally
  let value = $state(prefill);
  let touched = $state(false);
  let busy = $state("");
  // Each form posts to an action of this page: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  // A row's form is the revoke action; its Send invite button posts to the send action instead.
  const adding = useForm("/admin/invites?add", { kind: "", value: "" }, { throwOnError: false });
  const sending = useForm("/admin/invites?send", { id: "" }, { throwOnError: false });
  const revoking = useForm("/admin/invites?revoke", { id: "" }, { throwOnError: false });
  const now = $state<Now>({ busy: "", failed: "" });
  // Picking the other kind clears the last answer to the Invite form.
  let cleared = $state(false);
  const add = $derived(cleared ? { status: "idle" as const } : stateFor("add", now, outcome));
  const row = $derived(stateFor("row", now, outcome));
  // What the server confirmed, shown as it said it (D6): the success line and the notes after a revoke.
  const said = $derived({ message: outcome?.message ?? "", notes: outcome?.notes ?? [] });

  const parsed = $derived(parseInvite(kind, value));
  const error = $derived(touched && "error" in parsed ? parsed.error : "");
  const pending = (s: { status: string }) => s.status === "pending";
  const date = (d: Date) => d.toISOString().slice(0, 10);

  function submit(e: SubmitEvent) {
    e.preventDefault();
    touched = true;
    if ("error" in parsed) return;
    cleared = false;
    return run(now, "add", adding, { kind, value });
  }
  async function act(e: SubmitEvent, id: string) {
    e.preventDefault();
    const send = e.submitter instanceof HTMLButtonElement && e.submitter.formAction.endsWith("?send");
    busy = id;
    await run(now, "row", send ? sending : revoking, { id });
    busy = "";
  }
  $effect(() => {
    if (outcome?.key === "add" && outcome.state.status !== "error") {
      value = "";
      touched = false;
    }
  });
</script>

<h1 tabindex="-1">Invites</h1>

<section aria-labelledby="add-title">
  <h2 id="add-title">Invite someone</h2>
  <form method="post" action="/admin/invites?add" onsubmit={submit} novalidate>
    <fieldset>
      <legend>Invite</legend>
      <label class="choice"><input id="kind-email" type="radio" name="kind" value="email" bind:group={kind} onchange={() => (cleared = true)} /> Exact email</label>
      <label class="choice"><input id="kind-domain" type="radio" name="kind" value="domain" bind:group={kind} onchange={() => (cleared = true)} /> Whole domain</label>
    </fieldset>
    <label for="invite-value">{kind === "domain" ? "Domain" : "Email address"}</label>
    <input
      id="invite-value"
      type={kind === "domain" ? "text" : "email"}
      name="value"
      bind:value
      onblur={() => (touched = true)}
      autocomplete="off"
      placeholder={kind === "domain" ? "example.com" : "name@example.com"}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? "invite-error" : kind === "domain" ? "invite-preview" : undefined}
    />
    {#if error}<p id="invite-error" role="alert">{error}</p>{/if}
    {#if kind === "domain" && !error && "entry" in parsed}<p id="invite-preview" class="hint">{previewDomain(parsed.entry)}</p>{/if}
    <p><button type="submit" disabled={pending(add)}>{pending(add) ? "Inviting…" : "Invite"}</button></p>
  </form>
  {#if add.status === "done" || add.status === "done-unaudited"}<p role="status">{said.message}</p>{/if}
  {#if add.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
  {#if add.status === "error"}<p role="alert">{add.message}</p>{/if}
</section>

{#if loadError}
  <p role="alert">Couldn't load invites. <Link href="/admin/invites">Retry</Link></p>
{:else}
  <section aria-labelledby="added-title">
    <h2 id="added-title">Added here</h2>
    {#if invites.length === 0}
      <p>Invites you add here appear below.</p>
    {:else}
      <table>
        <caption>Invites added here, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Invite</th>
            <th scope="col" class="wide">Added</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {#each invites as i (i.id)}
            <tr>
              <td>{i.entry}{#if i.entry.startsWith("@")}<span class="hint"> (anyone at this domain)</span>{/if}</td>
              <td class="wide"><time datetime={i.createdAt.toISOString()}>{date(i.createdAt)}</time>{i.addedBy ? ` by ${i.addedBy}` : ""}{#if i.lastSentAt}<span class="hint"> · email requested {date(i.lastSentAt)}</span>{/if}</td>
              <td>
                <form method="post" action="/admin/invites?revoke" onsubmit={(e) => act(e, i.id)}>
                  <input type="hidden" name="id" value={i.id} />
                  {#if !i.entry.startsWith("@")}
                    <button type="submit" formaction="/admin/invites?send" aria-label={`Send invite email to ${i.entry}`} disabled={pending(row)}>
                      {busy === i.id && pending(row) ? "Sending…" : "Send invite"}
                    </button>
                  {/if}
                  <button type="submit" aria-label={`Revoke ${i.entry}`} disabled={pending(row)}>
                    {busy === i.id && pending(row) ? "Revoking…" : "Revoke"}
                  </button>
                </form>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if row.status === "done" || row.status === "done-unaudited"}
      <p role="status">{said.message}</p>
      {#each said.notes as note (note)}<p role="status">{note}</p>{/each}
    {/if}
    {#if row.status === "done-unaudited"}<p role="alert">{UNAUDITED_WARNING}</p>{/if}
    {#if row.status === "error"}<p role="alert">{row.message}</p>{/if}
  </section>

  <section aria-labelledby="secret-title">
    <h2 id="secret-title">From the SIGNUP_ALLOWLIST secret (edit the secret to change)</h2>
    {#if secret.length === 0}
      <p>The secret is empty.</p>
    {:else}
      <ul>
        {#each secret as e (e)}<li>{e}</li>{/each}
      </ul>
    {/if}
  </section>
{/if}
