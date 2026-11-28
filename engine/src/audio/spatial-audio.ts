/** Channel-preserving sampler output after the voices have been summed and before authored pan. */
export interface SpatialAudioTap {
  readonly output: AudioNode;
  /** Original decoded channel count. Two channels are in L/R order. */
  readonly channelCount: number;
}

/** Right-handed scene world pose. Orientation maps local axes into world axes. */
export interface SpatialAudioPose {
  readonly positionMetres: readonly [x: number, y: number, z: number];
  readonly orientation: readonly [x: number, y: number, z: number, w: number];
}

export interface SpatialAudioPoses {
  readonly source: SpatialAudioPose;
  /** Three.js camera convention: local forward is -Z and local up is +Y. */
  readonly listener: SpatialAudioPose;
}

export interface ISpatialAudioRenderer {
  /** Return to the selected sampler's existing audio connections (for Claw, Duck then Page). */
  readonly output: AudioNode;
  /** Null while the source or listener pose is unavailable. */
  updatePoses(poses: SpatialAudioPoses | null): void;
  /** Release any connection from the sampler tap and any renderer-owned nodes. */
  dispose(): void;
}

/** The dry output is available to hosts that compare the rendered return with the authored pan. */
export type SpatialAudioRendererFactory = (context: AudioContext, tap: SpatialAudioTap, dryOutput?: AudioNode) => ISpatialAudioRenderer;

export interface SpatialAudioRoute {
  readonly createRenderer: SpatialAudioRendererFactory;
  readonly readPoses: () => SpatialAudioPoses | null;
}
