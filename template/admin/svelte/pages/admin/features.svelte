<script lang="ts">
  import { Link, useForm } from "@void/svelte";
  import { type Now, run, stateFor } from "../../src/lib/admin-action";
  import { SAVED } from "../../src/lib/admin-display";
  import type { Props } from "./features.server";

  let { features, loadError, outcome }: Props = $props();

  const OPTIONS = [
    { value: "on", label: "On", hint: "Everyone, except users set to off" },
    { value: "off", label: "Off", hint: "No one, except users set to on" },
    { value: "kill", label: "Kill switch", hint: "No one. User settings are ignored." },
  ] as const;

  // svelte-ignore state_referenced_locally
  let choice = $state<Record<string, string>>(Object.fromEntries(features.map((f) => [f.name, f.state])));
  // Every feature's form posts to the save action: through useForm once the page has loaded, as a plain POST before that or without JavaScript.
  const form = useForm("/admin/features?save", { feature: "", state: "" }, { throwOnError: false });
  const now = $state<Now>({ busy: "", failed: "" });
  const pending = (name: string) => stateFor(name, now, outcome).status === "pending";
  const saved = (name: string) => ["done", "done-unaudited"].includes(stateFor(name, now, outcome).status);
  const failure = (name: string) => {
    const r = stateFor(name, now, outcome);
    return r.status === "error" ? r.message : "";
  };

  function save(e: SubmitEvent, name: string) {
    e.preventDefault();
    return run(now, name, form, { feature: name, state: choice[name] ?? "" });
  }
</script>

<h1 tabindex="-1">Features</h1>

{#if loadError}
  <p role="alert">Couldn't load features. <Link href="/admin/features">Retry</Link></p>
{:else if features.length === 0}
  <p>Nothing declared yet. Add features in <code>src/app/features.ts</code>.</p>
{:else}
  <p class="hint">Each feature is saved on its own. A kill switch beats every user's setting.</p>
  {#each features as f (f.name)}
    <section aria-labelledby={`${f.name}-title`}>
      <form method="post" action="/admin/features?save" onsubmit={(e) => save(e, f.name)}>
        <input type="hidden" name="feature" value={f.name} />
        <fieldset>
          <legend id={`${f.name}-title`}>{f.name}</legend>
          {#each OPTIONS as o (o.value)}
            <label class="radio">
              <input id={`${f.name}-${o.value}`} type="radio" name="state" value={o.value} bind:group={choice[f.name]} aria-describedby={`${f.name}-${o.value}-hint`} />
              {o.label}
              <span id={`${f.name}-${o.value}-hint`} class="hint">{o.hint}</span>
            </label>
          {/each}
        </fieldset>
        <p><button type="submit" aria-label={`Save ${f.name}`} disabled={pending(f.name)}>{pending(f.name) ? "Saving…" : "Save"}</button></p>
        {#if saved(f.name)}<p role="status">{SAVED}</p>{/if}
        {#if failure(f.name)}<p role="alert">{failure(f.name)}</p>{/if}
      </form>
    </section>
  {/each}
{/if}
