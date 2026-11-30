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

/**
 * What the host hands a sound module whose spec declares `spatial` and that is placed on a scene node (#478): the engine's
 * measured Claw renderer (#424–#427) and the poses it renders at – the module drives the renderer, it never brings one
 * of its own. One host per placed module: its Width and the experience's one output mode (#446) reach every renderer
 * it made. The node the module is placed on is the source; the active camera is the listener.
 * @since 4.7
 */
export interface SpatialAudioHost {
  /** A renderer for a mono or stereo tap: a sampler's channel-preserving tap (#424), or the module's own input as one source */
  createRenderer(tap: SpatialAudioTap): ISpatialAudioRenderer;
  /** The distance between a stereo tap's L and R emitters, metres (a mono tap is one point and ignores it) */
  setWidthMetres(widthMetres: number): void;
  /** The world poses of the node the module is placed on and of the listener now; null while the node's target is not found */
  readPoses(): SpatialAudioPoses | null;
}
