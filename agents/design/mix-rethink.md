# Mix – rethink (#435)

2026-11-29. Design only. Drawings: `agents/design/mix.html` (views `#compare #a #b #c #empty #phone`, `?mono` without D4
colour). Second round, the face: `agents/design/mix-face.html` (views `#fader #panner #strip #tray #narrow #map`, `?night`,
`?mono`, `?plain`; decisions M13–M15 and the last section). Ticket draft: `agents/design/mix-ticket-draft.md`. Tilman's brief: *"something simplistic built on what we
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

**Where spatial sits.** Spatial is per source, in front of the bus: a placed source with a spatial route gets its own
renderer (the spatial taps in `engine/src/audio/sound.ts`, #424–#427), which places it from the target's and the
listener's poses and connects into whatever the source is wired to. So the chain is source (with the instrument's own
`pan` in its voice) → spatial renderer → bus (mute gate → `pan` → fader, `engine/src/audio/bus-channel.ts`) → scene bus
→ Master → limiter → output. A bus receives a finished stereo image. Its `pan` is a StereoPanner on stereo input, which
turns one side down and does not move the sound: it is a balance. Headphones or Speaker is the renderer's
experience-wide output setting and belongs to the Output (#446).

Modular means: a strip is a stack of sections, each reading the same module (name, in, effects, sends, meter and fader,
Mute and Solo, out). The three options in `mix.html` are the same strip with more sections switched on.

## Sister app: SCUTOONS deck

The deck's mixer (`C:/Development/scutoons/deck/editor/src/mixer.rs`, `deck/core/src/meters.rs`, `solo.rs`,
`smooth.rs`; decisions in `scutoons/agents/decisions/deck.md`) is the nearest relative. Not perfect, but the two
should read alike.

- **Adopts:** the meter model (−48 to +3 dB, linear in dB; green below −12, amber to −3, red above; the tap after the
  fader; a peak line that falls back in 0.25 s and a separate *max* readout that stays until cleared and turns red once
  clipped; the limiter's reduction as a bar, full at 12 dB). The solo rule (M11). A glide on gain (the deck's 25 ms;
  OSCT's `smooth` in `engine/src/audio/parameters.ts` plays that part) and mute as a gate. Gain typed in dB, `-inf` for
  silence. The strip's order: name, meter and fader, max, gain, Mute and Solo. The mixer relative to the open level.
- **Adapts:** the deck's strip is a rig track with its own fields; OSCT's is a view of a `bus` module, so nothing is
  stored twice. The deck has no sends or output on the strip yet; OSCT shows *out* in A and sends from B. The deck
  hides a fader whose gain a cable owns (`fixed`); OSCT keeps it and shows who moves it (M12). The deck's pan slider
  becomes *balance* and only arrives in C (M10). The deck's M / S letters become the editor's switch (M4).
- **Avoids:** the deck's open question of when the editor is audible in Edit against Play (armed, monitoring, mixer
  mutes; `deck.md` 2026-11-19, undecided). OSCT has one rule: the preview plays the same graph the reader plays, and
  Mute and Solo are authored values of that graph. No monitoring state that exists only in the editor.
- **Later idea:** one shared constants module for both apps (floor, top, zone edges, fall time, limiter bar, glide), so
  a meter reads the same in either. Not designed here.

## Tokyo and later

**Tokyo (option A):** the Mix as a tray under the Logic canvas; one strip per bus of the open level, the scene's own
bus last, Master at the right; the deck's meter with the falling peak and the clearable *max*; fader with the 0 dB line, shown as driven when a wire
owns its gain; gain typed in dB; Mute, Solo; out; the *3D* marker on a bus
that carries spatial sources; the output mode read-only on Master; + Bus; the empty state; selection shared with Logic; the level tabs; the bus `id`.

**Later, each its own ticket:** in-list and sends on the strip (B). Effects in order with bypass, balance, the duck's
reduction, the limiter's ceiling and reduction on Master (C). Entering the Output (#446). Pre-fader sends. Reordering
strips by hand. Boost above 0 dB.

## Open decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| M1 | Which option | A · B · C | **A** for Tokyo; B is one slice after it, C waits for #446 |
| M2 | Where Mix lives | a tray under the Logic canvas, shown by a *Mix* switch in Logic's head · its own floating panel · a view that replaces the canvas | ~~the tray~~ → **its own panel** (Tilman, 2026-11-29: *"i always considered the mixer its own panel."* / *"not a part of logic panel"*; slice 4): a panel of the workspace with its own level tabs – they move Logic only while it is open, and follow it –, the meter reader's lifetime is the panel's, selection stays shared; Logic's Mix switch and the narrow-Logic takeover are gone. **Colours** (same day): slice 3's six SCUTOONS strip colours were dropped (*"i think this was a misunderstanding. the bus tracks should be the color of their instrument … wont use it at this point"*, *"no specific bus colors unless they are different types of nodes. I want that to be in sync."*) – a strip has its card's colour, from the same function |
| M3 | D4 colour | meter zones green / amber / red, the strip head tinted like its Logic card, the selection ring in the canvas's accent · monochrome with only clip in `--danger` | **zones and the card's tint** (D4 as recommended in the concept); the ring could stay monochrome if that is too much |
| M4 | Mute and Solo | the editor's switch (DESIGN §9) · lettered M / S buttons as mixers have | **Decided: lettered M / S buttons** (Tilman, 2026-11-29: *"S and M (solo and mute as small buttons not the slider checkbox. more like in every other audio software"*). Built in slice 3 (`components/LetterButton.svelte`, `aria-pressed`, pressed = `--text` ground); the exception is written into DESIGN §9 |
| M5 | Top of the fader | 0 dB (a bus's gain ends at 1 today, no change) · +6 dB (gain to 2, a spec change) | **0 dB** for Tokyo; the limiter stays the only thing above. The meter runs to +3 dB as the deck's, so meter and fader share one scale and the fader simply ends at the 0 dB line |
| M6 | Bus identity | an `id` on the bus module · a separate bus table in `SoundData` | **`id` on the module**: one optional field, no second list to keep in step |
| M7 | Sends (from B) | a link with an amount · an own `sends` field on the bus | **a link**: it is already drawn, connected and deleted on the canvas |
| M8 | What a level's Mix shows | the buses of the open Logic level plus Master · always the whole experience | **the open level**, as the deck's tree-relative mixer: entering a group shows its inner buses (`mix.html#inside`), the levels above are tabs in the Mix's head, Master is on every level |
| M9 | The scene's own bus | a fixed last strip called *Scene* · hidden | **shown**: it is the one that holds while the page is lost, and every scene bus runs into it |
| M10 | Pan and spatial | the bus control as *pan* · as *balance*, locked where the bus carries spatial sources | **balance, not pan** (C; the value stays the bus's `pan`). A *3D* marker on the strip head of a bus with spatial sources (A) and on each such source in the in-list (B), with the hint *Spatial sources are placed by the scene*. A source's own pan stays in the Inspector, never in Mix. Master shows the output mode (Headphones / Speaker) read-only; setting it is #446 |
| M11 | Solo | Reaper's rule as the deck's `solo.rs` · exclusive solo · solo-safe flags | **Reaper's rule**, already in `engine/src/audio/bus-routing.ts`: with no solo every unmuted bus is heard; with solos a bus is heard if it is soloed, feeds a soloed bus, or is fed by one (`heard = !any_solo || own || upstream || downstream`). In OSCT's links: *downstream* follows every audio link out of the bus, its out and its sends, so soloing Sama keeps Space (its send target), the scene's bus and Master; *upstream* follows the links into it, so soloing a bus that others run into (a folder, or a group's own bus) keeps its feeders and the buses inside the group. Siblings that only share a destination are not heard. Several solos add up, Mute still wins, loops are walked once. No solo-safe |
| M12 | A bus whose gain a wire owns | hide the fader (the deck's `fixed`) · keep it read-only · keep it editable and show the live value | **keep it and show both**: the cap is the authored gain, a second cap and bar follow where the wire has it now, with a *now* readout. It is the knob's modulation arc on a fader (`faces/Knob.svelte`), and the duck's reduction comes for free |
| M13 | The fader's shape (Tilman, 2026-11-29: *"like in ableton with a triangle"*) | a · a triangle on a thin track beside the meter · b · a triangle on the meter itself, no track (Ableton's exact form) · c · today's block cap | **a**: a 2px track from the 0 dB line down, an 11 × 12px triangle pointing at the value, the meter beside it on the one dB scale. The track is kept because a bus cannot boost: it shows where the fader ends while the meter runs on to +3, and it carries M12's bar. M12's live value is a second, hollow triangle in the control green. Only the shape changes; value, range, drag, keys, the gain field and *now* stay as slice 2 built them · **Decided: b** (Tilman, 2026-11-29: *"meter option b"*), built in slice 3: the triangle in a gutter right of the bars, the bars and gutter the handle, a 0 dB stop mark across the bars and a hatch above it. After the design review (2026-11-29) a driven gain is the knob's identity in the gutter – a 2px control-green range line (`soundRanges`) and a filled green live marker – not a hollow triangle on the green meter |
| M14 | The balance control (Tilman: *"the panner like in rme total mix"*) | a · a thin horizontal bar with a centre notch and a readout (L20 / `<C>` / R35) · b · a number field alone · c · a knob | **a**, in its own section directly above the meter: the bar fills from the centre to the handle, sideways drag (Shift fine), double click centres, the readout can be typed. The word under it is *balance* (M10); the letters are TotalMix's. On a bus with spatial sources it is dashed, at centre, with the *3D* marker and the hint, and takes no input. It belongs to C, as M10 said; it can be built on its own before the rest of C · **Decided: a** (Tilman, 2026-11-29: *"pan option A"*), built in slice 3 (`panels/mix/StripBalance.svelte`); the bus spec declares `pan` as a control inlet, folded into the unreleased schema 7.0 |
| M15 | A map of the spatial mix (Tilman: *"show a map of where each sound source is sitting in the spatial mix"*) | where: a pane of the Mix tray behind a *Map* switch · a floating panel of its own · only in the Inspector of a Spatial Source. Colour: a number per bus alone (monochrome) · number and one colour per bus (extends D4) | **A pane of the tray**, between the strips and Master, read-only: the listener in the middle facing up, a dot per spatial source at its bearing and ground distance, its Width as the line between its two emitters and as the arc that takes up for the listener, rings for the renderer's distance law, the rest listed as *direct* and *no place right now*. A click selects the Spatial Source; position and Width are edited on the stage and in the Inspector. **Number and colour**: the number on the strip head is the key and works alone (`?mono`); the colour makes six dots readable at a glance but is a new use of colour (RULES #38), so it is Tilman's call. It waits for #458 and a pose read (below) · **Its own ticket: #474** (Tilman wants the map; not part of #435's slices) |

## Second round: the face (M13–M15)

Tilman, 2026-11-29: *"only change i want now is the shape of the volume slider and the stereo panner. the slider should
be like in ableton with a triangle ... the panner like in rme total mix. … i need the face to have all the features we
designed somewhat compressed in a user interface. and for this bus ui. and if possible show a map of where each sound
source is sitting in the spatial mix."* Drawn in `mix-face.html`, day scheme (what is built) with `?night`.

**The compressed strip.** One 6.5rem strip (Master 7rem), 422px high with everything on, a stack of sections of fixed
height so they line up across the tray: head (number, name, *3D*, group ›) · *in* (one line) · *effects* (two rows, the
small switch is bypass) · *sends* (two rows, the line under a row is its amount) · *balance* (M14) · meter and fader
(M13) · *max* · *gain* · one reserved line for *now* with the duck's reduction (Master: the limiter's) · Mute and Solo in
one row · *out*. Master: in, the Limiter, the ceiling as a field and a dashed line, the reduction as a hatched bar and a
number, the output mode, *Output ›* (#446). A *Sections* menu in the Mix head switches in, effects, sends and balance for
all strips; with the four off the strip is what slices 1–2 built, 276px high. In a panel of 32rem or less the routing
sections and balance fold into one line per strip (*2 in · 2 fx · 1 send ›*) that opens that one strip, and the Map is a
second tab.

One thing in it is new and needs a yes: **the switch in a small size** (1.25 × .75rem, same track and knob) for Mute
and Solo side by side and for bypass, an addition to DESIGN §9. Master gets no fader: the build has none and no
decision asks for one.

**What the engine has for the map, and what it lacks.**

| For the map | Has today | Missing |
|---|---|---|
| Which sources are spatial, and their bus | `SceneSound.spatialSources()` (`soundSpatialSources`), `spatialBuses()` in `editor/src/lib/logic/mix.ts` | No host supplies spatial routes on `feature/435-full-mix` (slice 1 stubbed them); the real source is #458's Spatial Source, not merged here. `spatialBuses` gives the buses, not source → bus |
| Poses | Computed per frame in `SceneSound.spatialRoutes().readPoses`: world position and orientation of the source and of `view.camera`; null while the target is not found | They reach the renderer only; no inspection read. In the editor the listener is the stage's orbit camera, not a reader's phone, and no nominal reader position exists |
| Width | #458 only: `spatialAudio.widthMetres` on the Spatial Source (a group inside a sampler); the renderer puts an L and an R emitter at ± half along its local X | Not on this branch. Mono or stereo (`channelCount`) is known only after decoding, inside the tap |
| Distance | #458 only, constants in `engine/src/audio/claw-spatial-audio.ts`: inverse model, `refDistance` 0.25m, rolloff 1 | No distance control exists, nothing is authored, the constants are not exported |
| Output mode | Here: one host-wide `soundOutputMode()`. #458: `mode` per Spatial Source | The two disagree (#446 decides) |
| Level per source | Meters per bus and for the output | None per source: the map shows place, the strips show level |

Without a live pose the map can still draw the draft's positions around the target (entity transforms), without
listener, arcs or distances; that fallback needs no engine work.

### What the build needs to change

**M13 · fader shape** (small, inside the candidate):
- `editor/src/lib/panels/mix/StripFader.svelte`: the markup and styles only. `.cap` becomes an inline SVG triangle,
  `.cap.live` the hollow one, `.rail` a 2px track at the meter's side with a tick at 0 dB; width 1.5rem → 1.375rem
  (coarse: 2.75rem, triangle 16 × 18px); hover and drag states; the focus ring moves to the triangle. No change to the
  pointer or key logic.
- `editor/src/lib/panels/mix/StripMeter.svelte`: bars 4px → 5px (Master 7px), the fader slot directly beside them.
- The fader's `data-help` text ("cap" → "triangle"), and any test or proof script that queries `.cap`.

**M14 · balance bar** (one slice, the first piece of C):
- New `editor/src/lib/panels/mix/StripBalance.svelte`: `role="slider"`, −100 … 100, the fader's drag pattern turned
  sideways, double click and Home centre, typed readout (`L20`, `R35`, `C`); `locked` draws the dashed form.
- `editor/src/lib/panels/mix/MixStrip.svelte`: the section above `StripMeter`; `onvalue` gains the key `"pan"`.
- `editor/src/lib/logic/mix.ts`: `MixStripValues` carries `pan`; `withBusValue` already writes any key. Locked = the
  strip's `spatial` flag.
- `shared/types/sound.ts` (`SOUND_MODULES.bus`): `pan` is not declared there today (its fields are `mute` and `solo`,
  its interface has no `pan`), though the engine reads it (`engine/src/audio/bus-channel.ts`). It needs the same
  declaration `mute` and `solo` got, and with it a schema step after 7.0.

**The compressed strip** (with B and C; the layout part can go first):
- `editor/src/lib/panels/mix/MixStrip.svelte`: Mute and Solo in one row, readouts at 1rem, the reserved *now* line;
  later the *in*, *effects* and *sends* sections as their own components beside `StripMeter`.
- `editor/src/lib/components/Toggle.svelte`: a `small` size; `agents/DESIGN.md` §9 gets the sentence.
- `editor/src/lib/panels/mix/MixTray.svelte`: the *Sections* menu and its per-person setting; the fold in the narrow
  form (the `@container logic (max-width: 32rem)` rule in `editor/src/lib/panels/LogicPanel.svelte`).

**M15 · spatial map** (its own ticket, after #458 is merged into the line #435 is on):
- `engine/src/scene/scene-sound.ts`: an inspection read beside `spatialSources()`, e.g. `spatialPlacements()` → per
  address the source pose, the listener pose (or null), `widthMetres`, the channel count once known, and whether the
  target is found; passed through `SceneInspection` in `engine/src/scene/ar-scene.ts`.
- `engine/src/audio/claw-spatial-audio.ts`: export the distance constants (or a `distanceGain(d)`), so the rings are
  the renderer's and not a copy.
- `editor/src/lib/stage/stage-core.svelte.ts`: `soundSpatialPlacements()` beside `soundSpatialSources()`.
- `editor/src/lib/logic/mix.ts`: `spatialBuses` also returns source → first bus; a pure `mapPlacement(source,
  listener)` → bearing, ground distance, the two emitters' bearings (unit-tested).
- New `editor/src/lib/panels/mix/MixMap.svelte`; `MixTray.svelte` gets the *Map* switch and the pane; the bus number
  (and colour, if taken) on `MixStrip.svelte`'s head; tokens `--bus-1…` in `editor/src/app.css` and the sentence in
  RULES #38 if colour is taken.
- Decide first: one output mode or one per source (#446 against #458), and whether a nominal reader position is wanted
  for a map that does not depend on where the editor's camera happens to be.
