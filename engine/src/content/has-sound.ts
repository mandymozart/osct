/**
 * Whether the content has any sound for the scene's sound engine (#477) – the reader loads the engine's chunk only then:
 * a sound graph with at least one module (`logic.sound` of the experience or of a scene), a placed sound (an entity's
 * `sound` component) or a Spatial Source (`spatialAudio`) anywhere in the content; an entity used by reference counts
 * where it is used. A plugin's sound modules count once a graph places them (they cannot sound outside one), so a
 * plugin that only declares `soundModules` does not load the engine. Videos keep their own sound (not the engine's).
 */
export function contentHasSound(config: unknown): boolean {
  const library = isObject(config) && isObject(config.entities) ? config.entities : {};
  const seenRefs = new Set<string>();
  const walk = (value: unknown, key?: string): boolean => {
    if (Array.isArray(value)) return value.some(item => walk(item));
    if (!isObject(value)) return false;
    if (key === "logic" && isObject(value.sound) && isObject(value.sound.modules) && Object.keys(value.sound.modules).length > 0) return true;
    if (key === "spatialAudio") return true;
    if (value.type === "sound") return true;
    if (typeof value.ref === "string" && !seenRefs.has(value.ref) && Object.prototype.hasOwnProperty.call(library, value.ref)) {
      seenRefs.add(value.ref);
      if (walk(library[value.ref])) return true;
    }
    // The entity library itself is walked only where it is used (by reference)
    return Object.entries(value).some(([name, item]) => !(value === config && name === "entities") && walk(item, name));
  };
  return walk(config);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
