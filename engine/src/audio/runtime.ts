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
  selectedVideo?: () => HTMLVideoElement | undefined;
  video?: () => HTMLVideoElement | undefined;
  sample: (url: string) => Promise<AudioBuffer>;
}
export type SoundFactory = (options: ModuleOptions) => Runtime;
export type Factory = SoundFactory;
