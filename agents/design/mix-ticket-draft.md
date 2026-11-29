# #435 – rewritten ticket (draft, option A)

Not posted. The orchestrator posts it after Tilman picks an option (`agents/design/mix.html`, decisions M1–M9 in
`agents/design/mix-rethink.md`). Written for option A with the recommended answers; a different pick changes the
marked lines.

---

**T12 · Mix: one strip per bus, under the Logic canvas**

Part of #373 T12. Depends on #434 (bus state, solo rule, peaks, Master). Design: `agents/design/mix.html#a`, `#empty`,
`#phone`. Mix is a view of the `bus` modules of the open Logic level. It has no document and no state of its own.

## Slice 1 · the bus has an address, the strips show it (about 1 h)

- [ ] A `bus` module gets an `id` when it is made (`shared/types/sound.ts`, validated; optional, so drafts without it
      load). Renaming the module keeps the `id`. Schema reserved with #387. *(M6)*
- [ ] The scene's and the experience's sound pass `busIdentities` built from those ids
      (`engine/src/scene/scene-sound.ts`). The same-name, same-key case of the #434 amendment passes with authored data
      instead of the fixture map.
- [ ] Logic's head has a *Mix* switch. On, a tray opens under the canvas; the choice is kept per person. *(M2)*
- [ ] The tray shows one strip per `bus` module of the open level in canvas order, the scene's own bus last as *Scene*,
      Master at the right. Master stays at the right for 0, 1 and 12 buses; the strips scroll sideways. *(M8, M9)*
- [ ] A strip shows the name and a stereo meter on the deck's model: −48 to +3 dB, linear in dB (`20 log10`), measured
      after the fader, silence at the floor. A peak line falls back in 0.25 s; *max* shows the highest level since it
      was cleared, turns red once above 0 dBFS with a lamp above the meter, and a click clears it and nothing else; the
      help says so. Master's meters are L and R after the limiter, with the ceiling as a line.
- [ ] The Mix shows the open Logic level; its head lists the levels above as tabs that move Logic there. Inside a
      group the strips are the group's inner buses, its own bus last. *(M8)*
- [ ] A bus that carries a spatial source (a source with a spatial route wired into it, directly or through a group)
      shows *3D* on its head, with the hint *Spatial sources are placed by the scene*. The source's card on the canvas
      shows the same marker. The Mix has no pan control. *(M10)*
- [ ] Master shows the experience's output mode (*Headphones* or *Speaker*) as text, read from the actual preview
      setting. It is not editable here. *(M10; the link into the Output comes with #446)*
- [ ] One meter reader, owned by the visible tray (`observeBusPeaks`, `observeOutputPeaks`). Closing the tray, hiding
      Logic or switching scenes closes every meter; nothing polls afterwards. Sound is the same with the tray open and
      closed.
- [ ] Selecting a strip selects its card (`selection.selectSound`) and the reverse; the Inspector shows that module.
- [ ] Meter zones and the head's tint follow D4. *(M3: monochrome instead if D4 is declined)*

## Slice 2 · the strips edit the graph (about 1 h)

- [ ] The fader writes the bus's `gain` through the same path as a knob on the card: heard at once, autosaved once.
      The 0 dB line runs across meter and fader and the fader ends there. *(M5)* The *gain* readout is a `ScrubNumber`
      in dB, separate from *max*; typing a dB value sets it, `-inf` is silence. Gain 0.5 reads −6.0 dB in the Mix, on the card and after reopening.
- [ ] A bus whose `gain` has a wire keeps its fader: the cap is the authored value, a second cap follows the live
      value (`stage.soundValue`), *now* reads it. *(M12)*
- [ ] *Mute* and *Solo* are the editor's switch and write the bus's `mute` and `solo`. *(M4)* Solo follows M11: soloing a bus keeps
      its send targets, the scene's bus and its feeders heard. A strip that is not heard dims, from the engine's
      `busEligible`; its fader and Mute keep their values.
- [ ] *out* lists Master, the scene's bus and every bus that would not close a loop. Choosing one replaces the bus's one
      plain `out` link.
- [ ] *+ Bus* adds a `bus` to the open level, wired to the level's end, selected.
- [ ] Adding, renaming, rewiring or removing a bus on the canvas shows in the tray without reopening, and the reverse.
- [ ] With no bus: Master alone, the line *No buses. All sound goes direct to Master.* and *+ Bus*.
- [ ] At 360 px the tray takes the sheet, Master stays pinned, controls have the touch height.
- [ ] Logic edit → Mix → playback and Mix edit → Logic → save → reopen agree on gain, mute, solo and out, in the editor
      and in the reader, on the #434 fixture.
- [ ] Help for every control in the Info view. `docs/editor.md` gets the Mix. Version and changelog.

## Moves to later tickets

| Ticket | What |
|---|---|
| Mix B · routing on the strip | the *in* list, sends as links with an amount (`busSends` from links), *+ send* |
| Mix C · channel strips | effects in order with bypass (a bus with effects is a group), *balance* (the bus's `pan`, locked at centre on a bus with spatial sources), the duck's reduction, limiter ceiling and reduction on Master |
| #446 | entering the Output from Master; setting Headphones / Speaker |
| open | pre-fader sends, strip order by hand, boost above 0 dB |

Dropped from the old #435 text: the patches list (a patch is a wire on the canvas), group navigation inside the Mix
(the Mix follows Logic's level) and editing sources from the strip.
