import { expect, it, vi } from "vitest";
import { PLUGIN_API_VERSION } from "@shared/types/plugins";
import * as config from "@engine/content/game-config";
import { emitCoreEvent } from "@engine/scene/plugin-runtime";
import * as registry from "@engine/scene/plugins";
import { prepareReaderVisits, readerVisits } from "../reader-visits";

it.each([false, true])("fences an in-flight retired plugin import (shared source: %s)", async shared => {
  const retired = new AbortController();
  const replacement = new AbortController();
  const retiredEvents = vi.fn();
  const replacementEvents = vi.fn();
  const retiredModule = { register: vi.fn((api: registry.PluginApi) => api.events.on("sceneChanged", retiredEvents)) };
  const replacementModule = { register: vi.fn((api: registry.PluginApi) => api.events.on("sceneChanged", replacementEvents)) };
  const retiredSource = `/retired-${shared}.js`;
  let releaseImport!: (module: registry.PluginModule) => void;
  let started!: () => void;
  const importStarted = new Promise<void>(resolve => { started = resolve; });
  const importer = vi.fn((src: string) => src === retiredSource
    ? new Promise<registry.PluginModule>(resolve => { releaseImport = resolve; started(); })
    : Promise.resolve(replacementModule));
  const load = registry.loadPlugins;
  const loader = vi.spyOn(registry, "loadPlugins").mockImplementation((plugins, _importer, signal) =>
    load(plugins, importer, signal));
  const getter = vi.spyOn(config, "getPlugins");
  const declaration = { id: "cold-proof", api: PLUGIN_API_VERSION, src: retiredSource };
  getter.mockReturnValue([declaration]);
  let stop: (() => void) | undefined;
  try {
    const old = prepareReaderVisits(retired.signal);
    await importStarted;
    retired.abort();
    getter.mockReturnValue([{ ...declaration, src: shared ? retiredSource : "/replacement.js" }]);
    const next = prepareReaderVisits(replacement.signal);
    if (shared) releaseImport(replacementModule);
    stop = await next;
    if (!shared) releaseImport(retiredModule);
    expect(await old).toBeUndefined();
    expect(readerVisits.current).not.toBeNull();
    expect(retiredModule.register).not.toHaveBeenCalled();
    expect(retiredEvents).not.toHaveBeenCalled();
    expect(replacementModule.register).toHaveBeenCalledTimes(1);
    expect(replacementEvents).toHaveBeenCalledTimes(1);
    expect(importer).toHaveBeenCalledTimes(shared ? 1 : 2);

    replacement.abort();
    expect(registry.installedPlugins()).not.toContain(declaration.id);
    emitCoreEvent("sceneChanged", { previous: null, sceneId: "probe" });
    expect(replacementEvents).toHaveBeenCalledTimes(1);
  } finally {
    stop?.();
    retired.abort();
    replacement.abort();
    getter.mockRestore();
    loader.mockRestore();
  }
});
