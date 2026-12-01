import * as THREE from "three";
import { SRGBColorSpace, Texture, VideoTexture } from "three";
import { type ComponentParamSpec, resolveSpecParams, textureSource, type TextureSpec } from "../types/index";
import { contentUrl } from "../content/game-config";
import { playMedia } from "./media";
import { afterFileHold } from "./file-hold";
import { webglFile, webglTextureSize } from "./ktx2-switch";
import { WebglTextureFile } from "./webgl-texture-file";

export { holdFileLoads } from "./file-hold";

/**
 * Texture parameters: a spec's parameter of kind `texture` takes a file – a Library
 * image or video, a file of the content – or a procedural texture a plugin registered (`api.registerTexture`, drawn by
 * its code: a canvas or a data texture, animated or not). Wherever a plugin's code gets its parameters (a material's
 * `build`, a node type's `build`, a component's `apply`, a layer's GLSL) the engine resolves such a value into a
 * three.js `Texture` first (`resolveTextures`): the code never loads a file itself.
 *
 * A **file** texture is shared by every use of the same file (counted, disposed with its last use) – change its wrap or
 * repeat once, never dispose it. A picture is a **GPU texture** (#302): with a KTX2 variant in the configuration it is a
 * compressed texture at the reader's *Model detail* level (512 / 1024 / 2048 – `webglTextureSize()`), swapped in place
 * when the setting changes (`refreshTextureFiles`); its `image` then has a size but no pixels a canvas could read. A video plays muted in a loop while it is used (unless the editor holds the scene's
 * media, `media.ts`). A **procedural** texture is drawn per
 * use: the use owns it (its `update` runs every frame, it is disposed with the node).
 */

/**
 * What a procedural texture's `draw` gets: its parameters resolved (the spec's defaults filled in), three.js
 * @since 1.4
 */
export interface TextureContext<P = Record<string, unknown>> {
  /** @since 1.4 */
  params: P;
  /** The app's three.js (one instance – plugins never import three themselves) @since 1.4 */
  three: typeof THREE;
}

/**
 * What `draw` returns: the texture and, for an animated one, an `update` every frame; `dispose` frees what it made beside it
 * @since 1.4
 */
export interface TextureInstance {
  /** @since 1.4 */
  texture: Texture;
  /** @since 1.4 */
  update?(delta: number): void;
  /** @since 1.4 */
  dispose?(): void;
}

/** Draws a procedural texture: a texture (a `CanvasTexture`, a `DataTexture`) or a `TextureInstance` */
export type TextureDraw<P = Record<string, unknown>> = (context: TextureContext<P>) => TextureInstance | Texture | null | void;

export interface TextureRegistration { plugin: string; spec: TextureSpec; draw: TextureDraw }

const registrations = new Map<string, TextureRegistration>();

/** The plugin API registers and unregisters procedural textures here (`plugins.ts`) */
export const setTextureRegistration = (type: string, registration: TextureRegistration): void => {
  registrations.set(type, registration);
};
export const deleteTextureRegistration = (type: string): void => {
  registrations.delete(type);
};
export const textureRegistration = (type: string): TextureRegistration | undefined => registrations.get(type);

/** A texture in use: null when the value names none or it could not be made; `dispose` gives it back */
export interface TextureUse {
  texture: Texture | null;
  update?(delta: number): void;
  dispose(): void;
}

const VIDEO_FILE = /\.(mp4|webm|mov|m4v)([?#].*)?$/i;

/**
 * A file texture in use: a video's element, or a picture's `WebglTextureFile` (KTX2 or the original). `cancel` drops a
 * fetch still waiting for the hold (`holdFileLoads`, #300 step 4: while held a file texture is made at once, its file is
 * fetched – an image's request, a video's `src` – when the last hold is released; one disposed while held never is).
 */
interface FileTexture { texture: Texture; element?: HTMLVideoElement; webgl?: WebglTextureFile; users: number; cancel: () => void }
/** By the file and the choice made for it (#302: a KTX2 use and an original use of one file are two textures) */
const files = new Map<string, FileTexture>();

/** Hidden home for the video elements of video textures (iOS decodes frames more reliably for elements in the DOM) */
const videoHome = (): HTMLElement => {
  let el = document.getElementById("ar-texture-media");
  if (!el) {
    el = document.createElement("div");
    el.id = "ar-texture-media";
    el.setAttribute("aria-hidden", "true");
    Object.assign(el.style, { position: "absolute", width: "0", height: "0", overflow: "hidden" });
    document.body.appendChild(el);
  }
  return el;
};

/** A file texture; its file is fetched now or, while held, at the release */
const makeFile = (src: string): FileTexture => {
  const url = contentUrl(src);
  if (VIDEO_FILE.test(src)) {
    const element = document.createElement("video");
    element.crossOrigin = "anonymous";
    element.muted = true;
    element.loop = true;
    element.playsInline = true;
    element.setAttribute("playsinline", "");
    videoHome().appendChild(element);
    const texture = new VideoTexture(element);
    texture.colorSpace = SRGBColorSpace;
    const cancel = afterFileHold(() => {
      element.src = url;
      void playMedia(element).catch(() => undefined);
    });
    return { texture, element, users: 0, cancel };
  }
  // A picture: the KTX2 variant at the Model detail level, else the original (as three's TextureLoader: flipped, sRGB)
  const webgl = new WebglTextureFile(url, { flipY: true, wanted: webglTextureSize(), holdOriginal: true });
  return { texture: webgl.texture, webgl, users: 0, cancel: () => webgl.dispose() };
};

/** The key of a file texture: the file and whether its use takes the KTX2 variant (a landing never does, plan row 9) */
const fileKey = (src: string): string =>
  VIDEO_FILE.test(src) ? src : `${src}\n${webglFile(contentUrl(src), webglTextureSize(), true).ktx2 ? "ktx2" : "file"}`;

const useFile = (src: string): TextureUse => {
  const key = fileKey(src);
  let file = files.get(key);
  if (!file) {
    file = makeFile(src);
    files.set(key, file);
  }
  file.users += 1;
  const used = file;
  let released = false;
  return {
    texture: used.texture,
    dispose: () => {
      if (released) return;
      released = true;
      used.users -= 1;
      if (used.users > 0) return;
      files.delete(key);
      used.cancel(); // disposed while held: never fetched
      used.texture.dispose();
      if (used.element) {
        used.element.pause();
        used.element.removeAttribute("src");
        used.element.load?.();
        used.element.remove();
      }
    },
  };
};

/**
 * The reader's Model detail changed (#302): every picture file texture with a KTX2 variant takes the level it asks for
 * now – in place, so materials and plugins keep the object
 */
export const refreshTextureFiles = (): void => {
  const wanted = webglTextureSize();
  files.forEach(file => void file.webgl?.swap(file.webgl.src, wanted));
};

/** The videos file textures show now – the scene holds them with its other media */
export const textureMedia = (): HTMLVideoElement[] =>
  [...files.values()].flatMap(file => (file.element ? [file.element] : []));

const NONE: TextureUse = { texture: null, dispose: () => undefined };

/** The texture a value names (`TextureValue`); `where` names the use in the log */
export const useTexture = (value: unknown, where: string): TextureUse => {
  const source = textureSource(value);
  if (source.kind === "none") return NONE;
  if (source.kind === "file") return useFile(source.src);
  const registration = registrations.get(source.type);
  if (!registration) {
    console.warn(`[textures] No procedural texture "${source.type}" registered (${where}) – none`);
    return NONE;
  }
  let drawn: TextureInstance | Texture | null | void;
  try {
    drawn = registration.draw({ params: resolveSpecParams(registration.spec.params, source.params), three: THREE });
  } catch (error) {
    console.error(`[textures] ${source.type} (plugin ${registration.plugin}) failed (${where}):`, error);
    return NONE;
  }
  const instance: TextureInstance | null = drawn instanceof Texture ? { texture: drawn } : drawn && drawn.texture instanceof Texture ? drawn : null;
  if (!instance) {
    console.error(`[textures] ${source.type} (plugin ${registration.plugin}) returned no three.js texture (${where})`);
    return NONE;
  }
  return {
    texture: instance.texture,
    update: instance.update ? delta => instance.update!(delta) : undefined,
    dispose: () => {
      instance.dispose?.();
      instance.texture.dispose();
    },
  };
};

/** A spec's parameters with every texture value resolved to its texture; `update` and `dispose` cover the textures */
export interface ResolvedTextures {
  values: Record<string, unknown>;
  update(delta: number): void;
  dispose(): void;
}

/** Resolve the `texture` parameters of `values` (resolved against `specParams` already) into textures */
export const resolveTextures = (specParams: Record<string, ComponentParamSpec>, values: Record<string, unknown>, where: string): ResolvedTextures => {
  const uses: TextureUse[] = [];
  const resolved = { ...values };
  for (const [name, param] of Object.entries(specParams)) {
    if (param.kind !== "texture") continue;
    const use = useTexture(values[name], `${where} ${name}`);
    uses.push(use);
    resolved[name] = use.texture;
  }
  return {
    values: resolved,
    update: delta => uses.forEach(use => use.update?.(delta)),
    dispose: () => uses.forEach(use => use.dispose()),
  };
};

/** The names of a spec's texture parameters */
export const textureParams = (specParams: Record<string, ComponentParamSpec>): string[] =>
  Object.entries(specParams).filter(([, param]) => param.kind === "texture").map(([name]) => name);

/** The texture parameters of two resolved value sets name the same textures (else the user rebuilds) */
export const sameTextures = (specParams: Record<string, ComponentParamSpec>, a: Record<string, unknown>, b: Record<string, unknown>): boolean =>
  textureParams(specParams).every(name => JSON.stringify(a[name] ?? "") === JSON.stringify(b[name] ?? ""));
