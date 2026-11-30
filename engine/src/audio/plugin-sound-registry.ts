import type { SoundModuleSpec } from "@shared/types/sound";
import type { Factory } from "./runtime";

/**
 * The plugins' own sound modules (`api.registerSoundModule`, plugin API 4.5): written by the plugin loader, read by the graph
 * builder (`applySound`). Its own module so a plugin registers at once – also in the reader before (or without) the sound
 * chunk (#477); the graph that places the module is only built once the chunk is there.
 */
export const pluginSoundFactories = new Map<string, { owner: string; spec: SoundModuleSpec; factory: Factory }>();
