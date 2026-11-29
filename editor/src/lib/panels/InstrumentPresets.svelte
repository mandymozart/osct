<script lang="ts">
  import { errorText } from "#lib/api.js";
  import { addPresetChoice, cachePreset, capturePreset, presetPin } from "#lib/logic/preset-edit.js";
  import { presetLibrary } from "#lib/preset-library.svelte.js";
  import { selectSoundPreset } from "@shared/types/resolve-sound-preset";
  import { instrumentReference } from "@shared/types/sound";
  import type { SoundData } from "@shared/types/sound";
  import { soundPresetKey } from "@shared/types/sound-presets";

  let { experience, at, sound, onchange }: {
    experience: string;
    at: string;
    sound: SoundData;
    onchange: (next: SoundData) => void;
  } = $props();

  const binding = $derived(sound.compounds![at].instrument!);
  const instrument = $derived(instrumentReference(binding));
  const documents = $derived(presetLibrary.documents(experience, instrument));
  const available = $derived(new Map(documents.map(document => [soundPresetKey(document), document])));
  const saved = $derived(new Map((sound.presets ?? []).map(document => [soundPresetKey(document), document])));
  const chosen = $derived(binding.preset ? soundPresetKey(binding.preset) : "");
  const slots = $derived(binding.presetChoices ?? []);
  const canAdd = $derived(!!chosen && available.has(chosen) && !slots.some(pin => pin && soundPresetKey(pin) === chosen));
  let problem = $state("");
  let diagnostics = $state<string[]>([]);
  let name = $state("");
  let naming = $state(false);
  let busy = $state(false);
  let savedName = $state("");

  $effect(() => {
    void presetLibrary.load(experience);
    if (instrument.kind === "factory") void presetLibrary.load(experience, instrument.bundle);
  });

  function choose(key: string) {
    problem = "";
    try {
      const doc = key ? available.get(key) : undefined;
      if (key && !doc) throw new Error(`This Library preset is missing (${key}).`);
      const draft = doc ? cachePreset(sound, doc) : sound;
      const result = selectSoundPreset(draft, at, doc ? presetPin(doc) : null);
      diagnostics = result.diagnostics;
      onchange(result.sound);
    } catch (error) { problem = errorText(error); }
  }

  function addSlot() {
    problem = "";
    const document = available.get(chosen);
    if (!document) return;
    try { onchange(addPresetChoice(sound, at, document)); }
    catch (error) { problem = errorText(error); }
  }

  async function save() {
    if (busy || !name.trim()) return;
    busy = true;
    problem = "";
    savedName = "";
    try {
      const document = await presetLibrary.save(experience, binding.revision, capturePreset(sound, at, name));
      savedName = document.definition.name;
      name = "";
      naming = false;
    } catch (error) { problem = errorText(error); }
    finally { busy = false; }
  }
</script>

<div class="preset-fields">
  <label>
    Preset
    <select class="field" value={chosen} onchange={event => {
      const input = event.currentTarget;
      choose(input.value);
      if (problem) input.value = chosen;
    }}>
      <option value="">Own values</option>
      {#each documents as doc (soundPresetKey(doc))}
        <option value={soundPresetKey(doc)}>{doc.definition.name}{doc.ref.kind === "factory" ? " · Factory" : ""}</option>
      {/each}
      {#if chosen && !available.has(chosen)}
        <option value={chosen} disabled>{saved.get(chosen)?.definition.name ?? chosen} · pinned version</option>
      {/if}
    </select>
  </label>
  {#if naming}
    <form onsubmit={event => { event.preventDefault(); void save(); }}>
      <input class="field" aria-label="Preset name" maxlength="100" placeholder="Preset name" bind:value={name} />
      <button class="pill" type="submit" disabled={busy || !name.trim()}>Save preset</button>
      <button class="pill" type="button" disabled={busy} onclick={() => naming = false}>Cancel</button>
    </form>
  {:else}
    <div class="preset-actions">
      <button type="button" class="pill" onclick={() => { naming = true; savedName = ""; }}>Save as preset</button>
      {#if canAdd}<button type="button" class="pill" onclick={addSlot}>Add to control slots</button>{/if}
    </div>
  {/if}
  {#if slots.length}
    <details>
      <summary>@preset control slots</summary>
      <ol start="0">
        <li>Own values</li>
        {#each slots as pin}
          {@const key = pin && soundPresetKey(pin)}
          <li>{key ? (available.get(key) ?? saved.get(key))?.definition.name ?? key : "Unavailable"}</li>
        {/each}
      </ol>
    </details>
  {/if}
  {#if savedName}<p class="small muted" role="status">Saved {savedName} in the Library.</p>{/if}
  {#if problem || presetLibrary.problem(experience, instrument)}<p class="small danger" role="alert">{problem || presetLibrary.problem(experience, instrument)}</p>{/if}
  {#if diagnostics.length}
    <ul class="small muted" aria-label="Preset compatibility">{#each diagnostics as diagnostic}<li>{diagnostic}</li>{/each}</ul>
  {/if}
</div>

<style>
  .preset-fields { display: grid; gap: .4rem; padding: .5rem; }
  label, form, .preset-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .35rem; }
  .field { flex: 1; min-width: 7rem; }
  p, ul, ol { margin: 0; }
  ol, ul { padding-left: 1.4rem; }
</style>
