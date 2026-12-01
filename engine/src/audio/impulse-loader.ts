/** A published IR identifies the delivered bytes independently of sampler quality. */
export interface ImpulseAsset {
  url: string;
  sha256: string;
}

/** Bound to one audio context. Failed reads never populate the decoded buffer cache. */
export function impulseLoader(context: BaseAudioContext, read: (url: string) => Promise<ArrayBuffer>) {
  const decoded = new Map<string, Promise<AudioBuffer>>();
  const trimmed = new WeakMap<AudioBuffer, { frames: number; buffer: AudioBuffer }>();
  return async (asset: ImpulseAsset, seconds: number): Promise<AudioBuffer> => {
    if (!asset.url || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error("Missing pinned IR URL or SHA-256.");
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error("Invalid IR length.");
    let pending = decoded.get(asset.sha256);
    if (!pending) {
      pending = read(asset.url).then(async bytes => {
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hex = Array.from(digest, value => value.toString(16).padStart(2, "0")).join("");
        if (hex !== asset.sha256) throw new Error("IR delivery SHA-256 mismatch.");
        const buffer = await context.decodeAudioData(bytes);
        if (buffer.numberOfChannels !== 1 && buffer.numberOfChannels !== 2) throw new Error("Expected a mono or stereo IR.");
        return buffer;
      }).catch(error => { decoded.delete(asset.sha256); throw error; });
      decoded.set(asset.sha256, pending);
    }
    const buffer = await pending;
    const frames = seconds === 0 ? buffer.length : Math.max(1, Math.min(buffer.length, Math.round(seconds * buffer.sampleRate)));
    if (frames === buffer.length) return buffer;
    const previous = trimmed.get(buffer);
    if (previous?.frames === frames) return previous.buffer;
    const prefix = context.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) prefix.copyToChannel(buffer.getChannelData(c).subarray(0, frames), c);
    // Dragging the trim control through many lengths must not retain every prefix.
    trimmed.set(buffer, { frames, buffer: prefix });
    return prefix;
  };
}
