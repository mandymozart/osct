/**
 * The spatial map's one pose reader (#474): owned by the visible map (`MixMap.svelte`), it reads the stage's spatial
 * poses (`soundSpatialPoses`, pure reads of the scene's objects – no renderer is touched, so drawing is silent) once per
 * animation frame and keeps them when they moved (`samePoses`). The same lifetime rule as the Mix meters
 * (`mix-meters.svelte.ts`): it runs only while the map is on screen – the Map switched off, the Strips tab in front, the
 * Mix panel closed or folded, another scene, a hidden page call `stop()`, and nothing polls afterwards.
 */
import type { SpatialSourcePose } from "@engine/scene/scene-sound";
import { samePoses } from "./mix-map";

export class MapReader {
  poses = $state.raw<SpatialSourcePose[]>([]);
  /** Frames read since it was made (the proof's count; nothing else uses it) */
  reads = 0;
  private frame: number | null = null;

  constructor(
    private readonly read: () => SpatialSourcePose[],
    private readonly schedule: (step: () => void) => number = step => requestAnimationFrame(step),
    private readonly cancel: (frame: number) => void = frame => cancelAnimationFrame(frame),
  ) {}

  get running(): boolean {
    return this.frame !== null;
  }

  /** Read now and on every frame after, until `stop()` */
  start(): void {
    if (this.frame !== null) return;
    this.take();
    this.frame = this.schedule(this.step);
  }

  stop(): void {
    if (this.frame !== null) this.cancel(this.frame);
    this.frame = null;
  }

  private take(): void {
    this.reads++;
    const next = this.read();
    if (!samePoses(next, this.poses)) this.poses = next;
  }

  /** One frame: read, and ask for the next while still running (its name, `bound mapFrame`, is what the browser proof counts) */
  private mapFrame(): void {
    if (this.frame === null) return;
    this.take();
    if (this.frame !== null) this.frame = this.schedule(this.step);
  }

  private readonly step = this.mapFrame.bind(this);
}
