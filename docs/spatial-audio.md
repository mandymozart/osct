# Spatial Audio: the Spatial insert

**Spatial** (#478) is an item of the factory bundle (`osct/spatial`, factory 1.4.0, credited Mandy Mozart, a
protected original like the rest of the bundle): an insert in the signal chain – any audio in, placed in the room at
the scene node it is attached to, out. Tilman, 2026-11-30: *"the idea was to have it be chained in the signal flow,
so what ever audio i send in will be able to be spatialised"* – *"the spatial node is a factory bundle"*.

```
any audio → [Spatial] → bus / Master        position = the scene node it is attached to, listener = the camera
```

**Attaching it.** Select the node it should follow – in the Tree or on the stage: a model, a group, any node – and
choose **Library → Nodes → Spatial Audio → Place** (or *Spatial* in the Logic canvas's add menu). The Logic panel must
be open (it places it).

- A node **without** a sound module: Spatial becomes the node's sound component. Wire any source into its `in` in
  Logic – a Logic sampler, an oscillator, a Sama voice, a bus – and its `out` to a bus or Master. The node needs no
  sound component of its own beforehand.
- A node that **already runs** a sound module (a sampler placed on a model): a child group *Spatial* carries it and
  the module's audio `out` is wired through it (out → Spatial `in`, Spatial `out` → where `out` went) – the shape
  #458's Spatial Source had.
- Nothing selected, or the target itself: refused with a hint.

Move or rotate the node to place the sound; its local X axis is the Width's axis. **Width** (metres, 0 … 10, default
0.2) is the module's control – the Inspector's knob, or a wire. The node's world pose is the source and the active
camera the listener, in the editor stage and in the reader. Off a scene node (a module of the scene's or the
experience's graph) Spatial has no place and passes its input on as it is.

**What it renders.** The engine's measured Claw renderer (#424–#427): equal-power panning for speakers, HRTF for
headphones, the inverse distance law from 25 cm (rolloff 1, 6.02 dB per doubling). The output mode is **not** a
source's setting: one listener, one output device – the experience's one mode (#446's Output face; a 50 ms
crossfade once HRTF is ready, for every spatial source at once). The bundle module brings no renderer of its own: it
drives the engine's through plugin API 4.7 (a spec's `spatial: true`; the factory's `spatial` host –
`createRenderer(tap)`, `setWidthMetres`, `readPoses()`; the runtime's `connectSpatialTap(tap)`).

**What goes in.**

- **A sampler wired straight into `in`** hands over its channel-preserving tap (#424: after the voices are summed,
  before its own pan): a mono sample stays one point source, a stereo one keeps L and R, Width apart along the
  node's X axis. The sampler's Pan does not apply to that wire (the room places it). One tap per sampler, shared by
  every Spatial it feeds directly.
- **Anything else** (an oscillator, a Sama voice, an effect, a bus) is taken as it is and summed to **one point
  source** at the node – a bus through Spatial is one point, not its stereo image. Put the Spatial before the bus
  (one per source) to place sources apart.

**The Mix and the map** follow the signal through an insert: a bus a Spatial reaches first shows the 3D marker on its
strip and its balance is locked; the map (#474) shows each Spatial at its node's pose relative to the camera
(`soundSpatialPoses()`, `spatialSourceBuses`), and a source wired into a Spatial is not listed as direct.

**Reader.** The bundle item is carried into an edition only when the content uses it (#432's closure), and its
renderer is part of the engine's `scene-sound` chunk, which the reader loads only for content with sound (#477): the
reader's start is unchanged (481.5 kB raw, as #477 measured).

**#458's Spatial Source** (a group with `spatialAudio` inside a sampler) is gone from the unreleased 7.0: the API, the
guard and the content build refuse it, and the server's `Migration7` rewrote every draft that had one into this insert
(same renderer, same Width, the group's pose; the first Spatial Source per node counted, as before). The insert needs
the factory bundle 1.4.0 installed in the experience: `POST /api/editor/experiences/{experience}/factory/osct/install`
with `{ "update": true }` (editor/tools/factory/README.md).

## Isolated demo preview (#458)

> Since #478 the preparation script below still writes #458's Spatial Source marker, which the API now refuses: run the
> drafted configuration through `Migration7` (or re-place Spatial on the Claw) before importing it. Kept for the record.

The frozen author-owned export has **demo → 5–6 The switch → screen → Claw** at `screen/2`. The local
preparation script takes that export, the read-only local content store for its loopback media, and the locally
archived bundles of its published plugins. It copies the frozen media and public, versioned CDN assets into a
new folder. The original editor draft, project providers and Factory packages are inputs to the wider rollout.

After `npm ci` in `scripts`, pass a reader origin reachable by the editor and the target device. Coordinate all
ports before starting preview services. The output folder must be new.

```powershell
$corpus = 'C:/Development/osct'
$readerOrigin = 'https://<local-preview-host>:<reader-port>'
node scripts/tools-spatial-demo.mjs "$corpus/osct-387-inputs/demo.json" `
  "$corpus/osct/content-store" "$corpus/osct-387-published-code/demo-a8233a0173c8" `
  demo-preview.local "$readerOrigin/assets/content/spatial-demo/"
```

1. **Serve the candidate.** Build the regular fixture for the reader first if the ignored
   `client/src/game.config.json` is missing. Then copy `demo-preview.local/site` to
   `client/public/assets/content/spatial-demo`. The normal reader dev server can load the candidate through its
   content override. Open `<reader-origin>/demo/scene/the-switch?content=<encoded reader origin plus /assets/content/spatial-demo>`.
   Use HTTPS on a phone and accept the reader's local certificate before granting camera access. Use the same
   reachable origin in the preparation command and in the content override. The reader dev server needs CORS for
   the editor's origin if it differs.
2. **Open an isolated editor draft.** Run the PHP API with a fresh `OSCT_DB_SQLITE_PATH` and private
   `OSCT_CONTENT_STORE_DIR`, `OSCT_CONFIG_FILE`, and `OSCT_MAIL_LOG_PATH`, plus local editor credentials.
   Point the editor dev server's `OSCT_API_PROXY` to that API. In the editor, import
   `demo-preview.local/demo-spatial.osct.json` as `demo` in this database and open `/editor/demo/the-switch`.
   Choose **Run** at the editor's trust prompt for the archived demo plugins. On first load the editor registers
   the imported Code sources and then reloads the draft with their sound interfaces.
   Show **The screen** with its Tree visibility button and turn **Live** on. Select Claw and its Spatial Source,
   then audition the Claw using its original Trigger or its mesh press zone. Edit Width while the cue plays. To exercise Library placement, remove the Spatial Source from the disposable draft, select Claw, and
   place it again.
3. **Verify the reader and the device.** Open the reader link, grant camera and audio access, acquire the printed
   target and press the Claw. Check bearing as the viewing angle changes, distance, loss and reacquisition,
   speaker and headphone placement, stereo width, and the original video/voice ducking. To test a different
   reader Width from the editable draft, publish only to the private local API or serve a separately
   prepared candidate with those settings. On a device, also check the first headphone switch after audio unlock.

The copied project provider is `sampler-spatial-458`, registering `librarySamplerSpatial`. The script checks
the source and the adapted bytes against the accepted tap patch. It changes the Claw's module type and adds its
child marker. It mirrors the existing URLs while preserving their bytes and retains the sampler's original
`src` cue, its distinct `values.sample` reference, pores, links and modulation. The cue is 24-bit stereo PCM at
96 kHz. The sampler gives that `src` priority. The new provider is included in both the editor export and the
reader configuration.

The canonical Factory sampler rollout needs an authorized Factory baseline and a versioned package carrying
the accepted #424 tap patch, with content migration and device verification. The [accepted #427 measurement](https://github.com/mandymozart/osct/issues/427#issuecomment-7238496588)
covers Edge at 48 kHz. Additional browsers, sample rates and listening on the printed page remain verification
gates for this demo.
