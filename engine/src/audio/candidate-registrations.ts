import type { Factory } from "./runtime";
import { SOUND_MODULES, type SoundModuleData, type SoundModuleSpec } from "@shared/types/sound";
import { effectiveInterface, type CandidatePlacement, type FactoryIdentity } from "@shared/migration/sound-provider";

/** Candidate-only graph option. The caller supplies its verified installed package inventory. */
export function candidateRegistrations(installed: ReadonlyMap<string, {
  identity: FactoryIdentity; spec: SoundModuleSpec; factory: Factory;
}>, projects: ReadonlyMap<string, { owner: string; spec: SoundModuleSpec; factory: Factory }> = new Map()) {
  return (at: string, module: SoundModuleData) => {
    const ref = (module as CandidatePlacement).providerRef;
    if (ref === undefined) {
      const type = module.module;
      const ordinaryBuiltin = Object.prototype.hasOwnProperty.call(SOUND_MODULES, type) && type !== "sampler" && type !== "lfo";
      if (!ordinaryBuiltin || installed.has(type) || projects.has(type) || "compatProfile" in module) {
        throw new Error("Missing resolved provider at " + at);
      }
      return undefined;
    }
    if (ref?.kind === "project") {
      const project = projects.get(module.module);
      if (!project || !ref.id || project.owner !== ref.id || "compatProfile" in module) throw new Error("Missing or mismatched project provider at " + at);
      return project;
    }
    const entry = installed.get(module.module);
    if (!entry || ref?.kind !== "factory" || ref.bundle !== entry.identity.bundle || ref.item !== entry.identity.item ||
        module.module !== (ref.item === "voice-sidechain" ? "voiceSidechain" : ref.item)) {
      throw new Error("Missing or mismatched factory provider at " + at);
    }
    return { spec: effectiveInterface(module, entry.identity, entry.spec), factory: entry.factory };
  };
}
