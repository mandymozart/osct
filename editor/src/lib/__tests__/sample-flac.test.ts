import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { decodeLosslessSample } from "../sample-lossless";

it.each([44100, 0])("decodes the complete mono recording with STREAMINFO total %i", async total => {
  const original = Uint8Array.from(readFileSync("src/lib/__tests__/fixtures/mono-44100.flac"));
  new DataView(original.buffer).setUint32(22, total);
  const before = original.slice();
  const pcm = await decodeLosslessSample(original.buffer);
  expect(pcm.sampleRate).toBe(44100);
  expect(pcm.channels).toHaveLength(1);
  expect(pcm.channels[0]).toHaveLength(44100);
  const samples = Buffer.alloc(44100 * 2);
  pcm.channels[0].forEach((v, i) => samples.writeInt16LE(Math.round(v * 32767), i * 2));
  // Independent reference from FFmpeg's signed 16-bit little-endian decode.
  expect(createHash("sha256").update(samples).digest("hex"))
    .toBe("b9783056bd26a5189fc413fce87e58060f013eac873a667deb057a6440ec0749");
  expect(Buffer.compare(original, before)).toBe(0);
  await expect(decodeLosslessSample(original.slice(0, -16).buffer)).rejects.toThrow();
});

it("rejects an unfinished unknown-total frame even after a valid 41,472-frame prefix", async () => {
  const bytes = Uint8Array.from(readFileSync("src/lib/__tests__/fixtures/mono-44100.flac"));
  expect(new DataView(bytes.buffer).getUint32(22)).toBe(0);
  // FFprobe reports the last packet at byte 17,295, with a 13-byte frame.
  const prefix = await decodeLosslessSample(bytes.slice(0, 17295).buffer);
  expect(prefix.channels[0]).toHaveLength(41472);
  await expect(decodeLosslessSample(bytes.slice(0, -1).buffer)).rejects.toThrow(/FLAC frame/);
  const damaged = bytes.slice();
  damaged[damaged.length - 1] ^= 1;
  await expect(decodeLosslessSample(damaged.buffer)).rejects.toThrow(/FLAC frame/);
  await expect(decodeLosslessSample(new Uint8Array([...bytes, 0]).buffer)).rejects.toThrow();
});
