declare const busAddressBrand: unique symbol;

export type BusAddress = string & { readonly [busAddressBrand]: true };

export interface BusScope {
  readonly experienceId: string;
  readonly sceneId?: string;
}

/** The address uses authored identity, independent of labels and runtime visits. */
export function busAddress(scope: BusScope, busId: string): BusAddress {
  return JSON.stringify([scope.experienceId, scope.sceneId ?? null, busId]) as BusAddress;
}

export interface RoutingBus<Address = BusAddress> {
  readonly address: Address;
  readonly mute?: boolean;
  readonly solo?: boolean;
}

/** A directed audio route, including a main output, folder route or send. */
export interface BusRoute<Address = BusAddress> {
  readonly from: Address;
  readonly to: Address;
}

function walkRoutes<Address>(roots: readonly Address[], edges: ReadonlyMap<Address, readonly Address[]>): Set<Address> {
  const visited = new Set(roots);
  const pending = [...visited];
  while (pending.length > 0) {
    const address = pending.pop()!;
    for (const next of edges.get(address) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      pending.push(next);
    }
  }
  return visited;
}

/** Resolve the gate shared by audio and mixer strips for the current routing graph. */
export function resolveBusEligibility<Address>(
  buses: readonly RoutingBus<Address>[],
  routes: readonly BusRoute<Address>[],
): ReadonlyMap<Address, boolean> {
  const soloRoots = buses.filter((bus) => bus.solo).map((bus) => bus.address);
  if (soloRoots.length === 0) return new Map(buses.map((bus) => [bus.address, !bus.mute]));

  const upstream = new Map<Address, Address[]>(buses.map((bus) => [bus.address, []]));
  const downstream = new Map<Address, Address[]>(buses.map((bus) => [bus.address, []]));
  for (const { from, to } of routes) {
    const inputs = upstream.get(to);
    const outputs = downstream.get(from);
    if (!inputs || !outputs) continue;
    inputs.push(from);
    outputs.push(to);
  }

  // Keep each walk in one direction so a return or Master reached by a send cannot admit its other feeders.
  const feeders = walkRoutes(soloRoots, upstream);
  const destinations = walkRoutes(soloRoots, downstream);
  return new Map(buses.map((bus) => [bus.address, !bus.mute && (feeders.has(bus.address) || destinations.has(bus.address))]));
}
