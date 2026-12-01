import { Matrix4, Quaternion, Vector3, type PerspectiveCamera } from "three";
import type { IImageTracker, ImageTrackerOptions, TrackedScene } from "@engine/scene/tracker-types";

/** Report a stationary 90 mm target through the same callbacks as the image tracker. */
export class ProofTracker implements IImageTracker {
  hasCamera = false;
  continuous = true;
  cameraVideo = null;
  private targetId?: string;
  private found = false;
  private anchor = new Matrix4().compose(
    new Vector3(0, 0, -0.35),
    new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI * 0.5),
    new Vector3(0.09, 0.09, 0.09),
  );

  constructor(private options: ImageTrackerOptions) {}

  get tracking() { return this.targetId !== undefined; }
  async startCamera() { this.hasCamera = true; }
  async loadTargets(scene: TrackedScene) { this.targetId = scene.targets[0]?.id; }
  prepareTargets() {}
  growTargets() {}
  pause() { this.found = false; }
  resume() { this.setFound(true); }
  stopTracking() { this.setFound(false); this.targetId = undefined; }
  stop() { this.stopTracking(); this.hasCamera = false; }
  fit(camera: PerspectiveCamera) { camera.fov = 45; camera.updateProjectionMatrix(); }

  setFound(found: boolean) {
    this.found = found;
    if (this.targetId) this.options.onUpdate(this.targetId, this.found ? this.anchor : null);
  }

  setAnchor(matrix: Matrix4) {
    this.anchor.copy(matrix);
    if (this.found) this.setFound(true);
  }
}
