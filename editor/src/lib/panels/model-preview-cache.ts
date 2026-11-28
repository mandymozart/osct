import type { Asset } from "#lib/api.js";
import type { ModelInventory, ModelSnapshot } from "./model-preview.js";

export function createModelPreviews() {
  const pending = new Map<string, { controller: AbortController; users: number; ready: Promise<ModelSnapshot>; poster?: Promise<string> }>();
  const posters = new Map<string, string>();
  const scheduleFetch = scheduler(3);
  const scheduleDecode = scheduler(2);
  const schedulePoster = scheduler(1);

  return (asset: Asset, revision: string, inventory: ModelInventory, isCurrent: () => boolean) => {
    const key = JSON.stringify([revision, inventory.revision]);
    let request = pending.get(key);
    if (!request) {
      const controller = new AbortController();
      const ready = scheduleFetch(controller.signal, async () => {
        const { resolveModel } = await import("./model-preview.js");
        return resolveModel(asset, inventory, controller.signal);
      });
      request = { controller, users: 0, ready };
      pending.set(key, request);
    }
    const active = request;
    const { signal } = active.controller;
    active.users++;
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (!isCurrent()) throw new DOMException("Model preview superseded", "AbortError");
    };

    async function poster() {
      const snapshot = await active.ready;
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
      return active.poster ??= scheduleDecode(signal, async () => {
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

    let released = false;
    return {
      ready: active.ready, poster,
      release() {
        if (released) return;
        released = true;
        if (--active.users) return;
        pending.delete(key);
        active.controller.abort();
      },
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
