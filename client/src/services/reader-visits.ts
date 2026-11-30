import { ReaderVisits } from "@engine/scene/reader-visits";
import { setNavigator, setProgressReader, setSceneSource, type ProgressReader } from "@engine/scene/plugin-runtime";
import { getPlugins, getScene, getScenes } from "@engine/content/game-config";
import { GameStoreService, resolveAddress } from "@/services";

/** What the experience's plugins may know of the reader's progress (`api.progress`, the `experience` scope): through the history, never the store */
export const readerProgress = (): ProgressReader => {
  const history = GameStoreService.getInstance().history;
  return {
    unlocked: targetId => history.isUnlocked(targetId),
    consulted: entryId => history.isConsulted(entryId),
    variables: {
      get: name => history.getVariable(name),
      set: (name, value) => history.setVariable(name, value),
      all: () => history.getVariables(),
    },
  };
};

export const readerVisits = new ReaderVisits();

/**
 * Whether the visits run (#300 step 3): the reader renders before the experience's plugins loaded, and the visits start
 * after them (`prepareReaderVisits`). Until then nothing may load an AR scene – a load without a visit has no generation
 * and the scene drops it (`ArScene.changeScene`, `staleVisit`) – so `ArBridge` waits with `whenVisitsReady`.
 */
let visitsRunning = false;
const waiting = new Set<() => void>();

/** Run `ready` once the visits run – at once when they do – after `startReaderVisits` subscribed to the scene; returns the cancel */
export function whenVisitsReady(ready: () => void): () => void {
  if (visitsRunning) {
    ready();
    return () => {};
  }
  waiting.add(ready);
  return () => { waiting.delete(ready); };
}

export function startReaderVisits(): () => void {
  const game = GameStoreService.getInstance();
  setProgressReader(readerProgress());
  setNavigator(address => resolveAddress(game, address));
  setSceneSource(getScene, getScenes);
  const enter = (id: string | null) => { if (id) readerVisits.enter(id); };
  const unsubscribe = game.subscribeToProperty("currentScene", enter);
  enter(game.state.currentScene);
  visitsRunning = true;
  for (const ready of [...waiting]) {
    waiting.delete(ready);
    ready();
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    visitsRunning = false;
    unsubscribe();
    readerVisits.dispose();
    setNavigator(undefined);
    setProgressReader(undefined);
  };
}

/** Only books with plugins load registration code before their first committed visit. */
export async function prepareReaderVisits(signal: AbortSignal): Promise<(() => void) | undefined> {
  const plugins = getPlugins();
  if (plugins.length) {
    const { loadPlugins } = await import("@engine/scene/plugins");
    await loadPlugins(plugins, undefined, signal);
  }
  if (!signal.aborted) return startReaderVisits();
}
