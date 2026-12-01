import { writeFileSync } from "node:fs";
import { join } from "node:path";

const rate = 24000;
const frames = 4 * rate;

function writeWav(path, channels, sample) {
  const stride = 2 * channels;
  const wav = Buffer.alloc(44 + frames * stride);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * stride, 28);
  wav.writeUInt16LE(stride, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * stride, 40);
  for (let frame = 0; frame < frames; frame++) {
    const values = sample(frame);
    values.forEach((value, channel) => wav.writeInt16LE(Math.round(value * 32767), 44 + frame * stride + channel * 2));
  }
  writeFileSync(path, wav);
}

export function writeClawProofCues(directory) {
  let noiseSeed = 426;
  let previousNoise = 0;
  const click = new Float32Array(frames);
  const scrape = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    const time = (frame / rate + 0.92) % 1.1;
    if (time < 0.045) {
      click[frame] = 0.56 * Math.min(1, time / 0.001) * Math.exp(-time / 0.009)
        * (0.7 * Math.sin(2 * Math.PI * 1820 * time) + 0.3 * Math.sin(2 * Math.PI * 3510 * time));
    }
    noiseSeed = (Math.imul(1664525, noiseSeed) + 1013904223) >>> 0;
    const noise = noiseSeed / 2147483648 - 1;
    previousNoise += 0.28 * (noise - previousNoise);
    const offset = time - 0.2;
    if (offset > 0 && offset < 0.36) {
      const envelope = Math.sin(Math.PI * offset / 0.36) ** 2;
      scrape[frame] = 0.48 * envelope * previousNoise * (0.78 + 0.22 * Math.sin(180 * offset));
    }
    // Leave a short quiet tail before the four-second sampler boundary.
    const tail = Math.max(0, Math.min(1, (3.8 - frame / rate) / 0.06));
    click[frame] *= tail;
    scrape[frame] *= tail;
  }
  writeWav(join(directory, "claw-mono.wav"), 1, frame => [click[frame] + scrape[frame]]);
  writeWav(join(directory, "claw-stereo.wav"), 2, frame => [click[frame], scrape[frame]]);
}
