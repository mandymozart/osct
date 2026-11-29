import { SOUND_MODULES } from "@shared/types/sound";
import { boxColour } from "./flow";
import type { DeckSignal } from "./signals";

/**
 * The Library's **Fundamentals** (#477; Tilman, 2026-11-29: *"its more like a fundamentals bundle part of the factory
 * bundle"*): the core's built-in sound modules an author places – the primitives the graph and the audio clock need – shown
 * beside the factory bundle's instruments, one catalogue. They stay technically in the core (no install, frame-exact,
 * validated by the schema). `master` is not listed: the experience's output is there once, never placed.
 */
export interface Fundamental {
  /** The module type (`SOUND_MODULES`) */
  type: string;
  label: string;
  description: string;
  /** The card's colour – the same as the Logic card's and the Mix strip's (`boxColour`: its first outlet's signal) */
  colour: string;
}

/** In the order an author builds a voice: sources, shapers, routing, then controls */
const LABELS: ReadonlyArray<readonly [string, string]> = [
  ["osc", "Oscillator"], ["sampler", "Sampler"], ["env", "Envelope"], ["lfo", "LFO"], ["vca", "VCA"], ["bus", "Bus"],
  ["follower", "Follower"], ["video", "Video sound"], ["haptic", "Haptic"], ["macro", "Macro"], ["stick", "XY stick"],
];

const firstOutlet = (type: string): DeckSignal | undefined => {
  const out = Object.values(SOUND_MODULES[type]?.interface ?? {}).find(item => item.direction === "out");
  return out?.signal;
};

/** Every built-in module an author places, with its spec's description; a type the core no longer has drops out */
export const fundamentals = (): Fundamental[] =>
  LABELS.filter(([type]) => Object.prototype.hasOwnProperty.call(SOUND_MODULES, type)).map(([type, label]) => ({
    type, label, description: SOUND_MODULES[type].description, colour: boxColour({ colour: firstOutlet(type) ?? null }),
  }));
