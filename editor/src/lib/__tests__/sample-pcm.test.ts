import { describe, expect, it } from "vitest";
import { checkSampleFrames, decodePcmContainer } from "../sample-pcm";

// One stereo frame: left -1, right +0.5. Byte vectors are independent of the decoder.
function container(wave: boolean, bits: number, payload: number[], compression?: string, floating = false) {
  const name = (s: string) => [...s].map(c => c.charCodeAt(0));
  const number = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) =>
    Math.floor(value / 256 ** (wave ? i : bytes - i - 1)) & 255);
  const chunk = (tag: string, data: number[]) => [...name(tag), ...number(data.length, 4), ...data, ...(data.length % 2 ? [0] : [])];
  const format = wave
    ? [...number(floating ? 3 : 1, 2), ...number(2, 2), ...number(48000, 4), ...number(48000 * bits / 4, 4), ...number(bits / 4, 2), ...number(bits, 2)]
    : [...number(2, 2), ...number(1, 4), ...number(bits, 2), 0x40, 0x0e, 0xbb, 0x80, 0, 0, 0, 0, 0, 0, ...(compression ? [...name(compression), 0, 0] : [])];
  const content = [...name(wave ? "WAVE" : compression ? "AIFC" : "AIFF"), ...chunk(wave ? "fmt " : "COMM", format),
    ...chunk(wave ? "data" : "SSND", [...(wave ? [] : Array(8).fill(0)), ...payload])];
  return new Uint8Array([...name(wave ? "RIFF" : "FORM"), ...number(content.length, 4), ...content]).buffer;
}

describe("lossless sample source frames", () => {
  for (const bits of [8, 16, 24, 32]) {
    const zeros = Array(bits / 8 - 1).fill(0);
    const little = [...zeros, 128, ...zeros, 64], big = [128, ...zeros, 64, ...zeros];
    it.each([
      ["WAVE", container(true, bits, bits === 8 ? [0, 192] : little)],
      ["AIFF", container(false, bits, big)],
      ["AIFC NONE", container(false, bits, big, "NONE")],
      ["AIFC twos", container(false, bits, big, "twos")],
      ["AIFC sowt", container(false, bits, little, "sowt")],
    ] as const)(`decodes %s ${bits}-bit stereo`, (_, bytes) => {
      const pcm = decodePcmContainer(bytes);
      expect(pcm.sampleRate).toBe(48000);
      expect(pcm.channels.map(channel => [...channel])).toEqual([[-1], [0.5]]);
    });
  }
  it("reads IEEE float32 WAV", () => {
    const bytes = container(true, 32, [0, 0, 128, 191, 0, 0, 0, 63], undefined, true);
    expect(decodePcmContainer(bytes).channels.map(channel => channel[0])).toEqual([-1, 0.5]);
  });
  it.each([44100, 48000])("checks the exact 60-second boundary at %d Hz", rate => {
    expect(() => checkSampleFrames(rate, 60 * rate)).not.toThrow();
    expect(() => checkSampleFrames(rate, 60 * rate + 1)).toThrow("60 seconds");
  });
  it("rejects truncated chunks and identifies a compressed AIFC subtype", () => {
    expect(() => decodePcmContainer(container(true, 16, [0, 128, 0, 64]).slice(0, -1))).toThrow("size");
    expect(() => decodePcmContainer(container(false, 16, [0, 0, 0, 0], "ima4"))).toThrow("ima4");
  });
});
