/**
 * The WebGL texture page (#302 step 7, dev server only – not part of a build): `scripts/perf/textures.ts` opens it in a
 * headless Edge and reads `window.__textures` when it is done.
 *
 * - `?mode=check` – the real-WebGL proofs of plan 3a, on the committed fixtures (`perf/fixtures/`): a texture parameter's
 *   object stays the same while its KTX2 arrives and draws non-black pixels; a level swap 1024 → 512 → 1024 keeps the
 *   object and draws; a corrupted `.ktx2` morphs the placeholder into the original and draws; no WebGL error. It also
 *   names the format the transcoder chose (it must be a compressed one).
 * - `?mode=bench&files=<json>` – per file pair (original, `.ktx2`): transfer, the transcode format, the main-thread time
 *   until `renderer.initTexture()` returned (median of `runs`), and the GPU bytes from the GL upload calls (format × size
 *   per level).
 */
import {
  CompressedTexture, Mesh, MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene, SRGBColorSpace, Texture, WebGLRenderer,
} from "three";
import { loadGameConfiguration } from "@engine/content/game-config";
import { registerKtx2Renderer, setWebglTextureSize } from "@engine/scene/ktx2-switch";
import { holdFileLoads, refreshTextureFiles, useTexture } from "@engine/scene/textures";
import { loadKtx2 } from "@engine/scene/ktx2";
import { gpuBytes } from "./gl-bytes";

type Result = Record<string, unknown> & { ok: boolean; failures: string[] };
const out = window as unknown as { __textures?: Result; __gl?: GlLog };

// ---------------------------------------------------------------- GL upload hooks (bytes per call)

interface GlLog { uploads: Array<{ call: string; format: number; width: number; height: number; bytes: number }> }
const log: GlLog = { uploads: [] };
out.__gl = log;

/** Bytes of one level: compressed formats from the data given, raw RGBA8 as 4 B per pixel */
const hookGl = (gl: WebGL2RenderingContext) => {
  const proto = Object.getPrototypeOf(gl) as Record<string, (...args: unknown[]) => unknown>;
  const wrap = (name: string, bytesOf: (args: unknown[]) => { format: number; width: number; height: number; bytes: number }) => {
    const original = proto[name];
    if (!original || (original as { hooked?: boolean }).hooked) return;
    const hooked = function (this: unknown, ...args: unknown[]) {
      try {
        log.uploads.push({ call: name, ...bytesOf(args) });
      } catch { /* a form not measured */ }
      return original.apply(this, args);
    };
    (hooked as { hooked?: boolean }).hooked = true;
    proto[name] = hooked;
  };
  const view = (data: unknown) => (data && typeof (data as ArrayBufferView).byteLength === "number" ? (data as ArrayBufferView).byteLength : 0);
  // compressedTexImage2D(target, level, internalformat, width, height, border, data)
  wrap("compressedTexImage2D", a => ({ format: a[2] as number, width: a[3] as number, height: a[4] as number, bytes: view(a[6]) }));
  // compressedTexSubImage2D(target, level, x, y, width, height, format, data)
  wrap("compressedTexSubImage2D", a => ({ format: a[6] as number, width: a[4] as number, height: a[5] as number, bytes: view(a[7]) }));
  // texStorage2D(target, levels, internalformat, width, height): the allocation of every level
  wrap("texStorage2D", a => {
    const [levels, format, width, height] = [a[1] as number, a[2] as number, a[3] as number, a[4] as number];
    return { format, width, height, bytes: storageBytes(format, width, height, levels) };
  });
  // texImage2D(target, level, internalformat, width, height, border, format, type, data) or (…, format, type, source)
  wrap("texImage2D", a => {
    if (a.length >= 9) return { format: a[2] as number, width: a[3] as number, height: a[4] as number, bytes: (a[3] as number) * (a[4] as number) * 4 };
    const source = a[5] as { width?: number; height?: number };
    return { format: a[2] as number, width: source?.width ?? 0, height: source?.height ?? 0, bytes: (source?.width ?? 0) * (source?.height ?? 0) * 4 };
  });
};

const storageBytes = gpuBytes;

const FORMAT_NAMES: Record<number, string> = {
  1023: "RGBA32 (uncompressed)", 33776: "BC1 (DXT1)", 33777: "BC1 (DXT1) RGBA", 33779: "BC3 (DXT5)", 36492: "BC7", 37496: "ETC2 RGBA", 37492: "ETC2 RGB",
  36196: "ETC1", 37808: "ASTC 4x4", 35840: "PVRTC RGB 4bpp", 35842: "PVRTC RGBA 4bpp",
};
const formatName = (texture: Texture): string => FORMAT_NAMES[texture.format] ?? `format ${texture.format}`;
const isCompressed = (texture: Texture) => (texture as CompressedTexture).isCompressedTexture === true;

// ---------------------------------------------------------------- the renderer and one plane

const renderer = new WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setSize(128, 64, false);
document.body.appendChild(renderer.domElement);
const gl = renderer.getContext() as WebGL2RenderingContext;
hookGl(gl);
const scene = new Scene();
const camera = new OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 10);
camera.position.z = 1;
const material = new MeshBasicMaterial();
scene.add(new Mesh(new PlaneGeometry(1, 1), material));

/** Draw `texture` full-screen; the mean of the frame's RGB (0 = black) */
const draw = (texture: Texture): number => {
  material.map = texture;
  material.needsUpdate = true;
  renderer.render(scene, camera);
  const pixels = new Uint8Array(128 * 64 * 4);
  gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
  return sum / (128 * 64 * 3);
};

const until = async (test: () => boolean, ms = 15_000): Promise<boolean> => {
  const end = performance.now() + ms;
  while (!test()) {
    if (performance.now() > end) return false;
    await new Promise(r => setTimeout(r, 20));
  }
  return true;
};

const F = "/perf/fixtures/";
const levels = (name: string) => [{ level: 512, src: `${F}${name}.512.ktx2` }, { level: 1024, src: `${F}${name}.1024.ktx2` }];
/** The fixture content: a picture with KTX2 variants at 512 and 1024, the same picture keyed with a corrupted variant */
const fixtureConfiguration = (variants: Record<string, unknown>) => ({
  version: { version: "0.0.0", timestamp: "2026-12-01T00:00:00.000Z", schema: "7.1" },
  experience: { id: "perf", title: "Perf" },
  initialScene: "s1",
  scenes: [{ id: "s1", label: "1", surfaces: [{ id: "surface", widthMm: 100, heightMm: 100, place: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 } }] }],
  entries: [],
  entities: {},
  variants,
});

const check = async (): Promise<Result> => {
  const failures: string[] = [];
  const expect = (ok: boolean, what: string) => void (ok || failures.push(what));
  const configError = await loadGameConfiguration({
    bundled: async () => fixtureConfiguration({
      [`${F}picture.png`]: { ktx2: { flipY: true, levels: levels("picture") } },
      [`${F}picture.png?early`]: { ktx2: { flipY: true, levels: levels("picture") } },
      [`${F}picture.png#broken`]: { ktx2: { flipY: true, levels: [{ level: 1024, src: `${F}broken.1024.ktx2` }] } },
    }),
  });
  if (configError) failures.push(`the fixture configuration did not load: ${JSON.stringify(configError)}`);
  registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer });
  setWebglTextureSize(() => 1024);
  const errors: number[] = [];
  const glError = () => {
    const e = gl.getError();
    if (e) errors.push(e);
  };

  // 0. A plugin that sets needsUpdate on the parameter before its KTX2 arrived (held): the placeholder's one transparent
  // level is uploaded – no exception, no GL error – and the fill after the release replaces it
  const release = holdFileLoads();
  const early = useTexture(`${F}picture.png?early`, "check");
  const placeholder = early.texture!;
  let threw = "";
  try {
    placeholder.needsUpdate = true;
    draw(placeholder);
  } catch (error) {
    threw = String(error);
  }
  glError();
  expect(!threw, `needsUpdate on an unfilled placeholder does not throw (${threw})`);
  release();
  expect(await until(() => (placeholder.image as { width: number }).width === 1024), "the early-updated placeholder is filled after the release");
  const earlyFill = { width: (placeholder.image as { width: number }).width, brightness: draw(placeholder) };
  glError();
  expect(earlyFill.brightness > 40, `it draws after the fill (${earlyFill.brightness.toFixed(1)})`);
  early.dispose();

  // 1. A plugin's texture parameter: the object it got stays, the KTX2 fills it, it draws
  const use = useTexture(`${F}picture.png`, "check");
  const held = use.texture!;
  expect(isCompressed(held) && held.version === 0, "the parameter starts as an empty compressed placeholder");
  expect(await until(() => held.version > 0), "the KTX2 arrives");
  const format = formatName(held);
  const filled = { width: (held.image as { width: number }).width, compressed: isCompressed(held), brightness: draw(held) };
  glError();
  expect(use.texture === held, "the parameter keeps its object");
  expect(filled.compressed && filled.width === 1024, `filled with the 1024 level (got ${filled.width})`);
  expect(filled.brightness > 40, `draws non-black (${filled.brightness.toFixed(1)})`);
  expect(!/RGBA32/.test(format), `a compressed GPU format, not RGBA32 (${format})`);

  // 2. Level swap 1024 → 512 → 1024: the same object, refilled, drawing
  const swaps: Array<{ width: number; brightness: number }> = [];
  for (const size of [512, 1024]) {
    setWebglTextureSize(() => size);
    const before = held.version;
    refreshTextureFiles();
    expect(await until(() => held.version > before && (held.image as { width: number }).width === size), `swapped to ${size}`);
    swaps.push({ width: (held.image as { width: number }).width, brightness: draw(held) });
    glError();
  }
  expect(use.texture === held && swaps.every(s => s.brightness > 40), "the swaps keep the object and draw");

  // 3. A corrupted .ktx2: the placeholder morphs into the original in place and draws
  const brokenUse = useTexture(`${F}picture.png#broken`, "check");
  const broken = brokenUse.texture!;
  expect(isCompressed(broken), "the corrupted variant's use starts compressed");
  expect(await until(() => !isCompressed(broken) && broken.version > 0 && !!(broken.image as HTMLImageElement)?.naturalWidth), "the fallback morph happened");
  const morph = { compressed: isCompressed(broken), brightness: draw(broken) };
  glError();
  expect(brokenUse.texture === broken && morph.brightness > 40, `the morphed original draws (${morph.brightness.toFixed(1)})`);
  expect(errors.length === 0, `no WebGL error (${errors.join(", ")})`);
  use.dispose();
  brokenUse.dispose();
  return {
    ok: failures.length === 0, failures, format, earlyFill, filled, swaps, morph, glErrors: errors,
    renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    extensions: (gl.getSupportedExtensions() ?? []).filter(e => /compress/i.test(e)),
  };
};

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const transferOf = (url: string): number => {
  const entry = performance.getEntriesByName(new URL(url, location.href).href).at(-1) as PerformanceResourceTiming | undefined;
  return entry ? entry.transferSize || entry.encodedBodySize : 0;
};

const loadImage = async (url: string): Promise<Texture> => {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
};

/** One upload's main-thread time and its GPU bytes (from the hooks) */
const upload = (texture: Texture): { ms: number; bytes: number } => {
  const from = log.uploads.length;
  const start = performance.now();
  renderer.initTexture(texture);
  gl.finish();
  const ms = performance.now() - start;
  // WebGL 2: three allocates every level with texStorage2D and fills it with (compressed)TexSubImage2D – the allocation is
  // the GPU's bytes; without it, the texImage2D / compressedTexImage2D calls are
  const calls = log.uploads.slice(from);
  const storage = calls.filter(u => u.call === "texStorage2D");
  const bytes = (storage.length ? storage : calls.filter(u => /Image2D$/.test(u.call) && !/Sub/.test(u.call))).reduce((sum, u) => sum + u.bytes, 0);
  return { ms, bytes };
};

interface BenchFile { name: string; original: string; ktx2: string; flipY?: boolean }

const bench = async (files: BenchFile[], runs: number): Promise<Result> => {
  const failures: string[] = [];
  await loadGameConfiguration({ bundled: async () => fixtureConfiguration({}) });
  registerKtx2Renderer({ transcoderPath: "/assets/basis/", renderer });
  const rows = [];
  for (const file of files) {
    const original = { transfer: 0, ms: [] as number[], bytes: 0, width: 0, height: 0 };
    const ktx2 = { transfer: 0, ms: [] as number[], bytes: 0, format: "", transcodeMs: [] as number[] };
    for (let i = 0; i < runs; i++) {
      const image = await loadImage(`${file.original}${i ? `#${i}` : ""}`);
      if (!i) original.transfer = transferOf(file.original);
      const one = upload(image);
      original.ms.push(one.ms);
      original.bytes = one.bytes;
      original.width = (image.image as HTMLImageElement).width;
      original.height = (image.image as HTMLImageElement).height;
      image.dispose();
      const t0 = performance.now();
      const compressed = await loadKtx2(`${file.ktx2}${i ? `?r=${i}` : ""}`);
      ktx2.transcodeMs.push(performance.now() - t0);
      if (!i) ktx2.transfer = transferOf(file.ktx2);
      ktx2.format = formatName(compressed);
      const two = upload(compressed);
      ktx2.ms.push(two.ms);
      ktx2.bytes = two.bytes;
      compressed.dispose();
    }
    if (/RGBA32/.test(ktx2.format)) failures.push(`${file.name}: transcoded to RGBA32`);
    rows.push({
      name: file.name, width: original.width, height: original.height,
      original: { transfer: original.transfer, uploadMs: median(original.ms), gpuBytes: original.bytes },
      ktx2: { transfer: ktx2.transfer, uploadMs: median(ktx2.ms), loadAndTranscodeMs: median(ktx2.transcodeMs), gpuBytes: ktx2.bytes, format: ktx2.format },
    });
  }
  return { ok: failures.length === 0, failures, rows, renderer: gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) };
};

const params = new URLSearchParams(location.search);
const run = params.get("mode") === "bench"
  ? bench(JSON.parse(params.get("files") ?? "[]") as BenchFile[], Number(params.get("runs") ?? 10))
  : check();
run.then(result => (out.__textures = result), error => (out.__textures = { ok: false, failures: [String(error?.stack ?? error)] }));
