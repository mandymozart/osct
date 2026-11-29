<script lang="ts">
  import { onMount } from "svelte";
  import { errorText } from "#lib/api.js";

  let { title, initialName = "", outputs, controls, onsave, onclose }: {
    title: string;
    initialName?: string;
    outputs?: string[];
    controls: { id: string; label?: string }[];
    onsave: (name: string, output: string, labels: Record<string, string>) => Promise<void>;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let name = $state("");
  let output = $state("");
  let chosen = $state<Record<string, boolean>>({});
  let labels = $state<Record<string, string>>({});
  let busy = $state(false);
  let problem = $state("");
  onMount(() => {
    name = initialName;
    output = outputs?.length === 1 ? outputs[0] : "";
    labels = Object.fromEntries(controls.map(({ id, label }) => [id, label ?? id]));
    chosen = Object.fromEntries(controls.map(({ id }) => [id, true]));
    dialog.showModal();
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    problem = "";
    try {
      await onsave(name, output, Object.fromEntries(controls.filter(({ id }) => chosen[id]).map(({ id }) => [id, labels[id]])));
      onclose();
    } catch (error) {
      problem = errorText(error);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-label={title} oncancel={event => { event.preventDefault(); if (!busy) onclose(); }}>
  <form onsubmit={save}>
    <h2>{title}</h2>
    <label>Instrument name <input type="text" bind:value={name} maxlength="100" required disabled={busy} /></label>
    {#if outputs}
      <label>Public audio output
        <select bind:value={output} required disabled={busy || !outputs.length}>
          <option value="">Choose an output</option>
          {#each outputs as id (id)}<option value={id}>{id}</option>{/each}
        </select>
      </label>
      {#if !outputs.length}<p role="alert" class="danger">Expose an audio outlet on the group first.</p>{/if}
    {/if}
    {#if controls.length}
      <fieldset disabled={busy}>
        <legend>{outputs ? "Exposed controls" : "Control labels"}</legend>
        {#each controls as { id } (id)}
          <div class="control">
            {#if outputs}<input type="checkbox" aria-label={`Expose ${id}`} bind:checked={chosen[id]} />{/if}
            <label><span>{id}</span><input type="text" aria-label={`Label for ${id}`} bind:value={labels[id]} required disabled={!chosen[id]} maxlength="100" /></label>
          </div>
        {/each}
      </fieldset>
    {/if}
    {#if problem}<p class="danger" role="alert">{problem}</p>{/if}
    <footer><button class="pill" type="button" onclick={onclose} disabled={busy}>Cancel</button>
      <button class="pill primary" type="submit" disabled={busy || outputs?.length === 0}>{busy ? "Saving…" : "Save instrument"}</button></footer>
  </form>
</dialog>

<style>
  dialog { width: min(28rem, 94vw); max-height: 90dvh; overflow: auto; padding: 1.25rem; border: 1px solid var(--line); background: var(--surface); color: var(--text); }
  dialog::backdrop { background: rgb(0 0 0 / 60%); }
  form, fieldset, label { display: grid; gap: .5rem; }
  form { gap: .875rem; }
  fieldset { margin: 0; padding: .5rem; border: 1px solid var(--line); }
  .control { display: flex; align-items: center; gap: .5rem; }
  .control label { flex: 1; grid-template-columns: minmax(4em, 1fr) 2fr; align-items: center; }
  input, select { min-width: 0; }
  h2, p { margin: 0; }
  h2 { font-size: 1rem; }
  footer { display: flex; justify-content: end; gap: .5rem; }
</style>
