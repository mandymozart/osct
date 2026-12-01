import { readSwitch, writeSwitch } from "../utils/device-storage";
import { getKtx2File } from "../content/game-config";
import { deviceHints, wantedTextureSize } from "./texture-size";

/*
 * Whether WebGL textures take their KTX2 variant (#302) – without three.js, so the reader's preloader (its first code)
 * and the engine ask the same question and never pick different files for one use.
 *
 * - `ktx2Enabled()`: the page can use KTX2 at all – WebAssembly exists, the debug overlay's switch is not *off*, and no
 *   transcoder init failed. A failed init turns it off for the page (warned once); a single broken file does not.
 * - A renderer must have registered (`registerKtx2Renderer`: the reader's AR scene, the editor's stage): the transcoder
 *   asks it which compressed formats the GPU takes. The latest registration counts, and a renderer that is disposed
 *   unregisters (a lost context would answer "no formats", and every file would transcode to RGBA32). **No renderer registered means "use the original"** – it is not a
 *   failure: the desktop landing's scan stage never registers, so it never loads the transcoder and never turns KTX2 off
 *   for a page that registers later.
 * - `webglFile()`: the file one WebGL use loads – the variant at the wanted level when both hold and the configuration has
 *   one in the use's orientation (`ktx2For`), else the original.
 */

const KEY = "ktx2";

export type Ktx2Mode = "auto" | "off";

/** The debug overlay's switch on this device (`device-storage.ts`): auto (default) or off */
export const getKtx2Mode = (): Ktx2Mode => (readSwitch(KEY) === "off" ? "off" : "auto");
export const setKtx2Mode = (mode: Ktx2Mode): void => writeSwitch(KEY, mode === "off" ? "off" : null);

let failed = false;

/** The page can use KTX2: WebAssembly, not switched off, no failed transcoder init */
export const ktx2Enabled = (): boolean => typeof WebAssembly === "object" && !failed && getKtx2Mode() !== "off";

/** The transcoder could not start (its files did not load, no worker): KTX2 is off for this page – warned once */
export const ktx2InitFailed = (error: unknown): void => {
  if (failed) return;
  failed = true;
  console.warn("[ktx2] The KTX2 transcoder could not start – WebGL textures load their original files on this page:", error);
};

/** What the transcoder needs: where its files are served (`…/assets/basis/`) and a renderer to ask for GPU formats */
export interface Ktx2Support {
  transcoderPath: string;
  /** A three.js `WebGLRenderer` (typed loosely: this module stays three-free) */
  renderer: unknown;
}

let support: Ktx2Support | null = null;

/**
 * A renderer that draws KTX2 textures registers here; the latest one is the one the transcoder asks (`ktx2.ts` makes its
 * loader again when it changes). The returned function unregisters it – call it before the renderer is disposed.
 */
export const registerKtx2Renderer = (next: Ktx2Support): (() => void) => {
  support = next;
  return () => {
    if (support === next) support = null;
  };
};

export const ktx2Support = (): Ktx2Support | null => support;

/** KTX2 can be used now: enabled and a renderer registered */
export const ktx2Usable = (): boolean => ktx2Enabled() && support !== null;

/** The file a WebGL use loads and whether it is a KTX2 variant */
export interface WebglFile {
  url: string;
  ktx2: boolean;
}

/**
 * The file a WebGL use of `src` loads at `wanted` px in its orientation (`flipY`: planes, texture parameters, the card,
 * the sky – true; glTF maps – false). `gpuVariants: false` (the landing's scan stage) always takes the original.
 */
export const webglFile = (src: string, wanted: number, flipY: boolean, gpuVariants = true): WebglFile => {
  const file = gpuVariants && ktx2Usable() ? getKtx2File(src, wanted, flipY) : undefined;
  return file ? { url: file, ktx2: true } : { url: src, ktx2: false };
};

/** Tests: back to a fresh page */
export const resetKtx2Switch = (): void => {
  failed = false;
  support = null;
};

let textureSize: () => number = () => wantedTextureSize(undefined, deviceHints());

/**
 * The size (px) WebGL textures without levels of their own are wanted at – texture parameters, the sky, the card: the
 * reader's *Model detail* (`wantedTextureSize`), set by the AR scene that knows the setting and the GPU's limit
 */
export const setWebglTextureSize = (size: () => number): void => {
  textureSize = size;
};
export const webglTextureSize = (): number => textureSize();
