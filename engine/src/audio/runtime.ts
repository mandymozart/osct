import type { SpatialAudioTap } from "./spatial-audio";
import type { SoundModuleData } from "@shared/types/sound";

export type Values = NonNullable<SoundModuleData["values"]>;
export interface SoundLive {
  values: Record<string, number>;
  fired: Record<string, number>;
}

export interface Runtime {
  input?: AudioNode;
  /** Resolve an additional named audio inlet when a cable is attached. */
  connectInput?(name: string): AudioNode | undefined;
  inputs?: Readonly<Record<string, AudioNode>>;
  output?: AudioNode;
  /** A sampler can publish its pre-pan tap once its decoded layout is known, before any voice starts. */
  onSpatialTap?(ready: (tap: SpatialAudioTap) => void): void;
  tick?(dt: number): void;
  /** Optional display telemetry, read on demand and separate from the module's wireable ports. */
  read?(name: string): number | undefined;
  fire?(item: string): void;
  hold?(): void;
  resume?(): void;
  dispose(): void;
}

interface ModuleOptions {
  src?: string;
  context: AudioContext;
  id: string;
  settings: Values;
  live: SoundLive;
  video?: () => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
}
export type SoundFactory = (options: ModuleOptions) => Runtime;
export type Factory = SoundFactory;
