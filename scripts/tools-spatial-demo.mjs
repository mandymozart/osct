import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build, transform } from 'esbuild';

const { positionals } = parseArgs({ allowPositionals: true });
const [draftFile, assetStore, publishedCode, output, assetBase] = positionals;
if (!assetBase || positionals.length !== 5) {
  throw new Error('Usage: node scripts/tools-spatial-demo.mjs <frozen demo.json> <content-store> <published plugin folder> <new output folder> <http(s) asset base>');
}
const base = new URL(assetBase.endsWith('/') ? assetBase : assetBase + '/');
if (!['http:', 'https:'].includes(base.protocol) || base.search || base.hash) throw new Error('Expected an HTTP(S) asset base URL');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const draft = JSON.parse(await readFile(draftFile, 'utf8'));
const config = draft.configuration;
const screen = config.entries.find(entry => entry.scene === 'the-switch' && entry.target?.id === 'screen');
const claw = screen?.target.entity?.children?.[2];
const sampler = claw?.components?.find(part => part.type === 'sound');
if (config.experience.id !== 'demo' || sampler?.module !== 'librarySampler' || !sampler.src?.endsWith('/v1.wav')) {
  throw new Error('Expected the frozen author-owned demo with the Claw at the-switch / screen/2');
}
const sources = new Map(draft.sources.map(source => [source.id, source]));
const old = sources.get('sampler')?.files[0]?.text.replaceAll('\r\n', '\n');
if (!old || hash(old) !== '28351cd76ef49247b058939f780e45b3f842335cc05dc57da64a6ff6409cde0f') {
  throw new Error('Expected the pinned project sampler source');
}

// Apply the accepted #424 adapter to the demo's project source. Verify the exact
// adapted bytes before giving the local copy its own provider ID and sound type.
const adapted = old
  .replace('PluginApi, SoundFactory', 'PluginApi, SoundFactory, SpatialAudioTap')
  .replace('  const voices =', `  const voiceSum = context.createGain();
  voiceSum.channelCount = 1;
  voiceSum.channelCountMode = "explicit";
  voiceSum.channelInterpretation = "discrete";
  voiceSum.connect(output);
  let tapReady: ((tap: SpatialAudioTap) => void) | undefined;
  const voices =`)
  .replace('      buffer = decoded;', `      buffer = decoded;
      voiceSum.channelCount = decoded.numberOfChannels;
      const ready = tapReady;
      tapReady = undefined;
      ready?.({ output: voiceSum, channelCount: decoded.numberOfChannels });`)
  .replace('gain.connect(output);', 'gain.connect(voiceSum);')
  .replace('    output,', `    output,
    onSpatialTap(ready) {
      if (disposed) return;
      if (buffer) ready({ output: voiceSum, channelCount: buffer.numberOfChannels });
      else tapReady = ready;
    },`)
  .replace('      disposed = true;', '      disposed = true;\n      tapReady = undefined;')
  .replace('      output.disconnect();', '      voiceSum.disconnect();\n      output.disconnect();');
if (hash(adapted) !== '25607a30802bb0e0f590889fcba593361e98b22578f8db64960965d95c903c57') {
  throw new Error('Adapted sampler bytes differ from the accepted project sampler tap');
}
const provider = 'sampler-spatial-458';
const moduleType = 'librarySamplerSpatial';
sources.set(provider, { id: provider, files: [{
  name: 'index.ts', text: adapted.replace('registerSoundModule("librarySampler"', `registerSoundModule("${moduleType}"`),
}] });
sampler.module = moduleType;
(claw.children ??= []).push({
  type: 'group', name: 'Spatial Source', assets: [], spatialAudio: { widthMetres: .2, mode: 'speakers' },
});

const { outputFiles } = await build({
  stdin: {
    contents: `export { assertGameConfiguration } from './shared/guards/game-config';
      export { CONTENT_SCHEMA_VERSION } from './shared/types/game-config';
      export { PLUGIN_API_VERSION } from './shared/types/plugins';`,
    resolveDir: resolve(import.meta.dirname, '..'),
  },
  bundle: true, format: 'esm', write: false,
});
const importCode = code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const { assertGameConfiguration, CONTENT_SCHEMA_VERSION, PLUGIN_API_VERSION } = await importCode(outputFiles[0].text);
config.version.schema = CONTENT_SCHEMA_VERSION;

const files = new Map();
const useFile = (name, load) => {
  if (name.split('/').some(part => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
    throw new Error(`Invalid output asset path ${name}`);
  }
  files.set(name, load);
  return new URL(name, base).href;
};
const urlMap = new Map();
function mirror(value) {
  if (typeof value !== 'string' || !/^https?:\/\//.test(value)) return value;
  if (urlMap.has(value)) return urlMap.get(value);
  const url = new URL(value);
  const path = decodeURIComponent(url.pathname);
  let address = value;
  if (url.origin === 'http://127.0.0.1:8080' && path.startsWith('/api/content/assets/demo/')) {
    const name = path.slice('/api/content/'.length);
    address = useFile(name, target => copyFile(resolve(assetStore, name), target));
  } else if (url.origin === 'https://buildingfictions.b-cdn.net' &&
      (path.startsWith('/assets/demo/') || path.startsWith('/demo/c30733efb73f/assets/content/'))) {
    address = useFile(path.slice(1), async target => {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      await writeFile(target, Buffer.from(await response.arrayBuffer()));
    });
  }
  urlMap.set(value, address);
  return address;
}

const compiled = new Map(config.plugins.map(plugin => [plugin.id, {
  ...plugin,
  src: useFile(`plugins/${plugin.id}/${basename(new URL(plugin.src).pathname)}`, target =>
    copyFile(resolve(publishedCode, basename(new URL(plugin.src).pathname)), target)),
}]));
for (const { id, files: sourceFiles } of sources.values()) {
  if (sourceFiles.length !== 1 || sourceFiles[0].name !== 'index.ts') throw new Error(`Expected one frozen source for ${id}`);
  const { code } = await transform(sourceFiles[0].text, { loader: 'ts', format: 'esm', sourcefile: 'index.ts' });
  const soundModules = {};
  if (['lfo', 'sampler', 'voice-sidechain', provider].includes(id)) {
    (await importCode(code)).register({ registerSoundModule(type, spec) { soundModules[type] = spec; } });
  }
  const src = useFile(`plugins/${id}/plugin-${hash(code).slice(0, 12)}.js`, target => writeFile(target, code));
  compiled.set(id, { ...compiled.get(id), id, src, api: PLUGIN_API_VERSION,
    ...(Object.keys(soundModules).length ? { registered: { soundModules } } : {}),
  });
}
config.plugins = [...compiled.values()];
const candidate = JSON.parse(JSON.stringify(config, (_key, value) => mirror(value)));
assertGameConfiguration(candidate);
const inventory = Object.fromEntries(Object.entries(draft.files).map(([url, info]) => [mirror(url), info]));

await mkdir(output);
const jobs = [...files];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (jobs.length) {
    const [name, load] = jobs.shift();
    const target = resolve(output, 'site', name);
    await mkdir(dirname(target), { recursive: true });
    await load(target);
  }
}));
const writeJson = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n');
const digest = hash(JSON.stringify(candidate));
const version = digest.slice(0, 12);
candidate.version.hash = digest;
const latest = { build: version, hash: digest, schema: candidate.version.schema, version: candidate.version.version,
  activatedAt: candidate.version.timestamp, experience: candidate.experience.id };
const folder = resolve(output, 'site', version);
await mkdir(folder);
await writeJson(resolve(folder, 'game.config.json'), candidate);
await writeJson(resolve(folder, 'files.json'), inventory);
await writeJson(resolve(output, 'site', 'latest.json'), latest);
await writeJson(resolve(output, 'demo-spatial.osct.json'), {
  ...draft, build: version, assetsBase: new URL(version, base).href, configuration: candidate, files: inventory,
  sources: [...sources.values()],
});
console.log(`Prepared demo ${version} with ${files.size} local asset copies at ${pathToFileURL(resolve(output)).href}`);
