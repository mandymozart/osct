# Spatial audio for #373

Draft for Tilman, 26 November 2026. [Open the editor and reader study](../design/sound-spatial.html). It shows a copy of **5–6 The switch**. The camera preview and switches illustrate the proposal. Listening and device checks belong to the build.

## What the earlier plan gives us

[The concept, §§4, 12–15](2026-11-25-sound-design.md) and [T9 on #373](https://github.com/mandymozart/osct/issues/373) place a source at the tracked target, use the camera as listener, and propose equal-power stereo, inverse-distance attenuation and optional low-pass muffling. A module authored for HRTF uses that renderer when the reader enables **Headphones (3D sound)**. The target Inspector was a proposed shortcut to its spatial controls. A directional cone and AmbiX recordings appear in the concept. The T9 brief also mentions a target replacing the experience’s found sound. That is an event-routing decision and can be tested separately.

Section 15 gives modules a node, Inspector and optional body face. The current Page bus holds on losing the last target and resumes on finding one, subject to authored hold/resume wires. Retain that transport rule. If only one of two emitters loses its anchor, fade that emitter over a short release, and let the other continue. Reacquisition restores position before bringing the emitter up. Avoid letting a stale pose sound from the reader’s head.

## The patch and the controls

**Factory bundle → Spatial audio → pan** would be the first entry in that category. It accepts audio in and emits audio out. An author adds it like another sound module and chooses an emitter in the Inspector. Factory originals, project clones, credits, and bundle version follow [#419–#423](https://github.com/mandymozart/osct/issues/419). The factory owns the implementation. The engine supplies pose and device preference through the versioned plugin API. The sandbox remains the reference for ports, knobs and wires.

For the proposed first cut, put Pan on the scene and store a binding to a node or target. On inserting into a single source’s cable, suggest the source’s owning node. On blank canvas, require a binding before spatial preview. For a missing binding, flag the Inspector and use a dry bypass so existing audio remains reachable. Distinguish a missing reference from temporary tracking loss. Use the Claw node origin for the drawing. A mesh such as the jaw would need an explicit future binding. Track moves, parent transforms, copies and deletions through the existing scene reference mechanisms. Verify child-path renumbering before shipping a persistent binding.

| Face | Proposed first cut |
| --- | --- |
| Logic | Pan with square audio in/out. Expose numeric control inlets using the existing cable drawer and per-face visibility. |
| Inspector | Emitter picker and mode selector (Stereo or Headphone 3D). Three wireable knobs set full-level distance, rolloff and muffle. Use centimetres for the author and metres in the engine. |
| Body | Use the selected node’s transform. A spatial module needs no visible model or interactive pore to emit sound. |
| Reader | Keep Sounds as the master switch. Save Headphones on this device, default off. Stereo modules always use equal power. Headphone 3D modules use equal power with Headphones off and HRTF with it on. Toggling during playback preserves transport and ducking. |

Start the listening trial at 25 cm full level, inverse rolloff 1, and muffle 0%. Cap gain at unity within that distance. A stronger muffle closes the filter with distance. Try approximately 50 ms smoothing as in the concept. A switch between renderers should avoid a pop or double gain. These are audition values. Cone controls, mesh anchors and ambisonics can follow once basic placement has been heard.

## Existing drafts and the proof

The sampler’s built-in and editable plugin both implement its own stereo pan. A value or LFO cable at the sampler is a mix choice that works with a stationary phone. Opening, playing, saving, upgrading the bundle or publishing an existing draft must preserve its sampler values, pan cables, depths, ranges, curves, sample selection and routing. Adding Pan is explicit. Installing it or enabling Headphones alone must never insert, replace or reinterpret a wire. The end-of-epic migration resolves previous built-in and plugin IDs once, preserves project clones and reports unresolved references in its dry run.

Use a **disposable copy** of the [Sound lab fixture](../../fixtures/sound-lab/scenes/the-switch/scene.yaml). Insert Pan between Claw and Duck’s VCA. Keep Duck → Page, Page → Master, the dry video → Master and its sidechain feed. For the A/B only, centre sampler pan and disconnect its Cross 2 pan cable on the copy. Compare direct and spatial paths at matched level. A single point emitter needs an explicit stereo-input policy. Proposed first cut folds its input to mono at a controlled level before spatial rendering. Existing stereo effects may therefore narrow inside this newly authored path. Audition a stereo and an anti-phase sample and document the result. Authors can keep wide ambience on an ordinary stereo path.

## Work after corrections

[Lap 3](https://github.com/mandymozart/osct/issues/387) assigns space its own work. The Library and spatial drafts go to Tilman, then [#409](https://github.com/mandymozart/osct/issues/409) is the next research item before engine implementation. The following are proposed ticket-sized cuts. Split a cut further if the pose or migration investigation needs it.

1. **Pose contract.** Extend SoundFactory options additively with a renderer-independent pose provider. Resolve emitter and camera in one coordinate frame in physical metres, taking image-target scale into account. Own one listener per AudioContext and update it only while spatial playback needs it. Test a translated, rotated and scaled parent, camera yaw, left/right and a second target. Calibrate a known printed width on device.
2. **Factory pan.** Declare the item, Interface, defaults and category. Implement stereo, attenuation, smoothing, optional muffle and the agreed channel policy in one signal path, then HRTF capability. Avoid applying native and custom attenuation twice. Verify near/far gains, stereo direction, missing binding and dispose/reopen with an audio graph test.
3. **Authoring.** Add the emitter reference and mode to the Inspector, the three numeric knobs, normal Logic wiring and a stage preview from its camera. Verify selection, undo/redo, save/reopen, duplicate, reparent, delete and dangling references. Confirm the #423 Library flow for adding Pan once accepted.
4. **Reader and tracking.** Connect the device-local Headphones switch and active AR camera. Test Sounds off/on, stereo mode with either headphone state, a mid-voice renderer change, one lost emitter, last-target hold/resume, scene switch and disposal. Apply #409’s findings so visual telemetry may drop frames independently of sound.
5. **Compatibility and listening.** Dry-run the deterministic final schema migration on local copies, run it twice and compare normalized content. Open a pre-spatial patch with its LFO pan cable and a patch using factory Pan. Publish locally, then open the export in a clean reader and confirm the used plugin is included. On printed pages with S22 Chrome and iPhone Safari, listen on speakers and headphones. With Claw sounding, sweep the phone sideways, rotate in place, move closer, briefly cover its target and switch scenes. Record direction, comfortable falloff, discontinuities and whether the voice stays intelligible when Page ducks.

## Tilman’s corrections

- Should inserting Pan suggest the sounding node, with its tracked target available in the emitter picker?
- Should Pan start in Stereo or Headphone 3D? The drawing selects Headphone 3D to make the reader switch easy to try. The reader starts in stereo either way.
- Is folding stereo material into one point source acceptable for this first module? This is the decision that most affects an author deliberately combining sampler pan and spatial Pan.
