# Sama audio comparison

The reference is [Sama's motion.js at 093670e787f51124aed2fd28092d275edfaca9e4](https://github.com/mandymozart/samarecordings/blob/093670e787f51124aed2fd28092d275edfaca9e4/theme/sama/assets/js/motion.js). Donor-defaults.json preserves the eight effective DEF definitions after applying P0, FX0 and LFO0. It includes the sample-only defaults and event cues so the original can be checked independently. The OSCT instrument uses the cue names for audition.

## Controls

| Control | Range or unit | Behavior |
| --- | --- | --- |
| Synth | Integer 0–5 | 0 Noise, 1 Sine, 2 Wind, 3 FM, 4 Pluck, 5 Grain |
| Pitch | 40–8000 Hz | Fundamental or band-pass reference frequency. A live change moves active pitches. |
| Length | .03–2.5 s | One-shot duration or scatter window. Continuous wind uses its level inlet. |
| Volume | 0–.12 linear gain | New notes use the current value. Zero suppresses an onset. |
| Tone, Shape, Glitch | 0–1 each | Voice-specific timbre, contour and randomness as described below. |
| Semi | −24–24 semitones | Modulation relative to the base value. The donor's static semitone transposition belongs to its sample player. |
| Pan | −1–1 | Stereo panner before the effect graph. |
| Wind level | 0–1 | Positive level drives loop amplitude and cutoff. Zero releases the loop over a shape-dependent fade and stops it after 1.5 s. |
| Trigger and wind gain | 0–1 linear multiplier | Donor event multiplier for a guest control or audition. Defaults to unity. |
| Trigger | Event | One-shot with the selected voice. On Wind, this is a filtered-noise gust. |

| Voice | Tone | Shape | Glitch |
| --- | --- | --- | --- |
| Noise and Wind gust | Band-pass Q | Attack fraction of length | Probability of each of five gain interruptions |
| Sine | Low-pass cutoff | Pitch drop | Brief shifts in pitch, triangle above .5 |
| FM | Frequency modulation depth | Modulator-to-carrier frequency ratio | Attack time |
| Pluck | Karplus–Strong damping | Karplus–Strong sustain | Unused |
| Grain | Grain duration | Grain count, 4–20 | Probability of a square-wave grain |
| Continuous Wind | Band-pass Q | Gain attack and release time constant | Unused |

Pluck retains three noise-excited variations per quantized setting and evicts the least recently used setting after twelve. One instance admits up to 96 simultaneous sources. The provider tracks oscillator and buffer ownership so retirement disconnects active sources and stops scheduled grains. Browser PCM comparisons use a reproducible random seed. Regular synthesis uses fresh randomness.

Sama LFO exposes sine, triangle, softened square and gliding random shapes, 0.05–20 Hz, 0–5 s retrigger fade, 0–1 amount, retrigger and phase. Its phase uses AudioContext.currentTime. The eight default presets have no routes. The portable graph connects the voice through drive and filter. It sums one filtered dry path with independent delay and reverb returns, then applies the donor's .8 output gain.

## Reproduce the isolated voice comparison

```powershell
npm --prefix scripts ci
node editor/tools/factory/compose-sama-voices.mjs --check
node editor/tools/factory/compose-sama-documents.mjs --check
node fixtures/sound-lab/sama/capture-dry.mjs
```

The browser test reads the pinned revision from `SAMA_DONOR_CHECKOUT` (default `C:/Development/samarecordings`). Set `SAMA_BROWSER` to a Chromium executable on other hosts. The test writes JSON metrics and matching 48 kHz WAVs for Chime, Tick, Breeze gust and continuous Breeze under the sound lab's ignored `.local/sama-dry` directory. It checks the registry names, all eight source sounds, independent FM, pluck, grain and wind retriggers, Breeze release and revival, scheduled FM cancellation and grain disposal. The reference copies the committed donor DSP into the verification page and uses the donor's .8 master gain on both sides.

This comparison ends at the dry source output. Integrated publication evidence includes the saved instrument and preset documents, the FX and LFO routing, and the clean reader's output through the normal placement and trigger entry points.

## Wet comparison (#433, #472)

`node fixtures/sound-lab/sama/capture-wet.mjs [evidence dir] [debug port]` renders placed instruments through the sound graph, the #450 transport and the Master limiter beside the donor (default evidence `%LOCALAPPDATA%/osct-workflow/472-proof/wet`). Every case fires the placement's public trigger. The LFO route compares the #433 baseline (no trigger targets, linear cutoff) with immediate and prepared public triggers. The envelope case plays a Chime with `env` .6. The wet comparison covers all eight presets plus pluck, grain, a settled Chime and continuous Breeze.
