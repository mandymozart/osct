<script lang="ts">
  /**
   * A small lettered toggle button as audio software has them – the Mix's M and S (#435 slice 3; Tilman, 2026-11-29:
   * *"solo and mute as small buttons not the slider checkbox. more like in every other audio software"*). The one
   * exception to DESIGN §9's switch, for the mixer only: a `<button aria-pressed>`; pressed fills with `--text` and the
   * letter turns `--surface` (it inverts with the scheme, like the switch's track). `name` is its word in the Info view
   * (*Mute*, *Solo*), `label` names it for assistive technology (*Sama Mute*).
   */
  let { letter, name, label, pressed, help, disabled = false, onchange }: {
    letter: string;
    name: string;
    label: string;
    pressed: boolean;
    help?: string;
    disabled?: boolean;
    onchange: (pressed: boolean) => void;
  } = $props();
</script>

<button type="button" class="letter" aria-pressed={pressed} aria-label={label} title={name} data-help-name={name} data-help={help}
  {disabled} onclick={e => { e.stopPropagation(); onchange(!pressed); }}>{letter}</button>

<style>
  .letter { flex: 1; min-width: 1.5rem; height: 1.25rem; padding: 0; display: inline-flex; align-items: center; justify-content: center;
    font: 600 .6875rem/1 var(--font); color: var(--muted); background: var(--control-background); border: 1px solid var(--line); cursor: pointer; }
  @media (hover: hover) { .letter:not(:disabled):hover { color: var(--text); border-color: var(--muted); } }
  .letter[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  .letter:focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }
  .letter:disabled { opacity: .45; cursor: not-allowed; }
  @media (pointer: coarse) { .letter { height: 2.75rem; min-width: 2.75rem; } }
</style>
