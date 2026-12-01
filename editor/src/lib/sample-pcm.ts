/** Lossless PCM in its source clock. Check frame counts before any resampling. */
export interface SamplePcm {
  sampleRate: number;
  channels: Float32Array[];
}

type Format = {
  channels: number;
  rate: number;
  bits: number;
  little: boolean;
  floating: boolean;
  unsigned8: boolean;
  frames?: number;
};

const fourCC = (v: DataView, at: number) =>
  String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + at, 4));

function reject(reason: string): never {
  throw new Error(reason);
}

// AIFF stores sample rates as big-endian 80-bit extended precision numbers.
function extendedRate(v: DataView, at: number) {
  const exponent = v.getUint16(at);
  if (!exponent || exponent >= 0x7fff) reject("Invalid AIFF sample rate.");
  return (v.getUint32(at + 2) + v.getUint32(at + 6) / 2 ** 32) * 2 ** (exponent - 16383 - 31);
}

export function checkSampleFrames(rate: number, frames: number) {
  if (!Number.isSafeInteger(rate) || rate <= 0 || !Number.isSafeInteger(frames) || frames <= 0)
    reject("The sample needs a valid rate and at least one complete frame.");
  if (frames > rate * 60) reject("Samples can be at most 60 seconds long. Trim the lossless source and try again.");
}

export function decodePcmContainer(buffer: ArrayBuffer): SamplePcm {
  const v = new DataView(buffer);
  if (v.byteLength < 12) reject("Truncated audio container.");
  const kind = fourCC(v, 0), form = fourCC(v, 8);
  const wave = kind === "RIFF" && form === "WAVE";
  const aifc = kind === "FORM" && form === "AIFC";
  if (!wave && !aifc && !(kind === "FORM" && form === "AIFF")) reject("Expected RIFF/WAVE, AIFF or AIFC audio.");
  const end = v.getUint32(4, wave) + 8;
  if (end !== v.byteLength) reject("The audio container size does not match the file.");
  let format: Format | undefined;
  let data: { at: number; size: number } | undefined;
  for (let header = 12; header < end;) {
    if (end - header < 8) reject("Truncated audio chunk header.");
    const tag = fourCC(v, header), size = v.getUint32(header + 4, wave), at = header + 8;
    header = at + size + (size % 2);
    if (header > end) reject("Truncated " + tag + " audio chunk.");
    if (wave && tag === "fmt ") {
      if (format || size < 16) reject("Invalid WAVE format chunk.");
      const encoding = v.getUint16(at, true);
      if (encoding !== 1 && encoding !== 3) reject("Unsupported WAVE encoding " + encoding + ". Export PCM or float32 WAV.");
      format = { channels: v.getUint16(at + 2, true), rate: v.getUint32(at + 4, true), bits: v.getUint16(at + 14, true),
        floating: encoding === 3, little: true, unsigned8: true };
      const stride = format.channels * format.bits / 8;
      if (v.getUint16(at + 12, true) !== stride || v.getUint32(at + 8, true) !== stride * format.rate)
        reject("WAVE frame size or byte rate disagrees with its format.");
    } else if (!wave && tag === "COMM") {
      if (format || size < (aifc ? 22 : 18)) reject("Invalid AIFF common chunk.");
      const encoding = aifc ? fourCC(v, at + 18) : "NONE";
      if (!["NONE", "twos", "sowt"].includes(encoding)) reject("Unsupported AIFC encoding " + encoding + ". Export uncompressed PCM.");
      format = { channels: v.getUint16(at), frames: v.getUint32(at + 2), bits: v.getUint16(at + 6),
        rate: extendedRate(v, at + 8), little: encoding === "sowt", floating: false, unsigned8: false };
    } else if (wave ? tag === "data" : tag === "SSND") {
      if (data || (!wave && size < 8)) reject("Invalid or repeated sample data chunk.");
      const offset = wave ? 0 : 8 + v.getUint32(at);
      if (offset > size) reject("AIFF sound offset exceeds the data chunk.");
      data = { at: at + offset, size: size - offset };
    }
  }
  if (!format || !data) reject("Missing audio format or sample data.");
  const { bits, channels, rate, floating, little, unsigned8 } = format;
  if (channels !== 1 && channels !== 2) reject("Export the sample as mono or stereo.");
  if (!([8, 16, 24, 32].includes(bits)) || (floating && bits !== 32)) reject("Unsupported PCM precision: " + bits + " bits.");
  const bytes = bits / 8, frames = data.size / (channels * bytes);
  checkSampleFrames(rate, frames);
  if (format.frames !== undefined && frames !== format.frames) reject("AIFF frame count disagrees with its sample data.");
  const output = Array.from({ length: channels }, () => new Float32Array(frames));
  let at = data.at;
  for (let i = 0; i < frames; i++) for (const channel of output) {
    let value: number;
    if (floating) value = v.getFloat32(at, true);
    else if (bits === 8) value = (unsigned8 ? v.getUint8(at) - 128 : v.getInt8(at)) / 128;
    else if (bits === 16) value = v.getInt16(at, little) / 32768;
    else if (bits === 32) value = v.getInt32(at, little) / 2147483648;
    else {
      const high = v.getInt8(at + (little ? 2 : 0)), low = v.getUint16(at + (little ? 0 : 1), little);
      value = (high * 65536 + low) / 8388608;
    }
    if (!Number.isFinite(value)) reject("The audio contains a non-finite sample.");
    channel[i] = value;
    at += bytes;
  }
  return { sampleRate: rate, channels: output };
}
