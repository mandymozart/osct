import { expect, it, vi } from "vitest";
import { GameStoreService } from "@/services/GameStoreService";
vi.mock("@/utils/game-config", async importOriginal => {
  const config = await importOriginal<typeof import("@/utils/game-config")>();
  const base = config.getScenes()[0];
  return { ...config, getInitialSceneId: () => "A",
    getScene: (id: string) => ({ ...base, id }), getScenes: () => ["A", "B"].map(id => ({ ...base, id })) };
});
import { runtimeApi } from "@engine/scene/plugin-runtime";
import { readerVisits, startReaderVisits } from "../reader-visits";

it("follows committed store switches before scanning, and detaches on experience exit", () => {
  const game = GameStoreService.getInstance();
  const first = game.state.currentScene!;
  const second = "B";
  const changed = vi.fn();
  const off = runtimeApi("storeVisitProof").events.on("sceneChanged", changed);
  const stop = startReaderVisits();
  try {
    const initial = readerVisits.current!;
    game.scenes.switchScene(second);
    game.scenes.switchScene(second);
    game.scenes.switchScene(first);
    expect(readerVisits.current!.generation).toBe(initial.generation + 2);
    expect(changed.mock.calls.map(([payload]) => payload)).toEqual([
      { previous: null, sceneId: first }, { previous: first, sceneId: second },
      { previous: second, sceneId: first },
    ]);
    stop();
    game.scenes.switchScene(second);
    expect(readerVisits.current).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    off();
  }
});
