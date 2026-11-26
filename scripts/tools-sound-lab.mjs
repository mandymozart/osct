import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const fixture = join(root, "fixtures/sound-lab");
const local = join(fixture, ".local");
const screen = join(local, "entries/screen");
const demo = join(root, "fixtures/demo/entries/screen");
const models = join(root, "agents/design/claw-faces");
mkdirSync(screen, { recursive: true });
cpSync(join(fixture, "plugins"), join(local, "plugins"), { recursive: true });
cpSync(join(fixture, "scenes"), join(local, "scenes"), { recursive: true });
for (const file of ["experience.yaml", "FIXTURE.md"]) copyFileSync(join(fixture, file), join(local, file));
for (const file of ["target.jpg", "v1.mp4", ...["de", "en", "fr", "nl"].map(lang => `v1.${lang}.vtt`)]) {
  copyFileSync(join(demo, file), join(screen, file));
}

function fallbackModel(file) {
  const points = [-1, -1, -1, 1, -1, -1, 0, 1, -1, 0, 0, 1].map(value => value * .45);
  const indices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3];
  const bin = Buffer.alloc(72);
  points.forEach((value, i) => bin.writeFloatLE(value, i * 4));
  indices.forEach((value, i) => bin.writeUInt16LE(value, 48 + i * 2));
  const json = JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 24 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-.45, -.45, -.45], max: [.45, .45, .45] },
      { bufferView: 1, componentType: 5123, count: 12, type: "SCALAR" },
    ],
  });
  const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, " "));
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + padded.length + bin.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binary = Buffer.alloc(8);
  binary.writeUInt32LE(bin.length, 0);
  binary.writeUInt32LE(0x004e4942, 4);
  writeFileSync(file, Buffer.concat([header, padded, binary, bin]));
}

let entry = readFileSync(join(fixture, "entries/screen/entry.yaml"), "utf8");
for (const file of ["lfo.glb", "claw.glb"]) {
  if (existsSync(join(models, file))) copyFileSync(join(models, file), join(screen, file));
  else {
    fallbackModel(join(screen, file));
    if (file === "lfo.glb") entry = entry.replaceAll("meshes: [tripo_part_30]", "point: [0, 0, 0], radius: 1");
    if (file === "claw.glb") entry = entry.replace("meshes: [tripo_part_2]", "point: [0, 0, 0], radius: 1");
  }
}
writeFileSync(join(screen, "entry.yaml"), entry);
const rate = 24000;
const frames = rate * 4;
const wav = Buffer.alloc(44 + frames * 2);
wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36);
wav.writeUInt32LE(frames * 2, 40);
for (let i = 0; i < frames; i++) {
  const t = i / rate;
  const phase = 2 * Math.PI * 220 * t;
  const fade = Math.min(1, t / .02, (4 - t) / .1);
  wav.writeInt16LE(Math.round(fade * (9000 * Math.sin(phase) + 2500 * Math.sin(phase * 2))), 44 + i * 2);
}
writeFileSync(join(screen, "tide.wav"), wav);

if (process.argv.includes("--assets")) process.exit(0);
const env = { ...process.env, OSCT_CONTENT_DIR: local, VITE_CONTENT_BASE_URL: "", VITE_EXPERIENCE: "sound-lab", OSCT_ENV: "local", OSCT_CONTENT_STORE: "local" };
const options = { stdio: "inherit", shell: process.platform === "win32", env };
const run = (dir, ...args) => spawnSync("npm", args, { ...options, cwd: join(root, dir) });
const build = run("scripts", "run", "start");
if (build.status !== 0) process.exit(build.status ?? 1);
if (process.argv.includes("--build")) process.exit(0);

const services = [
  ["client", "dev:http", "--", "--host", "127.0.0.1", "--port", "5174", "--strictPort"],
  ["client", "dev:api"],
  ["editor", "dev", "--", "--host", "127.0.0.1", "--port", "5175", "--strictPort"],
].map(([dir, ...args]) => spawn("npm", ["run", ...args], { ...options, cwd: join(root, dir) }));
function stop(code) {
  for (const child of services) child.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
services.forEach(child => child.on("exit", code => stop(code ?? 1)));

