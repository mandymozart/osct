import { expect, it, vi } from "vitest";
import { runtimeApi } from "@engine/scene/plugin-runtime";
import * as config from "@engine/content/game-config";
import { prepareReaderVisits, readerVisits } from "../reader-visits";

it("waits for normal book registration before delivering a cold visit and skips a retired start", async () => {
  const calls = vi.fn();
  const off = runtimeApi("proof").events.on("sceneChanged", calls);
  const original = config.getPlugins();
  const getter = vi.spyOn(config, "getPlugins").mockReturnValue([
    ...original, { id: "cold-proof", api: "4.4", src: "data:text/javascript,export function register(){}" },
  ]);
  try {
    let live = true;
    const retired = prepareReaderVisits(() => live);
    live = false;
    expect(await retired).toBeUndefined();
    expect(calls).not.toHaveBeenCalled();
    const stop = await prepareReaderVisits(() => true);
    expect(readerVisits.current).not.toBeNull();
    expect(calls).toHaveBeenCalledTimes(1);
    stop!();
  } finally { getter.mockRestore(); off(); }
});
