import { hapticDestination, type SoundData } from "@shared/types/sound";

/**
 * Whether the content has any sound for the scene's sound engine (#477) – the reader loads the engine's chunk only then:
 * a sound graph the engine has to run (`logic.sound` of the experience or of a scene), a placed sound (an entity's
 * `sound` component) or a Spatial Source (`spatialAudio`) anywhere in the content; an entity used by reference counts
 * where it is used. A plugin's sound modules count once a graph places them (they cannot sound outside one), so a
 * plugin that only declares `soundModules` does not load the engine. Videos keep their own sound (not the engine's).
 *
 * Haptics (#443): the experience graph's `haptic` placements wired only from unqualified `ui.*` cues are read from the
 * document by the reader's FeedbackService (`authoredHaptic`) – the running graph ignores those wires – so an experience
 * whose only graph modules are such haptics does not load the engine. A haptic with any other source (a sampler's event,
 * an LFO, a qualified `ui.*`) or in a scene graph needs the running graph, and loads it.
 */
export function contentHasSound(config: unknown): boolean {
  const library = isObject(config) && isObject(config.entities) ? config.entities : {};
  const experience = isObject(config) && isObject(config.experience) ? config.experience : undefined;
  const seenRefs = new Set<string>();
  const walk = (value: unknown, key?: string, parent?: unknown): boolean => {
    if (Array.isArray(value)) return value.some(item => walk(item));
    if (!isObject(value)) return false;
    if (key === "logic" && isObject(value.sound) && graphNeedsEngine(value.sound, parent === experience)) return true;
    if (key === "spatialAudio") return true;
    if (value.type === "sound") return true;
    if (typeof value.ref === "string" && !seenRefs.has(value.ref) && Object.prototype.hasOwnProperty.call(library, value.ref)) {
      seenRefs.add(value.ref);
      if (walk(library[value.ref])) return true;
    }
    // The entity library itself is walked only where it is used (by reference)
    return Object.entries(value).some(([name, item]) => !(value === config && name === "entities") && walk(item, name, value));
  };
  return walk(config);
}

/** A graph the engine has to run: any module but a haptic, or a haptic that more than the document's `ui.*` cues reach */
function graphNeedsEngine(sound: Record<string, unknown>, experience: boolean): boolean {
  const modules = isObject(sound.modules) ? sound.modules : {};
  if (!Object.keys(modules).length) return false;
  if (!experience) return true;
  if (Object.values(modules).some(module => !isObject(module) || module.module !== "haptic")) return true;
  const graph = sound as unknown as SoundData;
  return (Array.isArray(graph.links) ? graph.links : []).some(link => {
    if (!isObject(link) || !isObject(link.to) || !hapticDestination(graph, link.to)) return false;
    const from: unknown = link.from;
    return !(isObject(from) && typeof from.event === "string" && from.event.startsWith("ui.") && from.at === undefined);
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
