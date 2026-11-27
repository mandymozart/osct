import type { AssetUploaded } from "@shared/api/editor";
import { api, sendSamplePart, type Asset } from "./api";

export const losslessSample = (file: File) => /\.(wav|aiff?|aifc|flac)$/i.test(file.name);

interface EncodedSample {
  frames: number;
  rate: number;
  channels: number;
  levels: { level: number; file: Blob }[];
}

function encode(file: File, signal?: AbortSignal): Promise<EncodedSample> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./sample-import.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const close = () => { worker.terminate(); signal?.removeEventListener("abort", abort); };
    const abort = () => { close(); reject(signal?.reason); };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = event => { close(); reject(new Error(event.message || "Could not encode this sample.")); };
    worker.onmessage = ({ data }) => { close(); data.error ? reject(new Error(data.error)) : resolve(data); };
    worker.postMessage(file);
  });
}

export async function importSample(experience: string, file: File, destination?: Pick<Asset, "id" | "version">, signal?: AbortSignal): Promise<AssetUploaded> {
  const { frames, rate, channels, levels } = await encode(file, signal);
  signal?.throwIfAborted();
  const path = "/editor/experiences/" + encodeURIComponent(experience) + "/sample-imports";
  const parts = [{ level: "original", file }, ...levels];
  const expectedParts = Object.fromEntries(await Promise.all(parts.map(async part => {
    const digest = await crypto.subtle.digest("SHA-256", await part.file.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return [String(part.level), { size: part.file.size, sha256 }];
  })));
  const { id } = await api<{id:string}>("POST", path, {
    parts: expectedParts, filename:file.name, frames, rate, channels, assetId:destination?.id, expectedVersion:destination?.version,
  });
  const attempt = path + "/" + id;
  try {
    for (const part of parts) {
      signal?.throwIfAborted();
      await sendSamplePart(attempt + "/" + part.level, part.file, signal);
    }
    signal?.throwIfAborted();
  } catch (error) {
    await api("DELETE", attempt).catch(() => {});
    throw error;
  }
  // Replaying the same finish request returns the committed revision if its response was lost.
  try { return await api<AssetUploaded>("POST", attempt + "/finish"); }
  catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return api<AssetUploaded>("POST", attempt + "/finish");
  }
}
