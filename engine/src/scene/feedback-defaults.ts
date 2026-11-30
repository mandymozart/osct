import type { SoundData, SoundLink, SoundModuleData } from "@shared/types/sound";
import { hapticDestination } from "@shared/types/sound";
import type { FeedbackCue } from "./feedback-route";

/**
 * The reader's default feedback cues as sources of the experience's sound graph (#428). In the reader with sound, each of
 * `ui.tick`, `ui.tap`, `ui.found` and `ui.unlock` that has no authored sound wire gets one in-memory sampler playing the
 * app's own `<base>assets/sounds/<cue>.wav` straight into the Master, at the cue's gain (0.5 / 0.7 / 0.8 / 0.9 – the
 * gains of the former direct path) on each output channel: the sampler's centred pan spreads the mono file at −3 dB per
 * channel (equal power), so its `volume` is the gain × √2 and each channel carries gain × WAV, as the direct path's
 * up-mixed mono did. Attack and release are 0: the WAV's own onset sounds at that gain from its first frame; the sampler's
 * 3 ms end de-click is the only change to the file. The files peak at 0.26 at most, far below the Master's limiter. The authored data is never changed: the composed
 * graph is a new object, the same one for the same document (an unchanged graph is not rebuilt on a scan remount).
 *
 * Their ids (`#ui-<cue>`) cannot be authored (an authored id is a letter and letters or digits), so they never collide with
 * the author's modules. An authored unqualified `ui.<cue>` wire into anything but a haptic replaces that cue's default;
 * the other defaults and every authored link stay. A haptic wire is the feedback service's own (#443) and replaces nothing.
 */
export const DEFAULT_CUE_GAINS: Readonly<Record<FeedbackCue, number>> = { tick: 0.5, tap: 0.7, found: 0.8, unlock: 0.9 };

export const defaultCueModule = (cue: FeedbackCue): string => `#ui-${cue}`;

const composed = new WeakMap<SoundData, Map<string, SoundData>>();
const none: SoundData = { modules: {}, links: [] };

/** The experience graph the reader runs: the authored one with the default cue of every cue it does not sound itself */
export function withDefaultCues(sound: SoundData | undefined, base: string): SoundData {
  const authored = sound ?? none;
  const byBase = composed.get(authored) ?? new Map<string, SoundData>();
  composed.set(authored, byBase);
  const cached = byBase.get(base);
  if (cached) return cached;
  const sounded = new Set(authored.links.flatMap(link =>
    "event" in link.from && !link.from.at && !hapticDestination(authored, link.to) ? [link.from.event] : []));
  const modules: Record<string, SoundModuleData> = { ...authored.modules };
  const links: SoundLink[] = [...authored.links];
  for (const [cue, volume] of Object.entries(DEFAULT_CUE_GAINS) as Array<[FeedbackCue, number]>) {
    if (sounded.has(`ui.${cue}`)) continue;
    const at = defaultCueModule(cue);
    modules[at] = { module: "sampler", values: { sample: `${base}assets/sounds/${cue}.wav`, volume: volume * Math.SQRT2, attack: 0, release: 0, length: 4 } };
    links.push({ from: { event: `ui.${cue}` }, to: { at, item: "trigger" } }, { from: { at, item: "out" }, to: { at: "master", item: "in" } });
  }
  const effective = { ...authored, modules, links };
  byBase.set(base, effective);
  return effective;
}
