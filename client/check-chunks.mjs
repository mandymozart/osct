// Checks the built reader (`dist/`, after `vite build`) – #302: the KTX2 loader (three's KTX2Loader, WorkerPool, ktx-parse,
// zstddec and the transcoder glue) lives only in chunks the app reaches through `import()`, never in three's chunk or in
// a chunk any other chunk imports statically. Prints three's chunk and the KTX2 chunks with their gzip sizes.
// Usage: node check-chunks.mjs [dist folder]
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const app = join(resolve(process.argv[2] ?? 'dist'), 'assets/app');
const chunks = readdirSync(app).filter(name => name.endsWith('.js'));
const source = name => readFileSync(join(app, name), 'utf8');
const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
/** KTX2Loader's own messages survive minification (the transcoder's file names also appear in the preloader's list) */
const KTX2 = /THREE\.KTX2Loader/;

const carriers = chunks.filter(name => KTX2.test(source(name)));
/** Per chunk, the chunks that import it statically: `import … from "./x.js"` or a bare `import "./x.js"` – not `import("./x.js")` */
const importers = new Map(chunks.map(name => [name, new Set()]));
for (const name of chunks) {
  for (const match of source(name).matchAll(/(?:\bfrom\s*|\bimport\s*)["']\.\/([\w.-]+\.js)["']/g)) importers.get(match[1])?.add(name);
}
/** `engine/src/scene/ktx2.ts`'s chunk: reached only through `import()` – it may import the loader's chunk statically */
const dynamicKtx2 = name => /^ktx2-/.test(name) && !/^ktx2-switch/.test(name) && importers.get(name).size === 0;
const problems = [];
for (const name of carriers) {
  if (/^(three|ar|hero|entities|index)-/.test(name)) problems.push(`${name} carries the KTX2 loader`);
  const by = [...importers.get(name)].filter(importer => !dynamicKtx2(importer));
  if (by.length) problems.push(`${name} carries the KTX2 loader and is imported statically by ${by.join(', ')}`);
}
if (!carriers.length) problems.push('no chunk carries the KTX2 loader – did the build change? (the check would pass vacuously)');

for (const name of chunks.filter(n => /^three-/.test(n) || carriers.includes(n))) {
  const body = readFileSync(join(app, name));
  console.log(`${name}: ${kb(body.length)} (gzip ${kb(gzipSync(body, { level: 9 }).length)})${carriers.includes(name) ? ' – KTX2' : ''}`);
}
if (problems.length) {
  console.error(`❌ ${problems.join('\n❌ ')}`);
  process.exit(1);
}
console.log('✅ the KTX2 loader is only in chunks reached through import()');
