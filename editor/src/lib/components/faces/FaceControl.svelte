<script lang="ts">
  import type { FaceControl, InterfaceItem } from "@shared/types/sound";
  import type { AssetKnobBinding } from "#lib/logic/sound-face.js";
  import { formatDb, gainDb } from "@engine/audio/meters";
  import Knob from "./Knob.svelte";
  import ScrubNumber from "../ScrubNumber.svelte";
  let { kind, label, spec, value, reset = spec.default ?? 0, compact = false, db = false, asset, range, route, read, inherit, change, fire }: {
    kind: FaceControl; label: string; spec: InterfaceItem; value: number;
    /** A bus's gain: the knob reads in dB as the Mix does (0.5 is −6.0 dB, #435) */
    db?: boolean;
    /** The selected Assign route on this knob (#445): its outer ring edits the route's signed depth */
    route?: { depth: number; offset: number; scale: number; edit: (depth: number) => void };
    asset?: AssetKnobBinding; inherit?: () => void; reset?: number; compact?: boolean; range?: [number, number];
    read?: (samples?: Float32Array<ArrayBuffer>) => number | undefined; change: (value: number) => void; fire: () => void;
  } = $props();
  let canvas = $state<HTMLCanvasElement>();
  const min = $derived(spec.min ?? (spec.direction === "out" ? -1 : 0)), max = $derived(spec.max ?? 1);
  const step = $derived(spec.integer ? 1 : Math.min(.01, 10 ** Math.floor(Math.log10((max - min) / 50 || .01))));
  $effect(() => {
    if (!["wave","scope","level","steps"].includes(kind)) return;
    const samples = spec.signal === "audio" ? new Float32Array(256) : undefined;
    const history = new Float32Array(36);
    const timer = window.setInterval(() => {
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const v = read?.(samples) ?? value;
      history.copyWithin(0, 1); history[history.length-1] = Math.max(0, Math.min(1, (v-min)/(max-min || 1)));
      ctx.clearRect(0,0,72,16); ctx.fillStyle = ctx.strokeStyle = getComputedStyle(canvas).color;
      if (kind === "level") ctx.fillRect(0,4,72*Math.min(1,Math.abs(v)),8);
      else {
        ctx.beginPath();
        const trace = samples && (kind === "wave" || kind === "scope") ? samples : history;
        trace.forEach((sample,i) => {
          const y = trace === samples ? 0.5 + sample * 0.5 : sample;
          const x = i * 72 / trace.length;
          if (!i) ctx.moveTo(0,15-14*y);
          else { if (kind === "steps") ctx.lineTo(x,15-14*history[i-1]); ctx.lineTo(x,15-14*y); }
        });
        ctx.stroke();
        if (kind === "wave") {
          ctx.lineTo(72,8); ctx.lineTo(0,8); ctx.closePath();
          ctx.globalAlpha = .25; ctx.fill(); ctx.globalAlpha = 1;
        }
      }
    }, 80);
    return () => clearInterval(timer);
  });
</script>
{#if kind === "knob"}
  <Knob showLabel {asset} {label} {value} {min} {max} {compact} {range} {route} {read} {reset} onreset={spec.defaultFrom ? inherit : undefined} unit={spec.unit} integer={spec.integer}
    {step} format={db ? (v: number) => `${formatDb(gainDb(v))} dB` : undefined} onchange={change}/>
{:else if kind === "button"}
  <button type="button" aria-label={"Fire "+label} onclick={fire}>▶</button>
{:else if kind === "pills"}
  <span class="pills">{#each [min,(min+max)/2,max] as choice}
    <button type="button" aria-label={label+" "+choice} aria-pressed={value===choice} onclick={() => change(choice)}>{Number(choice.toFixed(2))}</button>
  {/each}</span>
{:else if kind === "toggle"}
  <button type="button" aria-label={label} aria-pressed={value > (min+max)/2} onclick={() => change(value > (min+max)/2 ? min : max)}>{value > (min+max)/2 ? max : min}</button>
{:else if kind === "scrub"}
  <span class="scrub-face" class:compact><ScrubNumber precise {label} {value} {min} {max} strict {step} unit={spec.unit} integer={spec.integer}
    onchange={v => { if (v !== value) change(v); }} /></span>
{:else if kind !== "none"}
  <canvas bind:this={canvas} width="72" height="16" aria-label={label}></canvas>
{/if}
<style>
  .scrub-face { display: inline-flex; max-width: 6rem; }
  .scrub-face.compact { max-width: 4rem; --control-height: 1.25rem; }
  button, canvas { font: inherit; max-width: 3.5rem; height: 1rem; vertical-align: middle; }
  .pills { display: inline-flex; }
  .pills button { font-size: .65rem; padding: 0 .1rem; }
  canvas { width: 2.5rem; }
</style>
