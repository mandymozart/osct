import type { SpatialAudioHost, SpatialAudioTap } from "./spatial-audio";
import type { SoundModuleData } from "@shared/types/sound";

export type Values = NonNullable<SoundModuleData["values"]>;
export interface SoundLive {
  values: Record<string, number>;
  fired: Record<string, number>;
}

export interface Runtime {
  /** Explicit provider opt-in to the standard deterministic LFO outlet. */
  oscillatorOutlet?: "out";
  /** The oscillator outlet sampled this many turns ahead (an Assign route's phase, #444); a random wave gives its current value. */
  shifted?(turns: number): number;
  modulationParam?(item: string): AudioParam | undefined;
  input?: AudioNode;
  /** Resolve an additional named audio inlet when a cable is attached. */
  connectInput?(name: string): AudioNode | undefined;
  inputs?: Readonly<Record<string, AudioNode>>;
  output?: AudioNode;
  /**
   * A sampler can publish its pre-pan tap once its decoded layout is known, before any voice starts.
   * @since 4.6
   */
  onSpatialTap?(ready: (tap: SpatialAudioTap) => void): void;
  /**
   * A spatial module (its spec's `spatial`, #478) takes the channel-preserving tap of a sampler wired straight into its main
   * audio inlet instead of the sampler's panned output: a mono sample stays one source, a stereo one keeps L and R. Called
   * once per such sampler, when its sample is decoded; the module renders it with its own `spatial` host.
   * @since 4.7
   */
  connectSpatialTap?(tap: SpatialAudioTap): void;
  tick?(dt: number): void;
  /**
   * A control outlet's value at an audio frame (an envelope's trajectory): wires and readers sample this instead of the
   * last ticked value.
   * @since 4.6
   */
  controlValue?(item: string, frame: number): number | undefined;
  /** Optional display telemetry, read on demand and separate from the module's wireable ports. */
  read?(name: string): number | undefined;
  /**
   * An event on a named inlet. `live` (since 4.6, #438) says whether this delivery may still sound: a sampler that waits
   * for its decode checks it again before it starts the voice (the caller's authority, the graph's hold, mute and
   * disposal). Without a wait it can be ignored.
   */
  fire?(item: string, live?: () => boolean): void;
  prepareTrigger?(frame: number, payload?: unknown): import("./transport").PreparedSound | undefined;
  /**
   * Prepare a scheduled edge on a named event inlet other than `trigger` (an envelope's gateOn/gateOff, an LFO's
   * retrigger) at an absolute context frame. Without it, that inlet takes ordinary delivery.
   * @since 4.6
   */
  prepareEvent?(item: string, frame: number, payload?: unknown): import("./transport").PreparedSound | undefined;
  hold?(): void;
  resume?(): void;
  dispose(): void;
}

export type ScheduledBeat = ((effectiveFrame?: number) => void) & {
  rebase(frame: number, effectiveFrame?: number): boolean;
};

interface ModuleOptions {
  scheduleEvent?: (event: string, frame: number, payload?: unknown) => ScheduledBeat | undefined;
  src?: string;
  /**
   * The delivery URL for a levelled sample, chosen by the reader's quality policy (#437). The built-in and the fixture
   * sampler ask it again for every play (#438): each play keeps the rendition it was admitted with.
   * @since 4.6
   */
  sampleSource?: () => string;
  context: AudioContext;
  id: string;
  settings: Values;
  live: SoundLive;
  selectedVideo?: () => HTMLVideoElement | undefined;
  video?: () => HTMLVideoElement | undefined;
  /** Resolve this placement's exact, digest-verified impulse response independently of sample quality. */
  impulse?: (lengthSeconds: number) => Promise<AudioBuffer>;
  sample: (url: string) => Promise<AudioBuffer>;
  /**
   * For a module whose spec declares `spatial`, placed on a scene node: the engine's spatial renderer and the poses of
   * that node and the listener (#478). Absent anywhere else (a module of the scene's or the experience's graph, a host
   * without a scene) – a spatial module then passes its input on as it is.
   * @since 4.7
   */
  spatial?: SpatialAudioHost;
}
export type SoundFactory = (options: ModuleOptions) => Runtime;
export type Factory = SoundFactory;
