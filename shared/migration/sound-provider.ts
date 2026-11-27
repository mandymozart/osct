import type { SoundModuleData, SoundModuleSpec } from "../types/sound";

export type FactoryItem = "sampler" | "lfo" | "voice-sidechain";
export interface FactoryIdentity {
  bundle: "osct";
  item: FactoryItem;
  runtimeType: string;
  compatProfile?: "sampler-v1-4s";
}

const identity = (item: FactoryItem, short = false): FactoryIdentity => ({
  bundle: "osct", item, runtimeType: item === "voice-sidechain" ? "voiceSidechain" : item,
  ...(short ? { compatProfile: "sampler-v1-4s" as const } : {}),
});

// Exact historical source artifacts. A digest match establishes revision, never ownership.
const revisions = new Map<string, [string, FactoryIdentity]>([
  ["d80c0b0c0f5c1581b3c5688a9dbf82d8623b06ca3e1e321e3a9b2942e18fc21c", ["librarySampler", identity("sampler", true)]],
  ["ca155bd4a7c2e7380299bec5ce54392051970761ce8b0c07086f02b2224fed00", ["librarySampler", identity("sampler", true)]],
  ["28351cd76ef49247b058939f780e45b3f842335cc05dc57da64a6ff6409cde0f", ["librarySampler", identity("sampler")]],
  ["2bf393b78884628e021ad69e12a209824519656fd5ef84df2c06023f726b1be3", ["libraryLfo", identity("lfo")]],
  ["5f3e7c060280bc2e6605230e68784eb023a60af04ef3f740200a47f8bb2aaaef", ["voiceSidechain", identity("voice-sidechain")]],
]);

export interface RecoveryTuple {
  bundle: string; version: string; item: string; type: string;
  canonicalArtifactSourceSha256: string; executableSha256: string; interfaceSha256: string;
}

/** Facts supplied by a trusted inventory reader, separately from the incoming placement or export. */
export interface ProviderEvidence {
  schema?: string;
  claims?: readonly string[];
  type?: string;
  ownershipEvidence?: "project-owned" | "verified-original" | "unresolved";
  projectId?: string;
  rawSha256?: string;
  provider?: "historical-engine" | RecoveryTuple;
  savedRevision?: string;
  executableSha256?: string;
  receipt?: { sourceRevision: string; codeHash: string; soundModules: Record<string, unknown> } | null;
}

type Decision = { action: "map" } & FactoryIdentity
  | { action: "preserve-project" | "recover-original" | "block" | "quarantine-and-block" | "reject-before-writes" };

export function resolveProvider(input: ProviderEvidence, approved: readonly RecoveryTuple[] = []): Decision {
  if (input.schema && !/^(?:[1-5]\.\d+|6\.(?:[0-9]|10))$/.test(input.schema)) return { action: "reject-before-writes" };
  if ((input.claims?.length ?? 0) > 1 || input.ownershipEvidence === "unresolved") return { action: "block" };
  const claim = input.claims?.[0];
  const historical = input.provider === "historical-engine";
  const project = input.ownershipEvidence === "project-owned";
  const compiled = typeof input.provider === "object" && input.provider !== null;
  const owner = historical ? "historical-engine" : project ? "project" : input.ownershipEvidence === "verified-original" || compiled ? "factory" : undefined;
  if ((claim !== undefined && claim !== owner) || (historical && input.ownershipEvidence !== undefined)
      || (compiled && project) || (input.projectId !== undefined && !project)) return { action: "block" };
  if (input.ownershipEvidence === "project-owned") return { action: "preserve-project" };
  if (input.provider === "historical-engine") {
    if (input.ownershipEvidence || !["sampler", "lfo"].includes(input.type ?? "")) return { action: "block" };
    return { action: "map", ...identity(input.type as FactoryItem, input.type === "sampler") };
  }
  if (typeof input.provider === "object" && input.provider) {
    const keys = ["bundle","version","item","type","canonicalArtifactSourceSha256","executableSha256","interfaceSha256"] as const;
    const observed = input.provider;
    const match = approved.some(tuple => keys.every(key => typeof observed[key] === "string" && observed[key] === tuple[key]));
    return { action: match ? "recover-original" : "quarantine-and-block" };
  }
  if (input.ownershipEvidence === "verified-original") {
    const match = revisions.get(input.rawSha256 ?? "");
    if (match && match[0] === input.type) return { action: "map", ...match[1] };
    return { action: "block" };
  }
  const receipt = input.receipt;
  if (receipt && /^[a-f0-9]{64}$/.test(input.savedRevision ?? "") && /^[a-f0-9]{64}$/.test(input.executableSha256 ?? "")
      && receipt.sourceRevision === input.savedRevision && receipt.codeHash === input.executableSha256
      && receipt.soundModules && !Array.isArray(receipt.soundModules) && typeof receipt.soundModules === "object"
      && Object.keys(receipt.soundModules).length === 0) return { action: "preserve-project" };
  return { action: "block" };
}

type ProviderRef = { kind: "factory"; bundle: "osct"; item: FactoryItem } | { kind: "project"; id: string };
export type CandidatePlacement = SoundModuleData & { providerRef?: ProviderRef; compatProfile?: "sampler-v1-4s" };

export function convertPlacement(module: SoundModuleData, evidence: ProviderEvidence): CandidatePlacement {
  if (evidence.type !== module.module) throw new Error("Provider inventory does not match placement");
  const decision = resolveProvider(evidence);
  if ("providerRef" in module || "compatProfile" in module) throw new Error("Unexpected candidate identity in historical placement");
  if (decision.action === "preserve-project") {
    if (!evidence.projectId) throw new Error("Missing verified project provider ID");
    return { ...module, providerRef: { kind: "project", id: evidence.projectId } };
  }
  if (decision.action !== "map") throw new Error("Unresolved provider: " + module.module);
  return { ...module, module: decision.runtimeType, providerRef: { kind: "factory", bundle: decision.bundle, item: decision.item }, ...(decision.compatProfile && { compatProfile: decision.compatProfile }) };
}

/** Called with the installed identity from the candidate inventory, never a claim from content. */
export function effectiveInterface(module: CandidatePlacement, installed: FactoryIdentity, spec: SoundModuleSpec): SoundModuleSpec {
  if (module.module !== installed.runtimeType || installed.bundle !== "osct") throw new Error("Factory identity mismatch");
  if (module.compatProfile === undefined) return spec;
  if (module.compatProfile !== "sampler-v1-4s" || installed.item !== "sampler" || module.module !== "sampler"
      || spec.interface.length?.min !== .05 || spec.interface.length.max !== 60) throw new Error("Invalid sampler profile");
  return { ...spec, interface: { ...spec.interface, length: { ...spec.interface.length, max: 4 } } };
}
