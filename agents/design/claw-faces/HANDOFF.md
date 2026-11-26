# Claw demo – handoff (2026-11-26)

The three.js proof of concept for the modular sound network (issue #373, concept
`agents/research/2026-11-25-sound-design.md`). Tilman accepted it as the base "from which we develop all further
things, SCUTOONS and OSCT too". One page, no build: `index.html` in this folder (~1220 lines, an ES module).

## Run it

```
cd C:\Development\osct\osct\agents\design\claw-faces
python -I serve_nocache.py .
```

Open http://127.0.0.1:8765/index.html. The server sends `Cache-Control: no-store`, so a reload shows the latest file.
`python -m http.server 8765` also works but caches.

**Not in git, beside the page** (kept out by `.git/info/exclude`, so they are local to this PC):
`three/` (three 0.174, copied from `client/node_modules/three`: `build/three.module.js`, `jsm/loaders`,
`jsm/controls`, `jsm/utils`, `jsm/environments`), `lfo.glb` (the cross), `claw.glb`, `spoiler.glb`, `exhaust.glb`,
`test-sample.wav`, `serve_nocache.py`. The spoiler and exhaust come from
`Proton Drive/porschuetz/My files/Projects/Scutoons/characters/yellowmouse/modules/`
(`009_Biker_Node_09_Fin_Spoiler_Hinge.glb`, `Takeyari Exhaust Node (Yellow Mouse).glb`). Never commit the models.

## What it shows

One modular network in four views that mirror each other (the "faces" of the concept):

- **The inside** (top left): OSCT-Logic spores inside a claw: face in → sample → vca → pan → face out. The wiring
  can be dragged, is saved, and is real: triggers play/reverse per wire, parameters follow the face knob wired to them,
  the audio needs a path from the sample to the face's out, and a bypassed vca or pan does not apply.
- **Face 1 · Logic** (bottom left): module cards, with wiring by dragging pins. Grab a plugged inlet to move its
  cable; drop it in the air to cut it.
- **Face 2 · Inspector** (right): knobs, sample loading (IndexedDB), inlets, the sequencer pattern.
- **Face 3 · 3D** (middle): the models, with ports where Tilman's sketches put them. Cables are glass hoses with
  bubbles; dials and keys show glowing arcs only on hover.
  - Tools: **Select** (Q, plays without moving anything), **Move** (W), **Rotate** (E), and **Auto layout**
    (springs plus a pose search over all axes so ports face their partners).
  - Collisions: one in the hand stops at the others; the rest push apart.

Modules (`M`, line ~132):

- **cross1–3:** LFOs (sine, square, saw, random; invert; rate in).
- **claw1–3:** samplers (pitch, start, length, pan, volume, attack, release, reverse; jaw = trigger, emblem = reverse).
- **seq, seq2, seq3:** euclidean sequencers driven by the master **clock**. The fin spoiler: the steps are coloured
  bubbles on the fin's edge (blue = hit, red = playing). Click to flip a step against the euclidean pattern.
- **out:** the exhaust. in 1 → the two left pipes, in 2 → the centre, in 3 → the two right. Each burns only while
  its inlet gets sound, and gets bigger with the level.

The top bar switches views on and off (a hidden view does no work) and shows fps.

Signal colours (SCUTOONS dogma, one signal table): control `#46d36a`, audio `#19b8d8`, event `#f3f3f0`,
clock `#e5484d`.

## Code map (`index.html`)

| Lines (approx.) | What |
| --- | --- |
| 108–130 | view switch (`SHOW`, `applyViews`) |
| 131–220 | module table `M`, `links` (`{from, to, depth?}`), `fits`, `kindOf`, save/load (`STORE = 'osct-claw-demo-v2'`), `SPEC` ranges, LFO maths |
| 221–248 | 2D knob `mk` (memoised; skips hidden panes) |
| 249–287 | the inside's wiring `INSIDE`, `played(claw)`, `trigger` |
| 288–345 | `nodeView` (pan, zoom, node drag, pin wiring with a ghost), spores |
| 346–408 | Face 1 `renderLogic`, euclid `pattern` + `flipStep` |
| 409–500 | Face 2 `renderInsp`, `select` |
| 501–512 | 2D threads `drawWires` |
| 513–800 | three.js: scene, `surf` raycast helper, `makeCross`, `makeClaw`, flames + `makeOutput`, `dialAt`, `makeSeq` + `seqLayout`, `makeClock` |
| 797–885 | auto layout (`computeLayout`, `arrange`), collisions (`footprint`, `collide`) |
| 886–1017 | hoses `rebuildCables`, pointer handling (wiring, keys, body drag, gizmo), model loading |
| 1021–1090 | samples (IndexedDB), Web Audio: voices, one bus per Output inlet with its own analyser |
| 1091–end | the loop: clock and sequencers, LFOs, 3D updates, render |

Debug hooks: `window.__R3`, `__M`, `__links()`, `__camera`, `__controls`, `__tc`, `__dbg` (`inside()`, `played()`,
`links()`), `__audio()`, `__prof` (ms per part of a frame).

## Gotchas

- The Claude desktop browser pane renders on Microsoft's software renderer (4 fps with 3D on, ~37 fps with 3D off).
  Judge performance in a real browser; the top bar shows fps.
- Do not rebuild the cables every frame. `collide()` treats a rounding error as no overlap; keep that epsilon, or the
  tubes rebuild every frame.
- Step bubbles use normal blending on purpose: additive washes the colour out on the yellow fin.
- Port and step positions on the Tripo meshes come from raycasts (`surf`) and from measured coordinates (`PIPES`, the
  claw's part numbers). The LFO model is rotated 180° about z, and parts 29/13/26/15 are a generator artefact
  (hidden).
- Tests in a browser save into localStorage. Back it up before testing and restore it afterwards: it is Tilman's
  arrangement.

## Rules (OSCT, see `agents/RULES.md`)

- Commits end with `Refs #373`. No AI attribution lines (no Co-Authored-By) in commits or PRs.
- Changes only in `agents/`, `docs/` or `*.md` need no version bump; this demo lives in `agents/design/`.
- The demo commits sit unpushed on branch `feature/376-look-context` (last: `cb8e5fb6`). Push only when Tilman says.
- Nothing is published outside Tilman's own systems: no paste sites or hosts. Screenshots go into the chat.

## Open / next

**The build is lap 1 of the epic #373** (`agents/research/2026-11-25-sound-design.md`: **§15 the model** – Interface, node /
Inspector / body face, pores – and §14 the laps; drawings `agents/design/sound-*.html` and `agents/design/shots/`). Tickets, in order: #379 the contract (`logic.sound`) → #380 the audio engine
(`engine/src/audio/`) → #381 the scene runs its sound → #382 the proof scene `sound-lab` (the demo book's page 5–6: two LFOs,
one claw, the video's voice ducking the claw) → #383 sound modules on the Logic canvas → #384 close the lap; #385 (3D faces) is
a stretch; lap 2 is #386, lap 3 #387. Branch `feature/373-sound-lap1`, **local only**: nothing into `develop`, staging untouched.
This demo stays as the reference; it is not replaced.

- Not yet listened to by ear: the attack/release tails, and in 2/in 3 flames reacting (verified only in 1).

## Local implementation

The graph is in `engine/src/audio/sound.ts`, with the scene lifecycle in
`engine/src/scene/ar-scene.ts` and pore hit testing in `engine/src/scene/sound-nodes.ts`.
Run `npm --prefix scripts run sound-lab` from the repository root. See `docs/sound.md`.
