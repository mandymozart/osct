import type { ReaderVisits } from "../scene/reader-visits";
import { resolveSoundPort, type SoundCompound, type SoundModuleSpec, type SoundPort } from "@shared/types/sound";

export type Operation = "play" | "stop";
type Scope = "experience" | "scene";
export type TransportDeclaration = Partial<Record<Operation, string>>;
export type ProviderSpec = SoundModuleSpec & { transport?: TransportDeclaration };

interface TransportPorts {
  provider(at: string): ProviderSpec | undefined;
  compounds?: Record<string, SoundCompound>;
  compoundTransport?: ReadonlyMap<string, TransportDeclaration>;
}

/**
 * A placed Library instrument's transport (#475): play fires its public `trigger` – the voice with the definition's trigger
 * targets, as a wire into it does. No stop: an instrument without a declared stop inlet refuses one.
 */
export function instrumentTransport(compounds: Record<string, SoundCompound>): ReadonlyMap<string, TransportDeclaration> {
  const declared = new Map<string, TransportDeclaration>();
  for (const [at, group] of Object.entries(compounds))
    if (group.instrument && Object.prototype.hasOwnProperty.call(group.interface, "trigger")) declared.set(at, { play: "trigger" });
  return declared;
}

/** Used by the candidate authoring check and again against instantiated provider specs at dispatch. */
export function transportInlet(ports: TransportPorts, at: string, op: Operation, address: string): SoundPort {
  const fail = (reason: string): never => { throw new Error(`${op} ${address}: ${reason}`); };
  const compound = ports.compounds && Object.prototype.hasOwnProperty.call(ports.compounds, at);
  const provider = ports.provider(at);
  if (compound && provider) return fail("ambiguous module and compound");
  if (!compound && !provider) return fail("no such active module or placement");
  const declaration = compound ? (ports.compoundTransport ?? instrumentTransport(ports.compounds!)).get(at) : provider?.transport;
  const item = declaration?.[op];
  if (typeof item !== "string" || !item) return fail("no declared " + op + " inlet");
  const endpoint = resolveSoundPort({ at, item }, ports.compounds);
  if (!endpoint) return fail("invalid compound alias " + item);
  const leaf = ports.provider(endpoint.at);
  const inlet = leaf && Object.prototype.hasOwnProperty.call(leaf.interface, endpoint.item) && leaf.interface[endpoint.item];
  // A placed Library instrument declares its play inlet itself (its public trigger, #475); a leaf declares its own
  const instrument = compound && !!ports.compounds![at].instrument && ports.compoundTransport === undefined;
  if (!inlet || inlet.signal !== "event" || inlet.direction === "out" || (!instrument && leaf?.transport?.[op] !== endpoint.item))
    return fail(`${endpoint.at}.${endpoint.item} is not a registered ${op} event inlet`);
  return endpoint;
}

interface ActiveGraph {
  direct(at: string, op: Operation, address: string, authority?: () => boolean): void;
}

/** Each bound callback captures its registration generation and the visit that mounted it. */
export class DirectSoundTransport {
  private graphs = new Map<Scope, { graph: ActiveGraph; live: () => boolean }>();

  mountScene(graph: ActiveGraph, visits: ReaderVisits) {
    const visit = visits.current;
    if (!visit) throw new Error("Cannot mount sound outside a scene visit");
    return this.mount("scene", graph, () => visits.current === visit);
  }

  mountExperience(graph: ActiveGraph) {
    return this.mount("experience", graph, () => true);
  }

  /** A graph whose owner says itself whether it is still current (the reader's scene and experience sound, #438) */
  mountGraph(scope: Scope, graph: ActiveGraph, live: () => boolean) {
    return this.mount(scope, graph, live);
  }

  private mount(scope: Scope, graph: ActiveGraph, visitLive: () => boolean) {
    const owner = { graph, live: visitLive };
    this.graphs.set(scope, owner);
    return {
      graph,
      retire: () => {
        if (this.graphs.get(scope) === owner) this.graphs.delete(scope);
      },
      bind: (registered: () => boolean) => this.caller(scope, () => this.graphs.get(scope) === owner && owner.live() && registered()),
    };
  }

  /**
   * A caller of this scope (a rule, a mounted component): `live` is its registration and visit. The authority handed to
   * the target graph re-checks the caller and the exact target owner: a play waiting for its decode starts only while
   * both still hold (#438).
   */
  caller(scope: Scope, live: () => boolean) {
    return (op: Operation, address: string) => {
      if (!live()) throw new Error(`${op} ${address}: retired caller`);
      const separator = address.indexOf(":");
      const target = separator < 0 ? scope : address.slice(0, separator);
      const at = separator < 0 ? address : address.slice(separator + 1);
      if ((target !== "scene" && target !== "experience") || !at) throw new Error(`${op} ${address}: invalid sound address`);
      const active = this.graphs.get(target);
      if (!active?.live()) throw new Error(`${op} ${address}: no active ${target} graph`);
      active.graph.direct(at, op, address, () => live() && this.graphs.get(target) === active && active.live());
    };
  }
}

type BoundOperation = (op: Operation, address: string) => void;

/** Internal facade. Registration alone supplies no mounted caller. */
export function scopedSound(call?: BoundOperation) {
  const invoke = (op: Operation, address: string) => {
    if (!call) throw new Error(`${op} ${address}: no bound owner`);
    call(op, address);
  };
  return { play: (address: string) => invoke("play", address), stop: (address: string) => invoke("stop", address) };
}

export type MountedSoundOwner = ReturnType<DirectSoundTransport["mountScene"]>;
