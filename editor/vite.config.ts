/// <reference types="vitest/config" />
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';

/** A source folder next to the app, as an absolute path with a trailing slash */
const sibling = (folder: string) => fileURLToPath(new URL(`../${folder}/`, import.meta.url));

/**
 * The one-file MCP server the AI guide links (#272): a deployed instance serves it at /mcp/osct-mcp.mjs (Dockerfile, the
 * FTPS deploy); the dev server bundles the checkout's mcp/ on each request (needs `npm ci` in mcp/), so the link works here too.
 */
const mcpDownload = (): Plugin => ({
  name: 'osct-mcp-download',
  configureServer(server) {
    server.middlewares.use('/mcp/osct-mcp.mjs', async (_req, res) => {
      const out = fileURLToPath(new URL('../mcp/dist/bundle/osct-mcp.mjs', import.meta.url));
      try {
        await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../mcp/scripts/bundle.mjs', import.meta.url)), out]);
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="osct-mcp.mjs"');
        res.end(await readFile(out));
      } catch (e) {
        res.statusCode = 500;
        res.end(`The MCP bundle failed (npm ci in mcp/?): ${e instanceof Error ? e.message : e}`);
      }
    });
  },
});

/**
 * The reader's public files the landing piece names by their address (`/assets/ui/…` pictures, `/assets/deps/qrcode.js`,
 * #356): a deployed instance serves them at the site's root beside /editor (one image); the dev server serves them from
 * the reader's `public/` so the landing workspace shows them here too.
 */
const readerPublicFiles = (): Plugin => ({
  name: 'osct-reader-public-files',
  configureServer(server) {
    const root = fileURLToPath(new URL('../client/public/', import.meta.url));
    const types: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.js': 'text/javascript; charset=utf-8' };
    server.middlewares.use(async (req, res, next) => {
      const path = (req.url ?? '').split('?')[0];
      if (!/^\/assets\/(ui|deps)\/[\w./-]+$/.test(path) || path.includes('..')) return next();
      try {
        const body = await readFile(root + path.slice(1));
        res.setHeader('Content-Type', types[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream');
        res.end(body);
      } catch {
        next();
      }
    });
  },
});

/**
 * Basis Universal's transcoder (#302) for the stage's KTX2 textures: a deployed instance serves the reader's copy at
 * /assets/basis/ (one site); the dev server serves it from this app's three.
 */
const basisTranscoder = (): Plugin => ({
  name: 'osct-basis-transcoder',
  configureServer(server) {
    const root = fileURLToPath(new URL('./node_modules/three/examples/jsm/libs/basis/', import.meta.url));
    const types: Record<string, string> = { 'basis_transcoder.js': 'text/javascript', 'basis_transcoder.wasm': 'application/wasm' };
    server.middlewares.use(async (req, res, next) => {
      const name = (req.url ?? '').split('?')[0].replace(/^\/assets\/basis\//, '');
      if (!(req.url ?? '').startsWith('/assets/basis/') || !(name in types)) return next();
      res.setHeader('Content-Type', types[name]);
      res.end(await readFile(root + name));
    });
  },
});

// Dev server on 5175 (the reader runs on 5174); /api goes to the PHP dev API (`npm run dev:api` in client/).
export default defineConfig({
  worker: { format: "es" },
  plugins: [
    mcpDownload(),
    readerPublicFiles(),
    basisTranscoder(),
    // SvelteKit 3 reads its configuration here. The editor is a single-page app served at
    // /editor next to the reader (Dockerfile, client/public/.htaccess): every route renders in the browser (the sign-in
    // gate, the instance's API), index.html is the fallback. src/lib is `#lib` (package.json "imports").
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ fallback: 'index.html' }),
      paths: { base: '/editor' },
      serviceWorker: { register: false },
      // An open tab asks every 5 minutes whether a new version is deployed (and on focus and visibility – Kit and
      // NewVersionBar.svelte); a new one shows the bar that offers the reload (#230)
      version: { pollInterval: 5 * 60_000 },
    }),
  ],
  // The engine (../engine) imports three from this app's node_modules: resolve it from here, not from the importer.
  // Monaco carries its own copy of DOMPurify (3.4.15, critical XSS advisories) and imports it by a relative path, so
  // the npm override alone would not reach the bundle: its import is sent to the npm package (overrides, ^3.4.17) (#158)
  // The engine and the content contract are source folders next to the app (agents/RULES.md #32), imported as
  // @engine/… and @shared/… – by the engine's own files too, which the editor's package.json "imports" cannot reach,
  // so they stay Vite aliases (with tsconfig.json paths) rather than SvelteKit's deprecated `alias` option (#157)
  resolve: {
    dedupe: ['three'],
    // Tests mount components (Toggle.svelte, #243): happy-dom is a browser, so Svelte's client build, not its server one
    ...(process.env.VITEST ? { conditions: [...defaultClientConditions] } : {}),
    alias: [
      { find: /^\.\/dompurify\/dompurify\.js$/, replacement: 'dompurify' },
      { find: /^@engine\//, replacement: sibling('engine/src') },
      { find: /^@shared\//, replacement: sibling('shared') },
      // Reader-facing pieces the editor shows (RULES #32): the landing and the brand it needs (#356)
      { find: /^@ui\//, replacement: sibling('ui') },
    ],
  },
  server: {
    port: 5175,
    strictPort: true,
    fs: { allow: ['..', '../engine', '../shared', '../ui'] },
    proxy: {
      '/api': { target: process.env.OSCT_API_PROXY ?? 'http://127.0.0.1:8080', changeOrigin: true },
    },
  },
  preview: { port: 5175, strictPort: true },
  test: {
    environment: 'happy-dom',
    environmentOptions: { happyDOM: { url: 'http://localhost/' } },
    include: ['src/**/*.test.ts'],
  },
});
