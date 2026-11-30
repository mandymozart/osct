import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../../../", import.meta.url);
const fixture = new URL("fixtures/sound-lab/plugins/", root);
const factory = new URL("server/api/src/factory/osct/plugins/", root);
const banner = "// Composed from fixtures/sound-lab/plugins. See editor/tools/factory/compose-sama-voices.mjs.\n";
const voiceFiles = ["voices.ts", "runtime.ts"];
const standalone = [
  ["fm", "samaFm"], ["pluck", "samaPluck"], ["grain", "samaGrain"],
  ["wind", "samaWind"], ["noise", "samaNoise"], ["sine", "samaSine"],
];

const source = async path => (await readFile(new URL(path, fixture), "utf8")).replaceAll("\r\n", "\n");
const localBody = code => code.replace(/^import .*;\n/gm, "").replace(/^export /gm, "").trim();
const voiceBody = (await Promise.all(voiceFiles.map(file => source("sama-voice/" + file))))
  .map(localBody).join("\n\n");
const registration = (type, voice) => [
  "export function register(api: PluginApi) {",
  `  api.registerSoundModule(${JSON.stringify(type)}, voiceSpec(${voice}), voiceFactory(${voice}));`,
  "}", "",
].join("\n");

const voiceSource = entry => banner +
  'import type { PluginApi, SoundFactory } from "osct-plugin-api";\n\n' +
  voiceBody + "\n\n" + entry;
const outputs = [
  ["sama-voice", voiceSource(registration("samaVoice", ""))],
  ...standalone.map(([voice, type]) => ["sama-" + voice, voiceSource(registration(type, JSON.stringify(voice)))]),
  ["sama-lfo", banner + await source("sama-lfo/index.ts")],
];

const check = process.argv.includes("--check");
for (const [id, content] of outputs) {
  const directory = new URL(id + "/", factory);
  const file = new URL("index.ts", directory);
  if (check) {
    const found = await readFile(file, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    if (found.replaceAll("\r\n", "\n") !== content) {
      console.error("Stale Sama source " + fileURLToPath(file));
      process.exitCode = 1;
    }
  } else {
    await mkdir(directory, { recursive: true });
    await writeFile(file, content);
  }
}
