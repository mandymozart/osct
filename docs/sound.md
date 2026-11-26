# Sound networks

Sound modules run with Logic. An **Interface** describes the module's inputs and outputs. Control inputs have a range
and a default, audio inputs mix, and an event input fires when it receives an event. An inlet can accept one connection
or many. A control input adds its incoming signals, with each wire's depth from −1 to 1, to its own value and clamps the
result to its range.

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
| LFO | `freq`, `amp`, `phase`, `offset`, `rate` → control `out`. Settings also include `wave` and `invert`. |
| Sampler | `pitch`, `start`, `length`, `pan`, `volume`, `attack`, `release`, events `trigger` and `reverse` → audio `out`. The `sample` setting names an audio file. |
| Video | The node's current video → audio `out`. |
| Follower | Audio `in`, `attack`, `release` → control `out` between 0 and 1. |
| VCA | Audio `in`, control `gain` → audio `out`. |
| Bus | Audio `in`, control `gain`, events `hold` and `resume` → audio `out`. |
| Master | Audio `in`, control `gain` → limited output. |

A scene has a **page bus** at `page`. It holds when the final tracked target is lost and resumes when a target is found.
A wire into `page.hold` or `page.resume` replaces the corresponding default. A held sample resumes from its saved
playhead and the LFOs continue from their held phase. Each page bus ends at the **Master**, the implicit experience output.
The reader's Sounds switch mutes the graph.

A module's **node face** is its card and ports on the Logic canvas. Its **Inspector face** lists its settings and feeds.
Its **body face** can expose an interface item through a **pore** on a named mesh or at a local point. When both ends
of a link have pores, a hose joins them on stage. Pressing an event pore fires its input and takes precedence over the node's tap.
Reader interactions do not save changes to the draft.

Run the local [sound lab](../fixtures/sound-lab/README.md) to try the video, sampler, modulation, and ducking together.
Module interiors, face creation and mapping, and body gestures beyond press are subsequent work.
