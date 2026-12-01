import { type CompressedTexture, RGBAFormat, type WebGLRenderer } from "three";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { type Ktx2Support, ktx2InitFailed, ktx2Support } from "./ktx2-switch";

/*
 * The KTX2 loader (#302): three's `KTX2Loader` with Basis Universal's transcoder, **one per page** (three warns about
 * several: each loads the transcoder and starts its own workers). This module is `import()`ed at the first KTX2 load
 * (`webgl-texture-file.ts`), so neither the reader's first code nor the AR chunk carries it statically.
 *
 * The transcoder (`basis_transcoder.js` + `.wasm`) comes from the registered `transcoderPath` (`assets/basis/`, served by
 * the apps' Vite plugin `basisTranscoder()`); `detectSupport` asks the first registered renderer which compressed formats
 * the GPU takes (ETC2 / ASTC on phones, BC1 / BC3 / BC7 on desktops). If the transcoder cannot start, KTX2 is off for the
 * page (`ktx2InitFailed`) and every use loads its original; one broken file only falls back itself.
 */

let loader: KTX2Loader | null = null;
let ready: Promise<KTX2Loader> | null = null;
/** The registration the loader asked for its formats */
let askedOf: Ktx2Support | null = null;
let warnedUncompressed = false;

/**
 * The page's loader, its transcoder started; rejects (and turns KTX2 off) when it cannot start. A newer renderer
 * registration (the old one was disposed) makes the loader again: its workers took the old GPU's formats at their start.
 */
const ktx2Loader = (): Promise<KTX2Loader> => {
  const support = ktx2Support();
  if (!support) return Promise.reject(new Error("no renderer registered for KTX2"));
  if (ready && askedOf === support) return ready;
  if (ready) {
    const old = ready;
    ready = null;
    loader = null;
    void old.then(previous => previous.dispose(), () => undefined);
  }
  askedOf = support;
  ready = (async () => {
    const next = new KTX2Loader().setTranscoderPath(support.transcoderPath).setCrossOrigin("anonymous");
    next.detectSupport(support.renderer as WebGLRenderer);
    await next.init();
    loader = next;
    return next;
  })();
  ready.catch(error => ktx2InitFailed(error));
  return ready;
};

/** Load one `.ktx2` file as three's `CompressedTexture` (its mip levels transcoded to the GPU's format) */
export const loadKtx2 = async (url: string): Promise<CompressedTexture> => {
  const ktx2 = await ktx2Loader();
  const texture = (await ktx2.loadAsync(url)) as CompressedTexture;
  // RGBA32 is the transcoder's last resort: the GPU named no compressed format (or the renderer's context was lost)
  if ((texture.format as number) === RGBAFormat && !warnedUncompressed) {
    warnedUncompressed = true;
    console.warn(`[ktx2] ${url} was transcoded to uncompressed RGBA – the GPU offered no compressed format for it`);
  }
  return texture;
};

/** Tests: drop the loader */
export const resetKtx2Loader = (): void => {
  loader?.dispose();
  loader = null;
  ready = null;
  askedOf = null;
  warnedUncompressed = false;
};
