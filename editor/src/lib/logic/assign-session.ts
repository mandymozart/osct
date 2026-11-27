import { resolveSoundPort, type SoundData, type SoundLink } from "@shared/types/sound";
import { isAssignRoute, type AssignRoute } from "./assign-route";

/** A panel-session receipt for a save we issued. Discard identities on an unrecognised draft. */
export function assignReceipt(links: SoundLink[]) {
  const ids = links.map(l => isAssignRoute(l) ? l.routeId : null);
  return { bytes:JSON.stringify(links.map(draftLink)), ids };
}

export function draftLink(link: SoundLink): SoundLink {
  if (!isAssignRoute(link)) return link;
  const {routeId, ...saved} = link;
  return saved;
}

export function restoreAssignLinks(sound: SoundData, receipt?: ReturnType<typeof assignReceipt>): SoundData {
  if (!receipt || !receipt.ids.some(Boolean) || JSON.stringify(sound.links)!==receipt.bytes) return sound;
  return {...sound,links:sound.links.map((link,i)=>receipt.ids[i] ? {...link,routeId:receipt.ids[i]} : link)};
}

export function assignedLeaf(sound: SoundData, link: SoundLink): AssignRoute | undefined {
  if (!("item" in link.from)) return;
  const resolve = (l: SoundLink) => {
    const src = "item" in l.from && resolveSoundPort(l.from,sound.compounds);
    const dst = resolveSoundPort(l.to,sound.compounds);
    return src && dst ? JSON.stringify([src.at,src.item,dst.at,dst.item]) : undefined;
  };
  const key = resolve(link);
  return key ? sound.links.find((l): l is AssignRoute => isAssignRoute(l) && resolve(l)===key) : undefined;
}
