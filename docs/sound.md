# Sound networks

Sound modules run with Logic. An **Interface** describes the module's inputs and outputs. Control inputs have a range
and a default, audio inputs mix, and an event input fires when it receives an event. An inlet can accept one connection
or many. A control input adds its incoming signals, with each wire's depth from −1 to 1, to its own value and clamps the
result to its range. A control declared with `modulation: "octaves"` (a positive `min`, e.g. a cutoff in Hz) is moved in
octaves instead by wires without a range: value · 2^(depth · signal · log2(max / min) / 2), so a full-depth bipolar signal
spans its whole range from the geometric middle (#472). The Sama filter's cutoff uses it; at depth .6 an LFO moves a
1500 Hz cutoff between 439 and 5123 Hz, as in the donor. Wires with a range stay in the control's units.

A Library instrument's `triggerTargets` name further event inlets its public trigger fires (Sama: the filter envelope
and the LFO reset). They fire on the same audio frame as the resolved inlet, modulation sources first, then the
placement's modulation is evaluated in that phase, then the other targets and the voice (#472).

A model or video node can carry a `sound` component. Its address is the target id for the root, or the target id followed
by its child path, for example `screen/2.0`. Modules without a model live in `scene.logic.sound.modules` or
`experience.logic.sound.modules`. The same `sound` object stores `links`. A link names a port with `{ at, item }` or an
event source with `{ event, at? }`. Logic rules send named events through their existing `emit` action.

```yaml
logic:
  rules: []
  sound:
    modules:
      voice: { module: follower }
      duck: { module: vca }
    links:
      - from: { at: voice, item: out }
        to: { at: duck, item: gain }
        depth: -0.8
```

| Module | Interface |
| --- | --- |
| LFO | `freq`, `amp`, `phase`, `offset`, `rate`, `fade` (s), event `retrigger` → control `out`. Settings also include `wave` and `invert`. |
| Sampler | `pitch`, `start`, `length`, `pan`, `volume`, `attack`, `release`, events `trigger`, `reverse` and `stop` → audio `out`. The `sample` setting names an audio file; `loop` (a toggle) repeats start … start + length until a stop. Rules and plugins play and stop it by address (below). |
| Oscillator (`osc`) | Events `trigger` and `stop`, `pitch` (Hz), `semi` (st), `fine` (cents), `length`, `attack`, `release` (s) → audio `out`. The `wave` setting: sine, triangle, saw, pulse (50 % square) or noise. |
| Envelope (`env`) | Events `gateOn` and `gateOff`, `attack`, `decay`, `release` (s), `sustain` → control `value` (0 … 1) and audio `signal` (the same trajectory as DC). The `curve` setting: linear or curved. |
| Video | The node's current video → audio `out`. |
| Follower | Audio `in`, `attack`, `release` → control `out` between 0 and 1. |
| VCA | Audio `in`, control `gain` (linear, shown in dB), audio `cv` (one cable), control `amount` → audio `out`. |
| Bus | Audio `in`, control `gain`, events `hold` and `resume` → audio `out`. |
| Master | Audio `in`, control `gain` → limited output. |

A scene has a **page bus** at `page`. It holds when the final tracked target is lost and resumes when a target is found.
A wire into `page.hold` or `page.resume` replaces the corresponding default. A held sample resumes from its saved
playhead and the LFOs continue from their held phase. Each page bus ends at the **Master**, the implicit experience output.
The reader's Sounds switch mutes the graph.

A module's **node face** is its card and ports on the Logic canvas. Its **Inspector face** lists its settings and feeds.
Its **body face** can expose an interface item through a **pore** on a named mesh or at a local point. When both ends
of a link have pores, a hose joins them on stage. Pressing an event pore fires its input and takes precedence over the node's tap.

**Hoses and pulses** (`engine/src/scene/sound-hoses.ts`, `sound-pulses.ts`, #385) draw in the signal colours of the
Logic canvas (night colours of the one table, `engine/src/utils/signal-styles.ts`, re-exported by the editor's
`logic/signals.ts`). A hose is a tube in its source's signal colour; a bubble runs along it while the source's value
flows, and its socket swells when the module it feeds fires. When a module on the stage fires an event (trigger, play,
stop, gate on/off, retrigger), a **pulse** shows for 0.3 s: a ring in the event colour on the pore of the fired item –
or the module's first pore, or its node without one – that grows and fades, and a light that travels along every hose
whose source module fired (an event hose also when the inlet it feeds fires). The pulse follows the graph's onset
readback (`SoundInstance.onset`): a scheduled event pulses at its audio onset, not when it was scheduled, and a rejected
batch (#475) never pulses. Under `prefers-reduced-motion` the ring keeps its size and fades, no light travels and the
hose brightens instead of the socket swelling. Nothing is drawn while nothing fires or while the stage is held (the
editor's held clock); rings and materials are made once per graph, no frame allocates, and the code loads with the
hoses in the sound chunk. Both the reader and the editor's Live stage show them; there is no setting to turn them off.
Reader interactions do not save changes to the draft.

Run the local [sound lab](../fixtures/sound-lab/README.md) to try the video, sampler, modulation, and ducking together.
Select sound cards and choose **Create node face from selection** to make a module. Enter its card to see the members and the two Interface borders. Drag a border wire to change which member supplies an exposed port. Node and Inspector face settings are stored as differences from the module defaults in the Logic canvas.

Use **Assign to controls** on a control source to feed several inputs. Each control wire has its own depth, range and curve.

### Assign routes (#444/#445)
A link made in Assign mode is an **Assign route**: it saves its own ID (`assign`), so a route keeps its identity through
saves, reloads, reordering and compound aliases, and edits address it by that ID. Its contribution is
depth × (the source sampled at the route's `phase`) + `offset`, in the inlet's scale; the inlet adds its routes and wires,
then adds its base and clamps once (`engine/src/audio/control-mapping.ts`). On a control with octave modulation (#472)
depth and offset move it in octaves. `phase` (turns) samples a built-in sine, square or saw LFO ahead – at control rate
(`runtime.shifted`) and at audio rate on its own output of the LFO worklet – so two routes of one LFO can sweep their
knobs out of step; a random LFO, a follower or a plugin's outlet only give their current value, so their routes keep phase
0 (the API and the content build refuse another). A route has no range or curve; an ordinary wire between the same ports
stays a separate link with its own mapping. In Logic, a source's routes into one box are bundled as one thread with a
count ("A → Claw · 3 knobs"); pick it to list its numbered routes, select one by its row (keyboard or touch) to light just
its knob and edit its signed depth (slider or number, through zero), phase and offset, or remove it. On the selected
route's knob its sweep is drawn on the outer ring and dragging that ring edits the route's depth (released: saved;
Escape or a cancelled pointer: discarded); the knob's centre still edits the base. Macro outputs, LFOs and the two axes of a stick can also feed numeric settings on plugin nodes, components, materials and post-processing passes. A pass takes its values through its live update hook. A numeric plugin spec can request a scrub field, slider or knob.

In the body face, choose an Interface item and pick the meshes for its zone. Choose a gesture, bounds, and optionally a spring return or animation clip. Name Blender meshes `pore.<signal>.<name>` and actions `drive.<name>` to get mapping suggestions. Scrubbed clips contribute offsets from their first frame, so two controls can animate the same part.

### Oscillator, envelope and the VCA's control stage (#440)
`osc` and `env` are built in (schema 7.0): every experience can place them from the Logic menu without a plugin, and a
plugin cannot register either name. They replace the pre-cut project providers of `881f22d7` (`fixtures/sound-lab/plugins/osc`
and `env`), which were never published beyond a local proof.

- **Oscillator** – monophonic. Frequency = `pitch` × 2^((`semi` × 100 + `fine`) / 1200). `trigger` starts one phase-zero voice
  at the admitted time (a scheduled trigger on its frame) and retires the previous one with a fixed 2 ms taper; `length`
  runs from the onset to the automatic gate-off; `stop` begins the release at once (a second `stop` during the release does
  nothing). Attack rises linearly to 1, release falls linearly from the instantaneous level; 2 ms is the floor of a zero
  attack or release. Hold retires every voice with the taper, a voice prepared for later never sounds. `pitch` (with octave
  modulation) and `fine` are DC sources wired into every voice's frequency and detune, so an LFO moves them at audio rate.
- **Envelope** – `gateOn` runs attack (to 1) and decay (to `sustain`) from the instantaneous value, `gateOff` the release (to 0)
  from it; a retrigger therefore never jumps. One trajectory on the audio clock drives both outlets: `signal` (a
  ConstantSource's automation, for a VCA's `cv`) and `value` (read at the asking frame – `read`, wires). `curved` is a quadratic
  in 32 native linear segments. Hold freezes the trajectory where it is; resume continues it. Scheduled `gateOn`/`gateOff`
  land on their frame (`Runtime.prepareEvent`, plugin API 4.6).
- **VCA** – programme `in` through the linear base `gain` g. A control stage exists only once a cable reaches `cv`: with
  `amount` a and the cv clamped to 0 … 1, the multiplier is g × ((1 − a) + a × cv). No cable: g. A connected zero:
  g × (1 − a). The cv never mixes into the programme. `gain` and `amount` take audio-rate routes. The knob shows the gain in dB
  (20 log10 g, −∞ at 0); the saved value stays linear, so older patches play as before.
- **LFO** – runs on the audio clock: `fade` (s, 0 = none) ramps the excursion (not the offset) from each start or retrigger,
  `retrigger` resets the phase to the authored `phase` on the admitted frame (a scheduled one on its frame, on the worklet and
  the numeric readout alike). Hold keeps phase and fade progress. A provider that sets `oscillatorOutlet` (the built-in LFO,
  the sound lab's `libraryLfo`) declares this standard oscillator, which the host also renders at audio rate; one with other
  behaviour (Sama LFO) stays on its numeric outlet.

Measured in an OfflineAudioContext (48 kHz, the engine's `applySound`, `%LOCALAPPDATA%/osct-workflow/440/`): osc → VCA →
output with the envelope on `cv` matches the analytical carrier to 2e-5 (linear release) and 5e-5 (curved, its 32-segment
approximation); two instances sum to their solo renders within 6e-8; the LFO on a VCA gain matches its model to 4e-8 with
its retrigger on the exact frame, and an LFO vibrato on `pitch` with a second LFO on `amount` to 3e-5.

## Playing and stopping a sound by address (#438)

A scene or experience rule plays or stops one module by address: `{ "sound": { "play": "experience:bed" } }`,
`{ "sound": { "stop": "scene:posterA/0.2" } }` (content schema 7.0). The address is `scene:` or `experience:` and the
graph key – a placed sampler's key is `<target>/<path>`. (A mounted plugin component's `sound.play` / `.stop` takes the same
path in the engine's tests; the reader does not hand components a sound owner yet.) The action fires the module's declared
transport inlet (`transport: { play,
stop }` on its spec; the built-in and the Library sampler declare `trigger` and `stop`) – never a wire, an animation or the
event bus. An address without a declared inlet, an unknown key or a retired caller is a diagnostic with no dispatch.

**Who may still sound.** `DirectSoundTransport` binds each caller to its scope (a scene rule to its visit, the
experience's rules to the session, a component to its registration and mount). The authority it hands the target graph
re-checks the caller and the exact target graph; the graph adds its own epoch (raised by a hold, a mute and the
disposal) and passes both into the runtime's `fire(item, live)` (plugin API 4.6).

**The sampler's requests.** Every admitted play is its own entry: it keeps the rendition it was admitted with (the
reader's quality policy is asked per play, #437), its start, length, direction and loop. One decode per rendition is
shared by its requests; each queued request starts once when its decode lands, in admission order, and only while its
`live` still holds and no stop or hold came between. A failed decode clears its requests; the next play asks again.
A frame-scheduled trigger (#450's `prepareTrigger`) stays frame-exact: it plays the selected rendition when that is
decoded, else the one in hand while the selected one decodes; with none decoded the occurrence takes ordinary delivery.

**Stop.** `stop` raises the sampler's generation: queued plays never start, a voice before its onset never sounds, a
sounding one-shot ends with #450's 3 ms end-gain de-click, a held voice is dropped (a resume never revives it); a repeated
stop is harmless and the next play starts fresh. **Loop.** With `loop` on, a trigger plays start … start + length over
and over (the sampler's `length`, up to the buffer's end) until a stop, which ends it with a linear fade over `release`;
a sampler holds one loop at a time (a new loop retires the old one with the de-click), and a hold keeps its place inside
the loop for the resume.

Measured in an OfflineAudioContext (48 kHz, the engine's `applySound`, `%LOCALAPPDATA%/osct-workflow/438/`): a direct
play at frame 4864 matches the analytical voice (attack × ramp × the centred panner's √½) to 1.1e-6 until the stop at
19200, the de-click to 9e-8, silent from 19344 on, and a repeated stop + hold/resume revives nothing; a 0.1 s loop wraps
six times with a period error of 0 and releases to silence at 36192 (2.7e-8); prepared onsets land on frames 7301, 21011
and 40007 exactly (the frame before 0), a second prepared onset cancelled before it never sounds, a newly selected but
undecoded rendition keeps the onset exact with the one in hand (2e-6) and the next onset plays the new one.

**A placed instrument by address (#475).** A placement of a Library instrument (a compound with an `instrument`
binding and a public `trigger`) declares its own play inlet: `play scene:<placement>` fires its public trigger – the
voice with the definition's trigger targets, as a wire into it does (#472). It declares no stop; `stop` on it is the
usual "no declared stop inlet" diagnostic. A compound without an instrument binding still needs a declared transport.

## One trigger to several placements (#475)

One trigger that reaches two or more recipients able to prepare is **one occurrence, all of them or none**. A
recipient is a wire into a placement's public inlet or a module's event inlet (each with its own #472 fan-out); the
scene's and the experience's graph share the owner's one transport (`engine/src/audio/transport.ts`).

**Ingress.** A predictable event (a plugin's `ctx.schedule`) is one occurrence already: one ordinal, one frame. An
immediate emission on the event bus (a tap, a find, a rule's or plugin's emit, the Logic panel's *Fire*) goes through the
owner's ingress for that event (`SceneSound.ingressFor`): it resolves the wires the emission reaches, and when two or
more of them can prepare it allocates one ordinal and one frame (`ingressFrame`: the guard plus at least 20 ms for the
prepare pass) and enqueues them as one batch – `recipients` fixes the set, `quiet` keeps the event from reaching its
other listeners a second time. Same-frame triggers are separate occurrences with their own ordinals (an ordinal is never
reused). A single recipient keeps its immediate fire, so a sampler's queued play across a decode (#438) is unchanged; a
rule's `sound` action, a component's `sound.play` and the Inspector's *Fire* address exactly one endpoint and keep the
direct path.

**The frozen batch.** The recipients are fixed when the occurrence is enqueued. Within the prepare horizon (300 ms) every
recipient prepares in **one synchronous pass** (`prepareBatch`): each prepare schedules its voice and automation for the
frame and starts nothing before it. A recipient that declines rolls the whole pass back – every handle of the occurrence
is cancelled before its onset – and the next refill tries again; a recipient that throws, leaves (its graph disposed on
a scene switch, an unsubscribe) or goes stale inside the guard (a hold or a tune that re-prepares it) rejects the batch.
At the deadline – the frame minus the guard – a batch that is not complete is terminal: `declined` or `missed`, no
recipient sounds and none takes a late ordinary delivery. The transport reports the reason (`rejected`; the reader's
console says which).

**Cancel and reschedule by occurrence.** `cancel(ordinal, frame)` cancels every handle of that occurrence at the frame
and leaves other occurrences, already rendered audio and other voices and tails alone; past the onset it stops only that
occurrence's voices. A cancel that comes inside the guard of a decided batch cannot take the onset back on only one
recipient, so every recipient starts and stops together at the first frame past the guard. `rebase` (a tempo edit)
re-prepares the whole batch while it is still before its guard. `retire` and the owner's disposal take every handle back.

### Why the scheduled start is the acceptance decision (no AudioWorklet gate)

The amendment asked for one audio-thread decision per render frame, an AudioWorklet command if needed. The evidence says
the existing scheduled start already is that decision, provided the decision is made outside the race window:

1. **One node is frame-exact.** `AudioScheduledSourceNode.start(when)` and AudioParam automation take effect at `when`
   inside the render quantum that contains it (Web Audio 1.0: `start()`, and "Rendering an Audio Graph" – the control
   message queue is swapped atomically and processed at the start of every render quantum, before it is rendered). A
   message that arrives before the quantum containing frame *t* is rendered starts its node exactly at *t*.
2. **The race is only the render-ahead.** Two `start(t)` calls are not one transaction: the render thread may take one
   quantum's messages between them. That can only matter when the quantum containing *t* is being rendered meanwhile,
   i.e. when the render cursor is within its render-ahead of *t*. JS reads `currentTime` up to one callback buffer
   (≈ `baseLatency`) behind the render thread.
3. **So the decision keeps a guard.** `guard` = two render quanta + `ceil(baseLatency × sampleRate)` (256 frames in an
   OfflineAudioContext). Every prepare and every rollback of a batch is issued in one task while the cursor is at least
   the guard before *t*. The pass is timed with the wall clock as well (Firefox keeps `currentTime` for the whole task):
   a pass that ends past the deadline is a `stall` and is rolled back – its cancels still land before *t*.
4. **Then all-or-none holds per node.** Accepted: every node has `start(t)` before the quantum containing *t*, so every
   one starts at *t* (1). Rejected: every node's `stop(≤ t)` lands before that quantum, so none starts. No cross-node
   transaction is needed because no node can be inside its onset quantum while the batch is undecided.

The residual is owner retirement inside the guard (a graph disposed or held within ≈ 5–20 ms of a batched onset): the
cancel is issued at once but may land one render-ahead late, so a sibling can be heard for at most that long. An
AudioWorklet gate would close that window, but it needs every voice routed through a per-batch gate (a plugin API change
for every module that prepares, and an audio-thread hop per trigger); it is not built.

**Measured** (`fixtures/sound-lab/batch/capture-batch.mjs`, 48 kHz OfflineAudioContext in headless Edge, `applySound`,
the prepared Master limiter and this transport; A hard left, B hard right, first non-zero frame per channel,
`%LOCALAPPDATA%/osct-workflow/475/pcm/`): a beat for frame 12037 sounds on both at 12038 (the sine's first non-zero
sample) and ends on both at 19236; B declining until after the deadline leaves both silent (`declined`); cancelling
occurrence 1 after both prepared, with occurrence 2 queued, silences 12037 on both and plays 24061 on both at 24062;
two same-frame occurrences, one cancelled, play once on both at 12038; a batch enqueued 133 frames before its onset
(inside the 256-frame guard) is `missed` – silent on both – and the next plays at 24062; a pass stalled 40 ms is
`stall` – silent on both; a cancel 133 frames before the onset plays both from 12038 and stops both after 12159; B's
graph disposed after the prepare (`stale`) silences A too, and A alone plays the next beat at 36012.

## What loads when (#477)

The engine's audio code is split so a reader that needs no sound downloads none of it:

| Piece | Where | Loads |
| --- | --- | --- |
| `audio/context.ts` (the shared `AudioContext`, `acquireAudio`, sample cache, UI cues) | the reader's first code | always – FeedbackService resumes the context on the first tap anywhere (the cold unlock, inside the gesture); it plays the UI cues itself only for content without sound (#428: with sound they are sources of the experience graph) |
| `scene/scene-sound.ts` + `audio/*` (graph builder, built-in modules, transport, master limiter and modulation worklets, spatial renderer) | chunk `scene-sound` | reader: only when `contentHasSound(config)` (`content/has-sound.ts`) finds a sound graph with a module (experience or scene `logic.sound`), a node's `sound` component (a Spatial insert too, #478) – requested in the first idle moment after the configuration loaded (`prefetchSceneSound`, at most 1.5 s), so it is there long before the scanner and the first sound; the scene waits for it if it is not. Editor and Claw proof: imported eagerly |
| `audio/plugin-sound-registry.ts` | with the plugin loader | always: a plugin registers its sound modules at once; a graph that places them is built once the chunk is there. A plugin that only declares `soundModules` does not load the engine |
| the worklets (`modulation.worklet`, the limiter's source) | added on the scene's audio unlock | only by a lease that carries the engine (`acquireAudio(soundGraphEngine)`); the UI cues' lease only resumes |

Haptics (#443): an experience graph whose only modules are `haptic` placements wired from unqualified `ui.*` cues does not
load the engine – FeedbackService reads those routes from the document (`authoredHaptic`) and vibrates with Sounds off and
without the chunk. A haptic reached by anything else (a sampler's event, an LFO, a qualified cue) or placed in a scene
graph needs the running graph and loads it; its vibration reaches FeedbackService through the haptic sink.

Without the engine `ArScene` runs a `SilentSceneSound` (`scene/scene-sound-api.ts`): nothing listens or sounds, no feedback
owner is bound (the UI cues play their defaults), and `inspect()` offers no sound handles. Frame-exact scheduling (#450) is
untouched: the engine is the same code, only loaded later.

Per-module chunks: not split. The whole engine chunk is 71.1 kB raw / 23.9 kB gzip; the largest built-in module is the
sampler at 4.2 kB minified (the oscillator 2.9, the module table 3.5, the envelope 1.7). The threshold for a module of its
own is 10 kB gzip – a module's share below it costs less than its own request, and a graph's modules have to be there
synchronously when it is built (the frame-exact start), so a split would also mean awaiting each placed type first.

## Feedback cues and a target's own find cue

The reader's feedback cues – `tick` (scene switcher), `tap` (a button or link), `found` (a known target found again) and
`unlock` (a target's first discovery) – are admitted once by the reader's feedback service: its four-second `found`
cooldown per target, the haptic (played at once, whatever sounds) and the Sounds switch. Their sound then takes one branch,
chosen once per admitted occurrence (#439):

1. **A target's own find cue.** A node's `sound` component with `replaces: "found"` (Inspector: *find cue – replaces the
   find cue*) plays its play inlet (a sampler's `trigger`) when that target is found again – only for the target it is
   placed on. A shared entity placed on two targets gives each placement its own cue (`A/0`, `C/0`). One per target, and
   the module needs a play inlet: publish and the content build refuse two (naming both component paths) or one without.
   First discovery still plays `unlock`; a loss plays nothing.
2. **The experience's authored cue.** An unqualified source `{ event: "ui.found" }` (and `ui.tick`, `ui.tap`,
   `ui.unlock`) in `experience.logic.sound` replaces that cue's default. These four names are not plugin events: the stage
   keeps their wires in its own registry, never on the public event bus (a plugin's `emit("ui.tap")` is refused as
   before). A target-qualified or scene-graph `ui.*` source is reported and not subscribed.
3. **The default cue** (`client/public/assets/sounds/<cue>.wav`) – for content with sound an in-graph source of the
   experience graph (below), otherwise the feedback service's direct path.

A chosen branch is final: if its sound fails after the choice (no graph, a refused provider), it is reported once and
nothing else plays. Saved content from before the checks is read as it is: two markers or a marker
without a play inlet is reported and plays the experience's or the default cue. A found wire that reaches the marked
inlet (`found` on that target, or a raw `targetFound`, also through compound aliases) is refused at publish; in older
content the stage skips that wire's delivery for the marked target only – other targets, other inlets and the
`targetFound` broadcast itself (page resume, rules, plugins) stay as they are.

### The experience's sound before the camera (#428)

In the reader the experience graph belongs to the experience, not to an AR stage (`client/src/services/reader-sound.ts`).
For content with sound it is created once the engine's chunk is there (`prefetchSceneSound`) and runs headless on the
landing, tutorial and scan screens: the first trusted pointerdown or click (Sounds on) builds it, and it is bound as the
feedback owner for the experience's lifetime. Each AR stage attaches its host to this same sound
(`ArSceneOptions.experienceSound`, `SceneSound.attachHost`) and detaches on teardown: the scene graph closes, the
experience graph, its `ui.*` subscriptions and the one AudioContext stay. A scan remount subscribes nothing again; a stage
torn down after the next one attached changes nothing. Without a running stage the experience graph keeps its own frame
clock. `ui.*` wires, the default cues and haptics wired from other sources therefore work before any camera starts. The
editor is unchanged: its stage owns its sound, without default cues.

**Default cues in the graph.** The experience graph gets one in-memory sampler per cue that has no authored sound wire
(`engine/src/scene/feedback-defaults.ts`): `#ui-<cue>` (an id an author cannot write), playing the app's WAV straight into
the Master, wired from the unqualified `ui.<cue>`. The cue's gain – tick 0.5, tap 0.7, found 0.8, unlock 0.9 – is what
each output channel carries: the sampler's centred pan spreads the mono file at −3 dB per channel, so its `volume` is the
gain × √2. Attack and release are 0, so the WAV sounds from its first frame; only the sampler's 3 ms end de-click differs
from the file. An authored `ui.<cue>` sound wire replaces that cue's default only; a haptic wire replaces none; the
author's data is never changed (the composed graph is a new object, the same one for the same document).

**Content without sound keeps the direct path.** Loading the engine for four one-shot WAVs would undo #477: the chunk is
83.3 kB raw / 28.3 kB gzip, while the direct path is a few hundred bytes of the start chunk (`acquireAudio().play`). So
FeedbackService plays the default WAV itself when no owner is bound – content without sound, or a tap in the first idle
moment before the chunk arrived.

**Cold tap (option A).** pointerdown and every trusted click resume the shared context synchronously, inside the
gesture, sharing one in-flight unlock (keyboard activation has no pointerdown; the listener stays, so a context
suspended later resumes on the next gesture). A cue admitted while its audio is not ready waits for that readiness – each
occurrence on its own, however long the decode takes: two taps during one unlock give two starts. The owner keeps the
waiting occurrences in one cancelable collection behind one continuation per unlock attempt; they are dropped when the
unlock fails, Sounds is switched off, the owner is released or replaced, or (at readiness) their scene visit or found
target changed. A dropped attempt's late completion is fenced from a later one and holds no reference to the owner. Before
the page's first trusted gesture – and while the context is suspended with no unlock in flight – a cue is unavailable,
never queued: no pre-gesture backlog. The haptic plays at admission and is never repeated. FeedbackService's direct path
follows the same rule with a generation counter.

**Measured** (headless Edge, 48 kHz, fake media; a probe taps everything the app connects to the destination with an
AudioWorklet recorder and fits each onset against the four WAVs decoded by the same context; graph PCM, not speaker
output; `%LOCALAPPDATA%/osct-workflow/428/harness/`): cold, an untrusted click gives 0 AudioContexts and 0 PCM blocks.
The first trusted click on the tutorial's button sounds exactly one onset at context frame 0 – the context's first
rendered frame – through the Master limiter (no direct gain node): content with sound and no authored cue, `tap` at
0.7000 / 0.7000 (L / R, residual 3.8·10⁻⁷); without sound, through the direct path, `tap` at 0.7000 (5.9·10⁻¹⁶); with an
authored `ui.tap` sampler (the unlock WAV, volume 0.6, attack 2 ms) only that sampler, 0.4236 per channel (0.6 × 0.707,
the 2 ms attack accounts for the rest), no stock tap. One stock tap vibration (10 ms) at admission, one AudioContext. A
later warm tap through the graph fits 0.6926 (residual 1.8·10⁻³: the sampler starts at `currentTime`, a sub-frame onset;
the direct path's `start()` fits 0.7000). Scan remount (the `ar-bridge` detached and attached again, the scene page's
stage rebuilt): both stages share one sound, the old host is detached, still one AudioContext, and a tap before, between
and after gives exactly one onset each.

### The haptic module (#443)

`haptic` is built in (schema 7.0): one event inlet, `trigger`, and no output – it vibrates the device and never sounds.
Its one field, `pattern` (*Pattern* in the Inspector), is the vibration as canonical text: milliseconds on, off, on …,
separated by single commas – `"12,35,24"` is 12 ms on, 35 ms off, 24 ms on.

- **Limits.** 1–15 numbers, an odd count (it starts and ends on), each a whole number from 1 to 500 without leading zeros,
  together at most 2000 ms. No spaces (also no trailing newline), signs, decimals or other digits. Only an **omitted**
  `pattern` means the default, 10 ms; an empty, `null`, numeric or otherwise invalid value is refused – never quietly
  replaced. The grammar is one parser in TypeScript (`shared/types/vibration-pattern.ts`) and one in PHP
  (`server/api/src/Haptics.php`), both held to the shared vectors in `fixtures/haptics/pattern-vectors.json`: the
  content guard, the editor's field (it saves only a valid text; an empty one removes the value), the API's sound writes
  (`SoundAuthoring`) and publish (`invalid-haptic`) refuse what the reader would not play.
- **Replacing a cue's vibration.** A wire from an unqualified `ui.tick`, `ui.tap`, `ui.found` or `ui.unlock` into a
  haptic's `trigger` (also through a placement's aliased inlet) replaces that cue's stock vibration (tick 8, tap 10,
  found 18, unlock 22-70-22-70-45 ms). It is compiled once from the loaded experience's data, not from the running audio
  graph, so it works with the Sounds switch off and before any AudioContext exists. The feedback service keeps the
  admission – the found cooldown per target, the vibration switch – and plays the authored pattern **instead of** the
  stock one, inline on the click's own stack before the click's handlers run. The cue's sound is independent: with only a
  haptic wired, the default WAV (or the target's find cue) still sounds. One haptic wire per cue: two, after aliases, are
  refused at write and publish; a reader given such content (or an invalid pattern) vibrates nothing for that cue – it
  never falls back to the stock pulse. The audio graph never subscribes these wires, so an unlock or a scan remount
  cannot fire them a second time.
- **Gestures.** Before the page's first trusted gesture an authored haptic is dropped, never queued. Where
  `navigator.vibrate` is missing (iOS), the hidden-switch tick is used once, and only inside the trusted click being
  handled – a deferred, synthetic or found callback cannot borrow it. A declined (`false`) or throwing native request ends
  the request; nothing retries it. With the Sounds switch off, a tap creates no AudioContext.
- **Other sources.** A haptic wired from any other event (a target's found, a sequencer) plays from the running sound
  graph: its trigger hands the pattern, parsed when the graph was built, to the same feedback service (vibration switch
  and first gesture apply; no switch fallback). The editor binds no haptic sink: an author's edits and *Fire* never vibrate
  the device.

Still open with #428: the cold reader that builds the experience's audio graph before the camera starts (haptics on
other sources need the sound graph, so they are silent with the Sounds switch off), and the stock-vs-authored proof in a
real browser beyond the headless check. Physical Android and iOS sign-off is #387.

## Sample waveform face

The editor UI kit keeps its sound-face components in `editor/src/lib/components/faces/`. A plugin can add a named read-only display to its registration.

```ts
displays: {
  waveform: {
    kind: "sampleWaveform", source: "src",
    start: "start", length: "length", attack: "attack", release: "release",
    pitch: "pitch", playhead: "playhead", reverse: "reversed",
  },
},
```

The source is the plugin's registered audio file. Only bind the controls and runtime readings the module provides. Start and playhead are fractions of the original recording. Length, attack and release are in seconds. Pitch is in semitones. A plugin can supply a position from its runtime `read` hook during playback and return `undefined` while idle.

The Inspector shows the file beneath the sample picker. The region follows the start and length controls, including incoming modulation. The fade overlay shows the envelope and the playhead follows the sample being played. A card's face settings can show the same display in Logic or hide it in the Inspector. The display itself accepts no cables.

## Authoring sound over MCP

Read `get_sound` with `{ "experience": "demo", "scope": "scene", "scene": "the-switch" }`. For the experience graph use `"scope": "experience"` and omit `scene`. The result includes the stored graph and a sound-only revision. Send that revision as `expectedSoundRevision` to `put_sound`, together with the same scope and the complete replacement graph.

A scene with an authored sampler on the third child of target `screen` can connect its output to Master with this graph:

```json
{"modules":{},"links":[{"from":{"at":"screen/2","item":"out"},"to":{"at":"master","item":"in"}}]}
```

The target's `components[i]` owns the sampler and its sample file. Read the authored target in `get_experience`. For an inline entity use `put_target`; for a shared `{ref}` read and update the shared entity using `get_entity` and `put_entity`. Copying the resolved preview back to the target would detach the shared entity.

An explicit `null` removes sound. An empty `{"modules":{},"links":[]}` remains authored. An identical valid save keeps the revision, timestamp and history. A competing sound save returns `sound-conflict`: reread and reconcile the graphs. Rules, canvas notes and positions survive concurrent sibling edits. A missing, stale or ambiguous provider returns `sound-provider-unresolved`: check the type and provider, then Run its current saved source to record its Interface. Invalid cable or setting errors identify the authored path. No sound is played by these tools.

For conditional sound writes, every compound alias resolves to its final module and inlet. An inlet declared `accepts: "one"` accepts one incoming cable across all of its aliases. Other inlets on the same module have their own counts. Object property order is immaterial to the revision, including numeric module IDs. Cable and member list order is preserved.

## Spatial insert (#478)

The factory bundle's **Spatial** (`osct/spatial`, factory 1.4.0) places any audio in the room at the scene node it is
attached to – docs/spatial-audio.md. A module spec's `spatial: true` (content schema 7.0) marks such a module: placed on
a node, its factory gets `spatial` (the engine's Claw renderer and the node's and listener's poses, plugin API 4.7); a
sampler wired straight into its `in` hands it the channel-preserving tap (`connectSpatialTap`), anything else is one
point source. `SceneSound` gives one renderer controller per placed insert (its Width, the experience's output mode);
`spatialSources()` / `spatialPoses()` list the inserts, so the Mix's 3D marker, locked balance and map follow any
signal through one.
