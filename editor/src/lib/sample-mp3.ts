import { MEDIA_LEVELS } from "@shared/types/media-levels";
import { checkSampleFrames, type SamplePcm } from "./sample-pcm";

/** This module is loaded by the sample-import worker. LAME resamples all levels to the same delivery clock. */
export async function encodeSampleLevels(pcm: SamplePcm) {
  const { sampleRate, channels } = pcm;
  const frames = channels[0]?.length ?? 0;
  checkSampleFrames(sampleRate, frames);
  if (channels.length > 2 || channels.some(channel => channel.length !== frames))
    throw new Error("Expected mono or stereo PCM with equal channel lengths.");

  const { createMp3Encoder } = await import("wasm-media-encoders");
  const encoder = await createMp3Encoder();
  return MEDIA_LEVELS.audio.map(level => {
    encoder.configure({ channels: channels.length as 1 | 2, sampleRate, outputSampleRate: 44100, bitrate: level });
    const parts: ArrayBuffer[] = [];
    for (let start = 0; start < frames; start += 8192) {
      const block = channels.map(channel => channel.subarray(start, start + 8192));
      const bytes = encoder.encode(block);
      if (bytes.length) parts.push(new Uint8Array(bytes).buffer);
    }
    const tail = encoder.finalize();
    if (tail.length) parts.push(new Uint8Array(tail).buffer);
    return { level, file: new Blob(parts, { type: "audio/mpeg" }) };
  });
}
