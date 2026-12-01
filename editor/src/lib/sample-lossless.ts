import { checkFlacFrameSize } from "./sample-flac-frame";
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
  const { default: CodecParser } = await import("codec-parser");
  const parser = new CodecParser("audio/flac", { enableFrameCRC32: false });
  let start = 4;
  let lastMetadata = false;
  while (!lastMetadata) {
    if (start + 4 > bytes.length) throw new Error("Truncated FLAC metadata.");
    lastMetadata = !!(bytes[start] & 128);
    start += 4 + bytes[start + 1] * 65536 + bytes[start + 2] * 256 + bytes[start + 3];
  }
  if (start >= bytes.length) throw new Error("Missing FLAC frames.");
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
    let consumed = start;
    async function parse(chunk: Uint8Array) {
      const parsed = parser.parseChunk(chunk);
      for (let next = parsed.next(); !next.done; next = parsed.next()) {
        if (consumed === bytes.length) break;
        const { data, samples } = next.value;
        if (data.length > bytes.length - consumed || !data.every((v, i) => v === bytes[consumed + i]))
          throw new Error("Corrupt or skipped FLAC frame.");
        checkFlacFrameSize(data, samples, bits, count);
        const result = await decoder.decodeFrames([data]);
        if (result.samplesDecoded !== samples) throw new Error("Incomplete FLAC frame.");
        append(result);
        consumed += data.length;
      }
    }
    for (let i = start; i < bytes.length; i += 16384) await parse(bytes.subarray(i, i + 16384));
    // The parser validates a frame footer against the following header. Supply a header
    // as lookahead at EOF; only contiguous bytes of the original can reach the decoder.
    const lookahead = new Uint8Array(32);
    lookahead.set(bytes.subarray(start, start + lookahead.length));
    await parse(lookahead);
    if (consumed !== bytes.length) throw new Error("Incomplete or corrupt final FLAC frame.");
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
