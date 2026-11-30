/**
 * **The signal grammar** (#334 L-T8, #385): the SCUTOONS deck's `Signal` (deck-kit `base/signal.rs`) as one table – each
 * signal's pin shape, wire weight and colour by day and by night. The Logic canvas (`editor/src/lib/logic/signals.ts`
 * re-exports it) and the stage's sound hoses and pulses (`engine/src/scene/sound-hoses.ts`, night colours) draw from it
 * and from nothing else. Three-free: the editor's main chunk imports it.
 */

/** The deck's signals OSCT draws (deck-kit `Signal`, same names and order – without the deck's `clock`: OSCT has no clock) */
export const DECK_SIGNALS = ["event", "control", "audio", "picture", "address", "vote", "scene", "far"] as const;
export type DeckSignal = (typeof DECK_SIGNALS)[number];

/** A pin's outline (deck-kit `Shape`): an event's triangle points along the flow, far is a hollow dot */
export type PinShape = "triangle" | "dot" | "square" | "diamond" | "ring";

export interface SignalStyle {
  shape: PinShape;
  /** A wire's width against the others: an event's is heavier – it is what makes things happen */
  weight: number;
  /** `#rrggbb` on the day panels and on the night panels */
  day: string;
  night: string;
}

/** The one table (deck-kit `Signal::shape`, `Signal::weight`, `Signals::day`, `Signals::night`) */
export const SIGNAL_STYLES: Readonly<Record<DeckSignal, SignalStyle>> = {
  event: { shape: "triangle", weight: 1.4, day: "#22271e", night: "#f3f3f0" },
  control: { shape: "dot", weight: 1, day: "#2f9e4a", night: "#46d36a" },
  audio: { shape: "square", weight: 1, day: "#0089a8", night: "#19b8d8" },
  picture: { shape: "square", weight: 1, day: "#3a63c9", night: "#6f9bff" },
  address: { shape: "diamond", weight: 1, day: "#8a4fd0", night: "#b46bff" },
  vote: { shape: "dot", weight: 1, day: "#b07800", night: "#ffb020" },
  scene: { shape: "square", weight: 1, day: "#c8385a", night: "#ff6b8a" },
  far: { shape: "ring", weight: 1, day: "#6b7461", night: "#a7af9b" },
};
