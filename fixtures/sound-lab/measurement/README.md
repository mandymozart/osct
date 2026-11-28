
### Formal Claw PCM capture

From the checkout root, run the proof launcher above. Reserve the proof listener and a private Edge debugging port through the local resource coordinator first. With the listener running, use Node 22 or later and Python with NumPy. Use an evidence directory outside the checkout.

```powershell
node fixtures/sound-lab/measurement/capture.mjs C:/Development/osct/review-evidence/427-claw/pcm
python fixtures/sound-lab/measurement/analyze.py C:/Development/osct/review-evidence/427-claw/pcm
```

The runner opens `http://127.0.0.1:5195/claw-proof.html?inspect` on its own Edge profile. Set `OSCT_CLAW_EDGE` or `OSCT_CLAW_CDP_PORT` to change the executable or the private debugging port (default 9366). The browser and its 48 kHz live AudioContext are part of the measurement. The runner serves deterministic 48 kHz Float32 WAV bytes to the two normal cue URLs in that browser session. It plays them from the placed Claw through the ordinary Trigger Claw and Playback controls and leaves the generated listening cues on disk intact.

Each capture has planar Float32 little-endian PCM for the pre-pan sampler tap, each weighted speaker and headphone return, the Claw comparison outlet, the shared Master immediately before limiting, and the limiter output. Each point has separate left and right files. A mono tap is copied to both files by the stereo recorder. The manifest records native graph settings, source and capture frames, switch automation, and the actual camera and model matrices. An inactive input counts as silence. If the recorder detects a render-clock gap or unexpected channel format, it retains that raw capture as rejected and reruns the same case in the same browser, up to four total attempts. The analyzer writes the measured values and gate decisions to `measurements.json`. Stop the proof listener after the run.
