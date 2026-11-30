import { sameContext } from "./navigation";
import type { Context } from "./types";

/**
 * The Mix panel's open level (#435 slice 4 – Tilman, 2026-11-29: *"i always considered the mixer its own panel"*): the
 * Logic level (experience, group, scene, entity) and the sound group entered inside it. The Mix is a panel of its own, so
 * it keeps its level with the Logic panel closed too – its tabs and a group strip's › move it. While both panels are open
 * they follow each other: Logic writes every move of its own here (`by: "logic"`), and goes where the Mix moved
 * (`by: "mix"`). One per editor (a module state), reset for another experience.
 */
class MixLevel {
  experience = $state<string | null>(null);
  context = $state<Context | null>(null);
  inside = $state<string | undefined>(undefined);
  /** Who moved it last: the other panel follows */
  by = $state<"logic" | "mix" | null>(null);
  /** The Mix panel is on screen (mounted): Logic, opened then, starts where the Mix is */
  mixShown = $state(false);

  /** The level for `experience` (null: none kept for it yet) */
  level(experience: string): { context: Context; inside?: string } | null {
    return this.experience === experience && this.context ? { context: this.context, inside: this.inside } : null;
  }

  /** Move it; nothing changes (and nobody follows) when it is already there */
  set(experience: string, context: Context, inside: string | undefined, by: "logic" | "mix"): void {
    if (this.experience === experience && this.context && sameContext(this.context, context) && this.inside === inside) return;
    this.experience = experience;
    this.context = context;
    this.inside = inside;
    this.by = by;
  }
}

export const mixLevel = new MixLevel();
