import { checkSampleFrames, decodePcmContainer, type SamplePcm } from "./sample-pcm";

/** STREAMINFO describes the source clock, channel count, bit depth and 36-bit total sample count. */
async function decodeFlac(bytes: Uint8Array): Promise<SamplePcm> {
  if (bytes.length < 42 || (bytes[4] & 127) !== 0 || bytes[5] || bytes[6] || bytes[7] !== 34)
    throw new Error("Missing or truncated FLAC STREAMINFO.");
  const rate = bytes[18] * 4096 + bytes[19] * 16 + (bytes[20] >>> 4);
  const count = ((bytes[20] >>> 1) & 7) + 1;
  const bits = ((bytes[20] & 1) * 16 + (bytes[21] >>> 4)) + 1;
  const total = (bytes[21] & 15) * 2 ** 32 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(22);
  if (count > 2 || (bits !== 16 && bits !== 24)) throw new Error("Export a mono or stereo 16- or 24-bit FLAC.");
  checkSampleFrames(rate, total || 1);

  const { FLACDecoder } = await import("@wasm-audio-decoders/flac");
  const decoder = new FLACDecoder();
  const chunks = Array.from({ length: count }, () => [] as Float32Array[]);
  let frames = 0;
  const append = (result: Awaited<ReturnType<typeof decoder.decode>>) => {
    if (result.errors.length) throw new Error("Corrupt FLAC frame: " + result.errors[0].message);
    if (!result.samplesDecoded) return;
    if (result.sampleRate !== rate || result.channelData.length !== count || result.bitDepth !== bits)
      throw new Error("FLAC frames disagree with STREAMINFO.");
    frames += result.samplesDecoded;
    checkSampleFrames(rate, frames);
    for (const [channel, data] of result.channelData.entries()) chunks[channel].push(data);
  };
  try {
    await decoder.ready;
    for (let i = 0; i < bytes.length; i += 16384) append(await decoder.decode(bytes.subarray(i, i + 16384)));
    append(await decoder.flush());
  } finally {
    decoder.free();
  }
  checkSampleFrames(rate, frames);
  if (total && frames !== total) throw new Error("FLAC frame count disagrees with STREAMINFO.");
  return { sampleRate: rate, channels: chunks.map(parts => {
    const channel = new Float32Array(frames);
    let offset = 0;
    for (const part of parts) { channel.set(part, offset); offset += part.length; }
    return channel;
  }) };
}

export function decodeLosslessSample(buffer: ArrayBuffer): Promise<SamplePcm> {
  const bytes = new Uint8Array(buffer);
  return bytes[0] === 102 && bytes[1] === 76 && bytes[2] === 97 && bytes[3] === 67
    ? decodeFlac(bytes) : Promise.resolve(decodePcmContainer(buffer));
}
