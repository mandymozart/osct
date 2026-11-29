import { vibrationPattern } from "@shared/types/vibration-pattern";
import type { Factory } from "./runtime";

/**
 * The haptic module in a running sound graph (#443). Its pattern is parsed once, when the graph is built; each trigger
 * hands the sequence to the reader's haptic sink (FeedbackService – the one vibration path, with the vibration preference
 * and the first-gesture rule). It never sounds. A wire from a reserved `ui.<cue>` source never reaches it here: the reader
 * owns those before the audio unlocks (`hapticRoutes`, `engine/src/scene/feedback-route.ts`).
 */
export type HapticSink = (pattern: number[] | null) => void;

let sink: HapticSink | undefined;

/** The reader binds its feedback service; the editor binds nothing, so an author's edits never vibrate the device */
export function bindHapticSink(next: HapticSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = undefined;
  };
}

export const haptic: Factory = ({ settings }) => {
  const pattern = vibrationPattern(settings);
  return {
    fire(item) {
      if (item === "trigger") sink?.(pattern);
    },
    dispose() {},
  };
};
