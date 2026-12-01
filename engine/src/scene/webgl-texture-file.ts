import {
  type CompressedPixelFormat, CompressedTexture, ImageLoader, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace, Texture, UnsignedByteType,
} from "three";
import { afterFileHold } from "./file-hold";
import { ktx2Enabled, webglFile } from "./ktx2-switch";

/*
 * A WebGL texture loaded from a file, as KTX2 when the configuration has a variant for the use (#302), else the original
 * (`ktx2-switch.ts` decides). One code path for image assets, texture parameters and texture sets; the sky and the card
 * use `loadWebglTexture` (a fresh object each time).
 *
 * **The object a use holds stays** (plan 3a): `makeFile()` hands one `Texture` to every user at once, `swapImageSrc` swaps
 * a level in place, materials and plugins keep the object. `KTX2Loader` returns a new `CompressedTexture`, so:
 * 1. With a variant the use gets a **`CompressedTexture` placeholder** (one transparent 1 × 1 RGBA level, version 0 –
 *    three uploads nothing at version 0 and samples nothing, as an empty `Texture` today; a plugin that sets
 *    `needsUpdate` before the fill uploads that one level, never an empty mipmap list). Without one, a plain `Texture`.
 * 2. **Fill** (`fillCompressed`): the loaded texture's mipmaps, size (the picture's own – aspects hold), format, type,
 *    filters and alpha go into the placeholder, which is updated; the loader's object is dropped, never uploaded.
 * 3. **Fallback morph** (the variant failed, or the transcoder could not start): the placeholder becomes a plain texture
 *    in place (`isCompressedTexture` false – three reads it at upload) with the decoded original. Once; never back.
 * 4. **Level swap**: the next level loads into a fresh object, then the target is disposed (an immutable GPU texture
 *    cannot change size) and filled again – a plain texture too, when its new image has another size. The materials keep
 *    the target. A failed swap leaves the texture as it was, and the same level can be asked again.
 *
 * KTX2 files wait for the hold (`file-hold.ts`, the first scene until scan ready); originals only when the use holds
 * them anyway (`holdOriginal`: texture parameters). The transcoder module (`ktx2.ts`) is `import()`ed at the first KTX2
 * load. Rules a test pins: the tracker's targets never come here (they read their own `Image`).
 */

/** How a use loads its file */
export interface WebglTextureOptions {
  /** The use's orientation: planes, texture parameters, the card, the sky – true; glTF maps – false */
  flipY: boolean;
  /** The wanted size (px): the level the use asks for */
  wanted: number;
  /** false: originals only (the landing's scan stage, plan row 9) */
  gpuVariants?: boolean;
  /** Hold the original too while file loads are held (texture parameters, #300) – KTX2 files always wait */
  holdOriginal?: boolean;
  /** false: no mipmaps (the sky – sampled by direction, its seam must not show) */
  mipmaps?: boolean;
}

/** How the files are fetched – tests pass their own */
export interface WebglTextureLoaders {
  ktx2(url: string): Promise<CompressedTexture>;
  image(url: string): Promise<HTMLImageElement | ImageBitmap>;
}

export const DEFAULT_WEBGL_LOADERS: WebglTextureLoaders = {
  ktx2: url => import("./ktx2").then(module => module.loadKtx2(url)),
  image: url => new ImageLoader().setCrossOrigin("anonymous").loadAsync(url),
};

let loaders: WebglTextureLoaders = DEFAULT_WEBGL_LOADERS;
/** Tests: replace the loaders (null = the defaults) */
export const setWebglTextureLoaders = (next: WebglTextureLoaders | null): void => {
  loaders = next ?? DEFAULT_WEBGL_LOADERS;
};

type Sized = { width?: number; height?: number };

/** A `CompressedTexture` with nothing in it yet: three uploads nothing at version 0 */
export const compressedPlaceholder = (): CompressedTexture => {
  const texture = new CompressedTexture([{ data: new Uint8Array(4), width: 1, height: 1 }], 1, 1, RGBAFormat as unknown as CompressedPixelFormat, UnsignedByteType);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  texture.generateMipmaps = false;
  return texture;
};

/** Put a loaded `CompressedTexture`'s contents into `target` (the object the use keeps); disposes `target`'s GPU copy first */
export const fillCompressed = (target: Texture, loaded: CompressedTexture, mipmaps = true): void => {
  if (target.version > 0) target.dispose(); // an immutable GPU texture cannot change size or format
  const image = loaded.image as Sized;
  const levels = loaded.mipmaps ?? [];
  target.mipmaps = mipmaps ? levels : levels.slice(0, 1);
  target.image = { width: image.width ?? 1, height: image.height ?? 1 };
  target.format = loaded.format;
  target.type = loaded.type;
  target.colorSpace = SRGBColorSpace;
  target.minFilter = (target.mipmaps?.length ?? 0) > 1 ? LinearMipmapLinearFilter : LinearFilter;
  target.magFilter = LinearFilter;
  target.generateMipmaps = false;
  target.flipY = false;
  target.premultiplyAlpha = loaded.premultiplyAlpha;
  target.needsUpdate = true;
};

/** Turn `target` (a placeholder, or a filled compressed texture) into a plain texture of `image`, in place */
export const morphToImage = (target: Texture, image: HTMLImageElement | ImageBitmap, flipY: boolean, mipmaps = true): void => {
  if (target.version > 0) target.dispose();
  (target as Texture & { isCompressedTexture: boolean }).isCompressedTexture = false;
  target.mipmaps = [];
  target.image = image;
  target.format = RGBAFormat;
  target.type = UnsignedByteType;
  target.colorSpace = SRGBColorSpace;
  target.generateMipmaps = mipmaps;
  target.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter;
  target.magFilter = LinearFilter;
  target.flipY = flipY;
  target.premultiplyAlpha = false;
  target.needsUpdate = true;
};

const isCompressed = (texture: Texture): boolean => (texture as Texture & { isCompressedTexture?: boolean }).isCompressedTexture === true;

/** A plain texture takes another image; its GPU copy is freed first when the size differs (immutable storage, WebGL 2) */
const replaceImage = (target: Texture, image: HTMLImageElement | ImageBitmap): void => {
  const old = target.image as { width?: number; height?: number } | null;
  if (target.version > 0 && (old?.width !== image.width || old?.height !== image.height)) target.dispose();
  target.image = image;
  target.needsUpdate = true;
};

/**
 * One file in one texture object that stays. `texture` is handed out at once; `ready` resolves when it has its pixels
 * (true) or nothing could be loaded (false, warned) – also false when a `swap()` overtook the first load before it
 * arrived: the swap then fills the texture (await `swap()` for that). `swap()` changes the level (or the file) in place.
 */
export class WebglTextureFile {
  readonly texture: Texture;
  /** The current file is the KTX2 variant */
  ktx2: boolean;
  /** The URL loaded (or waiting to load) */
  url: string;
  readonly ready: Promise<boolean>;
  /** The first load began (it waits for the hold until then) */
  private started = false;
  private cancelWait: () => void = () => undefined;
  private disposed = false;
  private run = 0;

  constructor(readonly src: string, private options: WebglTextureOptions) {
    const file = webglFile(src, options.wanted, options.flipY, options.gpuVariants);
    this.ktx2 = file.ktx2;
    this.url = file.url;
    this.texture = file.ktx2 ? compressedPlaceholder() : new Texture();
    this.texture.colorSpace = SRGBColorSpace;
    if (!file.ktx2) {
      this.texture.flipY = options.flipY;
      if (options.mipmaps === false) {
        this.texture.generateMipmaps = false;
        this.texture.minFilter = LinearFilter;
      }
    }
    this.ready = new Promise(resolve => {
      const start = () => void this.load(++this.run).then(resolve);
      if (file.ktx2 || options.holdOriginal) this.cancelWait = afterFileHold(start);
      else start();
    });
  }

  /** First load: the variant (falling back to the original) or the original */
  private async load(run: number): Promise<boolean> {
    this.started = true;
    const { flipY, mipmaps } = this.options;
    if (this.ktx2) {
      try {
        const loaded = await loaders.ktx2(this.url);
        if (this.disposed || run !== this.run) return loaded.dispose(), false;
        fillCompressed(this.texture, loaded, mipmaps !== false);
        loaded.dispose();
        return true;
      } catch (error) {
        if (this.disposed || run !== this.run) return false;
        console.warn(`[webgl-texture] ${this.url} could not be used – the original ${this.src} instead:`, error);
        this.ktx2 = false;
        this.url = this.src;
      }
    }
    try {
      const image = await loaders.image(this.url);
      if (this.disposed || run !== this.run) return false;
      if (isCompressed(this.texture)) morphToImage(this.texture, image, flipY, mipmaps !== false);
      else replaceImage(this.texture, image);
      return true;
    } catch (error) {
      if (!this.disposed) console.warn(`[webgl-texture] Could not load ${this.url}:`, error);
      return false;
    }
  }

  /**
   * Another level (a quality change) or another file of the same use (an image asset's level): loaded fresh, then put
   * into `texture`. A texture that fell back to its original stays on originals. Resolves when it is in place (or failed:
   * the texture keeps what it shows, warned).
   */
  async swap(src: string, wanted: number): Promise<void> {
    if (this.disposed) return;
    // A plain texture stays on originals (a morph is never undone); a compressed one takes the variant where there is one
    const file = isCompressed(this.texture) ? webglFile(src, wanted, this.options.flipY, this.options.gpuVariants) : { url: src, ktx2: false };
    if (file.url === this.url) return;
    const run = ++this.run;
    const shown = this.url;
    this.url = file.url;
    if (!this.started) {
      this.ktx2 = file.ktx2; // still held: the first load takes the new file
      return;
    }
    const { flipY, mipmaps } = this.options;
    try {
      if (file.ktx2) {
        const loaded = await loaders.ktx2(file.url);
        if (this.disposed || run !== this.run) return void loaded.dispose();
        fillCompressed(this.texture, loaded, mipmaps !== false);
        loaded.dispose();
        this.ktx2 = true;
        return;
      }
      const image = await loaders.image(file.url);
      if (this.disposed || run !== this.run) return;
      if (isCompressed(this.texture)) morphToImage(this.texture, image, flipY, mipmaps !== false);
      else replaceImage(this.texture, image);
      this.ktx2 = false;
    } catch (error) {
      if (run !== this.run) return;
      this.url = shown; // the texture keeps what it shows; the same level can be asked again
      console.warn(`[webgl-texture] Could not load ${file.url} – the texture keeps what it shows:`, error);
    }
  }

  /** The use ended: a file still waiting for the hold is never fetched; the GPU copy is freed */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelWait();
    this.texture.dispose();
  }
}

/**
 * A fresh texture of `src` for a use that does not keep its object (texture-set maps, the sky, the card): the KTX2 variant
 * when there is one – after the hold – else, or when it fails, the original. Rejects only when the original fails too.
 */
export const loadWebglTexture = async (src: string, options: WebglTextureOptions): Promise<Texture> => {
  const file = new WebglTextureFile(src, options);
  if (!(await file.ready)) {
    file.dispose();
    throw new Error(`Could not load ${src}`);
  }
  return file.texture;
};

/** KTX2 is on for this page (for the debug overlay) */
export { ktx2Enabled };
