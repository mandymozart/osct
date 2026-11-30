import { FloatType } from "three";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";

export function subtitleExcerpt(text: string): string | undefined {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!/^WEBVTT(?:[ \t]|\n|$)/.test(clean)) return undefined;
  const first = clean.split(/\n\s*\n/).find(block => block.split("\n").some(line =>
    /^\d[\d:.]*\s+-->\s+\d[\d:.]*/.test(line)));
  return first?.slice(0, 240);
}

export async function textPreview(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok || !response.body) throw new Error("Preview text unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (size < 8192) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, 8192 - size), { stream: true });
      size += value.length;
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
  }
}

/** A tone-mapped panorama without claiming a WebGL context. */
export async function hdrPoster(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok) throw new Error("Panorama unavailable");
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const hdr = new RGBELoader().setDataType(FloatType).parse(bytes);
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(hdr.width, 512);
  canvas.height = Math.max(1, Math.round(canvas.width * hdr.height / hdr.width));
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("Panorama unavailable");
  const image = draw.createImageData(canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const source = (Math.floor(y * hdr.height / canvas.height) * hdr.width + Math.floor(x * hdr.width / canvas.width)) * 4;
      const target = (y * canvas.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const linear = Math.max(0, hdr.data[source + channel]);
        image.data[target + channel] = 255 * (linear / (1 + linear)) ** (1 / 2.2);
      }
      image.data[target + 3] = 255;
    }
  }
  draw.putImageData(image, 0, 0);
  return canvas.toDataURL("image/webp", .82);
}
