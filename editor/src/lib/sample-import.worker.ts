import { decodeLosslessSample } from "./sample-lossless";
import { encodeSampleLevels } from "./sample-mp3";

self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const pcm = await decodeLosslessSample(await event.data.arrayBuffer());
    const levels = await encodeSampleLevels(pcm);
    self.postMessage({ levels, frames: pcm.channels[0].length, rate: pcm.sampleRate, channels: pcm.channels.length });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
