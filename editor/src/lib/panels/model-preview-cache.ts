import type { Asset } from "#lib/api.js";
import type { ModelInventory, ModelSnapshot } from "./model-preview.js";

export interface ModelGeneration {
  ready: Promise<ModelSnapshot>;
  poster: () => Promise<string>;
  isCurrent: () => boolean;
}

type Publish = (generation: ModelGeneration) => void;
interface Request extends ModelGeneration {
  controller: AbortController;
  revalidateOnOpen?: boolean;
}

interface ModelEntry {
  request: Request;
  subscribers: Set<Publish>;
  openedDetail: boolean;
}

export function createModelPreviews() {
  const pending = new Map<string, ModelEntry>();
  const posters = new Map<string, string>();
  const scheduleFetch = scheduler(3);
  const scheduleDecode = scheduler(2);
  const schedulePoster = scheduler(1);

  function requestModel(asset: Asset, inventory: ModelInventory, isCurrent: () => boolean): Request {
    const controller = new AbortController();
    const { signal } = controller;
    const ready = scheduleFetch(signal, async () => {
      const { resolveModel } = await import("./model-preview.js");
      return resolveModel(asset, inventory, signal);
    });
    let pendingPoster: Promise<string> | undefined;
    const current = () => !signal.aborted && isCurrent();
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (!isCurrent()) throw new DOMException("Model preview superseded", "AbortError");
    };

    async function poster() {
      const snapshot = await ready;
      const [{ parseModel, disposeModel, MODEL_STAGE_PRESET }, { createModelStage, POSTER_SIZE }] = await Promise.all([
        import("./model-preview.js"),
        import("./model-preview-stage.js"),
      ]);
      const posterKey = JSON.stringify([snapshot.key, MODEL_STAGE_PRESET, POSTER_SIZE]);
      assertCurrent();
      const cached = posters.get(posterKey);
      if (cached) {
        posters.delete(posterKey);
        posters.set(posterKey, cached);
        return cached;
      }
      return pendingPoster ??= scheduleDecode(signal, async () => {
        const model = await parseModel(snapshot, signal);
        try {
          return await schedulePoster(signal, async () => {
            assertCurrent();
            const canvas = document.createElement("canvas");
            const stage = createModelStage(model, canvas);
            try {
              stage.size(POSTER_SIZE, POSTER_SIZE);
              const image = canvas.toDataURL("image/webp", .82);
              assertCurrent();
              posters.set(posterKey, image);
              if (posters.size > 24) posters.delete(posters.keys().next().value!);
              return image;
            } finally {
              stage.dispose();
            }
          });
        } finally {
          disposeModel(model);
        }
      });
    }

    const request: Request = { controller, ready, poster, isCurrent: current };
    // A completed, pinned model without sidecars can be reused on later opens.
    void ready.then(
      snapshot => { request.revalidateOnOpen = snapshot.sidecars.size > 0 || !asset.sha256; },
      () => { request.revalidateOnOpen = true; },
    );
    return request;
  }

  return (asset: Asset, revision: string, inventory: ModelInventory, isCurrent: () => boolean, publish: Publish, detail = false) => {
    const key = JSON.stringify([revision, inventory.revision]);
    let entry = pending.get(key);
    if (!entry) {
      entry = { request: requestModel(asset, inventory, isCurrent), subscribers: new Set(), openedDetail: false };
      pending.set(key, entry);
    } else if (detail && (entry.request.revalidateOnOpen ?? entry.openedDetail)) {
      // First open may share the tile's pending read. Reopen must verify a fresh snapshot,
      // since a response held by the previous drawer may contain superseded bytes.
      entry.request.controller.abort();
      entry.request = requestModel(asset, inventory, isCurrent);
      for (const notify of entry.subscribers) notify(entry.request);
    }
    if (detail) entry.openedDetail = true;
    const active = entry;
    active.subscribers.add(publish);
    publish(active.request);
    return () => {
      if (!active.subscribers.delete(publish) || active.subscribers.size) return;
      pending.delete(key);
      active.request.controller.abort();
    };
  };
}

export function scheduler(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const abort = () => {
      const queued = queue.indexOf(start);
      if (queued !== -1) queue.splice(queued, 1);
      reject(signal.reason);
    };
    function start() {
      signal.removeEventListener("abort", abort);
      active++;
      void work().then(resolve, reject).finally(() => {
        active--;
        queue.shift()?.();
      });
    }
    if (signal.aborted) {
      reject(signal.reason);
    } else if (active < limit) {
      start();
    } else {
      queue.push(start);
      signal.addEventListener("abort", abort, { once: true });
    }
  });
}
