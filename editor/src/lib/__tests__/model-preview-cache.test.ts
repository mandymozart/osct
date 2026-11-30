import { expect, it, vi } from "vitest";
import type { Asset } from "#lib/api.js";
import { createModelPreviews, type ModelGeneration } from "#lib/panels/model-preview-cache.js";

const releaseOld = Promise.withResolvers<void>();
const model = vi.hoisted(() => ({
  parse: vi.fn(),
  dispose: vi.fn(),
  render: vi.fn(),
}));
vi.mock("#lib/panels/model-preview.js", () => ({
  MODEL_STAGE_PRESET: "test-stage",
  resolveModel: async (_asset: Asset, inventory: { revision: string }) => ({ key: inventory.revision.split(":")[0], sidecars: new Map() }),
  parseModel: model.parse,
  disposeModel: model.dispose,
}));
vi.mock("#lib/panels/model-preview-stage.js", () => ({
  POSTER_SIZE: 32,
  createModelStage: (object: string, canvas: HTMLCanvasElement) => {
    canvas.toDataURL = () => object;
    return { size: () => model.render(object), dispose: vi.fn() };
  },
}));

it("commits only the verified replacement when an older poster decode finishes late", async () => {
  model.parse.mockImplementation(async (snapshot: { key: string }) => {
    if (snapshot.key === "old") await releaseOld.promise;
    return snapshot.key;
  });
  const asset = { id: "same-root" } as Asset;
  const subscribe = createModelPreviews();
  let generation = "old:1";
  const take = (revision: string) => {
    let request!: ModelGeneration;
    const release = subscribe(asset, "unchanged root", { urls: new Set(), revision }, () => generation === revision, next => { request = next; });
    return { poster: () => request.poster(), release };
  };
  const first = take(generation);
  const watcher = take(generation);
  const stalePoster = first.poster();
  const staleResult = expect(stalePoster).rejects.toHaveProperty("name", "AbortError");
  await vi.waitFor(() => expect(model.parse).toHaveBeenCalledTimes(1));

  generation = "replacement:2";
  const replacement = take(generation);
  expect(await replacement.poster()).toBe("replacement");
  releaseOld.resolve();
  await staleResult;
  expect(model.render.mock.calls).toEqual([["replacement"]]);
  expect(model.dispose.mock.calls).toEqual([["replacement"], ["old"]]);
  first.release();
  watcher.release();
  replacement.release();

  generation = "replacement:3";
  const reopened = take(generation);
  expect(await reopened.poster()).toBe("replacement");
  expect(model.parse).toHaveBeenCalledTimes(2);
  reopened.release();
});
