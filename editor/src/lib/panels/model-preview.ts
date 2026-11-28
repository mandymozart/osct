import { LoadingManager, Texture, type Mesh, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { Asset } from "#lib/api.js";

export interface ModelInventory {
  /** Only URLs exposed by this experience's Library and import manifest. */
  urls: ReadonlySet<string>;
  revision: string;
}

interface ModelFile {
  bytes: ArrayBuffer;
  mime: string;
  digest: string;
}

export interface ModelSnapshot {
  key: string;
  root: ModelFile;
  url: string;
  sidecars: ReadonlyMap<string, ModelFile>;
}

export const MODEL_STAGE_PRESET = "matte-v1";

export class MissingModelDependency extends Error {
  constructor(uri: string) {
    super(`Missing model dependency: ${uri.split(/[?#]/)[0].split("/").pop() || "file"}`);
  }
}

const jsonText = new TextDecoder();

function modelManifest(bytes: ArrayBuffer): { buffers?: { uri?: string }[]; images?: { uri?: string }[] } {
  const header = new DataView(bytes);
  if (bytes.byteLength < 4 || header.getUint32(0, true) !== 0x46546c67) return JSON.parse(jsonText.decode(bytes));
  if (header.getUint32(16, true) !== 0x4e4f534a) throw new Error("Model JSON is missing");
  return JSON.parse(jsonText.decode(new Uint8Array(bytes, 20, header.getUint32(12, true))));
}

async function modelFile(url: string, signal: AbortSignal): Promise<ModelFile> {
  const response = await fetch(url, { signal, cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error(`Model file returned ${response.status}`);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  signal.throwIfAborted();
  return {
    bytes, mime: response.headers.get("Content-Type")?.split(";")[0] ?? "",
    digest: Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join(""),
  };
}

export async function resolveModel(asset: Asset, inventory: ModelInventory, signal: AbortSignal): Promise<ModelSnapshot> {
  const url = new URL(asset.url, document.baseURI).href;
  const root = await modelFile(url, signal);
  const manifest = modelManifest(root.bytes);
  const external = new Map<string, string>();
  for (const { uri } of [...(manifest.buffers ?? []), ...(manifest.images ?? [])]) {
    if (!uri || uri.startsWith("data:")) continue;
    const delivery = new URL(uri, url);
    delivery.hash = "";
    if (!/^https?:$/.test(delivery.protocol) || !inventory.urls.has(delivery.href)) throw new MissingModelDependency(uri);
    external.set(delivery.href, uri);
  }
  const sidecars = new Map<string, ModelFile>();
  for (const [delivery, uri] of [...external].sort(([a], [b]) => a.localeCompare(b))) {
    try {
      sidecars.set(delivery, await modelFile(delivery, signal));
    } catch (error) {
      signal.throwIfAborted();
      throw new MissingModelDependency(uri);
    }
  }
  return { url, root, sidecars, key: JSON.stringify([asset.id, asset.version, root.digest, [...sidecars].map(([uri, file]) => [uri, file.digest])]) };
}

export async function parseModel(snapshot: ModelSnapshot, signal: AbortSignal): Promise<Object3D> {
  signal.throwIfAborted();
  const objects = new Map<string, string>();
  const embedded = new Set<string>();
  let closed = false;
  const releaseURLs = () => {
    closed = true;
    for (const url of objects.values()) URL.revokeObjectURL(url);
    for (const url of embedded) URL.revokeObjectURL(url);
    objects.clear();
    embedded.clear();
  };
  signal.addEventListener("abort", releaseURLs, { once: true });
  try {
    for (const [url, file] of snapshot.sidecars) {
      objects.set(url, URL.createObjectURL(new Blob([file.bytes], { type: file.mime })));
    }
    const manager = new LoadingManager().setURLModifier(request => {
      // GLTFLoader revokes bufferView image URLs after successful decode only.
      if (request.startsWith("blob:")) {
        if (closed) URL.revokeObjectURL(request);
        else embedded.add(request);
      }
      if (closed) throw new Error("Model parsing has finished");
      signal.throwIfAborted();
      if (request.startsWith("data:") || request.startsWith("blob:")) return request;
      const delivery = new URL(request, snapshot.url);
      delivery.hash = "";
      const object = objects.get(delivery.href);
      if (!object) throw new MissingModelDependency(request);
      return object;
    });
    let unreadable = false;
    manager.onError = () => { unreadable = true; };
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    const result = await loader.parseAsync(snapshot.root.bytes, new URL(".", snapshot.url).href);
    // A model can have additional unused scenes. Their resources may be shared with the default scene.
    const scene = result.scene;
    const dispose = modelDisposer(new Set([scene, ...result.scenes]));
    if (signal.aborted) {
      dispose();
      signal.throwIfAborted();
    }
    if (unreadable) {
      dispose();
      throw new Error("Model dependency unavailable");
    }
    ownedModels.set(scene, dispose);
    return scene;
  } finally {
    signal.removeEventListener("abort", releaseURLs);
    releaseURLs();
  }
}

const ownedModels = new WeakMap<Object3D, () => void>();

export function disposeModel(model: Object3D) {
  ownedModels.get(model)?.();
  ownedModels.delete(model);
}

function modelDisposer(roots: Iterable<Object3D>) {
  return () => {
    const geometries = new Set<Mesh["geometry"]>();
    const materials = new Set<Exclude<Mesh["material"], unknown[]>>();
    const textures = new Set<Texture>();
    const bitmaps = new Set<ImageBitmap>();
    for (const root of roots) root.traverse(node => {
      const mesh = node as Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      for (const material of [mesh.material ?? []].flat()) materials.add(material);
      if ("skeleton" in node) (node as import("three").SkinnedMesh).skeleton.dispose();
    });
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
      material.dispose();
    }
    for (const texture of textures) {
      if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) bitmaps.add(texture.image);
      texture.dispose();
    }
    for (const bitmap of bitmaps) bitmap.close();
    for (const geometry of geometries) geometry.dispose();
  };
}
