<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { type Now, run, stateFor } from "../../src/lib/admin-action";
  import { SAVED } from "../../src/lib/admin-display";
  import type { Props } from "./settings.server";

  let { settings, loadError, outcome }: Props = $props();

  // Each setting is its own form with its own Save, so the draft is kept per key. Save and Reset post to the page's save and reset actions: through useForm
  // once the page has loaded, as a plain POST before that or without JavaScript (Reset is the form's second submit button).
  // svelte-ignore state_referenced_locally
  let draft = $state<Record<string, string | number | boolean | null>>(Object.fromEntries(settings.map((s) => [s.key, s.value])));
  const saving = useForm("/admin/settings?save", { key: "", value: "" }, { throwOnError: false });
  const resetting = useForm("/admin/settings?reset", { key: "" }, { throwOnError: false });
  const now = $state<Now>({ busy: "", failed: "" });
  const pending = (key: string) => stateFor(key, now, outcome).status === "pending";
  const saved = (key: string) => ["done", "done-unaudited"].includes(stateFor(key, now, outcome).status);
  const failure = (key: string) => {
    const r = stateFor(key, now, outcome);
    return r.status === "error" ? r.message : "";
  };

  function save(e: SubmitEvent, key: string) {
    e.preventDefault();
    const reset = e.submitter instanceof HTMLButtonElement && e.submitter.formAction.endsWith("?reset");
    return reset ? run(now, key, resetting, { key }) : run(now, key, saving, { key, value: String(draft[key] ?? "") });
  }
  // A saved or reset value is shown as the server now has it.
  $effect(() => {
    const s = outcome && outcome.state.status !== "error" && settings.find((x) => x.key === outcome.key);
    if (s) draft[s.key] = s.value;
  });
</script>

<h1 tabindex="-1">Settings</h1>

{#if loadError}
  <p role="alert">Couldn't load settings. <Link href="/admin/settings">Retry</Link></p>
{:else if settings.length === 0}
  <p>Nothing declared yet. Add settings in <code>src/app/settings.ts</code>.</p>
{:else}
  <p class="hint">Each setting is saved on its own. Settings are plain text that every admin sees: never put a secret here.</p>
  {#each settings as s (s.key)}
    <section aria-labelledby={`${s.key}-title`}>
      <form method="post" action="/admin/settings?save" novalidate onsubmit={(e) => save(e, s.key)}>
        <input type="hidden" name="key" value={s.key} />
        <h2 id={`${s.key}-title`}>{s.key}</h2>
        <p id={`${s.key}-desc`} class="hint">{s.description}</p>
        {#if s.type === "boolean"}
          <p><input type="hidden" name="value" value="false" /><label><input id={s.key} type="checkbox" name="value" value="true" bind:checked={draft[s.key] as boolean} aria-describedby={`${s.key}-desc`} /> {s.key} on</label></p>
        {:else if s.type === "choice"}
          <p>
            <label for={s.key}>{s.key} value</label>
            <select id={s.key} name="value" bind:value={draft[s.key]} aria-describedby={`${s.key}-desc`}>
              {#each s.values as v (v)}<option value={v}>{v}</option>{/each}
            </select>
          </p>
        {:else if s.type === "number"}
          <p>
            <label for={s.key}>{s.key} value</label>
            <input id={s.key} type="number" min={s.min ?? undefined} max={s.max ?? undefined} name="value" bind:value={draft[s.key]} aria-invalid={failure(s.key) ? "true" : undefined} aria-describedby={`${s.key}-desc${failure(s.key) ? ` ${s.key}-error` : ""}`} />
          </p>
        {:else}
          <p>
            <label for={s.key}>{s.key} value</label>
            <input id={s.key} type="text" name="value" bind:value={draft[s.key]} aria-invalid={failure(s.key) ? "true" : undefined} aria-describedby={`${s.key}-desc${failure(s.key) ? ` ${s.key}-error` : ""}`} />
          </p>
        {/if}
        <p class="hint">Default: {s.defaultText}</p>
        {#if s.invalid}<p class="hint">Stored value is invalid; using the default.</p>{/if}
        <p>
          <button type="submit" aria-label={`Save ${s.key}`} disabled={pending(s.key)}>{pending(s.key) ? "Saving…" : "Save"}</button>
          {#if s.canReset}
            <button type="submit" formaction="/admin/settings?reset" aria-label={`Reset ${s.key} to default`} disabled={pending(s.key)}>Reset to default</button>
          {/if}
        </p>
        {#if saved(s.key)}<p role="status">{SAVED}</p>{/if}
        {#if failure(s.key)}<p id={`${s.key}-error`} role="alert">{failure(s.key)}</p>{/if}
      </form>
    </section>
  {/each}
{/if}
