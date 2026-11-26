Status 2026-11-25, round 2: concept for epic #373. No code changed. Read from OSCT at 9fb8e4ae (6.23.0), samarecordings'
`theme/sama/assets/js/motion.js` + `sound-panel.js`, and SCUTOONS (main 99ca65565): `agents/research/redesign/NETWORK.md`,
`lap2/SPORES-VIEW.md`, `research/audio-nodes-foundation.md`, `decisions/{creator,deck,law}.md`, `deck/kit/src/base/signal.rs`,
`deck/engine/src/route.rs`. Round 2 replaces round 1's own slot / patch / bus model with SCUTOONS' spores (§0). §12 holds the
decisions for Tilman. Drafts: `agents/design/sound-design.html` (round 4: #module, #inside – day scheme).

# Sound design – one sound network, woven like SCUTOONS' spores

The asks (Tilman, 2026-11-25, in order):
*"apply the sound design engine i made for samarecordings into our osct editor"* · *"we do have sounds, but i want a more modular
approach"* · *"events get triggered … hooks or direct events send to a sound module or slot … a base sound engine and … plugins
for special synths. same as our other plugins"* · *"some stuff is part of the 2d app … on the experience level and then we got in
place on targets"* · *"we go for stereo. but spatialisation basics are needed"* · *(ambisonics?)* · *"3D/HRTF is maybe better for our
purpose"* · *"overlaps … with our audio engine for video playbacks and voice overs … a common solution that will help performance and
audio mixing"* · *"presets … to the library as well as samples … convert samples from wav to mp3 into our quality resolutions"* ·
*"a master sound panel where we can mix and apply perhaps some effect … patchable … audio bed effects like in radio"* · **round 2:**
*"in scutoons i use the same wiring spores for audio as for other logic and events. since we are kind of developing along side each
other. i would like to stick to one dogma … checkout how scutoons is doing it now in the new spores wiring audio any signal view.
across a network of things"*.

## 0 · In short

1. **One dogma with SCUTOONS: audio is not a system of its own – it is spores and threads in the one network.** In SCUTOONS a node
   is a *spore*, connecting is *weaving*, a cable is a *thread*; one signal table (`deck/kit/src/base/signal.rs`) types every port:
   event, control, clock, **audio**, picture, address, vote, scene, far, job, asset – each with its shape and colour. Audio threads
   (cyan squares) run on the same canvas as event threads (white triangles) and control threads (green dots). OSCT's Logic canvas
   already draws the `audio` signal (`editor/src/lib/logic/signals.ts`, taken from the same table, RULES #38's exception).
2. **So round 1's special concepts dissolve into spores:**
   | Round 1 (own concepts) | Round 2 (the network) |
   |---|---|
   | a *slot* that listens / is played | a source spore with a **⚡ inlet** (the one inlet of everything that can be woken, SPORES-VIEW.md) – an event thread or a rule wakes it. ("Slot" is SCUTOONS' word for an *asset holder*, so OSCT does not use it for sounds.) |
   | a *preset* (synth + FX chain + LFO, values included) | split in two, as SCUTOONS: an **instrument** = the woven group of spores with exposed knobs (`node`, `link`, `out`, `expose`); a **preset** = a saved set of values for one instrument's knobs – an instrument has many presets (Tilman: *"an instrument can have presets"*). Both Library documents |
   | *buses*, *inserts*, *master* | `bus` and effect spores threaded in order; the master is a `bus` before `out`, with a `limiter` |
   | a *duck patch* | a **`follower`** spore (audio in → control `level` out, attack / release / threshold) threaded into a **`vca`**'s control in – the radio bed is woven, not a special type |
   | a *send patch* | a `bus` with a send to another `bus` (the deck's `bus`: sends from `pre` / `out`) |
   | *space* (stereo / 3D) | a **`pan`** spore (the deck's: equal power, VBAP, DBAP – OSCT adds `hrtf`), fed with the target's pose |
   | `registerSynth` + `registerSoundEffect` | **one plugin kind for audio spore types** – plugins define spore types (SCUTOONS 2026-11-21), ports from the spec (OSCT L-T6) |
   | the Sound panel's mixer | the **Mix view**: a view over the `bus` spores (Ableton-like strips, 0 dB and the last peak, Reaper's solo rule – SCUTOONS 2026-11-09, #683) – not a second truth |
3. **Spore names and knobs follow the deck's factory set** (`audio-nodes-foundation.md` §2.3: `osc`, `noise`, `env`, `vca`, `filter`,
   `delay`, `reverb`, `convolver`, `mixer`, `bus`, `pan`, `follower` …), so a sound woven in OSCT reads the same in a deck rig and can
   move there later. samarecordings' synths (FM, pluck, grain, wind) are plugin spores.
4. **Not across the network (yet):** OSCT's sound stays inside the experience and the reader's own audio context. No SCUTOONS relay,
   no events or controls to or from shows (Tilman, 2026-11-25: *"across the network. we dont do that yet. do not use the scutoons relay
   for osct. this is future music."*). The dogma is shared, not the runtime.
5. **The engine:** Web Audio nodes in OSCT's engine now (light; HRTF `PannerNode` and video routing are native there), behind the same
   spore contract, so the deck's wasm engine could replace it later (D1).

## 1 · What exists

### OSCT
| Piece | Where | What it does |
|---|---|---|
| UI / AR feedback | `client/src/services/FeedbackService.ts` | events `tick tap found unlock`; four WAV files; vibration; cooldown (found 4 s per target); settings *Sound* / *Vibration* |
| Media sound | `engine/src/scene/media.ts` | videos (narration inside them, #257) play through the element's own output; muted / silenced / tap to restore |
| Audio assets | `ASSET_TYPES`, `MEDIA_LEVELS.audio = [64, 128, 192]` kbps (#331) | no entity plays one yet |
| Logic | `shared/types/behaviour.ts`, `logic.ts`, `editor/src/lib/logic/` (xyflow canvas, ports from specs, `listens`, signal colours incl. `audio`) | rules listen to events, run actions; the canvas is OSCT's view of the XR scope of the network |
| Plugins | `register{Component,Layer,Pass,NodeType,Material,Texture,Appearance,CardLook}` – name, SPEC, factory | the pattern a new spore type follows |
| Videos | loaded with `crossOrigin = "anonymous"` (`scene/textures.ts`, `scene/assets.ts`) | so `createMediaElementSource` can take their sound into Web Audio |

### SCUTOONS (the dogma)
| Piece | Where | What it says |
|---|---|---|
| The spore network | `redesign/NETWORK.md`, `decisions/creator.md` 2026-11-21 | spores, weaving, threads; ports (data) and pores (organic matter); one network of scopes (story · XR · show · rig · deck scene); documents are the truth, the graph a projection, an edge knows its `home`, edits are ops |
| The inlet | `lap2/SPORES-VIEW.md` | everything that can be woken has one ⚡ inlet; several listeners per event; a thread or the inlet's picker writes the same line |
| Signals | `deck/kit/src/base/signal.rs` | 11 kinds with shape and colour; `audio` = square, cyan; they keep their colour under palette D |
| Audio spores | `research/audio-nodes-foundation.md` | factory modules `osc noise env vca filter delay reverb convolver mixer arp transpose stepseq drumseq follower`; routing `bus` (sum, fader, mute / solo, sends pre / out, folder buses), `pan` (equal power, VBAP, DBAP), `downmix`, `out`, `feedback`; the core keeps clock, buses / sends / solo, the limiter, the analysis |
| Instruments, rigs | `lap2/MODULES-RIGS.md`, `INSTRUMENTS.md` | an instrument = a wired group (`node`, `link`, one `out`, `expose` knobs with ranges); a rig = tracks (instrument + mixer strip) |
| The mixer | `decisions/deck.md` 2026-11-09 | relative to the level of the tree (a tab per level), compact like Ableton's strip, 0 dB and the last peak; the mixer keeps its colours (strips, meters – RULES H11) |
| Sound design workspace | `lap3/NOTES.md` 20 | the creator's own Sound design workspace and mixer are legacy – "done in the deck"; assignment in layers (a module's params → what it exposes → events across the universe → hardware) |

### samarecordings (what we bring)
Synths `noise sine fm pluck grain wind sample`, the chain drive → filter (+ envelope) → ping-pong delay → reverb, one LFO with routes,
tuned defaults; the lifecycle (no context while sound is off, suspend after the tail, cached reverb impulses, samples on the first
gesture, skipped when late); the panel's ideas (events list, signal-flow order, A/B, meter); WAV/AIFF/FLAC → MP3 in the browser.

## 2 · The sound network

```
 ⚡ targetFound (P.12) ─event─▶ [sample "found"] ─audio─▶ [filter] ─audio─▶ [bus Sounds] ─┐
 ⚡ ui.tap ─────────event─▶ [osc "blip"] ─audio─▶ [env/vca] ─▶ [bus UI] ─────────────────┤
 [video P.12, voice] ─audio─▶ [bus Voice] ─┬───────────────────────────────────────────┤
                                           └─audio─▶ [follower] ─control─▶ [vca] (Bed) ─┤
 [video P.14] ─audio─▶ [pan hrtf ◀─pose P.14] ─▶ [vca] ─▶ [bus Bed] ─────────────────────┤
                                                                                        ▼
                                             [bus Master] ─▶ [limiter] ─▶ [out]
```

- **Spores** are the boxes, **threads** the lines, typed by the one signal table. An audio thread joins only audio ports; a control
  thread may drive any number knob (sama's LFO routes become control threads from an `lfo` spore).
- **Waking**: a source spore's ⚡ inlet takes event threads (any event of the bus: `targetFound`, a node's `found`, `ui.*`, a named
  event, another spore's `fire`) – several per inlet, several listeners per event. A rule's action `{ sound: "<spore>" }` and plugin
  code (`api.sound.play(id)`) wake it directly; both are the same line written from the other side (the inlet's line).
- **Continuous** sources (a loop, a hum while found) have `play` and `stop` inlets; *while found* = `found → play`, `lost → stop`.
- **Groups**: a woven group with exposed knobs and one out is an **instrument** (§6); on the canvas it folds into one spore, which
  plays one of the instrument's **presets** (a knob set) or its own values.

## 3 · The audio spore set (names and knobs as the deck's)

| Spore | Ports in → out | Knobs | Built in OSCT as |
|---|---|---|---|
| `sample` | ⚡ play / stop → audio | asset (an audio asset, its level), start, length, attack, release, semi, loop | `AudioBufferSourceNode` |
| `osc` | ⚡, pitch (control) → audio | wave (sine / tri / saw / pulse / noise), semi, fine, length + env | `OscillatorNode` / noise buffer |
| `env` | ⚡ gate → control, audio | a d s r, curve | param automation |
| `vca` | audio, cv (control) → audio | gain (dB), cv amount | `GainNode` |
| `filter` | audio, cutoff (control) → audio | mode, cutoff, res, drive | `BiquadFilter` + `WaveShaper` |
| `delay` | audio → audio | time, feedback, damp, mix, spread (ping-pong) | `DelayNode` pair |
| `reverb` | audio → audio | size, decay, damp, predelay, width, mix | `ConvolverNode` with a generated impulse (cached) |
| `convolver` | audio, asset `ir` → audio | ir, gain, predelay, mix, length | `ConvolverNode` |
| `eq`, `compressor`, `limiter`, `gate` | audio → audio (compressor: + sidechain audio in) | as their kind | `BiquadFilter`s, `DynamicsCompressorNode` |
| `lfo` | → control | shape, rate, fade, retrigger, amount | an `OscillatorNode` into gains / a timer for discrete knobs |
| `follower` | audio → control `level`, event `gate` | attack, release, threshold (dB) | a small `AudioWorklet` (or the media's play state – D9) |
| `bus` | audio (many) → audio, send | volume, mute, solo, pan, sends (pre / post) | `GainNode`s |
| `pan` | audio, pose (control) → audio | mode `stereo` (equal power) · `hrtf` · on decks `vbap` / `dbap`; distance, rolloff, muffle, cone | `StereoPannerNode` / `PannerNode` |
| `video` | – → audio | (the video node's own) | `createMediaElementSource` |
| `haptic` | ⚡ → | pattern | `navigator.vibrate` |
| `out` | audio → | – | the context's destination |

Missing in the deck's set and needed here: `sample` as a plain spore, `eq`, `compressor`, `gate`, `video`, `haptic`, `pan` mode `hrtf`
– proposed to SCUTOONS' set too (one table, D3).

## 4 · Two homes, and the space (Tilman: experience for the 2D app, targets in place)

- **Experience** (`experience.sound`): the 2D app's sounds (`ui.*` events), session-wide ambience, the buses, the master. Lives across
  scene switches.
- **Target** (`target.sound`): sounds in place – woven like the experience's, their `pan` fed by the target's pose. A target's spores
  thread into the experience's buses (the Mix is one, the experience's). A target's own find sound replaces the experience's when its
  spore says `replaces: "found"` (D7).
- **Space** (the `pan` spore): **stereo** is the base – pan from the target's left / right in camera space, volume by distance
  (inverse, `distance` = full within, `rolloff`), `muffle` a low-pass closing with distance, smoothed ~50 ms. **3D** = mode `hrtf`:
  the listener is the camera (its pose each AR frame), the spore a `PannerNode` at the target's anchor; HRTF when the reader turns on
  *Headphones (3D sound)*, equal power otherwise (same positions, stereo on the speaker). Ambisonics later, for AmbiX recordings.
- A lost target fades its spores out over their release; the listener updates only while a 3D spore sounds.

## 5 · One mixer for everything that sounds (video, voice, sounds)

Today videos and narration (in the video, #257) play through the element's own output and the UI sounds through `FeedbackService`'s
own `AudioContext`: two worlds, no ducking, no space for a video, two contexts on iOS. In the network:
- **One `AudioContext`** (the engine's), one unlock gesture, one `suspend()` when nothing sounds.
- **A video is a source spore**: its node's sound goes through `createMediaElementSource` (videos already load with
  `crossOrigin = "anonymous"`), into a `pan` at its target and a `bus` (`media` by default, `voice` for a voice – D8). `media.ts` stays
  the one place for play / muted / silenced.
- **The radio bed** is a weave: `bus Voice → follower → vca` on the Bed / Sounds buses. `follower` by **level** (a worklet: the bed
  rises in the pauses) or by **play state** (the engine knows when a video plays: no analysis, the cheap default – D9).
- **Master**: `bus Master → limiter → out`; several videos and a jingle never clip.
- iOS risks to test: a routed media element follows the context's state (resume on the first tap, after background); a routed element
  can never be unrouted (the engine routes on creation, the source goes with the element).

## 6 · Library: instruments and samples

- **Instruments are Library documents** (a new kind `instrument`, beside `shader`, `subtitles`, `hdri` in `ASSET_KINDS`): a woven
  group – `node`, `link`, one `out`, `expose` (named knobs with ranges) – the SCUTOONS Instrument's shape, as JSON. *Save as
  instrument* folds a woven group into one.
- **Presets are Library documents too** (kind `preset`): `{ instrument, values }` – a named set of values for one instrument's exposed
  knobs, as SCUTOONS' rig presets (`rig-preset:<id>`, a policy's `@preset`). An instrument has many presets; a placed instrument plays
  one preset or its own values (*Save as preset* stores them); a control thread or a rule may switch the preset (`@preset`). A preset of
  an instrument that changed keeps the values of the knobs that still exist and reports the rest.
- The content build bundles the used instruments and presets into the configuration (no extra files for the reader, content schema
  MINOR). samarecordings brings **one instrument** (its synth → filter → delay → reverb chain with an LFO, exposing sama's knobs) and
  its sounds **as presets of it** (Hiss, Thud, Breeze, Swell, Chime, Rise, Fall, Tick).
- **Samples are `audio` assets with levels**: WAV / AIFF / FLAC → the browser encodes **MP3 at 64 / 128 / 192 kbps** (lamejs, loaded
  only then; 44.1 kHz; mono stays mono), uploads them as the asset's `levels` (#331's decision: light media's levels are made in the
  browser), keeps the original as the source (not published, D11). Cap 60 s. A `sample` spore's start / length plays from the level;
  cutting it into its own file is the release step's (#304).

## 7 · Plugins: spore types

One plugin kind for every audio spore type – a synth, an effect, an analyser – as plugins define spore types in SCUTOONS:
```ts
api.registerAudioSpore("fm", {
  label: "FM bell",
  ports: { in: { play: "event", pitch: "control" }, out: { out: "audio" } },   // the signal table's kinds
  params: { pitch: { kind: "number", min: 40, max: 8000, log: true, default: 880 }, ratio: { … }, index: { … } },
}, ({ params, audio, inputs, outputs }) => ({ start?(at), stop?(at), dispose?() }));
```
- Ports and params come from the spec (OSCT L-T6: ports from the specs); the canvas, the inspector rows and the guard read it.
- The plugin gets the `AudioContext`, its own inputs and outputs – never the master or another spore; disposed when the plugin is
  uninstalled (the editor's Run), as feedback buffers are.
- First plugin: **sama synths** – `fm`, `pluck`, `grain`, `wind` – from `motion.js` with its tuned numbers.

## 8 · The engine (`engine/src/audio/`, three-free)

- The **projector** turns the content's weave (`experience.sound`, `target.sound`, instruments) into a Web Audio graph; edits are ops
  on the documents (as the Logic canvas's `apply.ts`), never on the graph.
- Built-in spores (§3), the plugin registry (§7), the context lifecycle (sama's rules: none while sound is off; suspend after the
  last tail; samples only for spores that can sound; touch devices skip hover-like events), the listener from the AR frame.
- `FeedbackService` keeps the settings, the unlock and the click listener; its `play(event)` becomes `emit("ui.<event>")`; vibration is
  the `haptic` spore, so a moment is one weave.
- No sound data → the default weave: `ui.tick / ui.tap / targetFound / targetUnlocked` → four `sample` spores of today's WAV files (+
  `haptic`) → `bus UI` / `bus Sounds` → master; a book without sound data sounds as today.
- Later option (D1): the deck's engine as wasm in an `AudioWorklet` behind the same contract – one engine across products.

## 9 · Editor

- **The weave is drawn on the Logic canvas** – OSCT's view of its scope of the network (NETWORK.md Q1: OSCT keeps "Logic"; whether it
  becomes "Spores" in OSCT is D2). Audio spores beside the rules, threads in their signal's colour; the add menu filtered by the dragged
  signal; a group folds into an instrument.
- **The Mix view**: a view over the `bus` spores – one strip per bus (sources, its effect spores in order, sends, fader, meter, duck
  meter, M / S, output), master at the right; compact like Ableton's strip, 0 dB and the last peak, Reaper's solo rule, as SCUTOONS'
  mixer. Its strips and meters keep their colours as SCUTOONS' (RULES H11) – an exception to OSCT's RULES #38 (D4).
- **The inspector** of a spore or instrument: its knobs from the spec in signal-flow order, sections with toggles, ▶ / A/B / *Undo
  edits*; a `sample`'s waveform with start / length.
- **The target's Sound section** lists the target's spores and their `pan` (mode, distance, rolloff, muffle, cone) – a short cut into
  the same weave.
- Autosave (RULES #37), help in the Info view, monochrome except signals and (D4) the mixer.
- API `PUT …/sound` for the experience's and a target's weave; MCP `get_sound` / `put_sound`.

## 9b · Knobs, and one modulator assigned to many knobs (round 3)

Tilman, 2026-11-25: *"for sound design knobs are better than these sliders"* · *"in sama recordings i made heavy use of assigning lfos
to parameters"* · *"one lfo can feed into n many parameters, that is something new compared to there. so there needs to be a assign
for that."* Reference: a made-up complex sound in samarecordings' panel – a sample, one LFO assigned to six knobs (drive, cutoff,
reso, delay mix, pitch, pan) with depth, phase and offset each; the knobs show the swept range as an arc and a live dot.

**Knobs.** Sound spores' numbers are **knobs**, not scrub numbers or sliders: a ring of 270° open at the bottom, filled clockwise to the
value, the value inside, the label under it – the deck kit's knob (`deck/kit/src/editor/controls.rs` `knob`), sama's knob. Drag
vertically (Shift fine), double-click resets, a click on the value types it; the wheel nudges. Pages of at most eight knobs per
section (SCUTOONS' Analog Four logic, `decisions/deck.md` 2026-11-17). This is an exception to RULES #32 ("numbers as
`<scrub-number>`") for sound – D13.

**The assign** – what neither SCUTOONS' deck (an LFO there sits on its source's page with one destination) nor a plain thread gives:
- **Any control source can modulate many knobs**: an `lfo`, an `env`, a `follower`, later a variable. Its **routes** live on the
  modulator (its document is the home): `routes: [{ to: "<spore>.<knob>", depth: -1…1, phase: 0…1, offset: -1…1 }]`, plus the
  modulator's own `amount` scaling all of them (sama's model, `lfo.routes {t, d, o, c}`).
- **Assign mode**: the modulator's **◎ Assign** button (sama's *Map*). While it is on, every knob it may reach – on the canvas's
  spores and in the inspector – shows a dashed ring; a click on a knob adds a route, **dragging that knob's outer ring sets the depth**
  (both directions, as Bitwig's modulators); Esc or the button again ends it. A knob already routed shows its route's ring; Alt+click
  removes it.
- **On the knob**: one thin outer arc per route – the swept range – and a dot where the modulation has the knob right now (while it
  sounds); the knob's own value stays the filled ring.
- **In the Logic view** the routes are **not one thread per knob**: from the modulator's control out runs **one thread per target spore**
  with a count (*3 knobs*); the spore's assigned knobs carry the route's marks. Expanding the spore shows its knobs; hovering a thread
  lights the knobs it reaches. A plain control thread (one out → one knob port) still exists for wiring a value once; the assign is
  modulation (depth, phase, offset), the thread is a connection.
- **The modulator's card** lists its routes as rows – target, depth knob, phase, offset, ✕ – sama's route rows.
- **Route marks**: sama gives each route its own colour (in the order made). In OSCT's monochrome editor: the control signal's colour
  for every route, told apart by a number (1…n) on the row and on the knob's arc – or sama's colours as a modulation exception (D14).
- Offered to SCUTOONS as the modulation layer of the shared dogma (the "assignment" they are drafting, lap 3 note 20).

## 9c · Modules: a face and an inside (round 4 – the abstraction layer)

Tilman, 2026-11-25, with a sketch (a porcelain claw = a sampler module, a cross = an LFO module): *"so we are still using the inspector
parameters as views and having the internals living inside the logic nodes/spores. i am thinking about an abstraction layer concept
here. so like in scutoons i have a module internal layer"* – the claw *"defines three inlets, which translate to pitch, start, and length
of the sample"* (a b c, orange), two triggers *"i can manually push to reverse the sample and to trigger it"* (green 1 2); the cross has
*"4 knobs … 1 amplitude, 2 phase 3 range offset 4 is the lfo frequency"* (purple); *"i can have many of those lfo modules and connect
them to the same module the claw via those orange outlets and inlets"*. *"so i got a view layer in this example 3d and i got a logic
layer to do the wiring in scutoons … but we got them separated in osct. we got the wiring in the logic view and the ui in the inspector."*

**A module** is a spore with an inside. Two layers:
- **The face** – what it shows the outside, and the only thing the outside can reach:
  - **inlets** (control or audio in: the claw's *a pitch*, *b start*, *c length*),
  - **triggers** (event inlets that can also be pushed by hand: *reverse*, *trigger*),
  - **knobs** (its exposed parameters with ranges and units: the cross's *amplitude*, *phase*, *offset*, *frequency*),
  - **outlets** (the cross's *mod* out, the claw's *audio* out).
  The face is made inside: exposing an inner port or knob adds it to the face, with a name and a range (SCUTOONS' `expose`).
- **The inside** – the woven spores that do the work (the claw: `sample` + `env` + `filter`; the cross: an `lfo` and a `vca` scaling it).
  Entered with a double-click or ↘; the Logic view's levels and breadcrumb (OSCT already has them: `navigation.ts`) step in and out.
  Inside, the face shows as the level's edge: its inlets and triggers on the left, its outlets on the right.

**Where the face is drawn** (the "view layer"):
- **On the canvas** the module is one card: its inlets, triggers and outlets as ports, and up to eight knobs small on its face.
- **In the inspector**, selected, the module's face is the **full control surface**: the trigger buttons (pushable), the knobs (large),
  every inlet with **what feeds it** (each incoming thread with its own depth knob), the preset picker, *Enter* ↘. So the inspector is a
  *view of the face*, the Logic view the *wiring of faces*, and the inside the *wiring of the internals* – one model, three views.
- **Later, a 3D face**: in SCUTOONS a module's face can be a model (the claw); in OSCT that would be a target's entity whose parts are
  bound to the face's knobs and triggers (tap the green 1 on the page to reverse). Not in this epic; the face model leaves room for it.

**Many modulators into one inlet**: three cross modules can thread into the claw's *a pitch*; an inlet **sums** what arrives, each
thread with its depth (on the inlet, in the inspector). Tilman: *"assign is right, it is basically pulling an expose outlet to an inlet"* – the round-3 assign seen from the module side: ◎ Assign on a modulator's
outlet, then a click on an inlet (or a knob – exposing it as an inlet on the way) makes the thread. Inside a module, the assign works on
the inner spores' knobs as in round 3.

**The master output** is a module too – **Output**, always at the experience's top level, right edge: its face has an **inlet per bus**
(*Sounds*, *UI*, *Voice*, *Bed* …, plus *direct*), the knobs *master* and *ceiling* (the limiter), an L/R meter, the *Headphones* state;
its inside is the mix (buses, the follower → vca bed, master, limiter, the device's out). A module's audio outlet threads to one of its
inlets; the Mix view (§9) is the Output's inside drawn as strips.

**Presets** belong to a module (round 2's correction: *"an instrument can have presets"*): a preset is a set of values for its face's
knobs; inlets, triggers and threads are not part of a preset.

## 9d · One module, many faces, many places (round 5)

Tilman, 2026-11-25, after comparing Max and TouchDesigner: *"all comparisons have a logic layer of nodes which can in itself be a
tree of nodes ever going deeper. and a presentation layer the face. so our concept just gets to the point that a module can have
more than one face and more than one place for our scutoons and osct concept. one in the spore view logic view itself and one in 3d,
and one in the inspector."*

- **The inside** is a tree: a module's inside holds spores and modules, which hold more (as Max's subpatchers and TouchDesigner's
  components nest). Entering steps one level down.
- **The face is one model** (its inlets, triggers, knobs, outlets – what the inside exposes) **with several renderings, in several
  places**:
  1. **the card** in the Logic / Spores view – ports and a few knobs, live (TouchDesigner's tile);
  2. **the inspector** – the full control surface (Max's presentation view, TouchDesigner's parameter dialog);
  3. **in place, in 3D** – a model whose parts carry the face: sockets for the inlets, a part that moves with a knob (the claw's jaw
     with *pitch*), a part to tap for a trigger, threads drawn as real cables between the models (SCUTOONS' rigs; OSCT: an entity on a
     target).
  A knob turned in one place moves in all of them; a trigger pushed anywhere flashes everywhere.
- **The 3D face needs a binding**: which part is which port or knob. The two models (Tripo exports: `tripo_part_N`, no names, no rig)
  show the gap – the demo binds the jaw to `tripo_part_2` and places the sockets by the body's bounds; a real face names its parts or
  marks them (a socket empty, a pivot) – the binding is part of the module's face, authored once.
- Round 5b (Tilman: the inlets and outlets where the sketch has them, real sound, the LFO's values turnable): the LFO model stands
  on its head in the file and is turned 180° about z, so its stem with the outlet is on top; its four keys are grouped from the parts
  by quadrant around the hub and turn about their own arm (1 amplitude upper right, 2 phase lower right, 3 offset lower left,
  4 frequency upper left, 270° over the knob's range) – dragging a key is turning its knob; its two red lenses are triggers
  (1 retrigger, 2 hold). The claw's sockets sit as sketched: a pitch on the body's right side, b start on the small nozzle lower right,
  c length in the big ring at the bottom, trigger 1 reverse on the red emblem, trigger 2 on the jaw (its own part). The sound is a
  sampler playing a generated stand-in buffer with the face's values (pitch = rate, start = offset, length, reverse = the reversed
  buffer, the LFO bending a sounding note), through a limiter; it starts with the first click (browser rule).
- Round 5c (Tilman: *"fix the center of rotation for each knob … a circle around it showing the value"*, *"now draw the inside as
  osct logic"*): each key turns about the line from the hub's centre through its collar (the white collar sits on the arm's axis), from
  its modelled pose; a 270° ring around each arm shows the value (grey track, green value, a white dot) – the 2D knob's arc in 3D. The
  inside is drawn as OSCT Logic: the face as the level's white edges, spores `sample` (⇱ play 2, reverse 1, semi a, start b, length c),
  `env`, `filter`, `vca`, threads in the signal colours.
- Round 5d (*"they are still eiern … the 3d cross also has to be in the center … make this glow a little and have a rail"*, *"the more
  the value the more is light of the arch"*): a key's axis is the principal axis of its own vertices through their centroid (the
  collar line missed the key's real axis), so it turns in place; the ring sits on that axis around the arm – a dark metal rail with the
  value as a glowing arc whose glow grows with the value, and a bead at the value. `?focus&v=a,p,o,f` looks closely at Cross 1.
- Round 6 – wiring in 3D (*"now lets simulate the wiring. so i can drag a wire in the 3d scene"*): one list of links
  (`{ from, to, depth }`) drives every face – the 3D cables, the Logic threads, the inspector's inlets (each feed with its depth knob
  and ×) and the modulation (an inlet sums its feeds). Pull a cable from a cross's outlet onto a socket (it snaps within reach, the
  sockets breathe while a cable is in the hand); grab a plug (a socket wins over a cable passing by) to move it; *"drag and release not
  over an inlet cuts the connection"*. The LFO's outlet is the small tube the blue hose leads into (parts 9 / 24); the free cylinder in
  front of it (29, 13, 26, 15) is a generator artefact and hidden (*"that artefact in fact is a generator error"*). The HUD is reduced
  to a word per port and, beside each arc, its name and value (*"remove the numbers only show the value … and the name"*). Sound: the
  button starts it while it is not running (it switched it off before); checked running with voices on a trigger – not heard here.
- Round 7 – a patchable little rig (Tilman: pan inlet, a free LFO, phase invert, a second claw, wire both into the master; glass
  hoses with bubbles as the SCUTOONS deck; move and rotate the models; keep it in local storage; an LFO inlet so two LFOs can be wired
  into each other; ports hidden behind the model and dimmed once used; the jaw about its hinge). The demo is now a general model:
  modules (lfo, sampler, output) with ports, one list of links (control: an LFO's mod onto a sampler's a–d or another LFO's rate `f`;
  audio: a sampler's out onto the Output's in 1–3) – every face draws from it; a claw sounds only through a cable to the Output. Each
  LFO integrates its own phase, so a rate bent by another LFO glides (±2 octaves at full depth). Pitch and pan sit on the body's two
  side ports, found from its outermost vertices. Hoses: an additive fresnel tube with bands flowing to the target, bubbles inside
  (60 % of the radius, a bright rim and a highlight, spawned while something flows) – the deck's look (`space.wgsl` fs_tube /
  fs_ghost). Move / Rotate attach three's TransformControls to a model (its ports ride along). State in `localStorage`
  (`osct-claw-demo-v2`; Reset forgets it). Needs `three/jsm/controls/TransformControls.js` beside the page as well.
- Round 7b (*"das obere teil der claw am start und end modulation inlet koppeln. start an x achse rotation und end auf y achse … die
  achse sitzt dort wo es rot ist … so riggen, dass der arm sich mit jaw im verhaeltnis zum arm bewegt. es sollte eiern"*): the arm – the
  hook, its bolts and the jaw – hangs on a pivot in the neck joint (part 3); the start modulation turns it about the claw's x axis, the
  length modulation about its y axis (3 rad per unit of modulation); the jaw rides on the arm and keeps its own swing.
- Round 7c (Tilman's last fixes): the claw's motion follows the value it plays – knob plus modulation (*"sonst ändert sich nix wenn ich
  am wert drehe"*): the jaw with the pitch, the arm about x with the start and about y with the length; a model is selected by a click
  and gets the gizmo then (Move / Rotate, W / E), Esc or a click into the room deselects, its body can also be dragged (Alt turns it);
  the claw's audio out is the small port low on its back; the middle mouse button pans, the wheel zooms to the pointer. Tilman: *"ja das
  ist gut als proof of concept! davon können wir jetzt alle weiteren sachen auch scutoons und osct entwickeln."*
- Round 7d (*"auto trigger, bitte eine kleine sequencer node bauen, wo ich das tempo einstellen kann"*): the auto trigger is gone; a
  Sequencer module (8 steps of eighth notes, tempo 30–240 bpm, run / stop) sends events down white cables – the third kind beside
  control and audio – onto a claw's trigger inlets (the jaw: trigger, the emblem: reverse). In 3D a slab with eight pads (tap to switch a
  step, the playing one lights), a tempo dial with its arc, a run button. Labels show only for the hovered or selected model.
- Round 7e – auto layout (*"think of a auto alignment depending on what is wired to what … the sequencer and the speaker excluded only our
  claws and crosses · dragging an object temporarily moves them but snaps them back on release. some bouncing is wanted"*): the claws stand in
  a row; a cross sits in an arc beside the claw(s) it feeds (between them when it feeds several); a cross that feeds only another cross
  sits further out behind it; an unwired cross is parked at the back; a few rounds of pushing apart. Each model springs to its place
  (underdamped – a small bounce); pulled away by hand or by the gizmo it follows the hand and bounces back on release; a new cable
  re-arranges. Auto layout off: everything stays where it is and moves freely (saved). Also: three sequencers.
  The turn too (*"auto layout should also consider the best rotation in relation to the current wiring"*): each model takes the yaw (of 36)
  that makes its wired ports' paths to their partners shortest, with a slight wish to face the room; three passes. Each key's arc and value
  light only while the pointer is on that key (or it is turned).
- Round 8 (Tilman): a **master Clock** module (bpm, run, a beat lamp; a red *clock* cable, the signal table's clock) drives
  **euclidean sequencers** – steps 1–16, pulses (hits spread as evenly as possible), rotate, a division (¼, ⅛, 1/16 of the clock's
  sixteenths), run; a sequencer saved with a step list becomes E(hits, 8) and is wired to the clock. The auto layout chooses each
  model's pose about all axes (8 × 8 × 12 orientations) so wired ports sit closest and open towards their partners, lifted onto the
  floor; the crosses start lying (90° x, 90° y). Each key's arc lights only while that key is hovered. A claw's **own sample**: the
  inspector loads a file (decoded in the browser, kept in IndexedDB), shows its waveform with the part being played; *Built-in* goes back.
- Demo: `agents/design/claw-faces/index.html` – the Claw (Croiser Claw Node) and two LFOs (Twin Key Gyro LFO) with one live state:
  the inside drawn blueprint-style, face 1 the Logic cards, face 2 the inspector, face 3 three.js with the models and wires (beads run
  with the LFOs, the jaw follows *pitch*, a click on the claw triggers). To run it: copy the two `.glb` from the SCUTOONS character
  folder (`catpope/modules/…`) as `lfo.glb` and `claw.glb`, and three.js (`client/node_modules/three/build/three.module.js`,
  `three.core.js`, `examples/jsm/{loaders/GLTFLoader.js,utils/BufferGeometryUtils.js,controls/OrbitControls.js}`) into `three/build/`
  and `three/jsm/…` beside it, and serve the folder (`python -m http.server`). The models stay out of git.

## 10 · Across the network – future, not this epic

Tilman, 2026-11-25: *"across the network. we dont do that yet. do not use the scutoons relay for osct. this is future music."* OSCT
uses SCUTOONS' dogma (spores, threads, the signal table, the spore set) but none of its runtime: no relay, no shows, no events or
controls crossing to decks. When it comes, the contract already fits (event and control would cross, never audio).

## 11 · Out of scope

Anything across the network (the SCUTOONS relay, shows, decks); ambisonics; a spore on an entity (a node inside a target's tree); scene-level overrides; the deck's wasm engine in the reader;
hardware assignment (MIDI / DMX).

## 12 · Decisions for Tilman

| # | Question | Options | Recommendation |
|---|---|---|---|
| D1 | The engine | (a) Web Audio nodes in OSCT's engine behind the spore contract; (b) the deck's engine as wasm in an `AudioWorklet` | **(a)** now – HRTF, video routing and size; (b) stays possible because the contract is the deck's |
| D2 | OSCT's words | keep "Logic", "node", "wire" / take "Spores", "spore", "thread", "weaving" | **take SCUTOONS' words** for the audio work and the canvas (one dogma); the tab's name with #334's next step |
| D3 | Signal table and spore set | adopt the deck's; add `sample`, `eq`, `compressor`, `gate`, `video`, `haptic`, `pan hrtf` | **one table, one set** – the additions proposed to SCUTOONS' deck session |
| D4 | Mixer colours | stay monochrome / strips and meters keep their colours (as SCUTOONS' H11) | **as SCUTOONS** – extends RULES #38's exception |
| D5 | The default weave | today's four WAV files as `sample` spores / replaced | **keep** – nothing removed |
| D6 | Reader UI events on the bus | today's 4 + `entryOpen`, `entryClose`, `sceneChange`, `cardFlip` | as listed, with the designers (Phase 8) |
| D7 | A target's own find sound | `replaces: "found"` / only by a rule | **`replaces`** |
| D8 | Which video is a voice | `voice: true` on the video node, on by default with subtitles | **as said** |
| D9 | The follower | by level (worklet) / by play state | **both, play state the default** |
| D10 | 3D | `pan` mode `hrtf` (Headphones setting) / ambisonics | **`hrtf`**; ambisonics later |
| D11 | Samples | MP3 levels in the browser, original kept | **yes** |
| D13 | Knobs for sound spores | knobs (the deck kit's, sama's) / `<scrub-number>` | **knobs** – an exception to RULES #32 for sound |
| D14 | Route marks | the control colour + numbers / sama's colour per route | **control colour + numbers** (monochrome holds); sama's colours if numbers read badly |
| D15 | Module = face + inside | modules with a face (inlets, triggers, knobs, outlets) and an inside; the inspector = the face's control surface | **yes** – one model, three views |
| D16 | A 3D face (a model bound to a module's face, in place) | this epic / later | **later**, own issue – the face model is built for it now (§9d), the demo shows it |
| D12 | Priority | now / after #322 and the logic follow-ups | your call |

## 13 · Plan (the epic's tasks)

| T | Task | Size | Depends on |
|---|---|---|---|
| T1 | Contract: `shared/types/sound.ts` – the weave (spores, threads with signals, instruments' `expose`), `experience.sound` / `target.sound`, the `sound` action, the audio spore specs; schema MINOR | M | D2, D3 |
| T2 | Engine: projector → Web Audio graph, built-in spores (§3), lifecycle, default weave; tests of the pure parts | L | T1 |
| T3 | Plugin kind `registerAudioSpore`, `api.sound.play/stop`, docs/plugins.md | M | T2 |
| T4 | Plugin: sama synths (fm, pluck, grain, wind); sama's chain as an instrument with its sounds as presets | M | T3, T6 |
| T5 | Reader: `FeedbackService` → `ui.*` events and the engine; the `haptic` spore | M | T2, D6 |
| T6 | Library: kinds `instrument` and `preset`, *Save as instrument* / *Save as preset*, switching a preset (`@preset`), the build bundles them | M | T1 |
| T7 | Samples: WAV/AIFF/FLAC → MP3 64/128/192 kbps in the browser, levels, original kept, waveform | M | T6, D11 |
| T8 | Mixer and video: one context, `video` spores, `bus`, `follower`, `limiter`, voice; iPhone + S22 test | M | T2, D8, D9 |
| T9 | Space: `pan` stereo from the target's pose; mode `hrtf` + the Headphones setting; target homes, `replaces` | M | T2, D7, D10 |
| T10 | Editor drafts round 3 (canvas with audio spores, Mix view, inspector, target section) – Tilman's corrections | M | T1 |
| T11 | Editor: audio spores on the Logic canvas, the inspector, the target's Sound section, autosave, API route | L | T2, T10 |
| T14 | Knob control (`Knob.svelte`, built once) and the assign: routes on modulators, Assign mode, route arcs and live dots, bundled threads in the Logic view | M | T10, T11, D13, D14 |
| T15 | Modules: face (inlets, triggers, knobs, outlets, `expose`), inside as a Logic level, inlets summing threads with depth, the inspector as the face's surface, the Output module | L | T11, D15 |
| T12 | Editor: the Mix view over the buses | M | T8, T11, D4 |
| T13 | MCP `get_sound` / `put_sound`, `docs/sound.md`; the table's additions and the assign proposed to SCUTOONS | S | T11, D3 |

Order: T1 → T2 → (T3, T5, T6, T8, T9, T10 in parallel where files allow) → T4, T7, T11 → T12 → T13. T1 + T2 + T5 ship alone: the reader
sounds as today, from the default weave.

## 14 · The laps (round 9, 2026-11-26 – how the epic is built)

Tilman, after the sandbox demo: *"the sandbox work was perfect"* · *"draw up the engine based on the osct logic. we worry about
scutoons later. most of it is very similar"* · *"the requirement to fulfil this epic's first lap is we can test it in the morning on
a local instance. i dont want to fuck up the staging server if things go bad"* · *"keep the demo as source of reference"*.
The build is handed to Codex, ticket by ticket. Screens: `agents/design/sound-lap1.html` (A the engine on OSCT Logic, B the
Logic view with the ducking weave, C the proof scene and the morning test).

**The sandbox demo stays the reference** for behaviour and look (`agents/design/claw-faces/index.html`, its `HANDOFF.md`): the
three signal kinds, inlets that sum `base + Σ depth × value`, the sampler's envelope, the one-bus-per-inlet mixing, the
faces. It is not replaced and not ported file by file.

### Lap 1 – the engine on OSCT Logic, proven locally (now)

The sound network becomes a part of OSCT Logic, not a system beside it:

*(Superseded in part by §15: a module with a model is a component on its node; the faces, pores and the page bus. The
tickets follow §15.)*

- **Content**: `logic.sound` in the same `logic` the rules live in (`scene.logic`, `experience.logic`):
  `{ modules: { <id>: { type, node?, params? } }, links: [{ from: "<id>.<port>", to: "<id>.<port>", depth? }] }`.
  One optional field: schema MINOR 6.5, older apps skip it. No new rule verb (a new enum value would be a MAJOR): events
  reach the network as links from the event bus, `from: "event:<name>"` (a node's tap: `event:tap@<node id>`); rules reach
  it with the `emit` they already have.
- **Engine**: `engine/src/audio/`, three-free. `applySound(logic.sound, ctx)` is built next to `applyLogic` in
  `ar-scene.ts` and returns `SoundInstance { tick(dt), tune(), dispose() }`, ticked in `view.onFrame`.
  One registry, `registerSoundModule(type, spec, factory)`; the later plugin kind uses the same call.
  Built-in types of lap 1: `lfo`, `sampler`, `video`, `follower`, `vca`, and the implicit `master` (gain → limiter → out)
  that lives on the experience and needs no box in a scene.
  Three signal kinds as in the demo: control (numbers per frame, summed at an inlet, smoothed into AudioParams), audio
  (Web Audio connections), event (the engine's event bus).
  One `AudioContext`, unlocked on the first tap; a video's sound enters through `createMediaElementSource` (the element has
  `crossOrigin` already); the reader's Sounds switch mutes the master. Without a running context the video plays as today.
- **Editor**: sound modules are boxes on the Logic canvas (`NodeRegistry.register`), ports from the module's spec in the
  signal table's colours (audio is in it already), wires write `sound.links`, inspector rows come from the spec.
  Number rows in this lap – knobs and the assign come with the faces in lap 2.
- **The proof scene**: a local experience `sound-lab`, a copy of the demo book's page 5–6 *The switch* (the video with the
  subtitles): two LFOs (the crosses), one claw, the master not in the scene, and **the video's voice ducking the claw
  through wiring** (video → follower → vca gain, depth −0.8).
- **Done when** Tilman can run the morning test of frame C on a local instance. Staging is not touched: Codex works on the
  branch `feature/373-sound-lap1`, nothing is merged into `develop` (a push to `develop` deploys to staging), no deploy,
  no writes through the staging MCP or API.

### Lap 2 – review and refactor: tight coupling, the faces nailed in

Tilman: *"second lap is review and refactor to make the audio engine coupling tight, and really have the faces concept nailed
in"*. A review of lap 1's code against the concept, then: the module contract as the only door into the engine (no audio
code outside `engine/src/audio/`, `FeedbackService`'s second `AudioContext` gone), modules with a **face and an inside**
(§9c, §9d: inlets, triggers, knobs, outlets, `expose`; the inspector as a face; the Logic box as a face; the 3D face in
place with hoses, arcs and moving keys as in the sandbox), the knob control and the assign (§9b). Its tickets are written
after lap 1's review.

### Lap 3 – roll out on staging, replace today's sounds

Tilman: *"lap 3 to roll it out on staging and replace existing sound designs with the engine and add fundamental experience
wide sfx and try to do the landing page scene with sound as a proof there"*. Merge into `develop`; the four WAVs
(tick, tap, found, unlock) become the default weave on the experience (`ui.*` events), experience-wide sound effects,
and the landing page's scene with sound as the proof on staging. Its tickets follow lap 2.

The tasks of §13 map onto the laps: lap 1 = T1 and T2 in their smallest form, the video and follower part of T8, the
canvas part of T11; lap 2 = T14, T15, the rest of T11, T5's engine side; lap 3 = T5, the default weave, then T3, T4,
T6, T7, T9, T12, T13 as their own issues.

## 15 · The model (round 10, 2026-11-26 – settled with Tilman, replaces the flat modules of §14's first draft)

Drafts: `agents/design/sound-words.html` (the words), `sound-port-knob.html` (port and control), `sound-create-face.html`
(a face from a selection), `sound-levels.html` (the event logic on every Logic level), `sound-lap1-editor.html` (in the
editor's shell). They are drawings in the editor's day theme, not running code.

### Words

- **Module**: a unit of sound logic (a sampler, an LFO, a follower …).
- **Interface**: what a module offers – the contract, as in object-oriented programming. A list of **items**; each has a
  name, a signal (`control` · `audio` · `event`), a direction, for a control a range and a default, and how many
  connections it accepts (`accepts: "one" | "many"`, and how several combine: sum for control, mix for audio, any for
  events). An item can be an outlet too (an LFO's out, a stick's x and y).
- **Inside**: what is wired within a module that is made of other modules. Entered as one more Logic level; the Interface
  stands there as two cards at the level's borders.
- **Faces**: three, each showing **its own selection** of the Interface:
  - the **node face** – the module's card in the Logic view,
  - the **Inspector face** – its section in the Inspector (always able to show everything),
  - the **body face** – what is on the 3D model on the stage. A port on the body is a **pore** (SCUTOONS' word).
- **Port and control are two switches** per item and face: a port is where a wire plugs in, a control is where a hand sets
  the value (knob, scrub field, button, display). An item can have either, both or neither on a face.
- A face entry = the item + whether it has a port + a **UI component type** from a fixed set (scrub, pills, toggle, button,
  knob, and displays: wave, scope, level, steps) + a **position rule** (node face: a slot in the card's flow · Inspector:
  section and order · body: an anchor on the model).

### Where a module lives

The model is the node; the logic is a component on it (Tilman: *"if a 3d model is provided it needs … a component attached
that defines the logic"*). A module with a model is a **component on that node** – it moves, copies and is deleted with
it, and it is held with its target. A module without a model (follower, vca, a page's bus) lives on the **scene**; the
**Master** and the experience-wide sounds on the **experience**. Both ways of building a video on paper stay possible
(plugins are flexible); the rule is the convention for sound, not a migration of videos.

### Events on every level

- Experience: the core events (`targetFound`, `targetUnlocked`, `sceneChanged`) wired into samplers are today's UI
  sounds; every page's bus and they end in the Master.
- Scene: a **page bus** carries everything that sounds on the page. **Lost holds it, found resumes it** – the claw's voice
  and the LFOs stop where they are and continue, as the video does (Tilman: *"on lost it should stop and than continue,
  this goes also for the audio"*). A sample cannot be paused in the browser: it is stopped and restarted at its position.
- Target: a node's own events (found, lost, tap) and where its sound leaves the level.
- Module: hold and resume reach what is inside.

### The reader plays

*"in osct everything is playable we define in the reader there is no show"* – the body face is the reader's control
surface: what is on it a reader can press, turn, pull; what is not is reached only in the editor. A reader's changes are
not saved into the content. **A pore wins over the node's tap**, so one model carries several hit zones; a pore's zone
is **the mesh or meshes selected for it** (a radius only where a model is one mesh).

### Making faces, mapping models

- Right-click one or many nodes → **Create face from selection** → node face (the nodes are wrapped into one module whose
  card carries the face), Inspector face, or body face. A per-card change is a **derivative** of the module's default
  face (only the differences are stored), not a clone.
- Right-click an outlet lists every inlet that fits, an inlet every outlet – on a card's pin, on a pore, on an Inspector
  row. A wire is content, not plugin code: any numeric plugin parameter can be fed, as far as the plugin applies changed
  values live.
- **Pores are placed freely** by clicking on a model (*"beautiful … create without blender"*) – the default way to start.
  A model made in Blender can bring them by name (`pore.<signal>.<name>`), and its motion as **one clip per control,
  scrubbed by the value** (`drive.<name>`; a trigger's clip plays once), with custom properties for the gesture (`turn`,
  `slide`, `pull`, `press`, `tilt`), range and `spring`. A **mapping tool** suggests, accepts and corrects; mappings stay
  editable after the Interface exists. A stick with `tilt` is an XY controller: two outlets from one gesture.
  Untested: two clips driving the same part (additive blending).
- **Macros**: one control source wired to many values. A wire carries a depth, optionally a from–to range (the Elektron
  way) and a curve. A module's Interface knob that fans out inside is a macro.

### Storage

The draft is rows in the database; publishing builds the files on the CDN. The Interface, the inside and the body face
are content and reach the reader. The node face and the Inspector face are the editor's and stay in the draft
(`logic.canvas`, where the editor already keeps which hidden ports a card shows).

### What this means for the laps

- **Lap 1** proves the engine and the contract with the smallest faces: built-in module types with a fixed Interface,
  cards with ports and wires, Inspector rows, pores as press zones on the body, the page bus with hold and resume.
- **Lap 2** nails the faces in: node faces with controls (the knob), Create face from selection, entering a module and
  its inside, the derivative per card, the mapping tool and the Blender convention, the other gestures, macros' ranges.
- **Lap 3** as before: staging, today's sounds replaced, experience-wide effects, the landing scene.
