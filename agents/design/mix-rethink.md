# Mix – rethink (#435)

2026-11-29. Design only. Drawings: `agents/design/mix.html` (views `#compare #a #b #c #empty #phone`, `?mono` without D4
colour). Ticket draft: `agents/design/mix-ticket-draft.md`. Tilman's brief: *"something simplistic built on what we
already got but modular enough to last"*.

## What Mix is for

An author balances what a reader hears: how loud the instruments, the video's voice and the room are against each
other, what is silent, and whether the sum clips. That is one question per bus (how loud, is it heard, where does it
go) and one for the whole (what leaves the phone). Building sound stays in Logic. Mix is where you listen and set
levels.

The old ticket asked for a second editor: sources, effects in order, bypass, sends, duck, patches, group navigation,
all editable from the strip. None of that is needed to balance a book, and all of it already has a home in Logic and
the Inspector.

## What already exists

| Piece | Where | What Mix takes from it |
|---|---|---|
| The `bus` module: `in`, `gain`, `hold`, `resume`, `out` | `shared/types/sound.ts` (`SOUND_MODULES.bus`) | the strip's subject; the fader is `gain` |
| Bus pan, mute, solo read from the module's `values` | `engine/src/audio/bus-channel.ts`, `engine/src/audio/sound.ts` (`tune`) | Mute and Solo need no new field |
| Solo rule, one eligibility result | `engine/src/audio/bus-routing.ts` (`resolveBusEligibility`), `SoundInstance.busEligible` | which strips dim |
| Bus and output peaks, current and held, reset | `engine/src/audio/peak-meter.ts`, `SoundInstance.observeBusPeaks` / `observeOutputPeaks` | the meters |
| Master: one gain and limiter per context, ceiling | `engine/src/audio/master-output.ts`, `SOUND_MODULES.master` | the Master strip |
| Stable bus address, sends | `SoundOptions.busIdentities`, `busSends` in `engine/src/audio/sound.ts` | wired by fixtures only today |
| The graph, its links and groups | `SoundData` (`modules`, `links`, `compounds`) | routes, sends, effects are links and groups |
| Logic's level, selection, add, connect, delete | `editor/src/lib/panels/LogicPanel.svelte`, `editor/src/lib/logic/sound.ts` (`connectSound`, `deleteSoundSelection`), `editor/src/lib/logic/navigation.ts`, `selection.selectSound` | Mix has no state of its own |
| The Inspector of a sound module | `editor/src/lib/panels/SoundModuleFields.svelte`, `EntityPanel.svelte` | a selected strip is already inspectable |
| Controls | `editor/src/lib/components/ScrubNumber.svelte`, `Toggle.svelte`, `faces/Knob.svelte`, `faces/FaceControl.svelte` (the `level` display) | gain readout, Mute / Solo, send knobs |
| Live values | `stage.soundValue` (`editor/src/lib/stage/stage-core.svelte.ts`), `soundReadings` in `editor/src/lib/logic/live.ts` | the duck's reduction = live gain against authored gain |

## The smallest model that lasts

No mixer document. Four sentences:

1. **A bus is a `bus` module** in a level's sound graph. Gain, pan, mute and solo are its `values`.
2. **A strip is a view of that module.** Selecting a strip is selecting its card. Mix keeps no order, names or state of
   its own; strips follow the canvas's left-to-right order.
3. **Out and sends are links** from the bus's `out`: the one plain link is its route (to another bus, the scene's bus
   or Master), a link with an amount (`depth`) is a send.
4. **A bus with effects is a group** (`SoundCompound`): the effect modules in front of the bus, entered like any group.

One field is new: a stable `id` on the bus module, written once when the bus is made. The module key stays its name, so
a rename changes the key and keeps the address. The host fills `busIdentities` from it and derives `busSends` from the
links; a draft without ids behaves as today (the engine falls back to the key). This is the "persisted routes" gap
named in `agents/373-mix-playback-integration.md` and needs the schema reservation with #387.

Modular means: a strip is a stack of sections, each reading the same module (name, in, effects, sends, meter and fader,
Mute and Solo, out). The three options in `mix.html` are the same strip with more sections switched on.

## Tokyo and later

**Tokyo (option A):** the Mix as a tray under the Logic canvas; one strip per bus of the open level, the scene's own
bus last, Master at the right; meter with held peak and reset; fader with the 0 dB mark; Mute, Solo; out; + Bus; the
empty state; selection shared with Logic; the bus `id`.

**Later, each its own ticket:** in-list and sends on the strip (B). Effects in order with bypass, pan, the duck's
reduction, the limiter's ceiling and reduction on Master (C). Entering the Output (#446). Pre-fader sends. Reordering
strips by hand. Boost above 0 dB.

## Open decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| M1 | Which option | A · B · C | **A** for Tokyo; B is one slice after it, C waits for #446 |
| M2 | Where Mix lives | a tray under the Logic canvas, shown by a *Mix* switch in Logic's head · its own floating panel · a view that replaces the canvas | **the tray**: one panel, one level, one selection, one live graph; on a phone it takes the sheet |
| M3 | D4 colour | meter zones green / amber / red, the strip head tinted like its Logic card, the selection ring in the canvas's accent · monochrome with only clip in `--danger` | **zones and the card's tint** (D4 as recommended in the concept); the ring could stay monochrome if that is too much |
| M4 | Mute and Solo | the editor's switch (DESIGN §9) · lettered M / S buttons as mixers have | **switches**: no exception to §9, and the words fit |
| M5 | Top of the fader | 0 dB (a bus's gain ends at 1 today, no change) · +6 dB (gain to 2, a spec change) | **0 dB** for Tokyo; the limiter stays the only thing above |
| M6 | Bus identity | an `id` on the bus module · a separate bus table in `SoundData` | **`id` on the module**: one optional field, no second list to keep in step |
| M7 | Sends (from B) | a link with an amount · an own `sends` field on the bus | **a link**: it is already drawn, connected and deleted on the canvas |
| M8 | What a level's Mix shows | the buses of the open Logic level plus Master · always the whole experience | **the open level**: it is what the canvas shows; Master is always there |
| M9 | The scene's own bus | a fixed last strip called *Scene* · hidden | **shown**: it is the one that holds while the page is lost, and every scene bus runs into it |
