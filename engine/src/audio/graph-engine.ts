import type { AudioGraphEngine } from "./context";
import { enableModulation } from "./modulation";
import { impulseLoader } from "./impulse-loader";
import { applySound } from "./sound";
import { prepareMasterLimiter } from "./prepare-master-limiter";

/**
 * The sound engine behind an audio lease (`acquireAudio(soundGraphEngine)`): the master limiter's and the modulation's
 * worklets, and `applySound` with a per-lease impulse cache. Only the scene's sound (and the editor) import it – in the
 * reader it lives in the sound chunk, loaded only for an experience with sound (#477).
 */
export const soundGraphEngine: AudioGraphEngine = {
  async prepare(context) {
    const [limiter] = await Promise.all([prepareMasterLimiter(context), enableModulation(context)]);
    return limiter;
  },
  builder(context) {
    const loadImpulse = impulseLoader(context, async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`IR request failed (${response.status}): ${url}`);
      return response.arrayBuffer();
    });
    return (sound, options) => applySound(sound, { loadImpulse, ...options });
  },
};
