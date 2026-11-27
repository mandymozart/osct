import type { Factory } from "./runtime";
import type { SoundModuleData, SoundModuleSpec } from "@shared/types/sound";
import { effectiveInterface, type FactoryIdentity } from "@shared/migration/sound-provider";

/** Candidate-only graph option. The caller supplies its verified installed package inventory. */
export function candidateRegistrations(installed: ReadonlyMap<string, {
  identity: FactoryIdentity; spec: SoundModuleSpec; factory: Factory;
}>) {
  return (_at: string, module: SoundModuleData) => {
    const entry = installed.get(module.module);
    if (!entry) {
      if ("compatProfile" in module) throw new Error("Compatibility profile on a non-factory placement");
      return undefined;
    }
    return { spec: effectiveInterface(module, entry.identity, entry.spec), factory: entry.factory };
  };
}
