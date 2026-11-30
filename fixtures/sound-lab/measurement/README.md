### Formal Claw PCM capture

Measures the placed Claw sampler of `the-switch / screen/2` in the Claw proof (#427), in a real 48 kHz Edge AudioContext, at the sampler tap, the Claw return before Duck and Page, each weighted speaker and headphone return, the shared Master immediately before the limiter, and the limiter output. Accepted reference: the #427 independent PASS (`C:/Development/osct/review-evidence/427-claw/pcm-scored`). Re-fitted for the 6.29.0 graph in the #427 re-fit (`%LOCALAPPDATA%/osct-workflow/427-refit/`).

#### Run

Needs Node 22 or later, Python with NumPy, Microsoft Edge, `npm ci` in `client/` and `scripts/`, and a clean checkout (the runner records `HEAD` and refuses a dirty tree). Reserve a proof port and a private Edge debugging port first. The defaults are 5195 and 9366. Use an evidence directory outside the checkout.

```powershell
$env:OSCT_CLAW_PROOF_PORT = '5194'   # optional, default 5195
npm --prefix scripts run sound-lab -- --claw-proof          # terminal 1, stop with Ctrl+C
$env:OSCT_CLAW_CDP_PORT = '9396'     # optional, default 9366
node fixtures/sound-lab/measurement/capture.mjs <evidence>  # about 4 minutes, 50 cases
python fixtures/sound-lab/measurement/analyze.py <evidence> # writes measurements.json, exits 1 on a failed check
python fixtures/sound-lab/measurement/compare.py C:/Development/osct/review-evidence/427-claw/pcm-scored <evidence>
```

`OSCT_CLAW_EDGE` overrides the Edge executable. The runner opens `http://127.0.0.1:<port>/claw-proof.html?inspect` on its own temporary headless Edge profile, serves deterministic 48 kHz Float32 WAVs (`mono.wav`, `stereo.wav`, also written to the evidence) for the two cue URLs, and plays them from the placed Claw through the ordinary Trigger Claw, Playback and Output controls. It closes its Edge at the end, so you only need to stop the proof listener.

#### What it expects in the graph

The route check stops with "Unexpected placed Claw / sampler route" when the graph is not this:

- The Claw proof's host route (`clawProof.renderer` in `?inspect`): sampler tap → one weighted panner per tap channel for speakers (behind the 256-frame alignment delay) and for headphones → spatial output → the comparison's Claw return, plus a dry `StereoPannerNode` on the tap. This is the same engine renderer (`createClawSpatialAudio`) a placed Spatial insert drives.
- Claw return → Duck → Page, then any chain of nodes (since #434: the scene bus channel's gate, pan and fader, and the session output) to the shared Master gain. The chain is recorded in each state as `masterChain` but is not a measuring point.
- The shared Master is the one gain into the limiter that feeds the destination: the `osct-master-limiter` worklet (#442), or the native compressor when the worklet cannot load. The probes record each worklet's processor name so the limiter is not mistaken for the recorder.

If you change the proof renderer, the bus routing or the Master, update the discovery in `captureCase` in `capture.mjs` and keep the measuring points the same so numbers stay comparable.

#### Output

Each capture has planar Float32 little-endian PCM per point and ear (`<case>.<point>.<0|1>.f32`, 119,808 frames). A mono tap is copied to both ears. `manifest.json` records native graph settings, source and capture frames, switch automation, the Master chain and the actual camera and model matrices. An inactive input counts as silence. A render-clock gap or unexpected channel format retains the raw capture as `*.rejected-N` and reruns the case, up to four attempts. `analyze.py` writes measured values and gate decisions to `measurements.json`. `compare.py` writes `comparison.md` and `comparison.json` next to it.

Known differences from the accepted #427 run, all outside the spatial DSP:

- The worklet limiter adds no make-up gain; the native compressor added 0.57 dB. The final peak is therefore 0.57 dB lower, and the switch headroom (taken from the loudest of Claw, pre-limiter and final) 0.57 dB higher.
- Since #438/#450 the sampler can schedule a start at the trigger's audio-clock time, up to two render quanta in the past when `start()` runs. The source then starts at the next render quantum the audio thread reaches, up to two quanta after the main thread's `currentTime`. The integrity check takes the onset from the later of the scheduled and the call time and allows 0 to 256 frames (was ±128 from the scheduled time). Levels are unaffected: every capture is aligned to its measured tap onset, and the tap must still match the source sample for sample. `sampleStartDelta` keeps the old figure, `startCallDelta` the new one.
- The fade overshoot and switch residual depend on where the 1,450 ms switch timer lands in the sustain. The same fade start gives the same overshoot to 4 decimals across runs.
