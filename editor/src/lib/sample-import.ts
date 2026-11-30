import type { AssetUploaded } from "@shared/api/editor";
import { api, ApiError, encodeSampleOnServer, sendSamplePart, type Asset } from "./api";

export const losslessSample = (file: File) => /\.(wav|aiff?|aifc|flac)$/i.test(file.name);

interface EncodedSample {
  frames: number;
  rate: number;
  channels: number;
  levels: { level: number; file: Blob }[];
}

type PreparedSample = EncodedSample | (Omit<EncodedSample, "levels"> & { pcm: Blob });

function prepare(file: File, serverLimit: number, signal?: AbortSignal): Promise<PreparedSample> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./sample-import.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const close = () => { worker.terminate(); signal?.removeEventListener("abort", abort); };
    const abort = () => { close(); reject(signal?.reason); };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = event => { close(); reject(new Error(event.message || "Could not encode this sample.")); };
    worker.onmessage = ({ data }) => { close(); data.error ? reject(new Error(data.error)) : resolve(data); };
    worker.postMessage({ file, serverLimit });
  });
}

async function encode(path: string, file: File, signal?: AbortSignal): Promise<EncodedSample> {
  let limit = 0;
  try {
    const caps = await api<{ available: boolean; maxPcmBytes: number }>("GET", path);
    if (caps.available) limit = caps.maxPcmBytes;
  } catch (error) {
    if (!(error instanceof ApiError && [404, 503].includes(error.status))) throw error;
  }
  const sample = await prepare(file, limit, signal);
  if ("levels" in sample) return sample;
  try {
    const levels = await encodeSampleOnServer(path, sample.pcm, sample.rate, sample.channels, signal);
    return { frames: sample.frames, rate: sample.rate, channels: sample.channels, levels };
  } catch (error) {
    if (!(error instanceof ApiError && error.code === "sample-encoder-unavailable")) throw error;
    const local = await prepare(file, 0, signal);
    if ("levels" in local) return local;
    throw new Error("Browser encoder did not produce delivery levels.");
  }
}

export async function importSample(experience: string, file: File, destination?: Pick<Asset, "id" | "version">, signal?: AbortSignal): Promise<AssetUploaded> {
  const { frames, rate, channels, levels } = await encode("/editor/experiences/" + encodeURIComponent(experience) + "/sample-encoder", file, signal);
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
