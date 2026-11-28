import { decodeLosslessSample } from "./sample-lossless";
import { encodeSampleLevels } from "./sample-mp3";

self.onmessage = async (event: MessageEvent<{ file: File; serverLimit: number }>) => {
  try {
    const pcm = await decodeLosslessSample(await event.data.file.arrayBuffer());
    const frames = pcm.channels[0].length, channels = pcm.channels.length;
    if (frames * channels * 4 <= event.data.serverLimit) {
      const interleaved = new Float32Array(frames * channels);
      for (let c = 0; c < channels; c++) {
        for (let i = 0; i < frames; i++) interleaved[i * channels + c] = pcm.channels[c][i];
      }
      self.postMessage({ pcm: new Blob([interleaved]), frames, channels, rate: pcm.sampleRate });
      return;
    }
    const levels = await encodeSampleLevels(pcm);
    self.postMessage({ levels, frames: pcm.channels[0].length, rate: pcm.sampleRate, channels: pcm.channels.length });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
