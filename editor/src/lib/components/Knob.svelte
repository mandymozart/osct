<script lang="ts">
  let { label, value, min, max, step = .01, onchange }: {
    label: string; value: number; min: number; max: number; step?: number; onchange: (value: number) => void;
  } = $props();
  const angle = $derived(-135 + 270 * Math.max(0, Math.min(1, (value-min)/(max-min || 1))));
  let hand: { id: number; x: number; y: number; value: number } | undefined;
  function move(e: PointerEvent) {
    if (hand?.id !== e.pointerId) return;
    const travel = (e.clientX-hand.x + hand.y-e.clientY) / (e.shiftKey ? 1000 : 150);
    onchange(Math.min(max, Math.max(min, Math.round((hand.value+travel*(max-min))/step)*step)));
  }
</script>
<span class="knob nodrag" style:--angle={angle + "deg"} title={label + " · " + Number(value.toFixed(3))}>
  <input type="range" aria-label={label} {min} {max} {step} {value}
    oninput={e => onchange(e.currentTarget.valueAsNumber)}
    onpointerdown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); hand={id:e.pointerId,x:e.clientX,y:e.clientY,value}; }}
    onpointermove={move} onpointerup={() => hand=undefined} onlostpointercapture={() => hand=undefined} />
</span>
<style>
  .knob { position: relative; display: inline-block; width: 1.05rem; height: 1.05rem; border-radius: 50%; border: 1px solid var(--muted); background: var(--control-background); vertical-align: middle; }
  .knob::after { content: ""; position: absolute; top: 9%; left: calc(50% - 1px); height: 41%; width: 2px; background: currentColor; transform-origin: bottom; transform: rotate(var(--angle)); pointer-events: none; }
  .knob:focus-within { outline: 2px solid currentColor; }
  input { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; opacity: 0; margin: 0; touch-action: none; cursor: ns-resize; }
</style>
