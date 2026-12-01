import { controlMapping, modulatedValue, octaveLink } from "@engine/audio/control-mapping";
import { resolveSoundPort, SOUND_MODULES, soundModuleSpec, type SoundData, type SoundModuleData, type SoundPort } from "@shared/types/sound";

/** The outer rail shows the reachable inlet values across all wired source ranges.
 * Use the audio engine's mapping for depth, curve, destination units and clipping. */
export function soundRanges(sound: SoundData | undefined, nodes: Record<string, SoundModuleData>) {
  /** Per inlet: the linear and the octave sum (#472) across the wired source ranges, low and high. */
  const ranges = new Map<string, [number, number, number, number]>();
  const groups = sound?.compounds;
  const modules = { ...sound?.modules, ...nodes };
  const specAt = (at: string) => soundModuleSpec(modules[at]?.module ?? (at === "page" ? "bus" : at === "master" ? "master" : ""));
  const portKey = (port: SoundPort) => JSON.stringify([port.at, port.item]);
  for (const wire of sound?.links ?? []) {
    if (!("item" in wire.from)) continue;
    const from = resolveSoundPort(wire.from, groups), to = resolveSoundPort(wire.to, groups);
    if (!from || !to) continue;
    const source = specAt(from.at);
    const outlet = source?.interface[from.item];
    const target = specAt(to.at)?.interface[to.item];
    if (!source || outlet?.direction !== "out" || outlet.signal !== "control" || target?.signal !== "control" || target.direction === "out") continue;
    const key = portKey(to);
    const sum = ranges.get(key);
    if (sum && target.accepts === "one") continue;
    const bipolar = source === SOUND_MODULES.stick || source === SOUND_MODULES.lfo;
    const map = controlMapping(wire, outlet, target, bipolar);
    const a = map(outlet.min ?? (bipolar ? -1 : 0)), b = map(outlet.max ?? 1);
    const [lo, hi, octaveLo, octaveHi] = sum ?? [0, 0, 0, 0];
    ranges.set(key, octaveLink(wire, target) ? [lo, hi, octaveLo + Math.min(a, b), octaveHi + Math.max(a, b)]
      : [lo + Math.min(a, b), hi + Math.max(a, b), octaveLo, octaveHi]);
  }
  return (at: string, item: string, base: number): [number, number] | undefined => {
    const end = resolveSoundPort({ at, item }, groups);
    if (!end) return;
    const sum = ranges.get(portKey(end));
    const spec = specAt(end.at)?.interface[end.item];
    if (!sum || !spec) return;
    const limit = (offset: number, octaves: number) => {
      const result = modulatedValue(spec, base, offset, octaves);
      return spec.integer ? Math.round(result) : result;
    };
    return [limit(sum[0], sum[2]), limit(sum[1], sum[3])];
  };
}
