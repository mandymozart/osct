# Spatial Audio in the Library

Select a placed sampler in the Tree. In **Library → Nodes → Spatial Audio**, choose **Place** to add a Spatial
Source inside the sampler. Select that child in the Tree to edit **Position**, **Rotation** and **Width** in metres in
the Inspector. The renderer uses the child's position and local X axis and the active camera
in both the editor stage and the reader. Width spreads the original left and right channels along that axis.
A mono cue uses one emitter at the centre. Speakers use equal-power panning. Headphones use HRTF. The output
mode is **not** a source's setting: one listener, one output device, so it is the experience's one mode (the
Inspector shows it read-only; #446's Output face edits it). It can change while a cue plays, with a 50 ms
crossfade once HRTF is ready, for every spatial source at once. Content schema 7.0 (folded in from #458's
unreleased 6.11, whose per-source `mode` was dropped).

In the Mix, a bus a Spatial Source reaches first shows the 3D marker on its strip and on the source's card, and
its balance is locked (a spatial image is placed by the room, not by the balance). The stage inspection
`soundSpatialPoses()` reads each source's pose relative to the listener and `soundSpatialDistanceModel()` the
renderer's distance constants (for #474's map); the editor's `spatialSourceBuses` maps each source to its buses.

A sampler with a pre-pan tap keeps its own cue, transport, envelope and control inputs. Its spatial return
feeds the sampler's existing audio wires. In spatial playback the source's pose controls panning. The sampler's
Pan setting still applies in ordinary playback. A sampler with no tap uses its normal output. Moving the source
out of the sampler or removing it restores ordinary playback. If a tree contains several Spatial Sources directly
inside one sampler, the first in tree order supplies the pose.

## Isolated demo preview (#458)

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
